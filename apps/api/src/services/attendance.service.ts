import { createHash, randomUUID } from "node:crypto";
import type { Request } from "express";
import { prisma, AttendanceStatus, Prisma } from "@bahau/database";
import { AppError } from "../middlewares/error.middleware.js";
import { UnitService } from "./unit.service.js";
import { WorkflowService } from "./workflow.service.js";
import { PayrollService } from "./payroll.service.js";
import {
  AttendancePolicyService,
  computeCanonicalPunchPayloadHash,
  evaluatePunchAgainstSites,
  extractTrustedClientIp,
  isAttendancePunchEnabled,
  type RequestIpInput,
} from "./attendance-policy.service.js";
import type {
  AuthUser,
  AttendancePeriodDto,
  AttendanceRecordDto,
  MonthlyTimesheetSummaryDto,
  AttendanceAdjustmentDto,
  AttendanceMonthDto,
  AttendancePunchStatusDto,
  AttendancePunchRequestInput,
  AttendancePunchResponseDto,
  AttendanceRecordEvidenceDto,
  CreateAttendanceAdjustmentInput,
  ImportAttendanceBatchInput,
  LockPeriodInput,
} from "@bahau/contracts";

export type AttendanceDbClient = Prisma.TransactionClient | typeof prisma;

export interface AttendanceAuditMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

function isDbConnectionError(err: any): boolean {
  return Boolean(
    err?.code === "P1001" ||
      err?.code === "P1002" ||
      err?.code === "P1008" ||
      err?.message?.includes("connect") ||
      err?.message?.includes("Can't reach database")
  );
}

function isRealTransactionClient(db: AttendanceDbClient): boolean {
  return db !== prisma && typeof (db as any).$queryRaw === "function";
}

function isRetryableConcurrencyError(err: any, retryOnUniqueConflict: boolean): boolean {
  if (!err || err instanceof AppError) return false;
  const code = err?.code;
  if (code === "P2034") return true;
  if (retryOnUniqueConflict && code === "P2002") return true;
  const metaCode = err?.meta?.code;
  if (metaCode === "40P01" || metaCode === "40001") return true;
  const message = typeof err?.message === "string" ? err.message : "";
  if (
    message.includes("deadlock detected") ||
    message.includes("could not serialize access") ||
    message.includes("40P01") ||
    message.includes("40001")
  ) {
    return true;
  }
  return false;
}

async function withConcurrencyRetry<T>(
  operation: () => Promise<T>,
  options: { maxAttempts?: number; retryOnUniqueConflict?: boolean } = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const retryOnUniqueConflict = options.retryOnUniqueConflict ?? false;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts && isRetryableConcurrencyError(err, retryOnUniqueConflict)) {
        const delayMs = 25 * attempt + Math.floor(Math.random() * 25);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

function computeAdvisoryLockKeys(lockName: string): [number, number] {
  const digest = createHash("sha256").update(lockName).digest();
  return [digest.readInt32BE(0), digest.readInt32BE(4)];
}

function formatWorkDateStr(workDate: Date | string): string {
  if (typeof workDate === "string") {
    return workDate.slice(0, 10);
  }
  return workDate.toISOString().split("T")[0]!;
}

/** Bộ luật Lao động — ngày lễ dương lịch cố định (MM-DD). Khớp lịch nghỉ ở leave.service. */
const FIXED_VN_HOLIDAYS = new Set(["01-01", "04-30", "05-01", "09-02"]);

const PROTECTED_PUNCH_STATUSES = ["ON_LEAVE", "HOLIDAY", "BUSINESS_TRIP"] as const;

function isProtectedPunchStatus(status: string | null | undefined): boolean {
  return PROTECTED_PUNCH_STATUSES.includes(status as (typeof PROTECTED_PUNCH_STATUSES)[number]);
}

type RecordWithPunchEvents = {
  id: string;
  employeeId: string;
  periodId: string | null;
  workDate: Date;
  checkInTime: Date | null;
  checkOutTime: Date | null;
  rawWorkingHours: any;
  status: string;
  deviceSource: string | null;
  importBatchId: string | null;
  adjustmentRequestId: string | null;
  createdAt: Date;
  punchEvents?: Array<{
    id: string;
    action: string;
    siteId: string;
    site?: { id: string; name: string } | null;
    evidence?: { id: string; purgedAt: Date | null; photoSizeBytes?: number | null } | null;
  }>;
};

function mapRecordWithEventsDto(
  r: RecordWithPunchEvents,
  employeeMeta?: { employeeCode?: string; fullName?: string; unitName?: string }
): AttendanceRecordDto {
  const events = r.punchEvents ?? [];
  const inEvent = events.find((e) => e.action === "IN");
  const outEvent = events.find((e) => e.action === "OUT");
  const checkInSiteId = inEvent?.siteId ?? null;
  const checkInSiteName = inEvent?.site?.name ?? null;
  const checkOutSiteId = outEvent?.siteId ?? null;
  const checkOutSiteName = outEvent?.site?.name ?? null;

  let siteName: string | null = null;
  if (checkInSiteName && checkOutSiteName && checkInSiteName !== checkOutSiteName) {
    siteName = `${checkInSiteName} → ${checkOutSiteName}`;
  } else {
    siteName = checkOutSiteName ?? checkInSiteName ?? null;
  }

  const hasPhoto = events.some(
    (e) =>
      Boolean(e.evidence && !e.evidence.purgedAt && (e.evidence.photoSizeBytes ?? 0) > 0)
  );
  const hasEvidence = events.some((e) => Boolean(e.evidence && !e.evidence.purgedAt));
  const isLegacySource = Boolean((r.checkInTime || r.checkOutTime) && events.length === 0);

  return {
    id: r.id,
    employeeId: r.employeeId,
    ...(employeeMeta?.employeeCode !== undefined ? { employeeCode: employeeMeta.employeeCode } : {}),
    ...(employeeMeta?.fullName !== undefined ? { fullName: employeeMeta.fullName } : {}),
    ...(employeeMeta?.unitName !== undefined ? { unitName: employeeMeta.unitName } : {}),
    periodId: r.periodId,
    workDate: r.workDate.toISOString().split("T")[0]!,
    checkInTime: r.checkInTime ? r.checkInTime.toISOString() : null,
    checkOutTime: r.checkOutTime ? r.checkOutTime.toISOString() : null,
    rawWorkingHours: Number(r.rawWorkingHours),
    status: r.status as any,
    deviceSource: r.deviceSource,
    importBatchId: r.importBatchId,
    adjustmentRequestId: r.adjustmentRequestId,
    siteName,
    checkInSiteId,
    checkInSiteName,
    checkOutSiteId,
    checkOutSiteName,
    hasPhoto,
    hasEvidence,
    isLegacySource,
    createdAt: r.createdAt.toISOString(),
  };
}

export class AttendanceService {
  /**
   * Parse, validate, and decode a face photo data URL for punch evidence.
   * Returns null when no photo was provided, throws 422 for invalid/corrupt data.
   */
  private static parsePunchPhotoDataUrl(
    photoDataUrl?: string
  ): { bytes: Uint8Array<ArrayBuffer>; mimeType: "image/jpeg" | "image/webp"; sizeBytes: number } | null {
    if (!photoDataUrl) return null;

    const match = /^data:(image\/(?:jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(photoDataUrl);
    if (!match) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        "Định dạng ảnh khuôn mặt chấm công không hợp lệ (chỉ hỗ trợ JPEG/WebP)."
      );
    }

    const mimeType = match[1] as "image/jpeg" | "image/webp";
    const buf = Buffer.from(match[2]!, "base64");

    if (buf.length < 1 || buf.length > 1_048_576) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        "Kích thước ảnh khuôn mặt vượt quá giới hạn cho phép (tối đa 1 MB)."
      );
    }

    // Validate magic bytes
    if (mimeType === "image/jpeg") {
      if (!(buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) {
        throw new AppError(
          422,
          "VALIDATION_FAILED",
          "Dữ liệu ảnh khuôn mặt bị hỏng hoặc không phải tệp ảnh hợp lệ."
        );
      }
    } else {
      // image/webp
      if (
        !(
          buf.length >= 12 &&
          buf.toString("ascii", 0, 4) === "RIFF" &&
          buf.toString("ascii", 8, 12) === "WEBP"
        )
      ) {
        throw new AppError(
          422,
          "VALIDATION_FAILED",
          "Dữ liệu ảnh khuôn mặt bị hỏng hoặc không phải tệp ảnh hợp lệ."
        );
      }
    }

    // Copy into clean Uint8Array so Prisma Bytes type is happy with strict TS
    const bytes = new Uint8Array(new ArrayBuffer(buf.length));
    bytes.set(buf);

    return { bytes, mimeType, sizeBytes: buf.length };
  }

  private static getVnDateParts(date: Date = new Date()): {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    dateStr: string;
    workDateUtc: Date;
  } {
    const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
    const year = vn.getUTCFullYear();
    const month = vn.getUTCMonth() + 1;
    const day = vn.getUTCDate();
    const hour = vn.getUTCHours();
    const minute = vn.getUTCMinutes();
    const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const workDateUtc = new Date(`${dateStr}T00:00:00.000Z`);
    return { year, month, day, hour, minute, dateStr, workDateUtc };
  }

  private static parseWorkDateStr(dateStr: string): {
    year: number;
    month: number;
    day: number;
    workDateUtc: Date;
  } {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
    if (!match) {
      throw new AppError(422, "VALIDATION_FAILED", `Ngày công không đúng định dạng YYYY-MM-DD: ${dateStr}`);
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
      throw new AppError(422, "VALIDATION_FAILED", `Ngày lịch không tồn tại: ${dateStr}`);
    }
    return { year, month, day, workDateUtc: d };
  }

  private static isLateTime(checkIn: Date): boolean {
    const { hour, minute } = this.getVnDateParts(checkIn);
    return hour > 8 || (hour === 8 && minute > 0);
  }

  private static isEarlyLeaveTime(checkOut: Date, checkIn?: Date | null): boolean {
    const outVn = this.getVnDateParts(checkOut);
    if (checkIn) {
      if (checkOut.getTime() < checkIn.getTime()) return false;
      const inVn = this.getVnDateParts(checkIn);
      if (outVn.dateStr > inVn.dateStr) {
        // Ca qua đêm sang ngày hôm sau
        return false;
      }
    }
    return outVn.hour < 17;
  }

  /** Ngày lễ cố định (workDate UTC midnight = ngày lịch VN). */
  private static isFixedVnHoliday(workDate: Date): boolean {
    const monthDay = `${String(workDate.getUTCMonth() + 1).padStart(2, "0")}-${String(workDate.getUTCDate()).padStart(2, "0")}`;
    return FIXED_VN_HOLIDAYS.has(monthDay);
  }

  /** Parent unit plus every descendant. Always keeps the requested id even if the lookup omits the root. */
  private static async expandUnitScope(unitId: string): Promise<string[]> {
    const descendants = await UnitService.getDescendantUnitIds(unitId);
    if (descendants.includes(unitId)) return descendants;
    return [unitId, ...descendants];
  }

  /**
   * Attendance changed a payable month. Drop the draft payroll snapshot after the attendance transaction commits.
   * Failure here must not roll back the attendance write.
   */
  private static schedulePayrollDraftInvalidation(month: number, year: number): void {
    void PayrollService.invalidateDraftPeriod(month, year).catch(() => {});
  }

  private static getMonthBoundaries(month: number, year: number): {
    startDate: Date;
    endDate: Date;
    endDateOnly: Date;
  } {
    const startDate = new Date(Date.UTC(year, month - 1, 1));
    const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
    const endDateOnly = new Date(Date.UTC(year, month, 0));
    return { startDate, endDate, endDateOnly };
  }

  private static calculateDaysInMonth(
    startDate: Date,
    endDate: Date,
    totalDays: number,
    monthStart: Date,
    monthEndOnly: Date
  ): number {
    if (startDate >= monthStart && endDate <= monthEndOnly) {
      return totalDays;
    }
    const overlapStart = startDate > monthStart ? startDate : monthStart;
    const overlapEnd = endDate < monthEndOnly ? endDate : monthEndOnly;
    if (overlapEnd < overlapStart) return 0;

    let weekdays = 0;
    let calendarDays = 0;
    const cursor = new Date(
      Date.UTC(overlapStart.getUTCFullYear(), overlapStart.getUTCMonth(), overlapStart.getUTCDate())
    );
    const endUtc = new Date(
      Date.UTC(overlapEnd.getUTCFullYear(), overlapEnd.getUTCMonth(), overlapEnd.getUTCDate())
    );
    while (cursor <= endUtc) {
      const dow = cursor.getUTCDay();
      if (dow !== 0 && dow !== 6) weekdays++;
      calendarDays++;
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    const effective = weekdays > 0 ? weekdays : calendarDays;
    return Math.min(totalDays, effective);
  }

  private static isDateInRanges(
    workDate: Date,
    ranges: Array<{ startDate: Date; endDate: Date }>
  ): boolean {
    const t = Date.UTC(workDate.getUTCFullYear(), workDate.getUTCMonth(), workDate.getUTCDate());
    return ranges.some((r) => {
      const s = Date.UTC(r.startDate.getUTCFullYear(), r.startDate.getUTCMonth(), r.startDate.getUTCDate());
      const e = Date.UTC(r.endDate.getUTCFullYear(), r.endDate.getUTCMonth(), r.endDate.getUTCDate());
      return t >= s && t <= e;
    });
  }

  private static mapPeriodDto(period: any): AttendancePeriodDto {
    return {
      id: period.id,
      month: period.month,
      year: period.year,
      startDate: period.startDate.toISOString().split("T")[0],
      endDate: period.endDate.toISOString().split("T")[0],
      standardWorkingDays: Number(period.standardWorkingDays),
      isLocked: period.isLocked,
      lockedAt: period.lockedAt ? period.lockedAt.toISOString() : null,
      lockedById: period.lockedById,
      note: period.note,
      createdAt: period.createdAt.toISOString(),
    };
  }

  /**
   * Tính toán thời gian làm việc và trạng thái quẹt thẻ
   * Chuẩn DAU:
   * - Giờ vào chuẩn: 08:00 (vào sau 08:00 -> LATE)
   * - Giờ ra chuẩn: 17:00 (ra trước 17:00 -> EARLY_LEAVE)
   * - Thiếu 1 lượt quẹt (chỉ vào hoặc chỉ ra) -> ABSENT (0h)
   */
  public static classifyAttendanceStatus(
    checkIn: Date | null,
    checkOut: Date | null,
    isOnLeave: boolean = false,
    isOnTrip: boolean = false,
    isHoliday: boolean = false
  ): {
    status: AttendanceStatus;
    hours: number;
    isLate: boolean;
    isEarlyLeave: boolean;
    missingPunch: boolean;
  } {
    if (isHoliday) {
      return { status: "HOLIDAY" as AttendanceStatus, hours: 0, isLate: false, isEarlyLeave: false, missingPunch: false };
    }
    if (isOnLeave) {
      return { status: "ON_LEAVE" as AttendanceStatus, hours: 0, isLate: false, isEarlyLeave: false, missingPunch: false };
    }
    if (isOnTrip) {
      return { status: "BUSINESS_TRIP" as AttendanceStatus, hours: 8.0, isLate: false, isEarlyLeave: false, missingPunch: false };
    }
    if (!checkIn && !checkOut) {
      return { status: "ABSENT" as AttendanceStatus, hours: 0, isLate: false, isEarlyLeave: false, missingPunch: false };
    }

    // Thiếu lượt vào hoặc lượt ra: không được tính PRESENT
    if (!checkIn || !checkOut) {
      const isLate = checkIn ? this.isLateTime(checkIn) : false;
      const isEarlyLeave = checkOut ? this.isEarlyLeaveTime(checkOut, null) : false;
      return {
        status: "ABSENT" as AttendanceStatus,
        hours: 0,
        isLate,
        isEarlyLeave,
        missingPunch: true,
      };
    }

    const diffMs = checkOut.getTime() - checkIn.getTime();
    const hours = Math.max(0, Math.round((diffMs / (1000 * 60 * 60)) * 100) / 100);
    const isLate = this.isLateTime(checkIn);
    const isEarlyLeave = this.isEarlyLeaveTime(checkOut, checkIn);

    if (isLate) {
      return { status: "LATE" as AttendanceStatus, hours, isLate, isEarlyLeave, missingPunch: false };
    }
    if (isEarlyLeave) {
      return { status: "EARLY_LEAVE" as AttendanceStatus, hours, isLate, isEarlyLeave, missingPunch: false };
    }
    return { status: "PRESENT" as AttendanceStatus, hours, isLate: false, isEarlyLeave: false, missingPunch: false };
  }

  /**
   * Đọc kỳ công tháng (chỉ đọc, không ghi DB khi chưa tồn tại — dùng cho GET)
   */
  public static async getPeriodReadOnly(
    month: number,
    year: number
  ): Promise<AttendancePeriodDto & { existsInDb: boolean }> {
    try {
      const period = await prisma.attendancePeriod.findUnique({
        where: { year_month: { year, month } },
      });

      if (period) {
        return { ...this.mapPeriodDto(period), existsInDb: true };
      }

      const startDate = new Date(Date.UTC(year, month - 1, 1));
      const endDate = new Date(Date.UTC(year, month, 0));
      return {
        id: `00000000-0000-0000-0000-${String(month).padStart(2, "0")}${year}0000`,
        month,
        year,
        startDate: startDate.toISOString().split("T")[0],
        endDate: endDate.toISOString().split("T")[0],
        standardWorkingDays: 22,
        isLocked: false,
        lockedAt: null,
        lockedById: null,
        note: null,
        createdAt: new Date().toISOString(),
        existsInDb: false,
      };
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Level 2 canonical lock: PostgreSQL transaction-scoped advisory lock per (employeeId, workDate).
   * Protects fresh-day first record creation and serializes concurrent punch/import/adjustment writers.
   * Always acquire AFTER Level 1 period lock (`getOrCreatePeriod`).
   */
  public static async acquireEmployeeDayLock(
    employeeId: string,
    workDate: Date | string,
    db: AttendanceDbClient
  ): Promise<void> {
    if (!isRealTransactionClient(db)) return;
    const workDateStr = formatWorkDateStr(workDate);
    const [k1, k2] = computeAdvisoryLockKeys(`attendance:emp-day:${employeeId}:${workDateStr}`);
    if (typeof (db as any).$executeRaw === "function") {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(${k1}::int4, ${k2}::int4)`;
    } else {
      await db.$queryRaw`SELECT pg_advisory_xact_lock(${k1}::int4, ${k2}::int4)::text`;
    }
  }

  /**
   * Acquire multiple (employeeId, workDate) advisory locks in canonical sorted order to prevent deadlocks.
   */
  public static async acquireEmployeeDayLocks(
    pairs: Array<{ employeeId: string; workDate: Date | string }>,
    db: AttendanceDbClient
  ): Promise<void> {
    if (!isRealTransactionClient(db) || pairs.length === 0) return;
    const uniqueKeys = Array.from(
      new Set(pairs.map((p) => `${p.employeeId}|${formatWorkDateStr(p.workDate)}`))
    ).sort((a, b) => a.localeCompare(b));

    for (const key of uniqueKeys) {
      const [employeeId, workDateStr] = key.split("|");
      if (employeeId && workDateStr) {
        await this.acquireEmployeeDayLock(employeeId, workDateStr, db);
      }
    }
  }

  /**
   * Tìm hoặc tự động khởi tạo kỳ công tháng (Attendance Period) — dùng cho luồng ghi dữ liệu.
   * Level 1 canonical lock:
   * - `SHARE` (mặc định cho punch / import / adjustment): nhiều writer cùng tháng chạy song song, chặn bởi lockPeriod.
   * - `UPDATE` (dành cho lockPeriod): đợi tất cả writer đang chạy commit rồi khóa kỳ bất biến.
   */
  public static async getOrCreatePeriod(
    month: number,
    year: number,
    db: AttendanceDbClient = prisma,
    lockMode: "SHARE" | "UPDATE" = "SHARE"
  ): Promise<AttendancePeriodDto> {
    try {
      let period = await db.attendancePeriod.findUnique({
        where: { year_month: { year, month } },
      });

      if (!period) {
        const startDate = new Date(Date.UTC(year, month - 1, 1));
        const endDate = new Date(Date.UTC(year, month, 0));
        try {
          period = await db.attendancePeriod.create({
            data: {
              year,
              month,
              startDate,
              endDate,
              standardWorkingDays: new Prisma.Decimal(22),
              isLocked: false,
            },
          });
        } catch (createErr: any) {
          if (createErr?.code === "P2002") {
            period = await db.attendancePeriod.findUnique({
              where: { year_month: { year, month } },
            });
          } else {
            throw createErr;
          }
        }
      }

      if (!period) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể khởi tạo kỳ chấm công.");
      }

      // Acquire Level 1 row lock inside PostgreSQL transaction and re-read authoritative lock state
      if (isRealTransactionClient(db)) {
        const lockedRows =
          lockMode === "UPDATE"
            ? await db.$queryRaw<
                Array<{
                  id: string;
                  isLocked: boolean;
                  lockedAt: Date | null;
                  lockedById: string | null;
                  note: string | null;
                }>
              >`SELECT "id", "isLocked", "lockedAt", "lockedById", "note" FROM "attendance_periods" WHERE "id" = ${period.id}::uuid FOR UPDATE`
            : await db.$queryRaw<
                Array<{
                  id: string;
                  isLocked: boolean;
                  lockedAt: Date | null;
                  lockedById: string | null;
                  note: string | null;
                }>
              >`SELECT "id", "isLocked", "lockedAt", "lockedById", "note" FROM "attendance_periods" WHERE "id" = ${period.id}::uuid FOR SHARE`;

        const locked = lockedRows[0];
        if (locked) {
          period = {
            ...period,
            isLocked: Boolean(locked.isLocked),
            lockedAt: locked.lockedAt ?? null,
            lockedById: locked.lockedById ?? null,
            note: locked.note ?? null,
          };
        }
      }

      return this.mapPeriodDto(period);
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  private static computeMonthlySummaryValues(
    month: number,
    year: number,
    standardDays: number,
    records: Array<{
      workDate: Date;
      status: string;
      checkInTime: Date | null;
      checkOutTime: Date | null;
    }>,
    approvedLeaves: Array<{
      leaveType: string;
      startDate: Date;
      endDate: Date;
      totalDays: any;
    }>,
    approvedTrips: Array<{
      startDate: Date;
      endDate: Date;
      totalDays: any;
    }>
  ): {
    standardDays: number;
    actualWorkingDays: number;
    paidLeaveDays: number;
    unpaidLeaveDays: number;
    businessTripDays: number;
    lateCount: number;
    earlyLeaveCount: number;
    totalPayableDays: number;
  } {
    const { startDate: monthStart, endDateOnly: monthEndOnly } = this.getMonthBoundaries(month, year);

    const allLeaveRanges = approvedLeaves.map((l) => ({ startDate: l.startDate, endDate: l.endDate }));
    const unpaidLeaveRanges = approvedLeaves
      .filter((l) => l.leaveType === "UNPAID")
      .map((l) => ({ startDate: l.startDate, endDate: l.endDate }));
    const tripRanges = approvedTrips.map((t) => ({ startDate: t.startDate, endDate: t.endDate }));

    let actualWorkingDays = 0;
    let paidLeaveDays = 0;
    let unpaidLeaveDays = 0;
    let businessTripDays = 0;
    let lateCount = 0;
    let earlyLeaveCount = 0;

    for (const rec of records) {
      const isSinglePunch = Boolean(
        (rec.checkInTime && !rec.checkOutTime) || (!rec.checkInTime && rec.checkOutTime)
      );

      switch (rec.status) {
        case "PRESENT":
          if (!isSinglePunch) {
            actualWorkingDays += 1;
          }
          break;
        case "LATE":
          lateCount += 1;
          if (!isSinglePunch) {
            actualWorkingDays += 1;
            if (rec.checkOutTime && this.isEarlyLeaveTime(rec.checkOutTime, rec.checkInTime)) {
              earlyLeaveCount += 1;
            }
          }
          break;
        case "EARLY_LEAVE":
          earlyLeaveCount += 1;
          if (!isSinglePunch) {
            actualWorkingDays += 1;
            if (rec.checkInTime && this.isLateTime(rec.checkInTime)) {
              lateCount += 1;
            }
          }
          break;
        case "HOLIDAY":
          paidLeaveDays += 1;
          break;
        case "ON_LEAVE":
          if (!this.isDateInRanges(rec.workDate, allLeaveRanges)) {
            paidLeaveDays += 1;
          }
          break;
        case "BUSINESS_TRIP":
          if (!this.isDateInRanges(rec.workDate, tripRanges)) {
            businessTripDays += 1;
          }
          break;
        case "ABSENT":
          // One-sided punch is an incomplete day (0 payable), same as PRESENT/LATE/EARLY_LEAVE isSinglePunch.
          // A full absence (no punches) still counts as unpaid.
          if (isSinglePunch) {
            break;
          }
          if (!this.isDateInRanges(rec.workDate, unpaidLeaveRanges)) {
            unpaidLeaveDays += 1;
          }
          break;
        default:
          break;
      }
    }

    for (const leave of approvedLeaves) {
      const days = this.calculateDaysInMonth(
        leave.startDate,
        leave.endDate,
        Number(leave.totalDays),
        monthStart,
        monthEndOnly
      );
      if (leave.leaveType === "UNPAID") {
        unpaidLeaveDays += days;
      } else {
        paidLeaveDays += days;
      }
    }

    for (const trip of approvedTrips) {
      const days = this.calculateDaysInMonth(
        trip.startDate,
        trip.endDate,
        Number(trip.totalDays),
        monthStart,
        monthEndOnly
      );
      businessTripDays += days;
    }

    const totalPayableDays = actualWorkingDays + paidLeaveDays + businessTripDays;

    return {
      standardDays,
      actualWorkingDays,
      paidLeaveDays,
      unpaidLeaveDays,
      businessTripDays,
      lateCount,
      earlyLeaveCount,
      totalPayableDays,
    };
  }

  /**
   * Lấy dữ liệu chấm công cá nhân theo tháng (Lớp 1, 2, 3) — không ghi DB trên GET
   */
  public static async getMyMonthlyAttendance(
    month: number,
    year: number,
    currentUser: AuthUser
  ): Promise<AttendanceMonthDto> {
    const employeeId = currentUser.employeeId;
    if (!employeeId) {
      throw new AppError(400, "BAD_REQUEST", "Tài khoản hiện tại chưa được liên kết với hồ sơ CBGV.");
    }

    try {
      const periodWithFlag = await this.getPeriodReadOnly(month, year);
      const { existsInDb, ...period } = periodWithFlag;
      const { startDate, endDate, endDateOnly } = this.getMonthBoundaries(month, year);

      const [records, adjustments, dbSummary] = await Promise.all([
        prisma.attendanceRecord.findMany({
          where: {
            employeeId,
            workDate: { gte: startDate, lte: endDate },
          },
          include: {
            punchEvents: {
              select: {
                id: true,
                action: true,
                siteId: true,
                site: { select: { id: true, name: true } },
                evidence: { select: { id: true, purgedAt: true, photoSizeBytes: true } },
              },
            },
          },
          orderBy: { workDate: "asc" },
        }),
        prisma.attendanceAdjustmentRequest.findMany({
          where: {
            employeeId,
            workDate: { gte: startDate, lte: endDate },
          },
          orderBy: { workDate: "desc" },
        }),
        existsInDb
          ? prisma.monthlyTimesheetSummary.findUnique({
              where: {
                employeeId_periodId: {
                  employeeId,
                  periodId: period.id,
                },
              },
            })
          : Promise.resolve(null),
      ]);

      let summaryDto: MonthlyTimesheetSummaryDto | null = null;
      if (dbSummary) {
        summaryDto = {
          id: dbSummary.id,
          employeeId: dbSummary.employeeId,
          periodId: dbSummary.periodId,
          standardDays: Number(dbSummary.standardDays),
          actualWorkingDays: Number(dbSummary.actualWorkingDays),
          paidLeaveDays: Number(dbSummary.paidLeaveDays),
          unpaidLeaveDays: Number(dbSummary.unpaidLeaveDays),
          businessTripDays: Number(dbSummary.businessTripDays),
          lateCount: dbSummary.lateCount,
          earlyLeaveCount: dbSummary.earlyLeaveCount,
          totalPayableDays: Number(dbSummary.totalPayableDays),
          isFinalized: dbSummary.isFinalized,
          createdAt: dbSummary.createdAt.toISOString(),
        };
      } else {
        const [approvedLeaves, approvedTrips] = await Promise.all([
          prisma.leaveRequest.findMany({
            where: {
              employeeId,
              status: "APPROVED",
              startDate: { lte: endDateOnly },
              endDate: { gte: startDate },
            },
          }),
          prisma.businessTripRequest.findMany({
            where: {
              employeeId,
              status: "APPROVED",
              startDate: { lte: endDateOnly },
              endDate: { gte: startDate },
            },
          }),
        ]);
        const computed = this.computeMonthlySummaryValues(
          month,
          year,
          period.standardWorkingDays,
          records,
          approvedLeaves,
          approvedTrips
        );
        summaryDto = {
          id: `00000000-0000-0000-0000-000000000000`,
          employeeId,
          periodId: period.id,
          ...computed,
          isFinalized: period.isLocked,
        };
      }

      return {
        period,
        records: records.map((r) => mapRecordWithEventsDto(r)),
        summary: summaryDto,
        adjustments: adjustments.map((a) => ({
          id: a.id,
          employeeId: a.employeeId,
          workDate: a.workDate.toISOString().split("T")[0],
          originalCheckIn: a.originalCheckIn ? a.originalCheckIn.toISOString() : null,
          originalCheckOut: a.originalCheckOut ? a.originalCheckOut.toISOString() : null,
          adjustedCheckIn: a.adjustedCheckIn ? a.adjustedCheckIn.toISOString() : null,
          adjustedCheckOut: a.adjustedCheckOut ? a.adjustedCheckOut.toISOString() : null,
          reason: a.reason,
          status: a.status as any,
          workflowInstanceId: a.workflowInstanceId,
          createdAt: a.createdAt.toISOString(),
        })),
      };
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Lấy bảng công tổng hợp toàn đơn vị (Dành cho Quản lý đơn vị & Phòng TCHC) — không ghi DB trên GET
   */
  public static async getUnitAttendance(
    unitId: string | undefined,
    month: number,
    year: number,
    currentUser: AuthUser
  ): Promise<{
    period: AttendancePeriodDto;
    items: MonthlyTimesheetSummaryDto[];
    records: AttendanceRecordDto[];
  }> {
    const periodWithFlag = await this.getPeriodReadOnly(month, year);
    const { existsInDb, ...period } = periodWithFlag;

    // Kiểm tra quyền hạn phạm vi (Scope)
    const isGlobalHR = currentUser.roles.some((r) =>
      ["ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r)
    );

    let targetUnitIds: string[] = [];

    if (!isGlobalHR) {
      if (!currentUser.unitsManaged || currentUser.unitsManaged.length === 0) {
        throw new AppError(403, "FORBIDDEN", "Bạn không có quyền quản lý đơn vị để xem bảng công.");
      }

      if (unitId) {
        if (!currentUser.unitsManaged.includes(unitId)) {
          let isDescendant = false;
          for (const managedId of currentUser.unitsManaged) {
            const descendants = await UnitService.getDescendantUnitIds(managedId);
            if (descendants.includes(unitId)) {
              isDescendant = true;
              break;
            }
          }
          if (!isDescendant) {
            throw new AppError(403, "FORBIDDEN", "Bạn không có quyền truy cập bảng công đơn vị này.");
          }
        }
        targetUnitIds = await this.expandUnitScope(unitId);
      } else {
        const allUnits = new Set<string>();
        for (const managedId of currentUser.unitsManaged) {
          allUnits.add(managedId);
          const descendants = await UnitService.getDescendantUnitIds(managedId);
          descendants.forEach((d) => allUnits.add(d));
        }
        targetUnitIds = Array.from(allUnits);
      }
    } else if (unitId) {
      // Global HR / Rector: parent unitId includes every descendant, same expansion as unit heads.
      targetUnitIds = await this.expandUnitScope(unitId);
    }

    try {
      const whereEmployee: any = {
        employmentStatus: { in: ["ACTIVE", "PROBATION", "ON_LEAVE"] },
      };

      if (targetUnitIds.length > 0) {
        whereEmployee.assignments = {
          some: {
            unitId: { in: targetUnitIds },
            assignmentType: "PRIMARY",
            status: "ACTIVE",
          },
        };
      }

      const employees = await prisma.employee.findMany({
        where: whereEmployee,
        select: {
          id: true,
          employeeCode: true,
          fullName: true,
          assignments: {
            where: { assignmentType: "PRIMARY", status: "ACTIVE" },
            include: { unit: { select: { name: true } } },
            take: 1,
          },
        },
        orderBy: { fullName: "asc" },
      });

      const empIds = employees.map((e) => e.id);
      const summaries =
        existsInDb && empIds.length > 0
          ? await prisma.monthlyTimesheetSummary.findMany({
              where: {
                periodId: period.id,
                employeeId: { in: empIds },
              },
            })
          : [];

      const summaryMap = new Map(summaries.map((s) => [s.employeeId, s]));
      const missingEmpIds = empIds.filter((id) => !summaryMap.has(id));

      const { startDate, endDate, endDateOnly } = this.getMonthBoundaries(month, year);

      // Tải danh sách bản ghi ngày để phục vụ bảng đối soát nguồn/cơ sở (KHÔNG chứa tọa độ/IP thô)
      const [unitRecords, missingLeaves, missingTrips] =
        empIds.length > 0
          ? await Promise.all([
              prisma.attendanceRecord.findMany({
                where: {
                  employeeId: { in: empIds },
                  workDate: { gte: startDate, lte: endDate },
                },
                include: {
                  punchEvents: {
                    select: {
                      id: true,
                      action: true,
                      siteId: true,
                      site: { select: { id: true, name: true } },
                      evidence: { select: { id: true, purgedAt: true, photoSizeBytes: true } },
                    },
                  },
                },
                orderBy: [{ workDate: "desc" }, { createdAt: "desc" }],
              }),
              missingEmpIds.length > 0
                ? prisma.leaveRequest.findMany({
                    where: {
                      employeeId: { in: missingEmpIds },
                      status: "APPROVED",
                      startDate: { lte: endDateOnly },
                      endDate: { gte: startDate },
                    },
                  })
                : Promise.resolve([]),
              missingEmpIds.length > 0
                ? prisma.businessTripRequest.findMany({
                    where: {
                      employeeId: { in: missingEmpIds },
                      status: "APPROVED",
                      startDate: { lte: endDateOnly },
                      endDate: { gte: startDate },
                    },
                  })
                : Promise.resolve([]),
            ])
          : [[], [], []];

      const empMetaMap = new Map(
        employees.map((e) => [
          e.id,
          {
            employeeCode: e.employeeCode,
            fullName: e.fullName,
            unitName: e.assignments[0]?.unit?.name || "DAU",
          },
        ])
      );

      const items: MonthlyTimesheetSummaryDto[] = [];
      for (const emp of employees) {
        const s = summaryMap.get(emp.id);
        const primaryAssignment = emp.assignments[0];

        if (s) {
          items.push({
            id: s.id,
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            fullName: emp.fullName,
            unitName: primaryAssignment?.unit?.name || "DAU",
            periodId: period.id,
            standardDays: Number(s.standardDays),
            actualWorkingDays: Number(s.actualWorkingDays),
            paidLeaveDays: Number(s.paidLeaveDays),
            unpaidLeaveDays: Number(s.unpaidLeaveDays),
            businessTripDays: Number(s.businessTripDays),
            lateCount: s.lateCount,
            earlyLeaveCount: s.earlyLeaveCount,
            totalPayableDays: Number(s.totalPayableDays),
            isFinalized: s.isFinalized,
            createdAt: s.createdAt.toISOString(),
          });
        } else {
          const computed = this.computeMonthlySummaryValues(
            month,
            year,
            period.standardWorkingDays,
            unitRecords.filter((r) => r.employeeId === emp.id),
            missingLeaves.filter((l) => l.employeeId === emp.id),
            missingTrips.filter((t) => t.employeeId === emp.id)
          );
          items.push({
            id: `00000000-0000-0000-0000-000000000000`,
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            fullName: emp.fullName,
            unitName: primaryAssignment?.unit?.name || "DAU",
            periodId: period.id,
            ...computed,
            isFinalized: period.isLocked,
          });
        }
      }

      const records = unitRecords.map((r) => mapRecordWithEventsDto(r, empMetaMap.get(r.employeeId)));

      return { period, items, records };
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Tạo đơn giải trình / điều chỉnh giờ công (Lớp 2)
   */
  public static async createAdjustmentRequest(
    input: CreateAttendanceAdjustmentInput,
    currentUser: AuthUser
  ): Promise<AttendanceAdjustmentDto> {
    const employeeId = currentUser.employeeId;
    if (!employeeId) {
      throw new AppError(400, "BAD_REQUEST", "Tài khoản chưa được gán hồ sơ nhân sự.");
    }

    const { month, year, workDateUtc: workDateObj } = this.parseWorkDateStr(input.workDate);

    try {
      return await prisma.$transaction(async (tx) => {
        // 1. Khóa Level 1 (Period FOR SHARE) & Level 2 (Employee-Day advisory lock)
        const period = await this.getOrCreatePeriod(month, year, tx, "SHARE");
        if (period.isLocked) {
          throw new AppError(
            409,
            "PERIOD_LOCKED",
            `Kỳ công tháng ${month}/${year} đã được Phòng TCHC chốt và khóa. Không thể nộp đơn điều chỉnh.`
          );
        }
        await this.acquireEmployeeDayLock(employeeId, input.workDate, tx);

        // 2. Kiểm tra trùng lặp đơn đang chờ duyệt cho ngày này
        const existingPending = await tx.attendanceAdjustmentRequest.findFirst({
          where: {
            employeeId,
            workDate: workDateObj,
            status: "PENDING",
          },
        });

        if (existingPending) {
          throw new AppError(
            409,
            "RESOURCE_CONFLICT",
            `Bạn đã có đơn giải trình công cho ngày ${input.workDate} đang chờ duyệt.`
          );
        }

        // 3. Tìm bản ghi quẹt thẻ hiện có của ngày này
        const currentRecord = await tx.attendanceRecord.findUnique({
          where: {
            employeeId_workDate: {
              employeeId,
              workDate: workDateObj,
            },
          },
        });

        // 4. Tạo đơn giải trình
        const adj = await tx.attendanceAdjustmentRequest.create({
          data: {
            employeeId,
            workDate: workDateObj,
            originalCheckIn: currentRecord?.checkInTime || null,
            originalCheckOut: currentRecord?.checkOutTime || null,
            adjustedCheckIn: input.adjustedCheckIn ? new Date(input.adjustedCheckIn) : null,
            adjustedCheckOut: input.adjustedCheckOut ? new Date(input.adjustedCheckOut) : null,
            reason: input.reason,
            status: "PENDING",
          },
          include: {
            employee: { select: { fullName: true, employeeCode: true } },
          },
        });

        // Nếu đã có bản ghi quẹt thẻ thì liên kết đơn giải trình
        if (currentRecord) {
          await tx.attendanceRecord.update({
            where: { id: currentRecord.id },
            data: { adjustmentRequestId: adj.id },
          });
        }

        // 5. Khởi động quy trình phê duyệt đa cấp trong cùng transaction
        const wfInstanceId = await WorkflowService.startAdjustmentWorkflow(employeeId, adj.id, tx);

        return {
          id: adj.id,
          employeeId: adj.employeeId,
          employeeName: adj.employee.fullName,
          employeeCode: adj.employee.employeeCode,
          workDate: adj.workDate.toISOString().split("T")[0],
          originalCheckIn: adj.originalCheckIn ? adj.originalCheckIn.toISOString() : null,
          originalCheckOut: adj.originalCheckOut ? adj.originalCheckOut.toISOString() : null,
          adjustedCheckIn: adj.adjustedCheckIn ? adj.adjustedCheckIn.toISOString() : null,
          adjustedCheckOut: adj.adjustedCheckOut ? adj.adjustedCheckOut.toISOString() : null,
          reason: adj.reason,
          status: adj.status as any,
          workflowInstanceId: wfInstanceId,
          createdAt: adj.createdAt.toISOString(),
        };
      });
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Import dữ liệu quẹt thẻ thô hàng loạt từ máy chấm công vân tay / khuôn mặt (Lớp 1)
   */
  public static async importAttendanceData(
    input: ImportAttendanceBatchInput,
    currentUser: AuthUser,
    auditMeta?: AttendanceAuditMeta
  ): Promise<{ importedCount: number; batchId: string }> {
    const isHR = currentUser.roles.some((r) =>
      ["ROLE_HR_OFFICER"].includes(r)
    );

    if (!isHR) {
      throw new AppError(403, "FORBIDDEN", "Chỉ chuyên viên Phòng TCHC mới có quyền import dữ liệu chấm công.");
    }

    // Xác thực toàn bộ workDate thuộc đúng kỳ công (input.month, input.year)
    const parsedRecords = input.records.map((item) => {
      const parsed = this.parseWorkDateStr(item.workDate);
      if (parsed.month !== input.month || parsed.year !== input.year) {
        throw new AppError(
          422,
          "VALIDATION_FAILED",
          `Ngày công ${item.workDate} không thuộc kỳ công ${input.month}/${input.year}.`
        );
      }
      return { item, workDate: parsed.workDateUtc };
    });

    const batchId = input.batchId || `BATCH_${Date.now()}`;

    try {
      const imported = await withConcurrencyRetry(() =>
        prisma.$transaction(async (tx) => {
          // Level 1 lock: Period FOR SHARE
          const period = await this.getOrCreatePeriod(input.month, input.year, tx, "SHARE");
          if (period.isLocked) {
            throw new AppError(
              409,
              "PERIOD_LOCKED",
              `Kỳ công tháng ${input.month}/${input.year} đã bị khóa, không thể import dữ liệu.`
            );
          }

          const employeeCodes = [...new Set(input.records.map((r) => r.employeeCode))];
          const employees = await tx.employee.findMany({
            where: { employeeCode: { in: employeeCodes } },
            select: { id: true, employeeCode: true },
          });

          const empMap = new Map(employees.map((e) => [e.employeeCode, e.id]));

          // Level 2 locks: acquire all (employeeId, workDate) locks in canonical sorted order
          const lockPairs: Array<{ employeeId: string; workDate: Date }> = [];
          for (const { item, workDate } of parsedRecords) {
            const empId = empMap.get(item.employeeCode);
            if (empId) lockPairs.push({ employeeId: empId, workDate });
          }
          await this.acquireEmployeeDayLocks(lockPairs, tx);

          const affectedEmployeeIds = new Set<string>();
          let importedCount = 0;

          for (const { item, workDate } of parsedRecords) {
            const empId = empMap.get(item.employeeCode);
            if (!empId) continue;

            const checkIn = item.checkInTime ? new Date(item.checkInTime) : null;
            const checkOut = item.checkOutTime ? new Date(item.checkOutTime) : null;

            const approvedLeave = await tx.leaveRequest.findFirst({
              where: {
                employeeId: empId,
                status: "APPROVED",
                startDate: { lte: workDate },
                endDate: { gte: workDate },
              },
            });

            const approvedTrip = await tx.businessTripRequest.findFirst({
              where: {
                employeeId: empId,
                status: "APPROVED",
                startDate: { lte: workDate },
                endDate: { gte: workDate },
              },
            });

            let status: AttendanceStatus;
            let hours: number;
            let deviceSource = item.deviceSource || "BIOMETRIC_GATE";

            if (approvedLeave) {
              if (approvedLeave.leaveType === "UNPAID") {
                status = "ABSENT" as AttendanceStatus;
                hours = 0;
                deviceSource = item.deviceSource || "UNPAID_LEAVE";
              } else {
                const classified = this.classifyAttendanceStatus(checkIn, checkOut, true, false);
                status = classified.status;
                hours = classified.hours;
              }
            } else {
              const classified = this.classifyAttendanceStatus(
                checkIn,
                checkOut,
                false,
                Boolean(approvedTrip)
              );
              status = classified.status;
              hours = classified.hours;
            }

            await tx.attendanceRecord.upsert({
              where: {
                employeeId_workDate: {
                  employeeId: empId,
                  workDate,
                },
              },
              update: {
                checkInTime: checkIn,
                checkOutTime: checkOut,
                rawWorkingHours: new Prisma.Decimal(hours),
                status,
                deviceSource,
                importBatchId: batchId,
                periodId: period.id,
              },
              create: {
                employeeId: empId,
                periodId: period.id,
                workDate,
                checkInTime: checkIn,
                checkOutTime: checkOut,
                rawWorkingHours: new Prisma.Decimal(hours),
                status,
                deviceSource,
                importBatchId: batchId,
              },
            });

            affectedEmployeeIds.add(empId);
            importedCount++;
          }

          const sortedEmployeeIds = Array.from(affectedEmployeeIds).sort((a, b) => a.localeCompare(b));
          for (const empId of sortedEmployeeIds) {
            await this.recalculateMonthlySummary(empId, period.id, input.month, input.year, tx);
          }

          await tx.auditEvent.create({
            data: {
              userId: currentUser.id,
              action: "ATTENDANCE_BATCH_IMPORTED",
              entityName: "AttendancePeriod",
              entityId: period.id,
              ipAddress: auditMeta?.ipAddress ?? null,
              userAgent: auditMeta?.userAgent ?? null,
              diffData: {
                batchId,
                month: input.month,
                year: input.year,
                importedCount,
                affectedEmployeeCount: sortedEmployeeIds.length,
              },
            },
          });

          return { importedCount, batchId };
        })
      );
      this.schedulePayrollDraftInvalidation(input.month, input.year);
      return imported;
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Khóa / Mở khóa kỳ công tháng và chuyển dữ liệu sang trạng thái bất biến (Lớp 3)
   */
  public static async lockPeriod(
    input: LockPeriodInput,
    currentUser: AuthUser,
    auditMeta?: AttendanceAuditMeta
  ): Promise<AttendancePeriodDto> {
    const isHR = currentUser.roles.some((r) =>
      ["ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r)
    );

    if (!isHR) {
      throw new AppError(403, "FORBIDDEN", "Chỉ Lãnh đạo hoặc Phòng TCHC mới có thẩm quyền khóa kỳ công.");
    }

    try {
      const locked = await withConcurrencyRetry(() =>
        prisma.$transaction(async (tx) => {
          // Level 1 exclusive lock: waits for all in-flight punch/import/adjustment transactions to finish
          const period = await this.getOrCreatePeriod(input.month, input.year, tx, "UPDATE");

          if (input.isLocked && !period.isLocked) {
            // Đảm bảo tổng hợp công cho nhân sự hoạt động được đồng bộ trước khi khóa kỳ
            const activeEmployees = await tx.employee.findMany({
              where: { employmentStatus: { in: ["ACTIVE", "PROBATION", "ON_LEAVE"] } },
              select: { id: true },
              orderBy: { id: "asc" },
            });
            for (const emp of activeEmployees) {
              await this.recalculateMonthlySummary(emp.id, period.id, input.month, input.year, tx);
            }
          }

          const updated = await tx.attendancePeriod.update({
            where: { year_month: { year: input.year, month: input.month } },
            data: {
              isLocked: input.isLocked,
              lockedAt: input.isLocked ? new Date() : null,
              lockedById: input.isLocked ? currentUser.id : null,
              note: input.note || null,
            },
          });

          await tx.monthlyTimesheetSummary.updateMany({
            where: { periodId: updated.id },
            data: { isFinalized: input.isLocked },
          });

          await tx.auditEvent.create({
            data: {
              userId: currentUser.id,
              action: input.isLocked ? "ATTENDANCE_PERIOD_LOCKED" : "ATTENDANCE_PERIOD_UNLOCKED",
              entityName: "AttendancePeriod",
              entityId: updated.id,
              ipAddress: auditMeta?.ipAddress ?? null,
              userAgent: auditMeta?.userAgent ?? null,
              diffData: {
                month: input.month,
                year: input.year,
                previousLocked: period.isLocked,
                isLocked: input.isLocked,
                note: input.note || null,
              },
            },
          });

          return this.mapPeriodDto(updated);
        })
      );
      this.schedulePayrollDraftInvalidation(input.month, input.year);
      return locked;
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Tính toán và đồng bộ Bảng công tổng hợp chốt tháng (Lớp 3 - Monthly Timesheet Summary)
   */
  public static async recalculateMonthlySummary(
    employeeId: string,
    periodId: string,
    month: number,
    year: number,
    db: AttendanceDbClient = prisma
  ): Promise<any> {
    const [period, existingSummary] = await Promise.all([
      db.attendancePeriod.findUnique({ where: { id: periodId } }),
      db.monthlyTimesheetSummary.findUnique({
        where: {
          employeeId_periodId: {
            employeeId,
            periodId,
          },
        },
      }),
    ]);

    // Đóng băng dữ liệu khi kỳ công đã khóa hoặc bảng công đã chốt (isFinalized)
    if (period?.isLocked || existingSummary?.isFinalized) {
      return existingSummary;
    }

    const { startDate, endDate, endDateOnly } = this.getMonthBoundaries(month, year);

    const [records, approvedLeaves, approvedTrips] = await Promise.all([
      db.attendanceRecord.findMany({
        where: {
          employeeId,
          workDate: { gte: startDate, lte: endDate },
        },
      }),
      db.leaveRequest.findMany({
        where: {
          employeeId,
          status: "APPROVED",
          startDate: { lte: endDateOnly },
          endDate: { gte: startDate },
        },
      }),
      db.businessTripRequest.findMany({
        where: {
          employeeId,
          status: "APPROVED",
          startDate: { lte: endDateOnly },
          endDate: { gte: startDate },
        },
      }),
    ]);

    const standardDays = period ? Number(period.standardWorkingDays) : 22;
    const computed = this.computeMonthlySummaryValues(
      month,
      year,
      standardDays,
      records,
      approvedLeaves,
      approvedTrips
    );

    return await db.monthlyTimesheetSummary.upsert({
      where: {
        employeeId_periodId: {
          employeeId,
          periodId,
        },
      },
      update: {
        standardDays: new Prisma.Decimal(computed.standardDays),
        actualWorkingDays: new Prisma.Decimal(computed.actualWorkingDays),
        paidLeaveDays: new Prisma.Decimal(computed.paidLeaveDays),
        unpaidLeaveDays: new Prisma.Decimal(computed.unpaidLeaveDays),
        businessTripDays: new Prisma.Decimal(computed.businessTripDays),
        lateCount: computed.lateCount,
        earlyLeaveCount: computed.earlyLeaveCount,
        totalPayableDays: new Prisma.Decimal(computed.totalPayableDays),
      },
      create: {
        employeeId,
        periodId,
        standardDays: new Prisma.Decimal(computed.standardDays),
        actualWorkingDays: new Prisma.Decimal(computed.actualWorkingDays),
        paidLeaveDays: new Prisma.Decimal(computed.paidLeaveDays),
        unpaidLeaveDays: new Prisma.Decimal(computed.unpaidLeaveDays),
        businessTripDays: new Prisma.Decimal(computed.businessTripDays),
        lateCount: computed.lateCount,
        earlyLeaveCount: computed.earlyLeaveCount,
        totalPayableDays: new Prisma.Decimal(computed.totalPayableDays),
        isFinalized: false,
      },
    });
  }

  /**
   * Đồng bộ MonthlyTimesheetSummary và invalidate DRAFT/CALCULATED Payroll cho tất cả kỳ công bị ảnh hưởng bởi [startDate, endDate].
   * Kỳ công nào chưa tồn tại trong DB thì bỏ qua (không tự khởi tạo). Kỳ bị khóa sẽ ném 409 nếu `rejectIfLocked = true`.
   */
  public static async syncPeriodsForDateRange(
    employeeId: string,
    startDate: Date,
    endDate: Date,
    tx: AttendanceDbClient,
    options?: { rejectIfLocked?: boolean }
  ): Promise<void> {
    // Enumerate all distinct (year, month) pairs spanned by [startDate, endDate] using VN date parts,
    // sorted chronologically (year ASC, month ASC) to keep lock ordering deterministic.
    const { year: startYear, month: startMonth } = this.getVnDateParts(startDate);
    const { year: endYear, month: endMonth } = this.getVnDateParts(endDate);

    const pairs: Array<{ year: number; month: number }> = [];
    let y = startYear;
    let m = startMonth;
    while (y < endYear || (y === endYear && m <= endMonth)) {
      pairs.push({ year: y, month: m });
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }

    for (const { year, month } of pairs) {
      const period = await tx.attendancePeriod.findUnique({
        where: { year_month: { year, month } },
      });

      if (options?.rejectIfLocked && period?.isLocked) {
        throw new AppError(
          409,
          "PERIOD_LOCKED",
          `Kỳ công tháng ${month}/${year} đã bị khóa, không thể thay đổi đơn ảnh hưởng đến kỳ công này.`
        );
      }

      if (period && !period.isLocked) {
        await this.recalculateMonthlySummary(employeeId, period.id, month, year, tx);
        // Invalidate DRAFT/CALCULATED payroll snapshot; cast to any because payrollPeriod
        // may not be in generated types when schema is ahead of client generation.
        await (tx as any).payrollPeriod?.updateMany?.({
          where: { month, year, status: { in: ["DRAFT", "CALCULATED"] } },
          data: { snapshot: Prisma.DbNull, revision: { increment: 1 } },
        });
      }
    }
  }

  /**
   * GET /attendance/punch-status — Chỉ đọc, TUYỆT ĐỐI không tạo AttendancePeriod hoặc AttendanceRecord.
   */
  public static async getPunchStatus(
    currentUser: AuthUser,
    serverNow: Date = new Date()
  ): Promise<AttendancePunchStatusDto> {
    const { year, month, dateStr: workDateStr, workDateUtc } = this.getVnDateParts(serverNow);
    const punchEnabled = isAttendancePunchEnabled();

    const employeeId = currentUser.employeeId;
    if (!employeeId) {
      return {
        serverTime: serverNow.toISOString(),
        timezone: "Asia/Ho_Chi_Minh",
        workDate: workDateStr,
        employee: null,
        recordId: null,
        checkInTime: null,
        checkOutTime: null,
        status: null,
        source: null,
        checkInSiteName: null,
        checkOutSiteName: null,
        periodLocked: false,
        punchEnabled,
        availability: {
          canCheckIn: false,
          canCheckOut: false,
          nextAction: null,
        },
        reasonCode: "EMPLOYEE_PROFILE_MISSING",
        reasonMessage: "Tài khoản chưa được liên kết với hồ sơ nhân sự nên không thể chấm công.",
      };
    }

    try {
      const [employee, periodWithFlag, todayRecord, approvedLeave, approvedTrip, hasActivePolicy] =
        await Promise.all([
          prisma.employee.findUnique({
            where: { id: employeeId },
            select: { id: true, employeeCode: true, fullName: true },
          }),
          this.getPeriodReadOnly(month, year),
          prisma.attendanceRecord.findUnique({
            where: {
              employeeId_workDate: {
                employeeId,
                workDate: workDateUtc,
              },
            },
            include: {
              punchEvents: {
                select: {
                  action: true,
                  site: { select: { name: true } },
                },
              },
            },
          }),
          prisma.leaveRequest.findFirst({
            where: {
              employeeId,
              status: "APPROVED",
              startDate: { lte: workDateUtc },
              endDate: { gte: workDateUtc },
            },
            select: { id: true },
          }),
          prisma.businessTripRequest.findFirst({
            where: {
              employeeId,
              status: "APPROVED",
              startDate: { lte: workDateUtc },
              endDate: { gte: workDateUtc },
            },
            select: { id: true },
          }),
          AttendancePolicyService.hasAvailableActivePolicy(prisma, serverNow),
        ]);

      const inEvent = todayRecord?.punchEvents.find((e) => e.action === "IN");
      const outEvent = todayRecord?.punchEvents.find((e) => e.action === "OUT");
      const checkInTime = todayRecord?.checkInTime ? todayRecord.checkInTime.toISOString() : null;
      const checkOutTime = todayRecord?.checkOutTime ? todayRecord.checkOutTime.toISOString() : null;
      const hasPunchPermission = currentUser.permissions.includes("attendance:punch_own");

      let canCheckIn = false;
      let canCheckOut = false;
      let nextAction: "IN" | "OUT" | null = null;
      let reasonCode: AttendancePunchStatusDto["reasonCode"] = "READY_CHECK_IN";
      let reasonMessage: string | null = null;

      if (!hasPunchPermission) {
        reasonCode = "NO_PERMISSION";
        reasonMessage = "Tài khoản chưa được cấp quyền chấm công cá nhân (attendance:punch_own).";
      } else if (!punchEnabled) {
        reasonCode = "FEATURE_DISABLED";
        reasonMessage = "Chức năng chấm công tự động đang tạm ngưng. Vui lòng gửi đơn giải trình công.";
      } else if (periodWithFlag.isLocked) {
        reasonCode = "PERIOD_LOCKED";
        reasonMessage = `Kỳ công tháng ${month}/${year} đã khóa, không thể chấm công mới.`;
      } else if (todayRecord?.status === "HOLIDAY" || this.isFixedVnHoliday(workDateUtc)) {
        reasonCode = "HOLIDAY";
        reasonMessage = "Hôm nay là ngày nghỉ lễ theo quy định.";
      } else if (todayRecord?.status === "ON_LEAVE" || approvedLeave) {
        reasonCode = "ON_LEAVE";
        reasonMessage = "Bạn đang có đơn nghỉ phép đã duyệt trong ngày hôm nay.";
      } else if (todayRecord?.status === "BUSINESS_TRIP" || approvedTrip) {
        reasonCode = "BUSINESS_TRIP";
        reasonMessage = "Bạn đang có lịch công tác đã duyệt trong ngày hôm nay.";
      } else if (checkInTime && checkOutTime) {
        reasonCode = "COMPLETED_TODAY";
        reasonMessage = "Bạn đã hoàn thành chấm Vào ca và Tan ca trong ngày hôm nay.";
      } else if (!hasActivePolicy) {
        reasonCode = "ATTENDANCE_POLICY_UNAVAILABLE";
        reasonMessage =
          "Chính sách cơ sở/IP chấm công chưa được cấu hình sẵn sàng. Vui lòng liên hệ Phòng TCHC hoặc gửi đơn giải trình.";
      } else if (checkInTime && !checkOutTime) {
        canCheckOut = true;
        nextAction = "OUT";
        reasonCode = "READY_CHECK_OUT";
        reasonMessage = "Đang trong ca làm việc. Bạn có thể chấm Tan ca khi kết thúc.";
      } else {
        canCheckIn = true;
        nextAction = "IN";
        reasonCode = "READY_CHECK_IN";
        reasonMessage = "Sẵn sàng chấm Vào ca khi kết nối Wi-Fi trường và bật định vị.";
      }

      return {
        serverTime: serverNow.toISOString(),
        timezone: "Asia/Ho_Chi_Minh",
        workDate: workDateStr,
        employee: employee
          ? {
              id: employee.id,
              employeeCode: employee.employeeCode,
              fullName: employee.fullName,
            }
          : null,
        recordId: todayRecord?.id ?? null,
        checkInTime,
        checkOutTime,
        status: (todayRecord?.status as any) ?? null,
        source: todayRecord?.deviceSource ?? null,
        checkInSiteName: inEvent?.site?.name ?? null,
        checkOutSiteName: outEvent?.site?.name ?? null,
        periodLocked: periodWithFlag.isLocked,
        punchEnabled,
        availability: {
          canCheckIn,
          canCheckOut,
          nextAction,
        },
        reasonCode,
        reasonMessage,
      };
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * POST /attendance/punch — Chấm công cá nhân bằng IP công cộng trường + vị trí GPS.
   * - Danh tính chỉ lấy từ `currentUser.employeeId`; giờ chấm lấy từ server (Asia/Ho_Chi_Minh).
   * - Tra cứu idempotency TRƯỚC kiểm tra chính sách/IP/khóa kỳ để replay được cả sau khi ngữ cảnh thay đổi.
   * - Khóa chuẩn Level 1 (Period FOR SHARE) -> Level 2 (advisory lock employeeId + workDate).
   * - Re-check idempotency, period lock và active policy version bên trong transaction.
   * - Ghi nguyên tử AttendanceRecord + AttendancePunchEvent + AttendancePunchEvidence + AttendancePunchRequest + MonthlyTimesheetSummary.
   */
  public static async punch(
    input: AttendancePunchRequestInput,
    currentUser: AuthUser,
    reqIp: Request | RequestIpInput,
    serverNowOverride?: Date
  ): Promise<AttendancePunchResponseDto> {
    const employeeId = currentUser.employeeId;
    if (!employeeId) {
      throw new AppError(
        403,
        "EMPLOYEE_PROFILE_REQUIRED",
        "Tài khoản chưa được liên kết với hồ sơ nhân sự nên không thể chấm công."
      );
    }

    const canonicalPayloadHash = computeCanonicalPunchPayloadHash(input);

    // Validate & decode photo early so invalid images fail fast without touching DB
    const parsedPhoto = this.parsePunchPhotoDataUrl(input.photoDataUrl);

    try {
      // 1. Pre-policy idempotency lookup (replays even if IP, day, policy, feature flag, or period lock changed)
      const preExistingRequest = await prisma.attendancePunchRequest.findUnique({
        where: {
          employeeId_idempotencyKey: {
            employeeId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });

      if (preExistingRequest) {
        if (preExistingRequest.canonicalPayloadHash !== canonicalPayloadHash) {
          throw new AppError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Khóa chống trùng (idempotencyKey) đã được sử dụng với dữ liệu chấm công khác."
          );
        }
        const saved = preExistingRequest.responseJson as unknown as AttendancePunchResponseDto;
        return {
          ...saved,
          receiptId: preExistingRequest.id,
          replayed: true,
        };
      }

      // 2. Feature flag check (never affects retired legacy endpoints)
      if (!isAttendancePunchEnabled()) {
        throw new AppError(
          503,
          "ATTENDANCE_POLICY_UNAVAILABLE",
          "Chức năng chấm công tự động đang tạm ngưng. Vui lòng sử dụng đơn giải trình công."
        );
      }

      // 3. Authoritative client IP extraction from trusted proxy chain
      const ipResult = extractTrustedClientIp(reqIp);
      if (!ipResult.ok) {
        throw new AppError(
          ipResult.errorCode === "ATTENDANCE_POLICY_UNAVAILABLE" ? 503 : 403,
          ipResult.errorCode,
          ipResult.message
        );
      }

      // 4. Pre-transaction policy evaluation (strictly server clock)
      const serverNow = serverNowOverride ?? new Date();
      const activeSites = await AttendancePolicyService.getActivePolicySitesForEvaluation(
        prisma,
        serverNow
      );
      const initialEval = evaluatePunchAgainstSites({
        clientIp: ipResult.ip,
        location: input.location,
        sites: activeSites,
        serverNow,
      });

      if (!initialEval.allowed) {
        throw new AppError(initialEval.httpStatus, initialEval.errorCode, initialEval.message);
      }

      const { year, month, dateStr: workDateStr, workDateUtc: workDate } =
        this.getVnDateParts(serverNow);

      // 5. Atomic transaction with canonical locking & bounded concurrency retry
      const punchResult = await withConcurrencyRetry(
        () =>
          prisma.$transaction(async (tx) => {
            // Level 1 lock: Period FOR SHARE
            const period = await this.getOrCreatePeriod(month, year, tx, "SHARE");
            // Level 2 lock: Employee-Day advisory lock (protects fresh-day first record creation)
            await this.acquireEmployeeDayLock(employeeId, workDateStr, tx);

            // Re-check idempotency INSIDE lock BEFORE period lock check
            const txExistingRequest = await tx.attendancePunchRequest.findUnique({
              where: {
                employeeId_idempotencyKey: {
                  employeeId,
                  idempotencyKey: input.idempotencyKey,
                },
              },
            });
            if (txExistingRequest) {
              if (txExistingRequest.canonicalPayloadHash !== canonicalPayloadHash) {
                throw new AppError(
                  409,
                  "IDEMPOTENCY_CONFLICT",
                  "Khóa chống trùng (idempotencyKey) đã được sử dụng với dữ liệu chấm công khác."
                );
              }
              const saved = txExistingRequest.responseJson as unknown as AttendancePunchResponseDto;
              return {
                ...saved,
                receiptId: txExistingRequest.id,
                replayed: true,
              };
            }

            // Re-check period lock INSIDE lock
            if (period.isLocked) {
              throw new AppError(
                409,
                "PERIOD_LOCKED",
                `Kỳ công tháng ${month}/${year} đã khóa, không thể chấm công mới.`
              );
            }

            // Re-check active policy version INSIDE transaction
            const txActiveSites = await AttendancePolicyService.getActivePolicySitesForEvaluation(
              tx,
              serverNow
            );
            const stillActiveSameVersion = txActiveSites.some(
              (s) =>
                s.siteId === initialEval.siteId &&
                s.policyVersionId === initialEval.policyVersionId
            );
            const effectiveEval = stillActiveSameVersion
              ? initialEval
              : evaluatePunchAgainstSites({
                  clientIp: ipResult.ip,
                  location: input.location,
                  sites: txActiveSites,
                  serverNow,
                });

            if (!effectiveEval.allowed) {
              throw new AppError(
                effectiveEval.httpStatus,
                effectiveEval.errorCode,
                effectiveEval.message
              );
            }

            const existing = await tx.attendanceRecord.findUnique({
              where: {
                employeeId_workDate: {
                  employeeId,
                  workDate,
                },
              },
              include: {
                punchEvents: {
                  include: {
                    site: { select: { id: true, name: true } },
                    policyVersion: { select: { version: true } },
                  },
                },
              },
            });

            // Kiểm tra nghỉ phép / công tác đã duyệt cho ngày công này (tránh ghi PRESENT/LATE đè lên ngày phép/công tác gây cộng trùng ngày công)
            const [approvedLeave, approvedTrip] = await Promise.all([
              tx.leaveRequest.findFirst({
                where: {
                  employeeId,
                  status: "APPROVED",
                  startDate: { lte: workDate },
                  endDate: { gte: workDate },
                },
                select: { id: true, leaveType: true },
              }),
              tx.businessTripRequest.findFirst({
                where: {
                  employeeId,
                  status: "APPROVED",
                  startDate: { lte: workDate },
                  endDate: { gte: workDate },
                },
                select: { id: true },
              }),
            ]);

            // Leave / trip / holiday reject with the same 409 whether or not a row already exists.
            // Do not return ALREADY_RECORDED — that looked like a successful punch.
            if (existing !== null && isProtectedPunchStatus(existing.status)) {
              throw new AppError(
                409,
                "RESOURCE_CONFLICT",
                "Ngày làm việc này đã được ghi nhận là nghỉ phép/công tác/ngày lễ, không thể chấm công."
              );
            }

            if (approvedLeave) {
              throw new AppError(
                409,
                "RESOURCE_CONFLICT",
                "Bạn đang có đơn nghỉ phép đã được phê duyệt trong ngày hôm nay nên không thể chấm công mới."
              );
            }
            if (approvedTrip) {
              throw new AppError(
                409,
                "RESOURCE_CONFLICT",
                "Bạn đang có lịch công tác đã được phê duyệt trong ngày hôm nay nên không thể chấm công mới."
              );
            }
            if (this.isFixedVnHoliday(workDate)) {
              throw new AppError(
                409,
                "RESOURCE_CONFLICT",
                "Hôm nay là ngày nghỉ lễ theo quy định, không thể chấm công."
              );
            }

            const receiptId = randomUUID();

            // --- ACTION: IN ---
            if (input.action === "IN") {
              if (existing && isProtectedPunchStatus(existing.status)) {
                throw new AppError(
                  409,
                  "RESOURCE_CONFLICT",
                  "Ngày làm việc này đã được ghi nhận là nghỉ phép/công tác/ngày lễ, không thể chấm công."
                );
              }

              if (existing && existing.checkInTime) {
                const existingInEvent = existing.punchEvents.find((e) => e.action === "IN") ?? null;
                const source = existing.deviceSource || "LEGACY";
                const responsePayload: AttendancePunchResponseDto = {
                  receiptId,
                  eventId: existingInEvent?.id ?? null,
                  recordId: existing.id,
                  action: "IN",
                  occurredAt: (existing.checkInTime ?? existing.createdAt).toISOString(),
                  workDate: workDateStr,
                  siteId: existingInEvent?.siteId ?? null,
                  siteName: existingInEvent?.site?.name ?? null,
                  policyVersion: existingInEvent?.policyVersion?.version ?? null,
                  checkInTime: existing.checkInTime ? existing.checkInTime.toISOString() : null,
                  checkOutTime: existing.checkOutTime ? existing.checkOutTime.toISOString() : null,
                  status: existing.status as any,
                  outcome: "ALREADY_RECORDED",
                  source,
                  replayed: false,
                };

                await tx.attendancePunchRequest.create({
                  data: {
                    id: receiptId,
                    employeeId,
                    idempotencyKey: input.idempotencyKey,
                    action: "IN",
                    canonicalPayloadHash,
                    eventId: existingInEvent?.id ?? null,
                    attendanceRecordId: existing.id,
                    outcome: "ALREADY_RECORDED",
                    source,
                    responseJson: responsePayload as unknown as Prisma.InputJsonValue,
                  },
                });

                return responsePayload;
              }

              // Checkout is still missing, so this is not a completed PRESENT/LATE day.
              // classifyAttendanceStatus → ABSENT + missingPunch (0h). A later OUT reclassifies.
              const openPunch = this.classifyAttendanceStatus(
                serverNow,
                existing?.checkOutTime ?? null
              );

              const record = existing
                ? await tx.attendanceRecord.update({
                    where: { id: existing.id },
                    data: {
                      periodId: period.id,
                      checkInTime: serverNow,
                      status: openPunch.status,
                      rawWorkingHours: new Prisma.Decimal(openPunch.hours),
                      deviceSource: "WEB_IP_GEO",
                    },
                  })
                : await tx.attendanceRecord.create({
                    data: {
                      employeeId,
                      periodId: period.id,
                      workDate,
                      checkInTime: serverNow,
                      status: openPunch.status,
                      deviceSource: "WEB_IP_GEO",
                      rawWorkingHours: new Prisma.Decimal(openPunch.hours),
                    },
                  });

              const punchEvent = await tx.attendancePunchEvent.create({
                data: {
                  employeeId,
                  attendanceRecordId: record.id,
                  workDate,
                  action: "IN",
                  occurredAt: serverNow,
                  siteId: effectiveEval.siteId,
                  policyVersionId: effectiveEval.policyVersionId,
                },
              });

              await tx.attendancePunchEvidence.create({
                data: {
                  eventId: punchEvent.id,
                  normalizedClientIp: effectiveEval.normalizedClientIp,
                  latitude: input.location.latitude,
                  longitude: input.location.longitude,
                  accuracyMeters: input.location.accuracyMeters,
                  sampledAtClient: effectiveEval.sampledAt,
                  distanceMeters: effectiveEval.distanceMeters,
                  ...(parsedPhoto
                    ? {
                        photoBytes: parsedPhoto.bytes,
                        photoMimeType: parsedPhoto.mimeType,
                        photoSizeBytes: parsedPhoto.sizeBytes,
                      }
                    : {}),
                },
              });

              await this.recalculateMonthlySummary(employeeId, period.id, month, year, tx);

              const responsePayload: AttendancePunchResponseDto = {
                receiptId,
                eventId: punchEvent.id,
                recordId: record.id,
                action: "IN",
                occurredAt: serverNow.toISOString(),
                workDate: workDateStr,
                siteId: effectiveEval.siteId,
                siteName: effectiveEval.siteName,
                policyVersion: effectiveEval.policyVersion,
                checkInTime: record.checkInTime ? record.checkInTime.toISOString() : serverNow.toISOString(),
                checkOutTime: record.checkOutTime ? record.checkOutTime.toISOString() : null,
                status: record.status as any,
                outcome: "RECORDED",
                source: "WEB_IP_GEO",
                replayed: false,
              };

              await tx.attendancePunchRequest.create({
                data: {
                  id: receiptId,
                  employeeId,
                  idempotencyKey: input.idempotencyKey,
                  action: "IN",
                  canonicalPayloadHash,
                  eventId: punchEvent.id,
                  attendanceRecordId: record.id,
                  outcome: "RECORDED",
                  source: "WEB_IP_GEO",
                  responseJson: responsePayload as unknown as Prisma.InputJsonValue,
                },
              });

              return responsePayload;
            }

            // --- ACTION: OUT ---
            if (!existing || !existing.checkInTime) {
              throw new AppError(
                409,
                "NO_CHECKIN_RECORD",
                "Bạn chưa chấm Vào ca hôm nay nên chưa thể thực hiện chấm Tan ca."
              );
            }

            if (isProtectedPunchStatus(existing.status)) {
              throw new AppError(
                409,
                "RESOURCE_CONFLICT",
                "Ngày làm việc này đã được ghi nhận là nghỉ phép/công tác/ngày lễ, không thể chấm công."
              );
            }
            if (existing.checkOutTime) {
              const existingOutEvent = existing.punchEvents.find((e) => e.action === "OUT") ?? null;
              const source = existing.deviceSource || "LEGACY";
              const responsePayload: AttendancePunchResponseDto = {
                receiptId,
                eventId: existingOutEvent?.id ?? null,
                recordId: existing.id,
                action: "OUT",
                occurredAt: (existing.checkOutTime ?? existing.checkInTime).toISOString(),
                workDate: workDateStr,
                siteId: existingOutEvent?.siteId ?? null,
                siteName: existingOutEvent?.site?.name ?? null,
                policyVersion: existingOutEvent?.policyVersion?.version ?? null,
                checkInTime: existing.checkInTime.toISOString(),
                checkOutTime: existing.checkOutTime ? existing.checkOutTime.toISOString() : null,
                status: existing.status as any,
                outcome: "ALREADY_RECORDED",
                source,
                replayed: false,
              };

              await tx.attendancePunchRequest.create({
                data: {
                  id: receiptId,
                  employeeId,
                  idempotencyKey: input.idempotencyKey,
                  action: "OUT",
                  canonicalPayloadHash,
                  eventId: existingOutEvent?.id ?? null,
                  attendanceRecordId: existing.id,
                  outcome: "ALREADY_RECORDED",
                  source,
                  responseJson: responsePayload as unknown as Prisma.InputJsonValue,
                },
              });

              return responsePayload;
            }

            const classified = this.classifyAttendanceStatus(existing.checkInTime, serverNow);
            const record = await tx.attendanceRecord.update({
              where: { id: existing.id },
              data: {
                periodId: period.id,
                checkOutTime: serverNow,
                rawWorkingHours: new Prisma.Decimal(classified.hours),
                status: classified.status,
                deviceSource: existing.deviceSource || "WEB_IP_GEO",
              },
            });

            const punchEvent = await tx.attendancePunchEvent.create({
              data: {
                employeeId,
                attendanceRecordId: record.id,
                workDate,
                action: "OUT",
                occurredAt: serverNow,
                siteId: effectiveEval.siteId,
                policyVersionId: effectiveEval.policyVersionId,
              },
            });

            await tx.attendancePunchEvidence.create({
              data: {
                eventId: punchEvent.id,
                normalizedClientIp: effectiveEval.normalizedClientIp,
                latitude: input.location.latitude,
                longitude: input.location.longitude,
                accuracyMeters: input.location.accuracyMeters,
                sampledAtClient: effectiveEval.sampledAt,
                distanceMeters: effectiveEval.distanceMeters,
                ...(parsedPhoto
                  ? {
                      photoBytes: parsedPhoto.bytes,
                      photoMimeType: parsedPhoto.mimeType,
                      photoSizeBytes: parsedPhoto.sizeBytes,
                    }
                  : {}),
              },
            });

            await this.recalculateMonthlySummary(employeeId, period.id, month, year, tx);

            const responsePayload: AttendancePunchResponseDto = {
              receiptId,
              eventId: punchEvent.id,
              recordId: record.id,
              action: "OUT",
              occurredAt: serverNow.toISOString(),
              workDate: workDateStr,
              siteId: effectiveEval.siteId,
              siteName: effectiveEval.siteName,
              policyVersion: effectiveEval.policyVersion,
              checkInTime: record.checkInTime ? record.checkInTime.toISOString() : null,
              checkOutTime: record.checkOutTime
                ? record.checkOutTime.toISOString()
                : serverNow.toISOString(),
              status: classified.status as any,
              outcome: "RECORDED",
              source: "WEB_IP_GEO",
              replayed: false,
            };

            await tx.attendancePunchRequest.create({
              data: {
                id: receiptId,
                employeeId,
                idempotencyKey: input.idempotencyKey,
                action: "OUT",
                canonicalPayloadHash,
                eventId: punchEvent.id,
                attendanceRecordId: record.id,
                outcome: "RECORDED",
                source: "WEB_IP_GEO",
                responseJson: responsePayload as unknown as Prisma.InputJsonValue,
              },
            });

            return responsePayload;
          }),
        { maxAttempts: 3, retryOnUniqueConflict: true }
      );
      if (punchResult.outcome === "RECORDED") {
        this.schedulePayrollDraftInvalidation(month, year);
      }
      return punchResult;
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * GET /attendance/records/:recordId/evidence — Đối soát bằng chứng IP/GPS có kiểm tra phạm vi đơn vị/ALL và ghi AuditEvent.
   * Không bao giờ đưa tọa độ thô vào AuditEvent diffData hay application logs.
   */
  public static async getRecordEvidence(
    recordId: string,
    currentUser: AuthUser,
    auditMeta?: AttendanceAuditMeta
  ): Promise<AttendanceRecordEvidenceDto> {
    try {
      const record = await prisma.attendanceRecord.findUnique({
        where: { id: recordId },
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              assignments: {
                where: { status: "ACTIVE" },
                select: { unitId: true, assignmentType: true },
              },
            },
          },
          punchEvents: {
            include: {
              site: { select: { id: true, code: true, name: true } },
              policyVersion: { select: { id: true, version: true } },
              evidence: {
                select: {
                  id: true,
                  normalizedClientIp: true,
                  latitude: true,
                  longitude: true,
                  accuracyMeters: true,
                  sampledAtClient: true,
                  distanceMeters: true,
                  photoMimeType: true,
                  photoSizeBytes: true,
                  createdAt: true,
                  purgedAt: true,
                },
              },
            },
            orderBy: { occurredAt: "asc" },
          },
        },
      });

      if (!record) {
        throw new AppError(404, "RECORD_NOT_FOUND", "Không tìm thấy bản ghi chấm công yêu cầu.");
      }

      const isGlobalScope = currentUser.roles.some((r) =>
        ["ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r)
      );

      if (!isGlobalScope) {
        if (!currentUser.unitsManaged || currentUser.unitsManaged.length === 0) {
          throw new AppError(
            403,
            "FORBIDDEN",
            "Bạn không có phạm vi quản lý đơn vị để xem bằng chứng chấm công."
          );
        }

        const allowedUnitIds = new Set<string>();
        for (const managedId of currentUser.unitsManaged) {
          allowedUnitIds.add(managedId);
          const descendants = await UnitService.getDescendantUnitIds(managedId);
          descendants.forEach((d) => allowedUnitIds.add(d));
        }

        const empUnitIds = record.employee.assignments.map((a) => a.unitId);
        const inScope = empUnitIds.some((uid) => allowedUnitIds.has(uid));
        if (!inScope) {
          throw new AppError(
            403,
            "FORBIDDEN",
            "Bạn chỉ được phép xem bằng chứng chấm công của nhân sự thuộc đơn vị mình quản lý."
          );
        }
      }

      const workDateStr = record.workDate.toISOString().split("T")[0]!;
      const activeEvidenceCount = record.punchEvents.filter(
        (ev) => ev.evidence && !ev.evidence.purgedAt
      ).length;

      // Ghi AuditEvent truy cập bằng chứng (tuyệt đối KHÔNG lưu tọa độ thô vào diffData)
      await prisma.auditEvent.create({
        data: {
          userId: currentUser.id,
          action: "ATTENDANCE_EVIDENCE_VIEWED",
          entityName: "AttendanceRecord",
          entityId: record.id,
          ipAddress: auditMeta?.ipAddress ?? null,
          userAgent: auditMeta?.userAgent ?? null,
          diffData: {
            employeeId: record.employeeId,
            workDate: workDateStr,
            eventCount: record.punchEvents.length,
            activeEvidenceCount,
          },
        },
      });

      return {
        recordId: record.id,
        employeeId: record.employeeId,
        employeeCode: record.employee.employeeCode,
        fullName: record.employee.fullName,
        workDate: workDateStr,
        status: record.status as any,
        checkInTime: record.checkInTime ? record.checkInTime.toISOString() : null,
        checkOutTime: record.checkOutTime ? record.checkOutTime.toISOString() : null,
        deviceSource: record.deviceSource,
        isLegacySource: Boolean(
          (record.checkInTime || record.checkOutTime) && record.punchEvents.length === 0
        ),
        events: record.punchEvents.map((ev) => {
          const hasValidEvidence = Boolean(ev.evidence && !ev.evidence.purgedAt);
          return {
            eventId: ev.id,
            action: ev.action as any,
            occurredAt: ev.occurredAt.toISOString(),
            siteId: ev.site.id,
            siteCode: ev.site.code,
            siteName: ev.site.name,
            policyVersionId: ev.policyVersion.id,
            policyVersion: ev.policyVersion.version,
            evidencePurged: !hasValidEvidence,
            evidence:
              hasValidEvidence && ev.evidence
                ? {
                    normalizedClientIp: ev.evidence.normalizedClientIp,
                    latitude: ev.evidence.latitude,
                    longitude: ev.evidence.longitude,
                    accuracyMeters: ev.evidence.accuracyMeters,
                    sampledAtClient: ev.evidence.sampledAtClient.toISOString(),
                    distanceMeters: ev.evidence.distanceMeters,
                    capturedAt: ev.evidence.createdAt.toISOString(),
                    hasPhoto: Boolean(
                      ev.evidence.photoSizeBytes && ev.evidence.photoSizeBytes > 0
                    ),
                    photoUrl:
                      ev.evidence.photoSizeBytes && ev.evidence.photoSizeBytes > 0
                        ? `/api/v1/attendance/events/${ev.id}/photo`
                        : null,
                  }
                : null,
          };
        }),
      };
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * GET /attendance/events/:eventId/photo — Trả về ảnh khuôn mặt chấm công dưới dạng binary image.
   * Kiểm tra phạm vi RBAC tương tự getRecordEvidence.
   */
  public static async getEventPhoto(
    eventId: string,
    currentUser: AuthUser
  ): Promise<{ bytes: Buffer; mimeType: string; filename: string }> {
    const event = await prisma.attendancePunchEvent.findUnique({
      where: { id: eventId },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            assignments: {
              where: { status: "ACTIVE" },
              select: { unitId: true },
            },
          },
        },
        evidence: {
          select: {
            photoBytes: true,
            photoMimeType: true,
            purgedAt: true,
          },
        },
      },
    });

    if (!event) {
      throw new AppError(404, "RECORD_NOT_FOUND", "Không tìm thấy sự kiện chấm công yêu cầu.");
    }

    // RBAC scope check (same logic as getRecordEvidence)
    const isGlobalScope = currentUser.roles.some((r) =>
      ["ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r)
    );

    const isOwner = currentUser.employeeId === event.employeeId;

    if (!isGlobalScope && !isOwner) {
      if (!currentUser.unitsManaged || currentUser.unitsManaged.length === 0) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Bạn không có phạm vi quản lý đơn vị để xem ảnh chấm công."
        );
      }

      const allowedUnitIds = new Set<string>();
      for (const managedId of currentUser.unitsManaged) {
        allowedUnitIds.add(managedId);
        const descendants = await UnitService.getDescendantUnitIds(managedId);
        descendants.forEach((d) => allowedUnitIds.add(d));
      }

      const inScope = event.employee.assignments.some((a) => allowedUnitIds.has(a.unitId));
      if (!inScope) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Bạn chỉ được phép xem ảnh chấm công của nhân sự thuộc đơn vị mình quản lý."
        );
      }
    }

    if (!event.evidence || event.evidence.purgedAt || !event.evidence.photoBytes) {
      throw new AppError(
        404,
        "RECORD_NOT_FOUND",
        "Sự kiện chấm công này không có ảnh khuôn mặt hoặc ảnh đã hết thời hạn lưu trữ."
      );
    }

    const mimeType = event.evidence.photoMimeType || "image/jpeg";
    const ext = mimeType === "image/webp" ? "webp" : "jpg";
    const filename = `punch-photo-${eventId}.${ext}`;

    return {
      bytes: Buffer.from(event.evidence.photoBytes),
      mimeType,
      filename,
    };
  }

  /**
   * Đã ngừng hoạt động: chấm công khuôn mặt/kiosk trực tiếp bị thu hồi vĩnh viễn (410 ENDPOINT_RETIRED).
   */
  public static async faceCheckIn(
    _employeeId: string,
    _params: {
      snapshot?: string;
      deviceSource?: string;
      timestamp?: Date;
    } = {}
  ): Promise<never> {
    throw new AppError(
      410,
      "ENDPOINT_RETIRED",
      "Chức năng chấm công khuôn mặt/kiosk đã ngừng hoạt động. Vui lòng sử dụng chấm công cá nhân qua IP trường và vị trí (POST /api/v1/attendance/punch)."
    );
  }

  /**
   * Đã ngừng hoạt động: chấm công khuôn mặt/kiosk trực tiếp bị thu hồi vĩnh viễn (410 ENDPOINT_RETIRED).
   */
  public static async faceCheckOut(
    _employeeId: string,
    _params: {
      snapshot?: string;
      deviceSource?: string;
      timestamp?: Date;
    } = {}
  ): Promise<never> {
    throw new AppError(
      410,
      "ENDPOINT_RETIRED",
      "Chức năng chấm công khuôn mặt/kiosk đã ngừng hoạt động. Vui lòng sử dụng chấm công cá nhân qua IP trường và vị trí (POST /api/v1/attendance/punch)."
    );
  }

  /**
   * Đã ngừng hoạt động: reset chấm công trực tiếp bị thu hồi; mọi điều chỉnh sau chấm sử dụng quy trình giải trình có duyệt và audit.
   */
  public static async resetTodayAttendance(_employeeId: string): Promise<never> {
    throw new AppError(
      410,
      "ENDPOINT_RETIRED",
      "Chức năng reset bản ghi chấm công trực tiếp đã ngừng hoạt động. Vui lòng sử dụng quy trình đơn giải trình/điều chỉnh công có phê duyệt."
    );
  }
}
