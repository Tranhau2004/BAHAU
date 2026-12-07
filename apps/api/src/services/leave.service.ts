import { prisma, Prisma } from "@bahau/database";
import { AppError } from "../middlewares/error.middleware.js";
import { LeaveLedgerService } from "./leave-ledger.service.js";
import { UnitService } from "./unit.service.js";
import { WorkflowService } from "./workflow.service.js";
import { AttendanceService } from "./attendance.service.js";
import type {
  AuthUser,
  CreateLeaveRequestInput,
  LeaveDayCountQuery,
  LeaveRequestDto,
  LeaveRequestDetailDto,
  LeaveBalanceDto,
  LeaveLedgerEntryDto,
  CreateTripRequestInput,
  BusinessTripDto,
  BusinessTripDetailDto,
} from "@bahau/contracts";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Các ngày lễ cố định theo Bộ luật Lao động Việt Nam (MM-DD)
const FIXED_VN_HOLIDAYS = new Set(["01-01", "04-30", "05-01", "09-02"]);

function isDbConnectionError(err: any): boolean {
  return Boolean(
    err?.code === "P1001" ||
      err?.code === "P1002" ||
      err?.code === "P1008" ||
      err?.message?.includes("connect") ||
      err?.message?.includes("Can't reach database")
  );
}

function getCurrentVnYear(): number {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).getUTCFullYear();
}

function getVnYearFromDate(date: Date): number {
  return new Date(date.getTime() + 7 * 60 * 60 * 1000).getUTCFullYear();
}

function parseCalendarDate(dateStr: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    throw new AppError(422, "INVALID_DATE_RANGE", `Định dạng ngày không hợp lệ: ${dateStr}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new AppError(422, "INVALID_DATE_RANGE", `Ngày lịch không tồn tại: ${dateStr}`);
  }
  return date;
}

function validateBaseDays(startDate: Date, endDate: Date, totalDays: number): number {
  if (endDate < startDate) {
    throw new AppError(422, "INVALID_DATE_RANGE", "Ngày kết thúc không được nhỏ hơn ngày bắt đầu.");
  }
  if (
    !Number.isFinite(totalDays) ||
    totalDays < 0.5 ||
    totalDays > 365 ||
    Math.abs(totalDays * 2 - Math.round(totalDays * 2)) >= 1e-9
  ) {
    throw new AppError(422, "VALIDATION_FAILED", "Số ngày đăng ký phải từ 0.5 đến 365 và là bội số của 0.5.");
  }
  const calendarDays = Math.floor((endDate.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000)) + 1;
  if (totalDays > calendarDays) {
    throw new AppError(
      422,
      "INVALID_TOTAL_DAYS",
      `Số ngày đăng ký (${totalDays}) không được vượt quá số ngày lịch trong khoảng đã chọn (${calendarDays} ngày).`
    );
  }
  if (totalDays === 0.5 && calendarDays !== 1) {
    throw new AppError(
      422,
      "INVALID_TOTAL_DAYS",
      "Nghỉ/công tác nửa ngày (0.5 ngày) phải có ngày bắt đầu và ngày kết thúc trong cùng một ngày."
    );
  }
  return calendarDays;
}

async function countLeaveDays(
  tx: Prisma.TransactionClient,
  employeeId: string,
  leaveType: string,
  startDate: Date,
  endDate: Date,
): Promise<number> {
  const calendarDays = Math.floor((endDate.getTime() - startDate.getTime()) / 86_400_000) + 1;
  if (leaveType === "MATERNITY") {
    return calendarDays;
  }

  const holidayRecords = await tx.attendanceRecord.findMany({
    where: {
      employeeId,
      status: "HOLIDAY",
      workDate: { gte: startDate, lte: endDate },
    },
    select: { workDate: true },
  });

  const holidayDates = new Set(holidayRecords.map((r) => r.workDate.toISOString().slice(0, 10)));
  for (let year = startDate.getUTCFullYear(); year <= endDate.getUTCFullYear(); year++) {
    for (const monthDay of FIXED_VN_HOLIDAYS) {
      const date = `${String(year).padStart(4, "0")}-${monthDay}`;
      const holiday = new Date(`${date}T00:00:00Z`);
      if (holiday >= startDate && holiday <= endDate) holidayDates.add(date);
    }
  }

  let weekdays = Math.floor(calendarDays / 7) * 5;
  for (let i = 0; i < calendarDays % 7; i++) {
    const weekDay = (startDate.getUTCDay() + i) % 7;
    if (weekDay > 0 && weekDay < 6) weekdays++;
  }
  for (const date of holidayDates) {
    const weekDay = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekDay > 0 && weekDay < 6) weekdays--;
  }
  return weekdays;
}

async function validateLeaveDaysAgainstWorkingCalendar(
  tx: Prisma.TransactionClient,
  employeeId: string,
  leaveType: string,
  startDate: Date,
  endDate: Date,
  totalDays: number,
): Promise<void> {
  validateBaseDays(startDate, endDate, totalDays);
  if (leaveType === "MATERNITY") return;
  const workingDays = await countLeaveDays(tx, employeeId, leaveType, startDate, endDate);

  if (workingDays === 0) {
    throw new AppError(
      422,
      "INVALID_DATE_RANGE",
      "Khoảng thời gian chọn chỉ bao gồm ngày cuối tuần hoặc ngày lễ theo quy định, không thể tạo đơn nghỉ phép."
    );
  }

  if (totalDays > workingDays) {
    throw new AppError(
      422,
      "INVALID_TOTAL_DAYS",
      `Số ngày nghỉ (${totalDays}) không được vượt quá số ngày làm việc thực tế trong khoảng đã chọn (${workingDays} ngày).`
    );
  }

  if (totalDays < Math.max(0.5, workingDays - 1)) {
    throw new AppError(
      422,
      "INVALID_TOTAL_DAYS",
      `Số ngày nghỉ (${totalDays}) không khớp với số ngày làm việc trong khoảng thời gian đã chọn (${workingDays} ngày).`
    );
  }
}

async function lockEmployeeInTx(tx: Prisma.TransactionClient, employeeId: string): Promise<void> {
  if (UUID_REGEX.test(employeeId) && typeof (tx as any).$executeRaw === "function") {
    await tx.$executeRaw`SELECT id FROM employees WHERE id = ${employeeId}::uuid FOR UPDATE`;
  }
}

async function lockWorkflowInstanceInTx(tx: Prisma.TransactionClient, instanceId: string): Promise<void> {
  if (UUID_REGEX.test(instanceId) && typeof (tx as any).$executeRaw === "function") {
    await tx.$executeRaw`SELECT id FROM workflow_instances WHERE id = ${instanceId}::uuid FOR UPDATE`;
  }
}

async function assertNoOverlappingRequests(
  tx: Prisma.TransactionClient,
  employeeId: string,
  startDate: Date,
  endDate: Date
): Promise<void> {
  const [overlappingLeave, overlappingTrip] = await Promise.all([
    tx.leaveRequest.findFirst({
      where: {
        employeeId,
        status: { in: ["PENDING", "APPROVED"] },
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
      select: { id: true, startDate: true, endDate: true },
    }),
    tx.businessTripRequest.findFirst({
      where: {
        employeeId,
        status: { in: ["PENDING", "APPROVED"] },
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
      select: { id: true, startDate: true, endDate: true },
    }),
  ]);

  if (overlappingLeave || overlappingTrip) {
    throw new AppError(
      409,
      "OVERLAPPING_REQUEST",
      "Khoảng thời gian đăng ký trùng với đơn nghỉ phép hoặc công tác đang chờ duyệt/đã duyệt."
    );
  }
}

async function isUnitHeadManagingEmployee(
  currentUser: AuthUser,
  targetEmployeeId: string
): Promise<boolean> {
  if (!currentUser.roles.includes("ROLE_UNIT_HEAD") || !currentUser.unitsManaged?.length) {
    return false;
  }

  const [unitTrees, assignments] = await Promise.all([
    Promise.all(Array.from(new Set(currentUser.unitsManaged)).map((uid) => UnitService.getDescendantUnitIds(uid))),
    prisma.employmentAssignment.findMany({
      where: {
        employeeId: targetEmployeeId,
        assignmentType: { in: ["PRIMARY", "CONCURRENT"] },
        status: "ACTIVE",
      },
      select: { unitId: true },
    }),
  ]);

  const managedSet = new Set<string>();
  for (const tree of unitTrees) {
    for (const id of tree) managedSet.add(id);
  }

  return assignments.some((a) => managedSet.has(a.unitId));
}

export class LeaveService {
  static async findSubstitutes(currentUser: AuthUser, search: string) {
    if (!currentUser.employeeId) {
      throw new AppError(403, "FORBIDDEN", "Tài khoản hiện tại chưa được gán hồ sơ nhân sự.");
    }
    return prisma.employee.findMany({
      where: {
        id: { not: currentUser.employeeId },
        employmentStatus: { notIn: ["RESIGNED", "RETIRED"] },
        OR: [
          { fullName: { contains: search, mode: "insensitive" } },
          { employeeCode: { contains: search, mode: "insensitive" } },
        ],
      },
      orderBy: [{ fullName: "asc" }, { employeeCode: "asc" }],
      take: 30,
      select: { id: true, fullName: true, employeeCode: true },
    });
  }

  static async getLeaveEvidence(id: string, currentUser: AuthUser) {
    await this.getLeaveRequestById(id, currentUser);
    const evidence = await prisma.leaveRequestEvidence.findUnique({ where: { leaveRequestId: id } });
    if (!evidence) throw new AppError(404, "RESOURCE_NOT_FOUND", "Đơn nghỉ phép không có minh chứng đính kèm.");
    return evidence;
  }
  static async getLeaveDayCount(currentUser: AuthUser, query: LeaveDayCountQuery): Promise<{ days: number }> {
    if (!currentUser.employeeId) {
      throw new AppError(403, "FORBIDDEN", "Tài khoản hiện tại chưa được gán hồ sơ nhân sự.");
    }
    const startDate = parseCalendarDate(query.startDate);
    const endDate = parseCalendarDate(query.endDate);
    if (endDate < startDate) {
      throw new AppError(422, "INVALID_DATE_RANGE", "Ngày kết thúc không được nhỏ hơn ngày bắt đầu.");
    }
    const days = await countLeaveDays(prisma, currentUser.employeeId, query.leaveType, startDate, endDate);
    return { days };
  }

  static async getSchoolLeaveLedger(year: number, limit?: number, page = 1) {
    const where = { year };
    const [entries, total] = await prisma.$transaction([
      prisma.leaveLedger.findMany({
        where, skip: limit ? (page - 1) * limit : undefined, take: limit,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: { employee: { select: { employeeCode: true, fullName: true } } },
      }),
      prisma.leaveLedger.count({ where }),
    ]);
    return {
      total,
      entries: entries.map((entry) => ({
        id: entry.id,
        employeeCode: entry.employee.employeeCode,
        fullName: entry.employee.fullName,
        action: entry.action,
        amount: Number(entry.amount),
        balanceAfter: Number(entry.balanceAfter),
        createdAt: entry.createdAt.toISOString(),
      })),
    };
  }
  /**
   * Tạo đơn xin nghỉ phép mới kèm tạm giữ phép trên Sổ cái và kích hoạt Workflow
   */
  public static async createLeaveRequest(
    currentUser: AuthUser,
    input: CreateLeaveRequestInput,
    evidence?: { filename: string; mediaType: string; bytes: Uint8Array<ArrayBuffer> },
  ): Promise<LeaveRequestDto> {
    if (!currentUser.employeeId) {
      throw new AppError(403, "FORBIDDEN", "Tài khoản hiện tại chưa được gán hồ sơ nhân sự.");
    }

    const employeeId = currentUser.employeeId;

    if (input.substituteEmployeeId && input.substituteEmployeeId === employeeId) {
      throw new AppError(422, "INVALID_SUBSTITUTE", "Không thể chọn chính mình làm người thay thế.");
    }

    const startDate = parseCalendarDate(input.startDate);
    const endDate = parseCalendarDate(input.endDate);
    validateBaseDays(startDate, endDate, input.totalDays);

    const targetYear = getVnYearFromDate(startDate);

    try {
      return await prisma.$transaction(async (tx) => {
        await lockEmployeeInTx(tx, employeeId);

        const applicant = await tx.employee.findUnique({
          where: { id: employeeId },
          select: { id: true, employmentStatus: true },
        });
        if (!applicant || ["RESIGNED", "RETIRED"].includes(applicant.employmentStatus)) {
          throw new AppError(403, "FORBIDDEN", "Hồ sơ nhân sự không ở trạng thái đang công tác.");
        }

        if (input.substituteEmployeeId) {
          const substitute = await tx.employee.findUnique({
            where: { id: input.substituteEmployeeId },
            select: { id: true, employmentStatus: true },
          });
          if (!substitute) {
            throw new AppError(422, "INVALID_SUBSTITUTE", "Người thay thế được chọn không tồn tại.");
          }
          if (["RESIGNED", "RETIRED"].includes(substitute.employmentStatus)) {
            throw new AppError(422, "INVALID_SUBSTITUTE", "Người thay thế đã nghỉ việc/nghỉ hưu.");
          }
        }

        // 1. Kiểm tra kỳ công bị khóa trước khi tạo đơn
        try {
          const lockedPeriod = await tx.attendancePeriod.findFirst({
            where: {
              isLocked: true,
              startDate: { lte: endDate },
              endDate: { gte: startDate },
            },
            select: { month: true, year: true },
          });
          if (lockedPeriod) {
            throw new AppError(
              409,
              "PERIOD_LOCKED",
              `Kỳ công tháng ${lockedPeriod.month}/${lockedPeriod.year} đã bị khóa. Không thể tạo đơn nghỉ phép trong kỳ đã chốt.`
            );
          }
        } catch (err) {
          if (err instanceof AppError) throw err;
          if (isDbConnectionError(err)) {
            // DB offline: allow request to proceed (best-effort check)
          } else throw err;
        }

        // 2. Kiểm tra ngày làm việc thực tế, ngày lễ, nửa ngày
        await validateLeaveDaysAgainstWorkingCalendar(
          tx,
          employeeId,
          input.leaveType,
          startDate,
          endDate,
          input.totalDays
        );

        // 3. Kiểm tra trùng lặp thời gian với đơn nghỉ phép / công tác PENDING hoặc APPROVED
        await assertNoOverlappingRequests(tx, employeeId, startDate, endDate);

        // 4. Kiểm tra số dư phép trong transaction nếu là nghỉ phép năm
        if (input.leaveType === "ANNUAL") {
          const balance = await LeaveLedgerService.getBalance(employeeId, targetYear, tx);
          if (balance.remaining < input.totalDays) {
            throw new AppError(
              422,
              "INSUFFICIENT_LEAVE_BALANCE",
              `Số dư phép năm ${targetYear} không đủ. Bạn còn ${balance.remaining} ngày nhưng xin nghỉ ${input.totalDays} ngày.`
            );
          }
        }

        // 5. Tạo bản ghi đơn nghỉ phép
        const leave = await tx.leaveRequest.create({
          data: {
            employeeId,
            leaveType: input.leaveType as any,
            startDate,
            endDate,
            totalDays: input.totalDays,
            reason: input.reason,
            substituteEmployeeId: input.substituteEmployeeId || null,
            status: "PENDING",
            evidence: evidence ? { create: evidence } : undefined,
          },
          include: {
            employee: { select: { fullName: true, employeeCode: true } },
            substituteEmployee: { select: { fullName: true } },
          },
        });

        // 6. Nếu là phép năm -> Ghi nhận TẠM GIỮ trên Sổ cái (HOLD) trong cùng transaction
        if (input.leaveType === "ANNUAL") {
          await LeaveLedgerService.recordHold(employeeId, input.totalDays, leave.id, targetYear, tx);
        }

        // 7. Kích hoạt chuỗi Workflow phê duyệt phân cấp trong cùng transaction
        const wfInstanceId = await WorkflowService.startLeaveWorkflow(employeeId, leave.id, input.totalDays, tx);

        return {
          id: leave.id,
          employeeId: leave.employeeId,
          employeeName: leave.employee.fullName,
          employeeCode: leave.employee.employeeCode,
          leaveType: leave.leaveType as any,
          startDate: input.startDate,
          endDate: input.endDate,
          totalDays: Number(leave.totalDays),
          reason: leave.reason,
          substituteEmployeeId: leave.substituteEmployeeId,
          substituteEmployeeName: leave.substituteEmployee?.fullName || null,
          evidenceFilename: evidence?.filename ?? null,
          workflowInstanceId: wfInstanceId,
          status: leave.status as any,
          createdAt: leave.createdAt.toISOString(),
        };
      });
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối tới cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Lấy danh sách các đơn nghỉ phép của bản thân (giới hạn phân trang an toàn)
   */
  public static async getMyLeaveRequests(
    currentUser: AuthUser,
    limit = 50,
    page = 1
  ): Promise<LeaveRequestDto[]> {
    if (!currentUser.employeeId) {
      throw new AppError(403, "FORBIDDEN", "Tài khoản hiện tại chưa được gán hồ sơ nhân sự.");
    }

    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit || 50)));
    const safePage = Math.min(1000, Math.max(1, Math.floor(page || 1)));
    const skip = (safePage - 1) * safeLimit;

    try {
      const leaves = await prisma.leaveRequest.findMany({
        where: { employeeId: currentUser.employeeId },
        orderBy: { createdAt: "desc" },
        skip,
        take: safeLimit,
        include: {
          employee: { select: { fullName: true, employeeCode: true } },
          substituteEmployee: { select: { fullName: true } },
          evidence: { select: { filename: true } },
        },
      });

      return leaves.map((l) => ({
        id: l.id,
        employeeId: l.employeeId,
        employeeName: l.employee.fullName,
        employeeCode: l.employee.employeeCode,
        leaveType: l.leaveType as any,
        startDate: l.startDate.toISOString().split("T")[0],
        endDate: l.endDate.toISOString().split("T")[0],
        totalDays: Number(l.totalDays),
        reason: l.reason,
        substituteEmployeeId: l.substituteEmployeeId,
        substituteEmployeeName: l.substituteEmployee?.fullName || null,
        evidenceFilename: l.evidence?.filename ?? null,
        workflowInstanceId: l.workflowInstanceId || null,
        status: l.status as any,
        createdAt: l.createdAt.toISOString(),
      }));
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Lấy chi tiết một đơn nghỉ phép kèm theo thông tin tiến trình phê duyệt (Timeline)
   */
  public static async getLeaveRequestById(
    id: string,
    currentUser: AuthUser
  ): Promise<LeaveRequestDetailDto> {
    try {
      const leave = await prisma.leaveRequest.findUnique({
        where: { id },
        include: {
          employee: { select: { fullName: true, employeeCode: true } },
          substituteEmployee: { select: { fullName: true } },
          evidence: { select: { filename: true } },
        },
      });

      if (!leave) {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy đơn nghỉ phép yêu cầu.");
      }

      // Kiểm tra quyền xem (Chống IDOR & Cross-Unit Data Exposure)
      const isOwner = Boolean(currentUser.employeeId && leave.employeeId === currentUser.employeeId);
      const isGlobalHR = currentUser.roles.some((r) =>
        ["ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r)
      );

      const isUnitHeadOfEmployee = !isOwner && !isGlobalHR
        ? await isUnitHeadManagingEmployee(currentUser, leave.employeeId)
        : false;

      if (!isOwner && !isGlobalHR && !isUnitHeadOfEmployee) {
        throw new AppError(403, "FORBIDDEN", "Bạn không có quyền xem thông tin đơn này.");
      }

      let workflowDetail;
      if (leave.workflowInstanceId) {
        workflowDetail = await WorkflowService.getInstanceDetails(leave.workflowInstanceId, currentUser);
      }

      return {
        id: leave.id,
        employeeId: leave.employeeId,
        employeeName: leave.employee.fullName,
        employeeCode: leave.employee.employeeCode,
        leaveType: leave.leaveType as any,
        startDate: leave.startDate.toISOString().split("T")[0],
        endDate: leave.endDate.toISOString().split("T")[0],
        totalDays: Number(leave.totalDays),
        reason: leave.reason,
        substituteEmployeeId: leave.substituteEmployeeId,
        substituteEmployeeName: leave.substituteEmployee?.fullName || null,
        evidenceFilename: leave.evidence?.filename ?? null,
        workflowInstanceId: leave.workflowInstanceId || null,
        status: leave.status as any,
        createdAt: leave.createdAt.toISOString(),
        workflow: workflowDetail,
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
   * Hủy đơn xin nghỉ phép (PENDING hoặc APPROVED) nguyên tử & hoàn phép Idempotent (chống hoàn phép 2 lần)
   */
  public static async cancelLeaveRequest(id: string, currentUser: AuthUser): Promise<void> {
    try {
      await prisma.$transaction(async (tx) => {
        const initial = await tx.leaveRequest.findUnique({
          where: { id },
          select: { id: true, employeeId: true, workflowInstanceId: true },
        });

        if (!initial) {
          throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy đơn nghỉ phép cần hủy.");
        }

        // Tuần tự hóa lock order: workflow_instances -> employees
        if (initial.workflowInstanceId) {
          await lockWorkflowInstanceInTx(tx, initial.workflowInstanceId);
        }
        await lockEmployeeInTx(tx, initial.employeeId);

        const leave = await tx.leaveRequest.findUnique({
          where: { id },
        });

        if (!leave) {
          throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy đơn nghỉ phép cần hủy.");
        }

        const isOwner = Boolean(currentUser.employeeId && currentUser.employeeId === leave.employeeId);
        const isHR = currentUser.roles.some((r) =>
          ["ROLE_HR_OFFICER"].includes(r)
        );
        if (!isOwner && !isHR) {
          throw new AppError(403, "FORBIDDEN", "Bạn không có quyền hủy đơn nghỉ phép của cán bộ khác.");
        }

        if (leave.status === "CANCELLED") {
          throw new AppError(409, "CONFLICT_STATE", "Đơn nghỉ phép đã được hủy trước đó.");
        }

        if (leave.status !== "PENDING" && leave.status !== "APPROVED") {
          throw new AppError(
            422,
            "INVALID_STATE",
            "Chỉ có thể hủy đơn khi đang chờ phê duyệt (PENDING) hoặc đã duyệt (APPROVED)."
          );
        }

        const previousStatus = leave.status;

        const updated = await tx.leaveRequest.updateMany({
          where: { id, status: previousStatus },
          data: { status: "CANCELLED" },
        });
        if (updated.count === 0) {
          throw new AppError(409, "CONFLICT_STATE", "Đơn nghỉ phép đã được xử lý trước đó.");
        }

        if (leave.workflowInstanceId) {
          await tx.workflowInstance.updateMany({
            where: { id: leave.workflowInstanceId, status: { in: ["PENDING", "APPROVED"] } },
            data: { status: "CANCELLED" },
          });
          await tx.workflowStep.updateMany({
            where: { instanceId: leave.workflowInstanceId, status: "WAITING" },
            data: { status: "SKIPPED", comment: "Đơn nghỉ phép đã bị hủy" },
          });
        }

        if (leave.leaveType === "ANNUAL") {
          const targetYear = getVnYearFromDate(leave.startDate);
          if (previousStatus === "PENDING") {
            await LeaveLedgerService.releaseHold(
              leave.employeeId,
              Number(leave.totalDays),
              leave.id,
              targetYear,
              tx
            );
          } else {
            await LeaveLedgerService.reverseApprovedUse(
              leave.employeeId,
              Number(leave.totalDays),
              leave.id,
              targetYear,
              tx
            );
          }
        }

        // Khi hủy đơn đã duyệt: đồng bộ lại bảng công và invalidate DRAFT payroll bị ảnh hưởng.
        // Ném 409 nếu kỳ công đã bị khóa (nhân viên không thể hủy đơn trong kỳ đã chốt).
        if (previousStatus === "APPROVED") {
          await AttendanceService.syncPeriodsForDateRange(
            leave.employeeId,
            leave.startDate,
            leave.endDate,
            tx,
            { rejectIfLocked: true }
          );
        }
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
   * Lấy số dư phép năm cá nhân
   */
  public static async getMyLeaveBalance(currentUser: AuthUser): Promise<LeaveBalanceDto> {
    if (!currentUser.employeeId) {
      throw new AppError(403, "FORBIDDEN", "Tài khoản hiện tại chưa được gán hồ sơ nhân sự.");
    }
    return await LeaveLedgerService.getBalance(currentUser.employeeId, getCurrentVnYear());
  }

  /**
   * Lấy lịch sử biến động sổ cái ngày phép của cá nhân
   */
  public static async getMyLeaveLedger(
    currentUser: AuthUser,
    year = getCurrentVnYear(),
    limit = 100,
    page = 1
  ): Promise<LeaveLedgerEntryDto[]> {
    if (!currentUser.employeeId) {
      throw new AppError(403, "FORBIDDEN", "Tài khoản hiện tại chưa được gán hồ sơ nhân sự.");
    }
    return await LeaveLedgerService.getLedgerHistory(currentUser.employeeId, year, prisma, limit, page);
  }

  /**
   * Tạo đơn đăng ký công tác
   */
  public static async createTripRequest(
    currentUser: AuthUser,
    input: CreateTripRequestInput
  ): Promise<BusinessTripDto> {
    if (!currentUser.employeeId) {
      throw new AppError(403, "FORBIDDEN", "Tài khoản hiện tại chưa được gán hồ sơ nhân sự.");
    }

    const startDate = parseCalendarDate(input.startDate);
    const endDate = parseCalendarDate(input.endDate);
    validateBaseDays(startDate, endDate, input.totalDays);

    if (input.budgetEstimate !== undefined && (!Number.isFinite(input.budgetEstimate) || input.budgetEstimate < 0)) {
      throw new AppError(422, "VALIDATION_FAILED", "Kinh phí dự kiến không hợp lệ.");
    }

    const employeeId = currentUser.employeeId;

    try {
      return await prisma.$transaction(async (tx) => {
        await lockEmployeeInTx(tx, employeeId);

        const applicant = await tx.employee.findUnique({
          where: { id: employeeId },
          select: { id: true, employmentStatus: true },
        });
        if (!applicant || ["RESIGNED", "RETIRED"].includes(applicant.employmentStatus)) {
          throw new AppError(403, "FORBIDDEN", "Hồ sơ nhân sự không ở trạng thái đang công tác.");
        }

        await assertNoOverlappingRequests(tx, employeeId, startDate, endDate);

        // Kiểm tra kỳ công bị khóa trước khi tạo đơn công tác
        try {
          const lockedPeriod = await tx.attendancePeriod.findFirst({
            where: {
              isLocked: true,
              startDate: { lte: endDate },
              endDate: { gte: startDate },
            },
            select: { month: true, year: true },
          });
          if (lockedPeriod) {
            throw new AppError(
              409,
              "PERIOD_LOCKED",
              `Kỳ công tháng ${lockedPeriod.month}/${lockedPeriod.year} đã bị khóa. Không thể tạo đơn công tác trong kỳ đã chốt.`
            );
          }
        } catch (err) {
          if (err instanceof AppError) throw err;
          if (isDbConnectionError(err)) {
            // DB offline: allow request to proceed (best-effort check)
          } else throw err;
        }

        const trip = await tx.businessTripRequest.create({
          data: {
            employeeId,
            purpose: input.purpose,
            destination: input.destination,
            startDate,
            endDate,
            totalDays: input.totalDays,
            budgetEstimate: input.budgetEstimate ?? null,
            fundingSource: input.fundingSource || null,
            status: "PENDING",
          },
          include: {
            employee: { select: { fullName: true } },
          },
        });

        const wfInstanceId = await WorkflowService.startTripWorkflow(employeeId, trip.id, tx);

        return {
          id: trip.id,
          employeeId: trip.employeeId,
          employeeName: trip.employee.fullName,
          purpose: trip.purpose,
          destination: trip.destination,
          startDate: input.startDate,
          endDate: input.endDate,
          totalDays: Number(trip.totalDays),
          budgetEstimate: trip.budgetEstimate ? Number(trip.budgetEstimate) : null,
          fundingSource: trip.fundingSource,
          workflowInstanceId: wfInstanceId,
          status: trip.status as any,
          createdAt: trip.createdAt.toISOString(),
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
   * Lấy danh sách các chuyến công tác của bản thân (giới hạn phân trang an toàn)
   */
  public static async getMyTripRequests(
    currentUser: AuthUser,
    limit = 50,
    page = 1
  ): Promise<BusinessTripDto[]> {
    if (!currentUser.employeeId) {
      throw new AppError(403, "FORBIDDEN", "Tài khoản hiện tại chưa được gán hồ sơ nhân sự.");
    }

    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit || 50)));
    const safePage = Math.min(1000, Math.max(1, Math.floor(page || 1)));
    const skip = (safePage - 1) * safeLimit;

    try {
      const trips = await prisma.businessTripRequest.findMany({
        where: { employeeId: currentUser.employeeId },
        orderBy: { createdAt: "desc" },
        skip,
        take: safeLimit,
        include: {
          employee: { select: { fullName: true } },
        },
      });

      return trips.map((t) => ({
        id: t.id,
        employeeId: t.employeeId,
        employeeName: t.employee.fullName,
        purpose: t.purpose,
        destination: t.destination,
        startDate: t.startDate.toISOString().split("T")[0],
        endDate: t.endDate.toISOString().split("T")[0],
        totalDays: Number(t.totalDays),
        budgetEstimate: t.budgetEstimate ? Number(t.budgetEstimate) : null,
        fundingSource: t.fundingSource,
        workflowInstanceId: t.workflowInstanceId || null,
        status: t.status as any,
        createdAt: t.createdAt.toISOString(),
      }));
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Lấy chi tiết chuyến công tác kèm theo tiến trình phê duyệt
   */
  public static async getTripRequestById(
    id: string,
    currentUser: AuthUser
  ): Promise<BusinessTripDetailDto> {
    try {
      const trip = await prisma.businessTripRequest.findUnique({
        where: { id },
        include: {
          employee: { select: { fullName: true } },
        },
      });

      if (!trip) {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy chuyến công tác yêu cầu.");
      }

      const isOwner = Boolean(currentUser.employeeId && trip.employeeId === currentUser.employeeId);
      const isGlobalHR = currentUser.roles.some((r) =>
        ["ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r)
      );

      const isUnitHeadOfEmployee = !isOwner && !isGlobalHR
        ? await isUnitHeadManagingEmployee(currentUser, trip.employeeId)
        : false;

      if (!isOwner && !isGlobalHR && !isUnitHeadOfEmployee) {
        throw new AppError(403, "FORBIDDEN", "Bạn không có quyền xem thông tin chuyến công tác này.");
      }

      let workflowDetail;
      if (trip.workflowInstanceId) {
        workflowDetail = await WorkflowService.getInstanceDetails(trip.workflowInstanceId, currentUser);
      }

      return {
        id: trip.id,
        employeeId: trip.employeeId,
        employeeName: trip.employee.fullName,
        purpose: trip.purpose,
        destination: trip.destination,
        startDate: trip.startDate.toISOString().split("T")[0],
        endDate: trip.endDate.toISOString().split("T")[0],
        totalDays: Number(trip.totalDays),
        budgetEstimate: trip.budgetEstimate ? Number(trip.budgetEstimate) : null,
        fundingSource: trip.fundingSource,
        workflowInstanceId: trip.workflowInstanceId || null,
        status: trip.status as any,
        createdAt: trip.createdAt.toISOString(),
        workflow: workflowDetail,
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
   * Hủy đơn công tác (khi còn PENDING)
   */
  public static async cancelTripRequest(id: string, currentUser: AuthUser): Promise<void> {
    const trip = await prisma.businessTripRequest.findUnique({
      where: { id },
    });

    if (!trip) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy đơn công tác cần hủy.");
    }

    const isOwner = Boolean(currentUser.employeeId && currentUser.employeeId === trip.employeeId);
    const isHR = currentUser.roles.some((r) =>
      ["ROLE_HR_OFFICER"].includes(r)
    );
    if (!isOwner && !isHR) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền hủy đơn công tác của cán bộ khác.");
    }

    if (trip.status === "CANCELLED") {
      throw new AppError(409, "CONFLICT_STATE", "Đơn công tác đã được hủy trước đó.");
    }

    if (trip.status !== "PENDING") {
      throw new AppError(422, "INVALID_STATE", "Chỉ có thể hủy đơn khi đang chờ phê duyệt (PENDING).");
    }

    if (trip.workflowInstanceId) {
      await WorkflowService.cancelWorkflow(trip.workflowInstanceId, currentUser);
    } else {
      const updated = await prisma.businessTripRequest.updateMany({
        where: { id, status: "PENDING" },
        data: { status: "CANCELLED" },
      });
      if (updated.count === 0) {
        throw new AppError(409, "CONFLICT_STATE", "Đơn công tác đã được xử lý trước đó.");
      }
    }
  }
}
