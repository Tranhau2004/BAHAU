import { prisma, Prisma } from "@bahau/database";
import { AppError } from "../middlewares/error.middleware.js";
import { AttendanceService } from "./attendance.service.js";
import { LeaveLedgerService } from "./leave-ledger.service.js";
import { UnitService } from "./unit.service.js";
import type {
  AuthUser,
  PendingWorkflowTaskDto,
  WorkflowInstanceDetailDto,
} from "@bahau/contracts";

export type WorkflowDbClient = Prisma.TransactionClient | typeof prisma;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isDbConnectionError(err: any): boolean {
  return Boolean(
    err?.code === "P1001" ||
      err?.code === "P1002" ||
      err?.code === "P1008" ||
      err?.message?.includes("connect") ||
      err?.message?.includes("Can't reach database")
  );
}

function getVnDateParts(date: Date): { year: number; month: number; day: number } {
  const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return {
    year: vn.getUTCFullYear(),
    month: vn.getUTCMonth() + 1,
    day: vn.getUTCDate(),
  };
}

/** Ngày lễ cố định (MM-DD) — cùng lịch với nghỉ phép, không tính thêm ngày công. */
const FIXED_VN_HOLIDAYS = new Set(["01-01", "04-30", "05-01", "09-02"]);

function isFixedVnHoliday(date: Date): boolean {
  const { month, day } = getVnDateParts(date);
  const monthDay = `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return FIXED_VN_HOLIDAYS.has(monthDay);
}

async function lockWorkflowInstanceInTx(tx: Prisma.TransactionClient, instanceId: string): Promise<void> {
  if (UUID_REGEX.test(instanceId) && typeof (tx as any).$executeRaw === "function") {
    await tx.$executeRaw`SELECT id FROM workflow_instances WHERE id = ${instanceId}::uuid FOR UPDATE`;
  }
}

async function lockEmployeeInTx(tx: Prisma.TransactionClient, employeeId: string): Promise<void> {
  if (UUID_REGEX.test(employeeId) && typeof (tx as any).$executeRaw === "function") {
    await tx.$executeRaw`SELECT id FROM employees WHERE id = ${employeeId}::uuid FOR UPDATE`;
  }
}

export class WorkflowService {
  /** Mở rộng danh sách đơn vị quản lý trực tiếp sang toàn bộ cây đơn vị con */
  private static async getExpandedManagedUnitIds(unitsManaged?: string[]): Promise<Set<string>> {
    const managedSet = new Set<string>();
    if (!unitsManaged || unitsManaged.length === 0) return managedSet;

    const unitTrees = await Promise.all(
      Array.from(new Set(unitsManaged)).map((uid) => UnitService.getDescendantUnitIds(uid))
    );
    for (const tree of unitTrees) {
      for (const id of tree) managedSet.add(id);
    }
    return managedSet;
  }

  /** Lấy danh sách đơn vị đang công tác (gồm cả kiêm nhiệm CONCURRENT và chính thức PRIMARY) */
  private static async getEmployeeActiveUnitIds(
    employeeId: string,
    db: WorkflowDbClient = prisma
  ): Promise<string[]> {
    const assignments = await db.employmentAssignment.findMany({
      where: {
        employeeId,
        assignmentType: { in: ["PRIMARY", "CONCURRENT"] },
        status: "ACTIVE",
      },
      select: { unitId: true },
    });
    return Array.from(new Set(assignments.map((a) => a.unitId)));
  }

  /** Xác định luồng phê duyệt bước 0 dựa trên PRIMARY + CONCURRENT và leo thang cây parentId nếu thiếu trưởng đơn vị */
  private static async resolveRequesterRouting(
    requesterEmployeeId: string,
    db: WorkflowDbClient = prisma
  ): Promise<{
    isHeadOfUnit: boolean;
    unitName: string;
    approverRoleCode: "ROLE_UNIT_HEAD" | "ROLE_RECTOR";
    approverEmployeeId: string | null;
  }> {
    const activeAssignments = await db.employmentAssignment.findMany({
      where: {
        employeeId: requesterEmployeeId,
        assignmentType: { in: ["PRIMARY", "CONCURRENT"] },
        status: "ACTIVE",
      },
      include: {
        unit: {
          select: {
            id: true,
            name: true,
            unitType: true,
            parentId: true,
            managerEmployeeId: true,
          },
        },
      },
    });

    const isHeadOfUnit = activeAssignments.some(
      (a) => a.isHeadOfUnit || a.unit?.managerEmployeeId === requesterEmployeeId
    );
    const baseAssignment =
      activeAssignments.find((a) => a.assignmentType === "PRIMARY") || activeAssignments[0] || null;
    const unitName = baseAssignment?.unit?.name || "Đơn vị";

    if (isHeadOfUnit) {
      return {
        isHeadOfUnit: true,
        unitName,
        approverRoleCode: "ROLE_RECTOR",
        approverEmployeeId: null,
      };
    }

    // Duyệt lên cây parentId khi đơn vị hiện tại chưa bổ nhiệm trưởng đơn vị (managerEmployeeId = null)
    let currentUnit: {
      id: string;
      name: string;
      unitType: string;
      parentId: string | null;
      managerEmployeeId: string | null;
    } | null = baseAssignment?.unit || null;
    const visited = new Set<string>();
    while (currentUnit && !visited.has(currentUnit.id)) {
      visited.add(currentUnit.id);
      if (currentUnit.managerEmployeeId && currentUnit.managerEmployeeId !== requesterEmployeeId) {
        return {
          isHeadOfUnit: false,
          unitName,
          approverRoleCode: currentUnit.unitType === "BOARD" ? "ROLE_RECTOR" : "ROLE_UNIT_HEAD",
          approverEmployeeId: currentUnit.managerEmployeeId,
        };
      }
      if (!currentUnit.parentId) break;
      currentUnit = await db.organizationalUnit.findUnique({
        where: { id: currentUnit.parentId },
        select: {
          id: true,
          name: true,
          unitType: true,
          parentId: true,
          managerEmployeeId: true,
        },
      });
    }

    return {
      isHeadOfUnit: false,
      unitName,
      approverRoleCode: "ROLE_RECTOR",
      approverEmployeeId: null,
    };
  }

  /** Kiểm tra thẩm quyền phê duyệt / từ chối bước theo vai trò và cây đơn vị quản lý */
  private static async assertCanActOnStep(
    step: {
      approverEmployeeId: string | null;
      approverRoleCode: string | null;
      instance: {
        requesterEmployeeId: string;
        requesterEmployee?: { userId: string | null } | null;
      };
    },
    currentUser: AuthUser,
    actionDeniedMessage: string,
    db: WorkflowDbClient = prisma
  ): Promise<void> {
    if (
      (currentUser.employeeId && step.instance.requesterEmployeeId === currentUser.employeeId) ||
      (step.instance.requesterEmployee?.userId && step.instance.requesterEmployee.userId === currentUser.id)
    ) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Quy tắc Anti-Self-Approval: Bạn không được tự xử lý đơn của chính mình."
      );
    }

    if (step.approverRoleCode) {
      // Bắt buộc người duyệt phải đang sở hữu đúng vai trò được giao (chống dùng quyền cũ sau khi bị thu hồi vai trò)
      if (!currentUser.roles.includes(step.approverRoleCode)) {
        throw new AppError(403, "FORBIDDEN", actionDeniedMessage);
      }

      if (step.approverRoleCode === "ROLE_UNIT_HEAD") {
        const [managedUnitIds, requesterUnitIds] = await Promise.all([
          this.getExpandedManagedUnitIds(currentUser.unitsManaged),
          this.getEmployeeActiveUnitIds(step.instance.requesterEmployeeId, db),
        ]);
        const isManaged = requesterUnitIds.some((uid) => managedUnitIds.has(uid));
        if (!isManaged) {
          throw new AppError(403, "FORBIDDEN", "Bạn không có thẩm quyền quản lý đơn vị của cán bộ này.");
        }
      }
      return;
    }

    const isDirectApprover = Boolean(
      currentUser.employeeId && step.approverEmployeeId === currentUser.employeeId
    );
    if (!isDirectApprover) {
      throw new AppError(403, "FORBIDDEN", actionDeniedMessage);
    }
  }
  /**
   * Khởi tạo quy trình phê duyệt Nghỉ phép theo chuỗi quản lý phân cấp
   * Tự động áp dụng Anti-Self-Approval: Nếu người nộp là Trưởng khoa/phòng -> leo thang lên Ban Giám hiệu
   */
  public static async startLeaveWorkflow(
    requesterEmployeeId: string,
    leaveRequestId: string,
    totalDays: number,
    db: WorkflowDbClient = prisma
  ): Promise<string> {
    try {
      // 1. Tìm đơn vị và chuỗi phê duyệt phân cấp của người yêu cầu
      const routing = await this.resolveRequesterRouting(requesterEmployeeId, db);

      // 2. Tạo WorkflowInstance
      const instance = await db.workflowInstance.create({
        data: {
          module: "LEAVE",
          recordId: leaveRequestId,
          requesterEmployeeId,
          currentStepIndex: 0,
          status: "PENDING",
        },
      });

      // 3. Khởi tạo các bước phê duyệt dựa trên cơ chế Anti-Self-Approval & leo thang cây đơn vị
      if (routing.isHeadOfUnit) {
        // Lãnh đạo đơn vị nộp -> Leo thang lên Ban Giám hiệu, sau đó Phòng TCHC
        await db.workflowStep.createMany({
          data: [
            {
              instanceId: instance.id,
              stepIndex: 0,
              stepName: "Ban Giám hiệu phê duyệt (Cấp trên trực tiếp)",
              approverRoleCode: "ROLE_RECTOR",
              status: "WAITING",
            },
            {
              instanceId: instance.id,
              stepIndex: 1,
              stepName: "Phòng TCHC xác nhận & vào sổ phép",
              approverRoleCode: "ROLE_HR_OFFICER",
              status: "WAITING",
            },
          ],
        });
      } else {
        const step0Name =
          routing.approverRoleCode === "ROLE_RECTOR"
            ? `Ban Giám hiệu phê duyệt (${routing.unitName})`
            : `Trưởng đơn vị phê duyệt (${routing.unitName})`;

        await db.workflowStep.createMany({
          data: [
            {
              instanceId: instance.id,
              stepIndex: 0,
              stepName: step0Name.slice(0, 100),
              approverRoleCode: routing.approverRoleCode,
              approverEmployeeId: routing.approverEmployeeId,
              status: "WAITING",
            },
            {
              instanceId: instance.id,
              stepIndex: 1,
              stepName: "Phòng TCHC thẩm định & duyệt chính thức",
              approverRoleCode: "ROLE_HR_OFFICER",
              status: "WAITING",
            },
          ],
        });
      }

      // 4. Cập nhật workflowInstanceId vào đơn nghỉ phép
      await db.leaveRequest.update({
        where: { id: leaveRequestId },
        data: { workflowInstanceId: instance.id },
      });

      return instance.id;
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Khởi tạo quy trình phê duyệt Công tác (Business Trip)
   */
  public static async startTripWorkflow(
    requesterEmployeeId: string,
    tripRequestId: string,
    db: WorkflowDbClient = prisma
  ): Promise<string> {
    try {
      const routing = await this.resolveRequesterRouting(requesterEmployeeId, db);

      const instance = await db.workflowInstance.create({
        data: {
          module: "BUSINESS_TRIP",
          recordId: tripRequestId,
          requesterEmployeeId,
          currentStepIndex: 0,
          status: "PENDING",
        },
      });

      if (routing.isHeadOfUnit) {
        // Trưởng đơn vị đi công tác -> Ban Giám hiệu phê duyệt trực tiếp
        await db.workflowStep.createMany({
          data: [
            {
              instanceId: instance.id,
              stepIndex: 0,
              stepName: "Ban Giám hiệu phê duyệt kế hoạch & kinh phí công tác",
              approverRoleCode: "ROLE_RECTOR",
              status: "WAITING",
            },
            {
              instanceId: instance.id,
              stepIndex: 1,
              stepName: "Phòng TCHC lập quyết định cử đi công tác",
              approverRoleCode: "ROLE_HR_OFFICER",
              status: "WAITING",
            },
          ],
        });
      } else {
        // Cán bộ thông thường -> Trưởng đơn vị (hoặc cấp trên khi khuyết trưởng) -> Ban Giám hiệu phê duyệt quyết định
        const step0Name =
          routing.approverRoleCode === "ROLE_RECTOR"
            ? "Ban Giám hiệu phê duyệt kế hoạch công tác"
            : "Trưởng đơn vị phê duyệt kế hoạch công tác";

        // Đơn vị khuyết trưởng (hoặc leo tới Ban Giám hiệu) đã giao bước 0 cho ROLE_RECTOR.
        // Không thêm bước 1 ROLE_RECTOR nữa — Hiệu trưởng chỉ duyệt một lần.
        const step0IsRector = routing.approverRoleCode === "ROLE_RECTOR";

        const steps: Array<{
          instanceId: string;
          stepIndex: number;
          stepName: string;
          approverRoleCode: string;
          approverEmployeeId?: string | null;
          status: string;
        }> = [
          {
            instanceId: instance.id,
            stepIndex: 0,
            stepName: step0Name,
            approverRoleCode: routing.approverRoleCode,
            approverEmployeeId: routing.approverEmployeeId,
            status: "WAITING",
          },
        ];

        if (!step0IsRector) {
          steps.push({
            instanceId: instance.id,
            stepIndex: 1,
            stepName: "Ban Giám hiệu phê duyệt quyết định cử đi công tác",
            approverRoleCode: "ROLE_RECTOR",
            status: "WAITING",
          });
        }

        await db.workflowStep.createMany({
          data: steps.map((s) => ({
            ...s,
            status: s.status as any,
          })),
        });
      }

      await db.businessTripRequest.update({
        where: { id: tripRequestId },
        data: { workflowInstanceId: instance.id },
      });

      return instance.id;
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Khởi tạo quy trình phê duyệt Điều chỉnh / Giải trình công (Attendance Adjustment)
   */
  public static async startAdjustmentWorkflow(
    requesterEmployeeId: string,
    adjustmentRequestId: string,
    db: WorkflowDbClient = prisma
  ): Promise<string> {
    try {
      const routing = await this.resolveRequesterRouting(requesterEmployeeId, db);

      const instance = await db.workflowInstance.create({
        data: {
          module: "ATTENDANCE_ADJUSTMENT",
          recordId: adjustmentRequestId,
          requesterEmployeeId,
          currentStepIndex: 0,
          status: "PENDING",
        },
      });

      if (routing.isHeadOfUnit) {
        // Lãnh đạo đơn vị giải trình -> Leo thang lên Ban Giám hiệu, sau đó Phòng TCHC
        await db.workflowStep.createMany({
          data: [
            {
              instanceId: instance.id,
              stepIndex: 0,
              stepName: "Ban Giám hiệu phê duyệt (Cấp trên trực tiếp)",
              approverRoleCode: "ROLE_RECTOR",
              status: "WAITING",
            },
            {
              instanceId: instance.id,
              stepIndex: 1,
              stepName: "Phòng TCHC xác nhận điều chỉnh công",
              approverRoleCode: "ROLE_HR_OFFICER",
              status: "WAITING",
            },
          ],
        });
      } else {
        const step0Name =
          routing.approverRoleCode === "ROLE_RECTOR"
            ? `Ban Giám hiệu xác nhận giải trình (${routing.unitName})`
            : `Trưởng đơn vị xác nhận giải trình (${routing.unitName})`;

        await db.workflowStep.createMany({
          data: [
            {
              instanceId: instance.id,
              stepIndex: 0,
              stepName: step0Name.slice(0, 100),
              approverRoleCode: routing.approverRoleCode,
              approverEmployeeId: routing.approverEmployeeId,
              status: "WAITING",
            },
            {
              instanceId: instance.id,
              stepIndex: 1,
              stepName: "Phòng TCHC thẩm định & duyệt điều chỉnh công",
              approverRoleCode: "ROLE_HR_OFFICER",
              status: "WAITING",
            },
          ],
        });
      }

      await db.attendanceAdjustmentRequest.update({
        where: { id: adjustmentRequestId },
        data: { workflowInstanceId: instance.id },
      });

      return instance.id;
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Lấy danh sách các công việc đang chờ người dùng hiện tại xử lý
   */
  public static async getPendingTasks(
    currentUser: AuthUser,
    limit = 100
  ): Promise<PendingWorkflowTaskDto[]> {
    const userEmployeeId = currentUser.employeeId;
    const userRoles = currentUser.roles;
    const safeLimit = Math.min(200, Math.max(1, Math.floor(limit || 100)));

    if (!userEmployeeId && userRoles.length === 0) {
      return [];
    }

    try {
      const steps = await prisma.workflowStep.findMany({
        where: {
          status: "WAITING",
          instance: {
            status: "PENDING",
          },
          OR: [
            ...(userEmployeeId ? [{ approverEmployeeId: userEmployeeId }] : []),
            ...(userRoles.length > 0 ? [{ approverRoleCode: { in: userRoles } }] : []),
          ],
        },
        include: {
          instance: {
            include: {
              requesterEmployee: {
                select: {
                  userId: true,
                  fullName: true,
                  employeeCode: true,
                  assignments: {
                    where: { assignmentType: { in: ["PRIMARY", "CONCURRENT"] }, status: "ACTIVE" },
                    select: { unitId: true },
                  },
                },
              },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 500,
      });

      const managedUnits = userRoles.includes("ROLE_UNIT_HEAD")
        ? await this.getExpandedManagedUnitIds(currentUser.unitsManaged)
        : new Set<string>();

      // Lọc bước hợp lệ: đúng thứ tự, đúng vai trò/đơn vị, và KHÔNG phải đơn của chính mình (Anti-Self-Approval)
      const validSteps = steps.filter((s) => {
        if (s.stepIndex !== s.instance.currentStepIndex) return false;
        if (userEmployeeId && s.instance.requesterEmployeeId === userEmployeeId) return false;
        if (s.instance.requesterEmployee?.userId === currentUser.id) return false;

        if (s.approverRoleCode) {
          if (!userRoles.includes(s.approverRoleCode)) return false;
          if (s.approverRoleCode === "ROLE_UNIT_HEAD") {
            const reqAssignments = s.instance.requesterEmployee?.assignments || [];
            return reqAssignments.some((a) => managedUnits.has(a.unitId));
          }
          return true;
        }

        return Boolean(userEmployeeId && s.approverEmployeeId === userEmployeeId);
      });

      const slicedSteps = validSteps.slice(0, safeLimit);

      // Batch-fetch enriched metadata to avoid N+1
      const leaveIds = slicedSteps.filter((s) => s.instance.module === "LEAVE").map((s) => s.instance.recordId);
      const tripIds = slicedSteps.filter((s) => s.instance.module === "BUSINESS_TRIP").map((s) => s.instance.recordId);
      const adjIds = slicedSteps.filter((s) => s.instance.module === "ATTENDANCE_ADJUSTMENT").map((s) => s.instance.recordId);

      const [leaveRecords, tripRecords, adjRecords] = await Promise.all([
        leaveIds.length > 0
          ? prisma.leaveRequest.findMany({
              where: { id: { in: leaveIds } },
              select: {
                id: true,
                startDate: true,
                endDate: true,
                totalDays: true,
                leaveType: true,
                reason: true,
                substituteEmployee: { select: { fullName: true } },
                evidence: { select: { filename: true } },
              },
            })
          : [],
        tripIds.length > 0
          ? prisma.businessTripRequest.findMany({
              where: { id: { in: tripIds } },
              select: {
                id: true,
                startDate: true,
                endDate: true,
                totalDays: true,
                destination: true,
                purpose: true,
              },
            })
          : [],
        adjIds.length > 0
          ? prisma.attendanceAdjustmentRequest.findMany({
              where: { id: { in: adjIds } },
              select: {
                id: true,
                workDate: true,
                adjustedCheckIn: true,
                adjustedCheckOut: true,
                reason: true,
              },
            })
          : [],
      ]);

      const leaveMap = new Map(leaveRecords.map((r) => [r.id, r]));
      const tripMap = new Map(tripRecords.map((r) => [r.id, r]));
      const adjMap = new Map(adjRecords.map((r) => [r.id, r]));

      return slicedSteps.map((s) => {
        const base = {
          stepId: s.id,
          instanceId: s.instanceId,
          module: s.instance.module,
          recordId: s.instance.recordId,
          requesterName: s.instance.requesterEmployee.fullName,
          requesterCode: s.instance.requesterEmployee.employeeCode,
          stepName: s.stepName,
          stepIndex: s.stepIndex,
          summary: `Hồ sơ ${s.instance.module} từ ${s.instance.requesterEmployee.fullName}`,
          createdAt: s.createdAt.toISOString(),
        };

        if (s.instance.module === "LEAVE") {
          const leave = leaveMap.get(s.instance.recordId);
          if (leave) {
            return {
              ...base,
              startDate: leave.startDate.toISOString().split("T")[0],
              endDate: leave.endDate.toISOString().split("T")[0],
              totalDays: Number(leave.totalDays),
              leaveType: leave.leaveType as string,
              reason: leave.reason,
              substituteName: leave.substituteEmployee?.fullName ?? null,
              hasEvidence: Boolean(leave.evidence),
            };
          }
        }

        if (s.instance.module === "BUSINESS_TRIP") {
          const trip = tripMap.get(s.instance.recordId);
          if (trip) {
            return {
              ...base,
              startDate: trip.startDate.toISOString().split("T")[0],
              endDate: trip.endDate.toISOString().split("T")[0],
              totalDays: Number(trip.totalDays),
              destination: trip.destination,
              reason: trip.purpose,
            };
          }
        }

        if (s.instance.module === "ATTENDANCE_ADJUSTMENT") {
          const adj = adjMap.get(s.instance.recordId);
          if (adj) {
            return {
              ...base,
              workDate: adj.workDate.toISOString().split("T")[0],
              requestedCheckIn: adj.adjustedCheckIn ? adj.adjustedCheckIn.toISOString() : null,
              requestedCheckOut: adj.adjustedCheckOut ? adj.adjustedCheckOut.toISOString() : null,
              reason: adj.reason,
            };
          }
        }

        return base;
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
   * Lấy thông tin chi tiết tiến trình phê duyệt (Timeline) của một phiên Workflow
   */
  public static async getInstanceDetails(
    instanceId: string,
    currentUser: AuthUser
  ): Promise<WorkflowInstanceDetailDto> {
    try {
      const instance = await prisma.workflowInstance.findUnique({
        where: { id: instanceId },
        include: {
          requesterEmployee: {
            select: { fullName: true, employeeCode: true },
          },
          steps: {
            orderBy: { stepIndex: "asc" },
            include: {
              approverEmployee: { select: { fullName: true } },
            },
          },
        },
      });

      if (!instance) {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy tiến trình phê duyệt.");
      }

      // Kiểm tra quyền hạn truy cập tiến trình phê duyệt (Chống IDOR)
      const isRequester = Boolean(currentUser.employeeId && currentUser.employeeId === instance.requesterEmployeeId);
      const isGlobalHR = currentUser.roles.some((r) =>
        ["ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r)
      );

      let isRequesterUnitHead = false;
      if (currentUser.unitsManaged && currentUser.unitsManaged.length > 0) {
        const [managedUnitIds, requesterUnitIds] = await Promise.all([
          this.getExpandedManagedUnitIds(currentUser.unitsManaged),
          this.getEmployeeActiveUnitIds(instance.requesterEmployeeId),
        ]);
        isRequesterUnitHead = requesterUnitIds.some((uid) => managedUnitIds.has(uid));
      }

      const isStepApprover = instance.steps.some((s) => {
        if (s.approverRoleCode) {
          if (!currentUser.roles.includes(s.approverRoleCode)) return false;
          // Trưởng đơn vị chỉ có quyền xem hồ sơ thuộc cây đơn vị mình quản lý (chống IDOR liên đơn vị)
          if (s.approverRoleCode === "ROLE_UNIT_HEAD") {
            return isRequesterUnitHead;
          }
          return true;
        }
        return Boolean(currentUser.employeeId && s.approverEmployeeId === currentUser.employeeId);
      });

      if (!isRequester && !isGlobalHR && !isStepApprover && !isRequesterUnitHead) {
        throw new AppError(403, "FORBIDDEN", "Bạn không có quyền xem thông tin quy trình phê duyệt này.");
      }

      return {
        id: instance.id,
        module: instance.module,
        recordId: instance.recordId,
        requesterEmployeeId: instance.requesterEmployeeId,
        requesterName: instance.requesterEmployee?.fullName,
        requesterCode: instance.requesterEmployee?.employeeCode,
        currentStepIndex: instance.currentStepIndex,
        status: instance.status as any,
        createdAt: instance.createdAt.toISOString(),
        updatedAt: instance.updatedAt.toISOString(),
        steps: instance.steps.map((s) => ({
          id: s.id,
          instanceId: s.instanceId,
          stepIndex: s.stepIndex,
          stepName: s.stepName,
          approverRoleCode: s.approverRoleCode || null,
          approverEmployeeId: s.approverEmployeeId || null,
          approverEmployeeName: s.approverEmployee?.fullName || null,
          status: s.status as any,
          comment: s.comment || null,
          actionAt: s.actionAt ? s.actionAt.toISOString() : null,
          createdAt: s.createdAt.toISOString(),
        })),
      };
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (err.code === "P1001" || err.message?.includes("connect") || err.message?.includes("Can't reach database")) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Nạp và khóa hàng WorkflowInstance trước khi thực thi hành động phê duyệt / từ chối / trả lại
   */
  private static async loadAndValidateStepForAction(
    tx: Prisma.TransactionClient,
    stepId: string,
    currentUser: AuthUser,
    actionDeniedMessage: string
  ) {
    const initial = await tx.workflowStep.findUnique({
      where: { id: stepId },
      select: { instanceId: true },
    });

    if (!initial) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Bước phê duyệt không tồn tại.");
    }

    // Khóa bản ghi workflow_instances trước để tuần tự hóa đồng thời & chống deadlock ABBA với cancelWorkflow
    await lockWorkflowInstanceInTx(tx, initial.instanceId);

    const step = await tx.workflowStep.findUnique({
      where: { id: stepId },
      include: {
        instance: {
          include: {
            requesterEmployee: { select: { userId: true } },
          },
        },
      },
    });

    if (!step) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Bước phê duyệt không tồn tại.");
    }

    if (step.status !== "WAITING" || step.instance.status !== "PENDING") {
      throw new AppError(409, "CONFLICT_STATE", "Bước phê duyệt hoặc quy trình đã được xử lý trước đó.");
    }

    // 1. Kiểm tra thứ tự bước phê duyệt (Strict Sequential Workflow)
    if (step.stepIndex !== step.instance.currentStepIndex) {
      throw new AppError(
        422,
        "INVALID_STEP_ORDER",
        `Không thể xử lý bước ${step.stepIndex} khi tiến trình đang ở bước ${step.instance.currentStepIndex}.`
      );
    }

    // 2. Anti-Self-Approval + kiểm tra vai trò & phạm vi đơn vị
    await this.assertCanActOnStep(step, currentUser, actionDeniedMessage, tx);

    return step;
  }

  /**
   * Cập nhật nguyên tử trạng thái đơn gốc + hoàn trả LeaveLedger khi từ chối/trả lại/hủy
   */
  private static async syncNegativeResolutionForModule(
    tx: Prisma.TransactionClient,
    module: string,
    recordId: string,
    targetStatus: "REJECTED" | "RETURNED" | "CANCELLED"
  ): Promise<void> {
    if (module === "LEAVE") {
      const leave = await tx.leaveRequest.findUnique({
        where: { id: recordId },
      });

      if (leave) {
        await lockEmployeeInTx(tx, leave.employeeId);

        const updated = await tx.leaveRequest.updateMany({
          where: { id: leave.id, status: "PENDING" },
          data: { status: targetStatus },
        });
        if (updated.count === 0) {
          throw new AppError(409, "CONFLICT_STATE", "Đơn nghỉ phép đã được xử lý trước đó.");
        }

        // Giải phóng ngày phép bị tạm giữ trên Sổ cái theo đúng năm bắt đầu nghỉ (VN) - idempotent
        if (leave.leaveType === "ANNUAL") {
          const leaveYear = getVnDateParts(leave.startDate).year;
          await LeaveLedgerService.releaseHold(
            leave.employeeId,
            Number(leave.totalDays),
            leave.id,
            leaveYear,
            tx
          );
        }
      }
    } else if (module === "BUSINESS_TRIP") {
      const updated = await tx.businessTripRequest.updateMany({
        where: { id: recordId, status: "PENDING" },
        data: { status: targetStatus },
      });
      if (updated.count === 0) {
        throw new AppError(409, "CONFLICT_STATE", "Đơn công tác đã được xử lý trước đó.");
      }
    } else if (module === "ATTENDANCE_ADJUSTMENT") {
      const updated = await tx.attendanceAdjustmentRequest.updateMany({
        where: { id: recordId, status: "PENDING" },
        data: { status: targetStatus },
      });
      if (updated.count === 0) {
        throw new AppError(409, "CONFLICT_STATE", "Đơn giải trình công đã được xử lý trước đó.");
      }
    }
  }

  /**
   * Phê duyệt bước hiện tại trong quy trình
   */
  public static async approveStep(
    stepId: string,
    currentUser: AuthUser,
    comment?: string
  ): Promise<void> {
    try {
      await prisma.$transaction(async (tx) => {
        const step = await this.loadAndValidateStepForAction(
          tx,
          stepId,
          currentUser,
          "Bạn không có thẩm quyền phê duyệt bước này."
        );

        // Cập nhật nguyên tử bước hiện tại thành APPROVED
        const stepUpdate = await tx.workflowStep.updateMany({
          where: { id: stepId, status: "WAITING" },
          data: {
            status: "APPROVED",
            comment: comment || null,
            actionAt: new Date(),
          },
        });

        if (stepUpdate.count === 0) {
          throw new AppError(409, "CONFLICT_STATE", "Bước phê duyệt đã được xử lý bởi thao tác khác.");
        }

        // Kiểm tra xem còn bước tiếp theo không
        const nextStep = await tx.workflowStep.findFirst({
          where: {
            instanceId: step.instanceId,
            stepIndex: step.stepIndex + 1,
          },
        });

        if (nextStep) {
          if (nextStep.status !== "WAITING") {
            throw new AppError(409, "CONFLICT_STATE", "Bước tiếp theo không ở trạng thái chờ xử lý.");
          }
          const instUpdate = await tx.workflowInstance.updateMany({
            where: {
              id: step.instanceId,
              status: "PENDING",
              currentStepIndex: step.stepIndex,
            },
            data: { currentStepIndex: step.stepIndex + 1 },
          });
          if (instUpdate.count === 0) {
            throw new AppError(409, "CONFLICT_STATE", "Trạng thái quy trình đã bị thay đổi.");
          }
          return;
        }

        // Đã duyệt xong bước cuối cùng -> Hoàn tất Workflow
        const instUpdate = await tx.workflowInstance.updateMany({
          where: { id: step.instanceId, status: "PENDING" },
          data: { status: "APPROVED" },
        });
        if (instUpdate.count === 0) {
          throw new AppError(409, "CONFLICT_STATE", "Quy trình đã được xử lý trước đó.");
        }

        // Hook xử lý kết quả hoàn tất cho từng module
        if (step.instance.module === "LEAVE") {
          const leave = await tx.leaveRequest.findUnique({
            where: { id: step.instance.recordId },
          });

          if (leave) {
            await lockEmployeeInTx(tx, leave.employeeId);

            const leaveUpdate = await tx.leaveRequest.updateMany({
              where: { id: leave.id, status: "PENDING" },
              data: { status: "APPROVED" },
            });
            if (leaveUpdate.count === 0) {
              throw new AppError(409, "CONFLICT_STATE", "Đơn nghỉ phép đã được xử lý trước đó.");
            }

            // Trừ phép chính thức trên Sổ cái nếu là nghỉ phép năm theo đúng năm bắt đầu nghỉ (VN)
            if (leave.leaveType === "ANNUAL") {
              const leaveYear = getVnDateParts(leave.startDate).year;
              await LeaveLedgerService.recordUse(
                leave.employeeId,
                Number(leave.totalDays),
                leave.id,
                leaveYear,
                tx
              );
            }

            // Đồng bộ bảng công tổng hợp cho tất cả kỳ công bị ảnh hưởng; ném 409 nếu kỳ đã khóa
            await AttendanceService.syncPeriodsForDateRange(
              leave.employeeId,
              leave.startDate,
              leave.endDate,
              tx,
              { rejectIfLocked: true }
            );
          }
        } else if (step.instance.module === "BUSINESS_TRIP") {
          const trip = await tx.businessTripRequest.findUnique({
            where: { id: step.instance.recordId },
            select: { id: true, employeeId: true, startDate: true, endDate: true },
          });
          const tripUpdate = await tx.businessTripRequest.updateMany({
            where: { id: step.instance.recordId, status: "PENDING" },
            data: { status: "APPROVED" },
          });
          if (tripUpdate.count === 0) {
            throw new AppError(409, "CONFLICT_STATE", "Đơn công tác đã được xử lý trước đó.");
          }
          // Đồng bộ bảng công tổng hợp cho tất cả kỳ công bị ảnh hưởng; ném 409 nếu kỳ đã khóa
          if (trip) {
            await AttendanceService.syncPeriodsForDateRange(
              trip.employeeId,
              trip.startDate,
              trip.endDate,
              tx,
              { rejectIfLocked: true }
            );
          }
        } else if (step.instance.module === "ATTENDANCE_ADJUSTMENT") {
          const adj = await tx.attendanceAdjustmentRequest.findUnique({
            where: { id: step.instance.recordId },
          });
          if (adj) {
            const { year, month } = getVnDateParts(adj.workDate);
            const period = await AttendanceService.getOrCreatePeriod(month, year, tx);
            if (period.isLocked) {
              throw new AppError(
                409,
                "PERIOD_LOCKED",
                `Kỳ công tháng ${month}/${year} đã bị khóa, không thể duyệt điều chỉnh công.`
              );
            }

            // Level 2 canonical lock: share (employeeId, workDate) lock ordering with punch & import
            await AttendanceService.acquireEmployeeDayLock(adj.employeeId, adj.workDate, tx);

            const adjUpdate = await tx.attendanceAdjustmentRequest.updateMany({
              where: { id: adj.id, status: "PENDING" },
              data: { status: "APPROVED" },
            });
            if (adjUpdate.count === 0) {
              throw new AppError(409, "CONFLICT_STATE", "Đơn giải trình công đã được xử lý trước đó.");
            }

            // Ngày đã là phép / công tác / lễ: bảng công cộng paidLeaveDays hoặc businessTripDays
            // từ đơn đã duyệt (và HOLIDAY từ chính bản ghi). Không được ghi PRESENT/LATE
            // vì nhánh đó còn +1 actualWorkingDays — cộng trùng ngày công hưởng lương.
            const [coveringLeave, coveringTrip, existingRecord] = await Promise.all([
              tx.leaveRequest.findFirst({
                where: {
                  employeeId: adj.employeeId,
                  status: "APPROVED",
                  startDate: { lte: adj.workDate },
                  endDate: { gte: adj.workDate },
                },
                select: { id: true, leaveType: true },
              }),
              tx.businessTripRequest.findFirst({
                where: {
                  employeeId: adj.employeeId,
                  status: "APPROVED",
                  startDate: { lte: adj.workDate },
                  endDate: { gte: adj.workDate },
                },
                select: { id: true },
              }),
              tx.attendanceRecord.findUnique({
                where: {
                  employeeId_workDate: {
                    employeeId: adj.employeeId,
                    workDate: adj.workDate,
                  },
                },
              }),
            ]);

            // Bảo toàn checkIn/checkOut hiện hữu nếu chỉ điều chỉnh một mốc
            const checkIn = adj.adjustedCheckIn ?? existingRecord?.checkInTime ?? adj.originalCheckIn ?? null;
            const checkOut = adj.adjustedCheckOut ?? existingRecord?.checkOutTime ?? adj.originalCheckOut ?? null;

            const coveredByLeave = Boolean(coveringLeave) || existingRecord?.status === "ON_LEAVE";
            const coveredByTrip = Boolean(coveringTrip) || existingRecord?.status === "BUSINESS_TRIP";
            const coveredByHoliday =
              existingRecord?.status === "HOLIDAY" || isFixedVnHoliday(adj.workDate);
            // Phép/công tác đã sở hữu bucket ngày công. Ngày lễ chỉ giữ HOLIDAY khi không trùng phép/công tác
            // (HOLIDAY tự +1 paidLeaveDays; phép/công tác đã cộng ở vòng đơn).
            const asLeave = coveredByLeave;
            const asTrip = coveredByTrip && !coveredByLeave;
            const asHoliday = coveredByHoliday && !coveredByLeave && !coveredByTrip;
            const classified =
              asLeave || asTrip || asHoliday
                ? AttendanceService.classifyAttendanceStatus(checkIn, checkOut, asLeave, asTrip, asHoliday)
                : AttendanceService.classifyAttendanceStatus(checkIn, checkOut);

            await tx.attendanceRecord.upsert({
              where: {
                employeeId_workDate: {
                  employeeId: adj.employeeId,
                  workDate: adj.workDate,
                },
              },
              update: {
                periodId: period.id,
                checkInTime: checkIn,
                checkOutTime: checkOut,
                rawWorkingHours: new Prisma.Decimal(classified.hours),
                status: classified.status,
                adjustmentRequestId: adj.id,
              },
              create: {
                employeeId: adj.employeeId,
                periodId: period.id,
                workDate: adj.workDate,
                checkInTime: checkIn,
                checkOutTime: checkOut,
                rawWorkingHours: new Prisma.Decimal(classified.hours),
                status: classified.status,
                adjustmentRequestId: adj.id,
                deviceSource: "ADJUSTMENT_REQUEST",
              },
            });

            await AttendanceService.recalculateMonthlySummary(
              adj.employeeId,
              period.id,
              month,
              year,
              tx
            );

            // Invalidate DRAFT/CALCULATED payroll snapshot cho kỳ lương tương ứng
            // Cast to any because payrollPeriod may not be in generated types when schema is ahead.
            await (tx as any).payrollPeriod?.updateMany?.({
              where: { month, year, status: { in: ["DRAFT", "CALCULATED"] } },
              data: { snapshot: Prisma.DbNull, revision: { increment: 1 } },
            });
          }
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
   * Từ chối đơn trong quy trình
   */
  public static async rejectStep(
    stepId: string,
    currentUser: AuthUser,
    reason: string
  ): Promise<void> {
    try {
      await prisma.$transaction(async (tx) => {
        const step = await this.loadAndValidateStepForAction(
          tx,
          stepId,
          currentUser,
          "Bạn không có thẩm quyền từ chối bước này."
        );

        const stepUpdate = await tx.workflowStep.updateMany({
          where: { id: stepId, status: "WAITING" },
          data: {
            status: "REJECTED",
            comment: reason,
            actionAt: new Date(),
          },
        });
        if (stepUpdate.count === 0) {
          throw new AppError(409, "CONFLICT_STATE", "Bước phê duyệt đã được xử lý bởi thao tác khác.");
        }

        await tx.workflowStep.updateMany({
          where: { instanceId: step.instanceId, status: "WAITING" },
          data: { status: "SKIPPED" },
        });

        const instUpdate = await tx.workflowInstance.updateMany({
          where: { id: step.instanceId, status: "PENDING" },
          data: { status: "REJECTED" },
        });
        if (instUpdate.count === 0) {
          throw new AppError(409, "CONFLICT_STATE", "Quy trình đã được xử lý trước đó.");
        }

        await this.syncNegativeResolutionForModule(tx, step.instance.module, step.instance.recordId, "REJECTED");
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
   * Trả lại đơn để người nộp bổ sung / chỉnh sửa (RETURNED)
   */
  public static async returnStep(
    stepId: string,
    currentUser: AuthUser,
    reason: string
  ): Promise<void> {
    try {
      await prisma.$transaction(async (tx) => {
        const step = await this.loadAndValidateStepForAction(
          tx,
          stepId,
          currentUser,
          "Bạn không có thẩm quyền trả lại bước này."
        );

        const stepUpdate = await tx.workflowStep.updateMany({
          where: { id: stepId, status: "WAITING" },
          data: {
            status: "REJECTED",
            comment: `[Yêu cầu bổ sung] ${reason}`,
            actionAt: new Date(),
          },
        });
        if (stepUpdate.count === 0) {
          throw new AppError(409, "CONFLICT_STATE", "Bước phê duyệt đã được xử lý bởi thao tác khác.");
        }

        await tx.workflowStep.updateMany({
          where: { instanceId: step.instanceId, status: "WAITING" },
          data: { status: "SKIPPED" },
        });

        const instUpdate = await tx.workflowInstance.updateMany({
          where: { id: step.instanceId, status: "PENDING" },
          data: { status: "RETURNED" },
        });
        if (instUpdate.count === 0) {
          throw new AppError(409, "CONFLICT_STATE", "Quy trình đã được xử lý trước đó.");
        }

        await this.syncNegativeResolutionForModule(tx, step.instance.module, step.instance.recordId, "RETURNED");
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
   * Hủy bỏ quy trình phê duyệt khi đơn còn ở trạng thái PENDING
   */
  public static async cancelWorkflow(
    instanceId: string,
    currentUser: AuthUser
  ): Promise<void> {
    try {
      await prisma.$transaction(async (tx) => {
        await lockWorkflowInstanceInTx(tx, instanceId);

        const instance = await tx.workflowInstance.findUnique({
          where: { id: instanceId },
        });

        if (!instance) {
          throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy quy trình cần hủy.");
        }

        const isOwner = Boolean(currentUser.employeeId && currentUser.employeeId === instance.requesterEmployeeId);
        const isHR = currentUser.roles.includes("ROLE_HR_OFFICER");

        if (!isOwner && !isHR) {
          throw new AppError(403, "FORBIDDEN", "Bạn không có quyền hủy đơn này.");
        }

        if (instance.status !== "PENDING") {
          throw new AppError(409, "CONFLICT_STATE", "Quy trình đã được xử lý trước đó, không thể hủy.");
        }

        const instUpdate = await tx.workflowInstance.updateMany({
          where: { id: instanceId, status: "PENDING" },
          data: { status: "CANCELLED" },
        });
        if (instUpdate.count === 0) {
          throw new AppError(409, "CONFLICT_STATE", "Quy trình đã được xử lý bởi thao tác khác.");
        }

        await tx.workflowStep.updateMany({
          where: { instanceId, status: "WAITING" },
          data: { status: "SKIPPED", comment: "Người gửi đã hủy yêu cầu" },
        });

        await this.syncNegativeResolutionForModule(tx, instance.module, instance.recordId, "CANCELLED");
      });
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }
}
