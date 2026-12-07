import crypto from "node:crypto";
import { prisma, Prisma } from "@bahau/database";
import { UnitService } from "./unit.service.js";
import {
  DOMAIN_EVENTS,
  type AuthUser,
  type CreateOvertimeInput,
  type CreateRewardInput,
  type OvertimeDayType,
  type OvertimeEstimateDto,
  type OvertimeFilterQuery,
  type OvertimeRequestDto,
  type RewardFilterQuery,
  type RewardRecordDto,
  type RewardsOvertimeSummaryDto,
} from "@bahau/contracts";
import { AppError } from "../middlewares/error.middleware.js";
import { DomainEventBus, initEventSubscribers } from "../events/index.js";
import { DEFAULT_FACULTY_MEMBERS } from "./payroll.service.js";

const BASE_SALARY_RATE = 2_340_000;
const STANDARD_MONTHLY_HOURS = 22 * 8; // 176 giờ/tháng
export const MONTHLY_OVERTIME_LIMIT_HOURS = 40; // Điều 107 BLLĐ 2019

export const OVERTIME_MULTIPLIER_MAP: Record<OvertimeDayType, number> = {
  WEEKDAY: 1.5, // 150% ngày thường
  WEEKEND: 2.0, // 200% ngày nghỉ hàng tuần
  HOLIDAY: 3.0, // 300% ngày lễ, tết
};

function isDbFallbackError(err: any): boolean {
  const code = err?.code;
  const msg = String(err?.message || "");
  return Boolean(
    code === "P1001" ||
      code === "P1002" ||
      code === "P1008" ||
      code === "P2021" ||
      code === "P2022" ||
      msg.includes("Can't reach database") ||
      msg.includes("DATABASE_TIMEOUT") ||
      msg.includes("does not exist") ||
      msg.includes("connect")
  );
}

function isUuid(val: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}

function isAdminOrRector(user: AuthUser): boolean {
  return user.roles.some((r) => r === "ROLE_RECTOR");
}

function isHrOrManager(user: AuthUser): boolean {
  return user.roles.some(
    (r) =>
      r === "ROLE_HR_OFFICER" ||
      r === "ROLE_UNIT_HEAD" ||
      r === "ROLE_RECTOR"
  );
}

/**
 * Trả về danh sách unitId được phép truy cập.
 * - null = không giới hạn (HR/Rector)
 * - string[] = chỉ các unit con của Unit Head
 */
async function resolveAllowedUnitIds(currentUser: AuthUser): Promise<string[] | null> {
  if (
    currentUser.roles.some(
      (r) => r === "ROLE_HR_OFFICER" || r === "ROLE_RECTOR"
    )
  ) {
    return null; // Không giới hạn
  }
  if (currentUser.roles.includes("ROLE_UNIT_HEAD") && currentUser.unitsManaged?.length) {
    const expanded = await Promise.all(
      currentUser.unitsManaged.map((uid) => UnitService.getDescendantUnitIds(uid))
    );
    return Array.from(new Set(expanded.flat()));
  }
  return [];
}

function currentVnMonthYear(): { month: number; year: number } {
  const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return { month: vnNow.getUTCMonth() + 1, year: vnNow.getUTCFullYear() };
}

function resolveEstimatePeriod(month?: number, year?: number): { month: number; year: number } {
  const current = currentVnMonthYear();
  const resolvedMonth = Number(month);
  const resolvedYear = Number(year);
  return {
    month: Number.isInteger(resolvedMonth) && resolvedMonth >= 1 && resolvedMonth <= 12 ? resolvedMonth : current.month,
    year: Number.isInteger(resolvedYear) && resolvedYear >= 2000 && resolvedYear <= 2100 ? resolvedYear : current.year,
  };
}

function parseDateParts(isoDate?: string): { date: Date; month: number; year: number; ymd: string } {
  if (isoDate) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const date = new Date(Date.UTC(year, month - 1, day));
      if (!Number.isNaN(date.getTime())) {
        return {
          date,
          month,
          year,
          ymd: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
        };
      }
    }
  }
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const day = now.getUTCDate();
  return {
    date: new Date(Date.UTC(year, month - 1, day)),
    month,
    year,
    ymd: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
  };
}

function formatYmd(d: Date | string): string {
  const dt = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(dt.getTime())) return String(d).slice(0, 10);
  return dt.toISOString().slice(0, 10);
}

function computeOvertimeNumbers(params: {
  salaryCoefficient: number;
  hours: number;
  dayType: OvertimeDayType;
  customHourlyRate?: number;
}) {
  const multiplier = OVERTIME_MULTIPLIER_MAP[params.dayType] ?? 1.5;
  const baseHourlyRate = Math.round((params.salaryCoefficient * BASE_SALARY_RATE) / STANDARD_MONTHLY_HOURS);
  const hourlyRate =
    params.customHourlyRate && Number.isFinite(params.customHourlyRate) && params.customHourlyRate > 0
      ? Math.round(params.customHourlyRate)
      : baseHourlyRate;

  const totalAmount = Math.round(params.hours * hourlyRate * multiplier);
  const taxableAmount = Math.round(params.hours * hourlyRate * 1.0);
  const taxExemptAmount = Math.max(0, totalAmount - taxableAmount);

  return {
    multiplier,
    hourlyRate,
    totalAmount,
    taxableAmount,
    taxExemptAmount,
  };
}

interface ResolvedEmployeeInfo {
  id: string;
  userId?: string | null;
  employeeCode: string;
  fullName: string;
  departmentName: string;
  positionName: string;
  salaryCoefficient: number;
  isFromDb: boolean;
}

export class RewardsOvertimeService {
  private static fallbackRewards = new Map<string, RewardRecordDto>();
  private static fallbackOvertimes = new Map<string, OvertimeRequestDto>();
  private static fallbackInitialized = false;
  private static dbOfflineUntil = 0;

  private static shouldSkipDb(): boolean {
    return process.env["NODE_ENV"] !== "production" && Date.now() < this.dbOfflineUntil;
  }

  private static markDbOffline(): void {
    if (process.env["NODE_ENV"] !== "production") {
      this.dbOfflineUntil = Date.now() + 10_000;
    }
  }

  private static ensureFallbackSeeded(): void {
    if (this.fallbackInitialized) return;
    initEventSubscribers();
    this.fallbackInitialized = true;

    const nowIso = "2026-09-18T09:00:00.000Z";

    const sampleRewards: RewardRecordDto[] = [
      {
        id: "rwd-dau-001",
        employeeId: "DAU260003-ID",
        employeeCode: "DAU260003",
        employeeName: "ThS. Nguyễn Văn An",
        departmentName: "Khoa Kiến trúc",
        positionName: "Giảng viên",
        title: "Thưởng đạt 125% chỉ tiêu tuyển sinh & tư vấn nhập học đợt 1",
        category: "SALES_TARGET",
        amount: 2_500_000,
        month: 9,
        year: 2026,
        awardDate: "2026-09-12",
        achievementMetric: "125% chỉ tiêu tuyển sinh (45/36 hồ sơ)",
        reason: "Hoàn thành vượt mức chỉ tiêu tư vấn tuyển sinh ngành Kiến trúc năm học 2026-2027.",
        decisionNumber: "QĐ-KT/2026/091",
        status: "APPROVED",
        createdByName: "ThS. Lê Minh Cường",
        approvedByName: "GS.TS. Hoàng Đức Dũng",
        approvedAt: "2026-09-14T08:30:00.000Z",
        rejectionReason: null,
        createdAt: "2026-09-12T08:00:00.000Z",
        updatedAt: nowIso,
      },
      {
        id: "rwd-dau-002",
        employeeId: "DAU260001-ID",
        employeeCode: "DAU260001",
        employeeName: "PGS.TS. Trần Thị Bình",
        departmentName: "Khoa Kiến trúc",
        positionName: "Trưởng khoa",
        title: "Khen thưởng Giảng viên hướng dẫn đạt Giải Nhất Loa Thành 2026",
        category: "ACHIEVEMENT",
        amount: 4_000_000,
        month: 9,
        year: 2026,
        awardDate: "2026-09-16",
        achievementMetric: "01 Giải Nhất Đồ án Tốt nghiệp cấp Quốc gia",
        reason: "Hướng dẫn sinh viên Khoa Kiến trúc đạt giải Nhất giải thưởng Loa Thành toàn quốc.",
        decisionNumber: "QĐ-KT/2026/095",
        status: "APPROVED",
        createdByName: "ThS. Lê Minh Cường",
        approvedByName: "GS.TS. Hoàng Đức Dũng",
        approvedAt: "2026-09-17T09:00:00.000Z",
        rejectionReason: null,
        createdAt: "2026-09-16T08:00:00.000Z",
        updatedAt: nowIso,
      },
      {
        id: "rwd-dau-003",
        employeeId: "DAU260002-ID",
        employeeCode: "DAU260002",
        employeeName: "TS. Lê Hoàng Nam",
        departmentName: "Khoa Xây dựng",
        positionName: "Phó Trưởng khoa",
        title: "Thưởng sáng kiến chuyển đổi số phòng thí nghiệm BIM",
        category: "INNOVATION",
        amount: 1_500_000,
        month: 9,
        year: 2026,
        awardDate: "2026-09-18",
        achievementMetric: "Tối ưu 40% thời gian mô phỏng kết cấu",
        reason: "Đề xuất và triển khai bộ công cụ BIM hỗ trợ thực hành sinh viên Khoa Xây dựng.",
        decisionNumber: null,
        status: "PENDING",
        createdByName: "ThS. Lê Minh Cường",
        approvedByName: null,
        approvedAt: null,
        rejectionReason: null,
        createdAt: "2026-09-18T08:00:00.000Z",
        updatedAt: nowIso,
      },
    ];

    for (const r of sampleRewards) {
      this.fallbackRewards.set(r.id, r);
    }

    const ot1 = computeOvertimeNumbers({
      salaryCoefficient: 4.98,
      hours: 4,
      dayType: "WEEKEND",
    });
    const ot2 = computeOvertimeNumbers({
      salaryCoefficient: 4.98,
      hours: 3,
      dayType: "WEEKDAY",
    });
    const ot3 = computeOvertimeNumbers({
      salaryCoefficient: 6.78,
      hours: 4,
      dayType: "HOLIDAY",
    });

    const sampleOvertimes: OvertimeRequestDto[] = [
      {
        id: "ot-dau-001",
        employeeId: "DAU260003-ID",
        employeeCode: "DAU260003",
        employeeName: "ThS. Nguyễn Văn An",
        departmentName: "Khoa Kiến trúc",
        positionName: "Giảng viên",
        workDate: "2026-09-12",
        startTime: "08:00",
        endTime: "12:00",
        hours: 4,
        dayType: "WEEKEND",
        ...ot1,
        month: 9,
        year: 2026,
        reason: "Chấm bài và hướng dẫn bảo vệ đồ án Studio Kiến trúc cuối tuần theo lịch đột xuất.",
        status: "APPROVED",
        approvedByName: "GS.TS. Hoàng Đức Dũng",
        approvedAt: "2026-09-13T10:00:00.000Z",
        rejectionReason: null,
        createdAt: "2026-09-11T15:00:00.000Z",
        updatedAt: nowIso,
      },
      {
        id: "ot-dau-002",
        employeeId: "DAU260003-ID",
        employeeCode: "DAU260003",
        employeeName: "ThS. Nguyễn Văn An",
        departmentName: "Khoa Kiến trúc",
        positionName: "Giảng viên",
        workDate: "2026-09-21",
        startTime: "17:30",
        endTime: "20:30",
        hours: 3,
        dayType: "WEEKDAY",
        ...ot2,
        month: 9,
        year: 2026,
        reason: "Hỗ trợ hội đồng thẩm định đề cương và nhập liệu minh chứng kiểm định chất lượng.",
        status: "PENDING",
        approvedByName: null,
        approvedAt: null,
        rejectionReason: null,
        createdAt: "2026-09-20T09:00:00.000Z",
        updatedAt: nowIso,
      },
      {
        id: "ot-dau-003",
        employeeId: "DAU260001-ID",
        employeeCode: "DAU260001",
        employeeName: "PGS.TS. Trần Thị Bình",
        departmentName: "Khoa Kiến trúc",
        positionName: "Trưởng khoa",
        workDate: "2026-09-02",
        startTime: "08:00",
        endTime: "12:00",
        hours: 4,
        dayType: "HOLIDAY",
        ...ot3,
        month: 9,
        year: 2026,
        reason: "Trực tiếp đón đoàn chuyên gia quốc tế và điều phối triển lãm đồ án dịp Quốc khánh 2/9.",
        status: "PENDING",
        approvedByName: null,
        approvedAt: null,
        rejectionReason: null,
        createdAt: "2026-09-01T14:00:00.000Z",
        updatedAt: nowIso,
      },
    ];

    for (const o of sampleOvertimes) {
      this.fallbackOvertimes.set(o.id, o);
    }
  }

  public static resetFallbackState(): void {
    this.fallbackRewards.clear();
    this.fallbackOvertimes.clear();
    this.fallbackInitialized = false;
  }

  private static async resolveEmployee(employeeIdOrCode: string): Promise<ResolvedEmployeeInfo> {
    if (!this.shouldSkipDb()) {
      try {
        const emp = await prisma.employee.findFirst({
          where: isUuid(employeeIdOrCode)
            ? { OR: [{ id: employeeIdOrCode }, { employeeCode: employeeIdOrCode }] }
            : { employeeCode: employeeIdOrCode },
          include: {
            assignments: {
              orderBy: { startDate: "desc" },
              include: { unit: true, position: true },
            },
            contracts: {
              orderBy: { effectiveDate: "desc" },
            },
          },
        });

        if (emp) {
          const activeAssign = emp.assignments.find((a) => a.status === "ACTIVE") || emp.assignments[0];
          const activeContract = emp.contracts.find((c) => c.status === "ACTIVE") || emp.contracts[0];
          return {
            id: emp.id,
            userId: emp.userId,
            employeeCode: emp.employeeCode,
            fullName: emp.fullName,
            departmentName: activeAssign?.unit?.name || "Khoa Kiến trúc",
            positionName: activeAssign?.position?.name || "Giảng viên",
            salaryCoefficient: activeContract?.salaryCoefficient
              ? Number(activeContract.salaryCoefficient)
              : 4.98,
            isFromDb: true,
          };
        }
      } catch (err) {
        if (!isDbFallbackError(err)) throw err;
        this.markDbOffline();
      }
    }

    if (process.env["NODE_ENV"] !== "production") {
      const fallback = DEFAULT_FACULTY_MEMBERS.find(
        (m) =>
          m.employeeId === employeeIdOrCode ||
          m.id === employeeIdOrCode ||
          m.employeeCode === employeeIdOrCode
      );
      if (fallback) {
        return {
          id: fallback.employeeId,
          userId: null,
          employeeCode: fallback.employeeCode,
          fullName: fallback.fullName,
          departmentName: fallback.departmentName,
          positionName: fallback.positionName,
          salaryCoefficient: fallback.salaryCoefficient,
          isFromDb: false,
        };
      }
    }

    throw new AppError(
      404,
      "EMPLOYEE_NOT_FOUND",
      `Không tìm thấy hồ sơ nhân sự (${employeeIdOrCode}).`
    );
  }

  private static mapDbRewardToDto(row: any): RewardRecordDto {
    const activeAssign =
      row.employee?.assignments?.find((a: any) => a.status === "ACTIVE") ||
      row.employee?.assignments?.[0];
    return {
      id: row.id,
      employeeId: row.employeeId,
      employeeCode: row.employee?.employeeCode || "",
      employeeName: row.employee?.fullName || "Cán bộ DAU",
      departmentName: activeAssign?.unit?.name || "Khoa Kiến trúc",
      positionName: activeAssign?.position?.name || "Giảng viên",
      title: row.title,
      category: row.category,
      amount: Number(row.amount),
      month: row.month,
      year: row.year,
      awardDate: formatYmd(row.awardDate),
      achievementMetric: row.achievementMetric ?? null,
      reason: row.reason,
      decisionNumber: row.decisionNumber ?? null,
      status: row.status,
      createdByName: null,
      approvedByName: null,
      approvedAt: row.approvedAt ? new Date(row.approvedAt).toISOString() : null,
      rejectionReason: row.rejectionReason ?? null,
      createdAt: new Date(row.createdAt).toISOString(),
      updatedAt: new Date(row.updatedAt).toISOString(),
    };
  }

  private static mapDbOvertimeToDto(row: any): OvertimeRequestDto {
    const activeAssign =
      row.employee?.assignments?.find((a: any) => a.status === "ACTIVE") ||
      row.employee?.assignments?.[0];
    const totalAmount = Number(row.totalAmount);
    const taxExemptAmount = Number(row.taxExemptAmount);
    return {
      id: row.id,
      employeeId: row.employeeId,
      employeeCode: row.employee?.employeeCode || "",
      employeeName: row.employee?.fullName || "Cán bộ DAU",
      departmentName: activeAssign?.unit?.name || "Khoa Kiến trúc",
      positionName: activeAssign?.position?.name || "Giảng viên",
      workDate: formatYmd(row.workDate),
      startTime: row.startTime,
      endTime: row.endTime,
      hours: Number(row.hours),
      dayType: row.dayType,
      multiplier: Number(row.multiplier),
      hourlyRate: Number(row.hourlyRate),
      totalAmount,
      taxExemptAmount,
      taxableAmount: Math.max(0, totalAmount - taxExemptAmount),
      month: row.month,
      year: row.year,
      reason: row.reason,
      status: row.status,
      approvedByName: null,
      approvedAt: row.approvedAt ? new Date(row.approvedAt).toISOString() : null,
      rejectionReason: row.rejectionReason ?? null,
      createdAt: new Date(row.createdAt).toISOString(),
      updatedAt: new Date(row.updatedAt).toISOString(),
    };
  }

  private static async tryNotifyUser(
    userId: string | null | undefined,
    title: string,
    content: string,
    metadata: Record<string, any>
  ): Promise<void> {
    if (!userId || !isUuid(userId)) return;
    try {
      await prisma.notification.create({
        data: {
          userId,
          title,
          content,
          type: "SYSTEM",
          isRead: false,
          metadata,
        },
      });
    } catch {
      // Non-blocking notification
    }
  }

  // ===========================================================================
  // 1. REWARDS (PHẦN THƯỞNG & ĐẠT THÀNH TÍCH)
  // ===========================================================================

  public static async listRewards(
    query: RewardFilterQuery,
    user: AuthUser
  ): Promise<RewardRecordDto[]> {
    const canManageAll = isHrOrManager(user);
    const effectiveScope =
      query.scope === "recognition"
        ? "recognition"
        : !canManageAll || query.scope === "own"
          ? "own"
          : "all";

    if (!this.shouldSkipDb()) {
      try {
        const where: Prisma.RewardRecordWhereInput = {};
        if (query.month) where.month = query.month;
        if (query.year) where.year = query.year;
        if (query.category) where.category = query.category;

        if (effectiveScope === "recognition") {
          where.status = { in: ["APPROVED", "PAID"] };
        } else if (effectiveScope === "own") {
          if (!user.employeeId || !isUuid(user.employeeId)) {
            return [];
          }
          where.employeeId = user.employeeId;
          if (query.status) where.status = query.status;
        } else {
          if (query.status) where.status = query.status;
          if (query.employeeId && isUuid(query.employeeId)) {
            where.employeeId = query.employeeId;
          }
          // IDOR: ROLE_UNIT_HEAD chỉ được xem nhân sự trong đơn vị quản lý
          if (
            user.roles.includes("ROLE_UNIT_HEAD") &&
            !user.roles.some((r) => r === "ROLE_HR_OFFICER" || r === "ROLE_RECTOR")
          ) {
            const allowedUnitIds = await resolveAllowedUnitIds(user);
            if (allowedUnitIds !== null && allowedUnitIds.length > 0) {
              where.employee = {
                assignments: { some: { unitId: { in: allowedUnitIds }, status: "ACTIVE" } },
              };
            } else if (allowedUnitIds !== null) {
              // Unit head không có đơn vị quản lý → không hiển thị gì
              return [];
            }
          }
        }

        if (query.search?.trim()) {
          const q = query.search.trim();
          where.OR = [
            { title: { contains: q, mode: "insensitive" } },
            { reason: { contains: q, mode: "insensitive" } },
            { achievementMetric: { contains: q, mode: "insensitive" } },
            { employee: { fullName: { contains: q, mode: "insensitive" } } },
            { employee: { employeeCode: { contains: q, mode: "insensitive" } } },
          ];
        }

        const rows = await prisma.rewardRecord.findMany({
          where,
          include: {
            employee: {
              include: {
                assignments: {
                  orderBy: { startDate: "desc" },
                  include: { unit: true, position: true },
                },
              },
            },
          },
          orderBy: [{ createdAt: "desc" }],
        });

        return rows.map((r) => this.mapDbRewardToDto(r));
      } catch (err) {
        if (!isDbFallbackError(err) || process.env["NODE_ENV"] === "production") {
          throw err;
        }
        this.markDbOffline();
      }
    }
    if (true) {
      this.ensureFallbackSeeded();
      let items = Array.from(this.fallbackRewards.values());

      if (query.month) items = items.filter((r) => r.month === query.month);
      if (query.year) items = items.filter((r) => r.year === query.year);
      if (query.category) items = items.filter((r) => r.category === query.category);

      if (effectiveScope === "recognition") {
        items = items.filter((r) => r.status === "APPROVED" || r.status === "PAID");
      } else if (effectiveScope === "own") {
        items = items.filter(
          (r) =>
            r.employeeId === user.employeeId ||
            (user.employeeCode && r.employeeCode === user.employeeCode)
        );
        if (query.status) items = items.filter((r) => r.status === query.status);
      } else {
        if (query.status) items = items.filter((r) => r.status === query.status);
        if (query.employeeId) {
          items = items.filter(
            (r) => r.employeeId === query.employeeId || r.employeeCode === query.employeeId
          );
        }
      }

      if (query.search?.trim()) {
        const q = query.search.trim().toLowerCase();
        items = items.filter(
          (r) =>
            r.title.toLowerCase().includes(q) ||
            r.employeeName.toLowerCase().includes(q) ||
            r.employeeCode.toLowerCase().includes(q) ||
            (r.achievementMetric || "").toLowerCase().includes(q)
        );
      }

      return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
  }

  public static async createReward(
    input: CreateRewardInput,
    actor: AuthUser
  ): Promise<RewardRecordDto> {
    if (!isHrOrManager(actor)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Chỉ Phòng Nhân sự, Quản lý đơn vị hoặc Ban Giám hiệu mới có quyền tạo đề xuất thưởng."
      );
    }

    const emp = await this.resolveEmployee(input.employeeId);
    const parsedDate = parseDateParts(input.awardDate);
    const month = input.month ?? parsedDate.month;
    const year = input.year ?? parsedDate.year;
    // Anti-self-approval: never auto-approve a reward for the actor themselves
    const isSelfTarget =
      Boolean(actor.employeeId && emp.id === actor.employeeId) ||
      Boolean(actor.employeeCode && emp.employeeCode === actor.employeeCode);
    const canAutoApprove = Boolean(input.autoApprove && isAdminOrRector(actor) && !isSelfTarget);
    const status = canAutoApprove ? "APPROVED" : "PENDING";
    const now = new Date();
    const decisionNumber =
      input.decisionNumber?.trim() ||
      (canAutoApprove ? `QĐ-KT/${year}/${String(Math.floor(100 + Math.random() * 900))}` : null);

    let createdDto: RewardRecordDto;

    if (emp.isFromDb) {
      try {
        const row = await prisma.rewardRecord.create({
          data: {
            employeeId: emp.id,
            title: input.title.trim(),
            category: input.category,
            amount: new Prisma.Decimal(Math.round(input.amount)),
            month,
            year,
            awardDate: parsedDate.date,
            achievementMetric: input.achievementMetric?.trim() || null,
            reason: input.reason.trim(),
            decisionNumber,
            status,
            createdByUserId: isUuid(actor.id) ? actor.id : null,
            approvedByUserId: canAutoApprove && isUuid(actor.id) ? actor.id : null,
            approvedAt: canAutoApprove ? now : null,
          },
          include: {
            employee: {
              include: {
                assignments: {
                  orderBy: { startDate: "desc" },
                  include: { unit: true, position: true },
                },
              },
            },
          },
        });
        createdDto = this.mapDbRewardToDto(row);
        createdDto.createdByName = actor.fullName;
        if (canAutoApprove) createdDto.approvedByName = actor.fullName;
      } catch (err) {
        if (!isDbFallbackError(err) || process.env["NODE_ENV"] === "production") throw err;
        createdDto = this.createFallbackReward(emp, input, month, year, parsedDate.ymd, status, decisionNumber, actor, now);
      }
    } else {
      createdDto = this.createFallbackReward(emp, input, month, year, parsedDate.ymd, status, decisionNumber, actor, now);
    }

    if (canAutoApprove) {
      await this.emitRewardApproved(createdDto, emp.userId, actor);
    }

    return createdDto;
  }

  private static createFallbackReward(
    emp: ResolvedEmployeeInfo,
    input: CreateRewardInput,
    month: number,
    year: number,
    awardDate: string,
    status: "PENDING" | "APPROVED",
    decisionNumber: string | null,
    actor: AuthUser,
    now: Date
  ): RewardRecordDto {
    this.ensureFallbackSeeded();
    const id = `rwd-${crypto.randomUUID().slice(0, 8)}`;
    const dto: RewardRecordDto = {
      id,
      employeeId: emp.id,
      employeeCode: emp.employeeCode,
      employeeName: emp.fullName,
      departmentName: emp.departmentName,
      positionName: emp.positionName,
      title: input.title.trim(),
      category: input.category,
      amount: Math.round(input.amount),
      month,
      year,
      awardDate,
      achievementMetric: input.achievementMetric?.trim() || null,
      reason: input.reason.trim(),
      decisionNumber,
      status,
      createdByName: actor.fullName,
      approvedByName: status === "APPROVED" ? actor.fullName : null,
      approvedAt: status === "APPROVED" ? now.toISOString() : null,
      rejectionReason: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    this.fallbackRewards.set(id, dto);
    return dto;
  }

  public static async approveReward(
    id: string,
    actor: AuthUser,
    decisionNumber?: string
  ): Promise<RewardRecordDto> {
    if (!isAdminOrRector(actor)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Chỉ Ban Giám hiệu hoặc Quản trị viên mới có quyền phê duyệt phần thưởng."
      );
    }

    const now = new Date();
    let updatedDto: RewardRecordDto;
    let notifyUserId: string | null | undefined;

    if (isUuid(id)) {
      try {
        const existing = await prisma.rewardRecord.findUnique({
          where: { id },
          include: { employee: true },
        });
        if (!existing) {
          throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy phiếu thưởng yêu cầu.");
        }
        if (existing.status !== "PENDING") {
          throw new AppError(
            409,
            "INVALID_STATE_TRANSITION",
            `Phiếu thưởng đang ở trạng thái ${existing.status}, không thể phê duyệt.`
          );
        }
        // Anti-self-approval: không thể tự phê duyệt phần thưởng của chính mình
        if (actor.employeeId && existing.employeeId === actor.employeeId) {
          throw new AppError(
            403,
            "FORBIDDEN",
            "Không thể tự phê duyệt phần thưởng của chính mình."
          );
        }

        const finalDecisionNo =
          decisionNumber?.trim() ||
          existing.decisionNumber ||
          `QĐ-KT/${existing.year}/${String(Math.floor(100 + Math.random() * 900))}`;

        const row = await prisma.rewardRecord.update({
          where: { id },
          data: {
            status: "APPROVED",
            decisionNumber: finalDecisionNo,
            approvedByUserId: isUuid(actor.id) ? actor.id : null,
            approvedAt: now,
            rejectionReason: null,
          },
          include: {
            employee: {
              include: {
                assignments: {
                  orderBy: { startDate: "desc" },
                  include: { unit: true, position: true },
                },
              },
            },
          },
        });
        notifyUserId = row.employee?.userId;
        updatedDto = this.mapDbRewardToDto(row);
        updatedDto.approvedByName = actor.fullName;
      } catch (err) {
        if (err instanceof AppError) throw err;
        if (!isDbFallbackError(err) || process.env["NODE_ENV"] === "production") throw err;
        updatedDto = this.approveFallbackReward(id, actor, decisionNumber, now);
      }
    } else {
      updatedDto = this.approveFallbackReward(id, actor, decisionNumber, now);
    }

    await this.emitRewardApproved(updatedDto, notifyUserId, actor);
    return updatedDto;
  }

  private static approveFallbackReward(
    id: string,
    actor: AuthUser,
    decisionNumber: string | undefined,
    now: Date
  ): RewardRecordDto {
    this.ensureFallbackSeeded();
    const existing = this.fallbackRewards.get(id);
    if (!existing) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy phiếu thưởng yêu cầu.");
    }
    if (existing.status !== "PENDING") {
      throw new AppError(
        409,
        "INVALID_STATE_TRANSITION",
        `Phiếu thưởng đang ở trạng thái ${existing.status}, không thể phê duyệt.`
      );
    }
    const updated: RewardRecordDto = {
      ...existing,
      status: "APPROVED",
      decisionNumber:
        decisionNumber?.trim() ||
        existing.decisionNumber ||
        `QĐ-KT/${existing.year}/${String(Math.floor(100 + Math.random() * 900))}`,
      approvedByName: actor.fullName,
      approvedAt: now.toISOString(),
      rejectionReason: null,
      updatedAt: now.toISOString(),
    };
    this.fallbackRewards.set(id, updated);
    return updated;
  }

  public static async rejectReward(
    id: string,
    actor: AuthUser,
    reason?: string
  ): Promise<RewardRecordDto> {
    if (!isAdminOrRector(actor)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Chỉ Ban Giám hiệu hoặc Quản trị viên mới có quyền từ chối phần thưởng."
      );
    }
    const rejectionReason = reason?.trim() || "Chưa đủ minh chứng đạt thành tích theo quy chế.";
    const now = new Date();

    if (isUuid(id)) {
      try {
        const existing = await prisma.rewardRecord.findUnique({ where: { id } });
        if (!existing) {
          throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy phiếu thưởng yêu cầu.");
        }
        if (existing.status !== "PENDING") {
          throw new AppError(
            409,
            "INVALID_STATE_TRANSITION",
            `Phiếu thưởng đang ở trạng thái ${existing.status}, không thể từ chối.`
          );
        }
        const row = await prisma.rewardRecord.update({
          where: { id },
          data: {
            status: "REJECTED",
            rejectionReason,
            approvedByUserId: isUuid(actor.id) ? actor.id : null,
            approvedAt: now,
          },
          include: {
            employee: {
              include: {
                assignments: {
                  orderBy: { startDate: "desc" },
                  include: { unit: true, position: true },
                },
              },
            },
          },
        });
        await this.tryNotifyUser(
          row.employee?.userId,
          `Đề xuất khen thưởng không được duyệt`,
          `Đề xuất "${row.title}" đã bị từ chối. Lý do: ${rejectionReason}`,
          { rewardId: row.id }
        );
        return this.mapDbRewardToDto(row);
      } catch (err) {
        if (err instanceof AppError) throw err;
        if (!isDbFallbackError(err) || process.env["NODE_ENV"] === "production") throw err;
      }
    }

    this.ensureFallbackSeeded();
    const existing = this.fallbackRewards.get(id);
    if (!existing) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy phiếu thưởng yêu cầu.");
    }
    if (existing.status !== "PENDING") {
      throw new AppError(
        409,
        "INVALID_STATE_TRANSITION",
        `Phiếu thưởng đang ở trạng thái ${existing.status}, không thể từ chối.`
      );
    }
    const updated: RewardRecordDto = {
      ...existing,
      status: "REJECTED",
      rejectionReason,
      approvedByName: actor.fullName,
      approvedAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    this.fallbackRewards.set(id, updated);
    return updated;
  }

  public static async deleteReward(id: string, actor: AuthUser): Promise<{ id: string }> {
    if (!isHrOrManager(actor)) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền xóa đề xuất khen thưởng.");
    }

    if (isUuid(id)) {
      try {
        const existing = await prisma.rewardRecord.findUnique({ where: { id } });
        if (!existing) {
          throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy phiếu thưởng yêu cầu.");
        }
        if (existing.status === "APPROVED" || existing.status === "PAID") {
          throw new AppError(
            409,
            "RECORD_LOCKED",
            "Không thể xóa phiếu thưởng đã phê duyệt hoặc đã chi trả."
          );
        }
        await prisma.rewardRecord.delete({ where: { id } });
        return { id };
      } catch (err) {
        if (err instanceof AppError) throw err;
        if (!isDbFallbackError(err) || process.env["NODE_ENV"] === "production") throw err;
      }
    }

    this.ensureFallbackSeeded();
    const existing = this.fallbackRewards.get(id);
    if (!existing) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy phiếu thưởng yêu cầu.");
    }
    if (existing.status === "APPROVED" || existing.status === "PAID") {
      throw new AppError(
        409,
        "RECORD_LOCKED",
        "Không thể xóa phiếu thưởng đã phê duyệt hoặc đã chi trả."
      );
    }
    this.fallbackRewards.delete(id);
    return { id };
  }

  private static async emitRewardApproved(
    dto: RewardRecordDto,
    notifyUserId: string | null | undefined,
    actor: AuthUser
  ): Promise<void> {
    initEventSubscribers();
    await DomainEventBus.getInstance().publish({
      id: crypto.randomUUID(),
      name: DOMAIN_EVENTS.REWARD_APPROVED,
      timestamp: new Date().toISOString(),
      aggregateId: dto.id,
      payload: {
        rewardId: dto.id,
        employeeId: dto.employeeId,
        employeeCode: dto.employeeCode,
        employeeName: dto.employeeName,
        title: dto.title,
        category: dto.category,
        amount: dto.amount,
        month: dto.month,
        year: dto.year,
        approvedAt: dto.approvedAt || new Date().toISOString(),
      },
      metadata: {
        actorId: actor.id,
        actorRole: actor.roles[0],
        source: "REWARDS_OVERTIME_SERVICE",
      },
    });

    await this.tryNotifyUser(
      notifyUserId,
      `Chúc mừng! Bạn được thưởng ${dto.amount.toLocaleString("vi-VN")}đ`,
      `Quyết định khen thưởng "${dto.title}" đã được phê duyệt và sẽ tự động cộng vào kỳ lương tháng ${dto.month}/${dto.year}.`,
      { rewardId: dto.id, month: dto.month, year: dto.year, amount: dto.amount }
    );
  }

  // ===========================================================================
  // 2. OVERTIME (TIỀN CÔNG TĂNG CA - OT)
  // ===========================================================================

  private static async getMonthlyUsedOvertimeHours(
    employeeId: string,
    employeeCode: string,
    month: number,
    year: number
  ): Promise<number> {
    if (isUuid(employeeId)) {
      try {
        const agg = await prisma.overtimeRequest.aggregate({
          where: {
            employeeId,
            month,
            year,
            status: { in: ["PENDING", "APPROVED", "PAID"] },
          },
          _sum: { hours: true },
        });
        return Number(agg._sum.hours || 0);
      } catch (err) {
        if (!isDbFallbackError(err) || process.env["NODE_ENV"] === "production") throw err;
      }
    }

    this.ensureFallbackSeeded();
    let total = 0;
    for (const item of this.fallbackOvertimes.values()) {
      if (
        (item.employeeId === employeeId || (employeeCode && item.employeeCode === employeeCode)) &&
        item.month === month &&
        item.year === year &&
        (item.status === "PENDING" || item.status === "APPROVED" || item.status === "PAID")
      ) {
        total += item.hours;
      }
    }
    return Math.round(total * 100) / 100;
  }

  public static async estimateOvertime(
    input: {
      employeeId?: string;
      hours: number;
      dayType: OvertimeDayType;
      customHourlyRate?: number;
      month?: number;
      year?: number;
    },
    user: AuthUser
  ): Promise<OvertimeEstimateDto> {
    const targetId =
      isHrOrManager(user) && input.employeeId
        ? input.employeeId
        : user.employeeId || user.employeeCode || "";
    if (!targetId) {
      throw new AppError(400, "BAD_REQUEST", "Không xác định được hồ sơ nhân sự để tính tiền tăng ca.");
    }

    const emp = await this.resolveEmployee(targetId);
    const { month, year } = resolveEstimatePeriod(input.month, input.year);
    const usedHours = await this.getMonthlyUsedOvertimeHours(emp.id, emp.employeeCode, month, year);
    const calc = computeOvertimeNumbers({
      salaryCoefficient: emp.salaryCoefficient,
      hours: input.hours,
      dayType: input.dayType,
      customHourlyRate: input.customHourlyRate,
    });

    return {
      employeeId: emp.id,
      salaryCoefficient: emp.salaryCoefficient,
      hourlyRate: calc.hourlyRate,
      dayType: input.dayType,
      multiplier: calc.multiplier,
      hours: input.hours,
      totalAmount: calc.totalAmount,
      taxExemptAmount: calc.taxExemptAmount,
      taxableAmount: calc.taxableAmount,
      monthlyUsedHours: usedHours,
      monthlyLimitHours: MONTHLY_OVERTIME_LIMIT_HOURS,
      remainingHours: Math.max(0, Math.round((MONTHLY_OVERTIME_LIMIT_HOURS - usedHours) * 100) / 100),
    };
  }

  public static async listOvertimes(
    query: OvertimeFilterQuery,
    user: AuthUser
  ): Promise<OvertimeRequestDto[]> {
    const canManageAll = isHrOrManager(user);
    const effectiveScope = !canManageAll || query.scope === "own" ? "own" : "all";

    if (!this.shouldSkipDb()) {
      try {
        const where: Prisma.OvertimeRequestWhereInput = {};
        if (query.month) where.month = query.month;
        if (query.year) where.year = query.year;
        if (query.dayType) where.dayType = query.dayType;
        if (query.status) where.status = query.status;

        if (effectiveScope === "own") {
          if (!user.employeeId || !isUuid(user.employeeId)) return [];
          where.employeeId = user.employeeId;
        } else {
          if (query.employeeId && isUuid(query.employeeId)) {
            where.employeeId = query.employeeId;
          }
          // IDOR: ROLE_UNIT_HEAD chỉ được xem nhân sự trong đơn vị quản lý
          if (
            user.roles.includes("ROLE_UNIT_HEAD") &&
            !user.roles.some((r) => r === "ROLE_HR_OFFICER" || r === "ROLE_RECTOR")
          ) {
            const allowedUnitIds = await resolveAllowedUnitIds(user);
            if (allowedUnitIds !== null && allowedUnitIds.length > 0) {
              where.employee = {
                assignments: { some: { unitId: { in: allowedUnitIds }, status: "ACTIVE" } },
              };
            } else if (allowedUnitIds !== null) {
              return [];
            }
          }
        }

        if (query.search?.trim()) {
          const q = query.search.trim();
          where.OR = [
            { reason: { contains: q, mode: "insensitive" } },
            { employee: { fullName: { contains: q, mode: "insensitive" } } },
            { employee: { employeeCode: { contains: q, mode: "insensitive" } } },
          ];
        }

        const rows = await prisma.overtimeRequest.findMany({
          where,
          include: {
            employee: {
              include: {
                assignments: {
                  orderBy: { startDate: "desc" },
                  include: { unit: true, position: true },
                },
              },
            },
          },
          orderBy: [{ workDate: "desc" }, { createdAt: "desc" }],
        });

        return rows.map((r) => this.mapDbOvertimeToDto(r));
      } catch (err) {
        if (!isDbFallbackError(err) || process.env["NODE_ENV"] === "production") {
          throw err;
        }
        this.markDbOffline();
      }
    }
    if (true) {
      this.ensureFallbackSeeded();
      let items = Array.from(this.fallbackOvertimes.values());

      if (query.month) items = items.filter((o) => o.month === query.month);
      if (query.year) items = items.filter((o) => o.year === query.year);
      if (query.dayType) items = items.filter((o) => o.dayType === query.dayType);
      if (query.status) items = items.filter((o) => o.status === query.status);

      if (effectiveScope === "own") {
        items = items.filter(
          (o) =>
            o.employeeId === user.employeeId ||
            (user.employeeCode && o.employeeCode === user.employeeCode)
        );
      } else if (query.employeeId) {
        items = items.filter(
          (o) => o.employeeId === query.employeeId || o.employeeCode === query.employeeId
        );
      }

      if (query.search?.trim()) {
        const q = query.search.trim().toLowerCase();
        items = items.filter(
          (o) =>
            o.reason.toLowerCase().includes(q) ||
            o.employeeName.toLowerCase().includes(q) ||
            o.employeeCode.toLowerCase().includes(q)
        );
      }

      return items.sort((a, b) => b.workDate.localeCompare(a.workDate));
    }
  }

  public static async createOvertime(
    input: CreateOvertimeInput,
    actor: AuthUser
  ): Promise<OvertimeRequestDto> {
    const canSubmitForOthers = isHrOrManager(actor);
    const targetEmployeeId =
      canSubmitForOthers && input.employeeId
        ? input.employeeId
        : actor.employeeId || actor.employeeCode || "";

    if (!targetEmployeeId) {
      throw new AppError(400, "BAD_REQUEST", "Tài khoản chưa được liên kết với hồ sơ nhân sự.");
    }

    if (
      !canSubmitForOthers &&
      input.employeeId &&
      input.employeeId !== actor.employeeId &&
      input.employeeId !== actor.employeeCode
    ) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Bạn chỉ có thể đăng ký đơn tăng ca cho chính bản thân mình."
      );
    }

    const emp = await this.resolveEmployee(targetEmployeeId);
    const parsedDate = parseDateParts(input.workDate);

    // Validate startTime < endTime
    if (input.startTime && input.endTime && input.startTime >= input.endTime) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        `Thời gian bắt đầu (${input.startTime}) phải trước thời gian kết thúc (${input.endTime}).`
      );
    }

    // Validate hours <= actual duration from startTime to endTime
    if (input.startTime && input.endTime) {
      const [sh, sm] = input.startTime.split(":").map(Number);
      const [eh, em] = input.endTime.split(":").map(Number);
      const durationHours = (eh * 60 + em - (sh * 60 + sm)) / 60;
      if (input.hours > durationHours + 0.01) {
        throw new AppError(
          422,
          "VALIDATION_FAILED",
          `Số giờ tăng ca (${input.hours}h) vượt quá khoảng thời gian thực tế (${durationHours.toFixed(2)}h).`
        );
      }
    }

    // Kiểm tra kỳ lương đã LOCKED hoặc PAID
    if (emp.isFromDb) {
      try {
        const payrollPeriod = await prisma.payrollPeriod.findUnique({
          where: { month_year: { month: parsedDate.month, year: parsedDate.year } },
          select: { status: true },
        });
        if (payrollPeriod && (payrollPeriod.status === "LOCKED" || payrollPeriod.status === "PAID")) {
          throw new AppError(
            409,
            "PAYROLL_PERIOD_LOCKED",
            `Kỳ lương tháng ${parsedDate.month}/${parsedDate.year} đã ${payrollPeriod.status === "PAID" ? "chi trả" : "khóa"}, không thể tạo đơn tăng ca mới.`
          );
        }
      } catch (err) {
        if (err instanceof AppError) throw err;
        // Bỏ qua lỗi DB khi kiểm tra kỳ lương
      }
    }

    // Kiểm tra đơn nghỉ phép đã phê duyệt trùng ngày
    if (emp.isFromDb) {
      try {
        const conflictLeave = await prisma.leaveRequest.findFirst({
          where: {
            employeeId: emp.id,
            status: "APPROVED",
            startDate: { lte: parsedDate.date },
            endDate: { gte: parsedDate.date },
          },
          select: { id: true },
        });
        if (conflictLeave) {
          throw new AppError(
            409,
            "CONFLICT_STATE",
            `Nhân sự có đơn nghỉ phép đã được phê duyệt vào ngày ${parsedDate.ymd}. Không thể đăng ký tăng ca vào ngày nghỉ.`
          );
        }
      } catch (err) {
        if (err instanceof AppError) throw err;
        // Bỏ qua lỗi DB khi kiểm tra nghỉ phép
      }
    }

    // Kiểm tra đơn tăng ca chồng thời gian cùng ngày
    if (emp.isFromDb && input.startTime && input.endTime) {
      try {
        const overlapping = await prisma.overtimeRequest.findFirst({
          where: {
            employeeId: emp.id,
            workDate: parsedDate.date,
            status: { notIn: ["REJECTED"] },
            NOT: { endTime: { lte: input.startTime } },
            AND: { startTime: { lt: input.endTime } },
          },
          select: { id: true },
        });
        if (overlapping) {
          throw new AppError(
            409,
            "CONFLICT_STATE",
            `Đã tồn tại đơn tăng ca chồng thời gian vào ngày ${parsedDate.ymd}.`
          );
        }
      } catch (err) {
        if (err instanceof AppError) throw err;
        // Bỏ qua lỗi DB khi kiểm tra chồng thời gian
      }
    }

    const usedHours = await this.getMonthlyUsedOvertimeHours(
      emp.id,
      emp.employeeCode,
      parsedDate.month,
      parsedDate.year
    );

    if (usedHours + input.hours > MONTHLY_OVERTIME_LIMIT_HOURS) {
      const remaining = Math.max(0, Math.round((MONTHLY_OVERTIME_LIMIT_HOURS - usedHours) * 100) / 100);
      throw new AppError(
        422,
        "OVERTIME_MONTHLY_LIMIT_EXCEEDED",
        `Tổng số giờ tăng ca tháng ${parsedDate.month}/${parsedDate.year} vượt quá trần quy định ${MONTHLY_OVERTIME_LIMIT_HOURS} giờ/tháng (Điều 107 BLLĐ 2019). Đã sử dụng: ${usedHours}h, còn lại: ${remaining}h.`
      );
    }

    const calc = computeOvertimeNumbers({
      salaryCoefficient: emp.salaryCoefficient,
      hours: input.hours,
      dayType: input.dayType,
      customHourlyRate: canSubmitForOthers ? input.customHourlyRate : undefined,
    });

    const now = new Date();
    if (emp.isFromDb) {
      try {
        const row = await prisma.overtimeRequest.create({
          data: {
            employeeId: emp.id,
            workDate: parsedDate.date,
            startTime: input.startTime,
            endTime: input.endTime,
            hours: new Prisma.Decimal(input.hours),
            dayType: input.dayType,
            multiplier: new Prisma.Decimal(calc.multiplier),
            hourlyRate: new Prisma.Decimal(calc.hourlyRate),
            totalAmount: new Prisma.Decimal(calc.totalAmount),
            taxExemptAmount: new Prisma.Decimal(calc.taxExemptAmount),
            month: parsedDate.month,
            year: parsedDate.year,
            reason: input.reason.trim(),
            status: "PENDING",
            createdByUserId: isUuid(actor.id) ? actor.id : null,
          },
          include: {
            employee: {
              include: {
                assignments: {
                  orderBy: { startDate: "desc" },
                  include: { unit: true, position: true },
                },
              },
            },
          },
        });
        return this.mapDbOvertimeToDto(row);
      } catch (err) {
        if (!isDbFallbackError(err) || process.env["NODE_ENV"] === "production") throw err;
      }
    }

    this.ensureFallbackSeeded();
    const id = `ot-${crypto.randomUUID().slice(0, 8)}`;
    const dto: OvertimeRequestDto = {
      id,
      employeeId: emp.id,
      employeeCode: emp.employeeCode,
      employeeName: emp.fullName,
      departmentName: emp.departmentName,
      positionName: emp.positionName,
      workDate: parsedDate.ymd,
      startTime: input.startTime,
      endTime: input.endTime,
      hours: input.hours,
      dayType: input.dayType,
      multiplier: calc.multiplier,
      hourlyRate: calc.hourlyRate,
      totalAmount: calc.totalAmount,
      taxExemptAmount: calc.taxExemptAmount,
      taxableAmount: calc.taxableAmount,
      month: parsedDate.month,
      year: parsedDate.year,
      reason: input.reason.trim(),
      status: "PENDING",
      approvedByName: null,
      approvedAt: null,
      rejectionReason: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    this.fallbackOvertimes.set(id, dto);
    return dto;
  }

  public static async approveOvertime(id: string, actor: AuthUser): Promise<OvertimeRequestDto> {
    if (!isHrOrManager(actor)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Bạn không có thẩm quyền phê duyệt đơn làm thêm giờ (tăng ca)."
      );
    }

    const now = new Date();
    let updatedDto: OvertimeRequestDto;
    let notifyUserId: string | null | undefined;

    if (isUuid(id)) {
      try {
        const existing = await prisma.overtimeRequest.findUnique({
          where: { id },
          include: { employee: true },
        });
        if (!existing) {
          throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy đơn tăng ca yêu cầu.");
        }
        if (existing.status !== "PENDING") {
          throw new AppError(
            409,
            "INVALID_STATE_TRANSITION",
            `Đơn tăng ca đang ở trạng thái ${existing.status}, không thể phê duyệt.`
          );
        }
        if (existing.employeeId === actor.employeeId) {
          throw new AppError(
            403,
            "ANTI_SELF_APPROVAL",
            "Không thể tự phê duyệt đơn tăng ca của chính mình."
          );
        }
        // Kiểm tra kỳ lương đã LOCKED/PAID
        const payrollPeriod = await prisma.payrollPeriod.findUnique({
          where: { month_year: { month: existing.month, year: existing.year } },
          select: { status: true },
        }).catch(() => null);
        if (payrollPeriod && (payrollPeriod.status === "LOCKED" || payrollPeriod.status === "PAID")) {
          throw new AppError(
            409,
            "PAYROLL_PERIOD_LOCKED",
            `Kỳ lương tháng ${existing.month}/${existing.year} đã ${payrollPeriod.status === "PAID" ? "chi trả" : "khóa"}, không thể phê duyệt đơn tăng ca.`
          );
        }

        const row = await prisma.overtimeRequest.update({
          where: { id },
          data: {
            status: "APPROVED",
            approvedByUserId: isUuid(actor.id) ? actor.id : null,
            approvedAt: now,
            rejectionReason: null,
          },
          include: {
            employee: {
              include: {
                assignments: {
                  orderBy: { startDate: "desc" },
                  include: { unit: true, position: true },
                },
              },
            },
          },
        });
        notifyUserId = row.employee?.userId;
        updatedDto = this.mapDbOvertimeToDto(row);
        updatedDto.approvedByName = actor.fullName;
      } catch (err) {
        if (err instanceof AppError) throw err;
        if (!isDbFallbackError(err) || process.env["NODE_ENV"] === "production") throw err;
        updatedDto = this.approveFallbackOvertime(id, actor, now);
      }
    } else {
      updatedDto = this.approveFallbackOvertime(id, actor, now);
    }

    initEventSubscribers();
    await DomainEventBus.getInstance().publish({
      id: crypto.randomUUID(),
      name: DOMAIN_EVENTS.OVERTIME_APPROVED,
      timestamp: now.toISOString(),
      aggregateId: updatedDto.id,
      payload: {
        overtimeId: updatedDto.id,
        employeeId: updatedDto.employeeId,
        employeeCode: updatedDto.employeeCode,
        employeeName: updatedDto.employeeName,
        workDate: updatedDto.workDate,
        hours: updatedDto.hours,
        dayType: updatedDto.dayType,
        multiplier: updatedDto.multiplier,
        totalAmount: updatedDto.totalAmount,
        taxExemptAmount: updatedDto.taxExemptAmount,
        month: updatedDto.month,
        year: updatedDto.year,
        approvedAt: updatedDto.approvedAt || now.toISOString(),
      },
      metadata: {
        actorId: actor.id,
        actorRole: actor.roles[0],
        source: "REWARDS_OVERTIME_SERVICE",
      },
    });

    await this.tryNotifyUser(
      notifyUserId,
      `Đơn tăng ca ngày ${updatedDto.workDate} đã được duyệt`,
      `Đơn tăng ca ${updatedDto.hours} giờ (${updatedDto.multiplier * 100}%) với tiền công ${updatedDto.totalAmount.toLocaleString("vi-VN")}đ sẽ tự động cộng vào kỳ lương tháng ${updatedDto.month}/${updatedDto.year}.`,
      { overtimeId: updatedDto.id, month: updatedDto.month, year: updatedDto.year }
    );

    return updatedDto;
  }

  private static approveFallbackOvertime(
    id: string,
    actor: AuthUser,
    now: Date
  ): OvertimeRequestDto {
    this.ensureFallbackSeeded();
    const existing = this.fallbackOvertimes.get(id);
    if (!existing) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy đơn tăng ca yêu cầu.");
    }
    if (existing.status !== "PENDING") {
      throw new AppError(
        409,
        "INVALID_STATE_TRANSITION",
        `Đơn tăng ca đang ở trạng thái ${existing.status}, không thể phê duyệt.`
      );
    }
    if (existing.employeeId === actor.employeeId || existing.employeeCode === actor.employeeCode) {
      throw new AppError(
        403,
        "ANTI_SELF_APPROVAL",
        "Không thể tự phê duyệt đơn tăng ca của chính mình."
      );
    }
    const updated: OvertimeRequestDto = {
      ...existing,
      status: "APPROVED",
      approvedByName: actor.fullName,
      approvedAt: now.toISOString(),
      rejectionReason: null,
      updatedAt: now.toISOString(),
    };
    this.fallbackOvertimes.set(id, updated);
    return updated;
  }

  public static async rejectOvertime(
    id: string,
    actor: AuthUser,
    reason?: string
  ): Promise<OvertimeRequestDto> {
    if (!isHrOrManager(actor)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Bạn không có thẩm quyền từ chối đơn làm thêm giờ (tăng ca)."
      );
    }
    const rejectionReason = reason?.trim() || "Không nằm trong kế hoạch phân công làm thêm giờ.";
    const now = new Date();

    if (isUuid(id)) {
      try {
        const existing = await prisma.overtimeRequest.findUnique({ where: { id } });
        if (!existing) {
          throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy đơn tăng ca yêu cầu.");
        }
        if (existing.status !== "PENDING") {
          throw new AppError(
            409,
            "INVALID_STATE_TRANSITION",
            `Đơn tăng ca đang ở trạng thái ${existing.status}, không thể từ chối.`
          );
        }
        const row = await prisma.overtimeRequest.update({
          where: { id },
          data: {
            status: "REJECTED",
            rejectionReason,
            approvedByUserId: isUuid(actor.id) ? actor.id : null,
            approvedAt: now,
          },
          include: {
            employee: {
              include: {
                assignments: {
                  orderBy: { startDate: "desc" },
                  include: { unit: true, position: true },
                },
              },
            },
          },
        });
        await this.tryNotifyUser(
          row.employee?.userId,
          `Đơn tăng ca ngày ${formatYmd(row.workDate)} bị từ chối`,
          `Đơn tăng ca của bạn chưa được phê duyệt. Lý do: ${rejectionReason}`,
          { overtimeId: row.id }
        );
        return this.mapDbOvertimeToDto(row);
      } catch (err) {
        if (err instanceof AppError) throw err;
        if (!isDbFallbackError(err) || process.env["NODE_ENV"] === "production") throw err;
      }
    }

    this.ensureFallbackSeeded();
    const existing = this.fallbackOvertimes.get(id);
    if (!existing) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy đơn tăng ca yêu cầu.");
    }
    if (existing.status !== "PENDING") {
      throw new AppError(
        409,
        "INVALID_STATE_TRANSITION",
        `Đơn tăng ca đang ở trạng thái ${existing.status}, không thể từ chối.`
      );
    }
    const updated: OvertimeRequestDto = {
      ...existing,
      status: "REJECTED",
      rejectionReason,
      approvedByName: actor.fullName,
      approvedAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    this.fallbackOvertimes.set(id, updated);
    return updated;
  }

  public static async deleteOvertime(id: string, actor: AuthUser): Promise<{ id: string }> {
    const canManageAll = isHrOrManager(actor);

    if (isUuid(id)) {
      try {
        const existing = await prisma.overtimeRequest.findUnique({ where: { id } });
        if (!existing) {
          throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy đơn tăng ca yêu cầu.");
        }
        if (!canManageAll && existing.employeeId !== actor.employeeId) {
          throw new AppError(403, "FORBIDDEN", "Bạn chỉ có thể hủy đơn tăng ca của chính mình.");
        }
        if (existing.status === "APPROVED" || existing.status === "PAID") {
          throw new AppError(
            409,
            "RECORD_LOCKED",
            "Không thể hủy đơn tăng ca đã phê duyệt hoặc đã quyết toán lương."
          );
        }
        await prisma.overtimeRequest.delete({ where: { id } });
        return { id };
      } catch (err) {
        if (err instanceof AppError) throw err;
        if (!isDbFallbackError(err) || process.env["NODE_ENV"] === "production") throw err;
      }
    }

    this.ensureFallbackSeeded();
    const existing = this.fallbackOvertimes.get(id);
    if (!existing) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy đơn tăng ca yêu cầu.");
    }
    if (
      !canManageAll &&
      existing.employeeId !== actor.employeeId &&
      existing.employeeCode !== actor.employeeCode
    ) {
      throw new AppError(403, "FORBIDDEN", "Bạn chỉ có thể hủy đơn tăng ca của chính mình.");
    }
    if (existing.status === "APPROVED" || existing.status === "PAID") {
      throw new AppError(
        409,
        "RECORD_LOCKED",
        "Không thể hủy đơn tăng ca đã phê duyệt hoặc đã quyết toán lương."
      );
    }
    this.fallbackOvertimes.delete(id);
    return { id };
  }

  // ===========================================================================
  // 3. PAYROLL INTEGRATION & PERIOD SUMMARY
  // ===========================================================================

  public static async getApprovedTotalsForEmployee(
    employeeId: string,
    employeeCode: string,
    month: number,
    year: number,
    { allowOfflineFallback = true }: { allowOfflineFallback?: boolean } = {},
  ): Promise<{
    achievementBonus: number;
    overtimeWorkHours: number;
    overtimeWorkPay: number;
    overtimeTaxExemptAmount: number;
  }> {
    if (isUuid(employeeId)) {
      try {
        const [rewardAgg, otAgg] = await Promise.all([
          prisma.rewardRecord.aggregate({
            where: {
              employeeId,
              month,
              year,
              status: { in: ["APPROVED", "PAID"] },
            },
            _sum: { amount: true },
          }),
          prisma.overtimeRequest.aggregate({
            where: {
              employeeId,
              month,
              year,
              status: { in: ["APPROVED", "PAID"] },
            },
            _sum: { hours: true, totalAmount: true, taxExemptAmount: true },
          }),
        ]);

        return {
          achievementBonus: Math.round(Number(rewardAgg._sum.amount || 0)),
          overtimeWorkHours: Math.round(Number(otAgg._sum.hours || 0) * 100) / 100,
          overtimeWorkPay: Math.round(Number(otAgg._sum.totalAmount || 0)),
          overtimeTaxExemptAmount: Math.round(Number(otAgg._sum.taxExemptAmount || 0)),
        };
      } catch (err) {
        if (!allowOfflineFallback) throw err;
        if (!isDbFallbackError(err) || process.env["NODE_ENV"] === "production") {
          return {
            achievementBonus: 0,
            overtimeWorkHours: 0,
            overtimeWorkPay: 0,
            overtimeTaxExemptAmount: 0,
          };
        }
      }
    }

    if (!allowOfflineFallback) {
      throw new AppError(422, "INVALID_EMPLOYEE_ID", "Mã hồ sơ nhân sự không hợp lệ để tính lương.");
    }

    if (process.env["NODE_ENV"] === "production") {
      return {
        achievementBonus: 0,
        overtimeWorkHours: 0,
        overtimeWorkPay: 0,
        overtimeTaxExemptAmount: 0,
      };
    }

    this.ensureFallbackSeeded();
    let achievementBonus = 0;
    let overtimeWorkHours = 0;
    let overtimeWorkPay = 0;
    let overtimeTaxExemptAmount = 0;

    for (const r of this.fallbackRewards.values()) {
      if (
        (r.employeeId === employeeId || (employeeCode && r.employeeCode === employeeCode)) &&
        r.month === month &&
        r.year === year &&
        (r.status === "APPROVED" || r.status === "PAID")
      ) {
        achievementBonus += r.amount;
      }
    }

    for (const o of this.fallbackOvertimes.values()) {
      if (
        (o.employeeId === employeeId || (employeeCode && o.employeeCode === employeeCode)) &&
        o.month === month &&
        o.year === year &&
        (o.status === "APPROVED" || o.status === "PAID")
      ) {
        overtimeWorkHours += o.hours;
        overtimeWorkPay += o.totalAmount;
        overtimeTaxExemptAmount += o.taxExemptAmount;
      }
    }

    return {
      achievementBonus: Math.round(achievementBonus),
      overtimeWorkHours: Math.round(overtimeWorkHours * 100) / 100,
      overtimeWorkPay: Math.round(overtimeWorkPay),
      overtimeTaxExemptAmount: Math.round(overtimeTaxExemptAmount),
    };
  }

  public static async getSummary(
    month: number,
    year: number,
    user: AuthUser
  ): Promise<RewardsOvertimeSummaryDto> {
    const canManageAll = isHrOrManager(user);
    const [allOrOwnRewards, recognitionWall, allOrOwnOvertimes] = await Promise.all([
      this.listRewards({ month, year, scope: canManageAll ? "all" : "own" }, user),
      this.listRewards({ month, year, scope: "recognition" }, user),
      this.listOvertimes({ month, year, scope: canManageAll ? "all" : "own" }, user),
    ]);

    const approvedRewards = allOrOwnRewards.filter(
      (r) => r.status === "APPROVED" || r.status === "PAID"
    );
    const pendingRewardsCount = allOrOwnRewards.filter((r) => r.status === "PENDING").length;

    const approvedOvertimes = allOrOwnOvertimes.filter(
      (o) => o.status === "APPROVED" || o.status === "PAID"
    );
    const pendingOvertimeCount = allOrOwnOvertimes.filter((o) => o.status === "PENDING").length;

    const myId = user.employeeId || "";
    const myCode = user.employeeCode || "";
    const isMine = (item: { employeeId: string; employeeCode: string }) =>
      Boolean((myId && item.employeeId === myId) || (myCode && item.employeeCode === myCode));

    const myApprovedRewardsAmount = approvedRewards
      .filter(isMine)
      .reduce((sum, r) => sum + r.amount, 0);
    const myApprovedOvertimeAmount = approvedOvertimes
      .filter(isMine)
      .reduce((sum, o) => sum + o.totalAmount, 0);
    const myMonthlyOvertimeHours =
      Math.round(
        allOrOwnOvertimes
          .filter(
            (o) =>
              isMine(o) &&
              (o.status === "PENDING" || o.status === "APPROVED" || o.status === "PAID")
          )
          .reduce((sum, o) => sum + o.hours, 0) * 100
      ) / 100;

    // Thống kê theo đơn vị
    const deptMap = new Map<
      string,
      { rewardAmount: number; overtimeAmount: number; overtimeHours: number; employees: Set<string> }
    >();

    for (const r of approvedRewards) {
      const entry = deptMap.get(r.departmentName) || {
        rewardAmount: 0,
        overtimeAmount: 0,
        overtimeHours: 0,
        employees: new Set<string>(),
      };
      entry.rewardAmount += r.amount;
      entry.employees.add(r.employeeId);
      deptMap.set(r.departmentName, entry);
    }

    for (const o of approvedOvertimes) {
      const entry = deptMap.get(o.departmentName) || {
        rewardAmount: 0,
        overtimeAmount: 0,
        overtimeHours: 0,
        employees: new Set<string>(),
      };
      entry.overtimeAmount += o.totalAmount;
      entry.overtimeHours += o.hours;
      entry.employees.add(o.employeeId);
      deptMap.set(o.departmentName, entry);
    }

    const departmentBreakdown = Array.from(deptMap.entries())
      .map(([departmentName, val]) => ({
        departmentName,
        rewardAmount: Math.round(val.rewardAmount),
        overtimeAmount: Math.round(val.overtimeAmount),
        overtimeHours: Math.round(val.overtimeHours * 100) / 100,
        recipientCount: val.employees.size,
      }))
      .sort((a, b) => b.rewardAmount + b.overtimeAmount - (a.rewardAmount + a.overtimeAmount));

    return {
      month,
      year,
      totalApprovedRewardsAmount: Math.round(
        approvedRewards.reduce((sum, r) => sum + r.amount, 0)
      ),
      totalApprovedRewardsCount: approvedRewards.length,
      pendingRewardsCount,
      totalApprovedOvertimeAmount: Math.round(
        approvedOvertimes.reduce((sum, o) => sum + o.totalAmount, 0)
      ),
      totalApprovedOvertimeHours:
        Math.round(approvedOvertimes.reduce((sum, o) => sum + o.hours, 0) * 100) / 100,
      totalOvertimeTaxExemptAmount: Math.round(
        approvedOvertimes.reduce((sum, o) => sum + o.taxExemptAmount, 0)
      ),
      pendingOvertimeCount,
      myMonthlyOvertimeHours,
      monthlyOvertimeLimitHours: MONTHLY_OVERTIME_LIMIT_HOURS,
      myApprovedRewardsAmount: Math.round(myApprovedRewardsAmount),
      myApprovedOvertimeAmount: Math.round(myApprovedOvertimeAmount),
      recognitionWall: recognitionWall.slice(0, 6),
      departmentBreakdown,
    };
  }
}
