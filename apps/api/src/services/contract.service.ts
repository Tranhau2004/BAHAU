import { prisma, ContractStatus, ContractType, EmploymentEventType, Prisma } from "@bahau/database";
import { AppError } from "../middlewares/error.middleware.js";
import { UnitService } from "./unit.service.js";
import type {
  ContractDto,
  ContractDetailDto,
  ContractAlertSummaryDto,
  ContractFilterQuery,
  CreateContractInput,
  UpdateContractInput,
  SignContractInput,
  TerminateContractInput,
  RenewContractInput,
  ContractAlertLevel,
  AuthUser,
} from "@bahau/contracts";

export class ContractService {
  private static readonly MANAGE_ROLES = ["ROLE_HR_OFFICER", "ROLE_RECTOR"];

  private static assertAuthenticated(currentUser?: AuthUser): AuthUser {
    if (!currentUser) {
      throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để thực hiện thao tác này.");
    }
    return currentUser;
  }

  private static assertCanManageContracts(currentUser?: AuthUser): AuthUser {
    const user = this.assertAuthenticated(currentUser);
    if (!user.roles.some((r) => this.MANAGE_ROLES.includes(r))) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền tạo, chỉnh sửa hoặc ký duyệt hợp đồng lao động.");
    }
    return user;
  }

  private static async acquireEmployeeContractLock(
    tx: Prisma.TransactionClient,
    employeeId: string
  ): Promise<void> {
    const lockKey = `contract:${employeeId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;
  }

  private static validateContractDates(
    contractType: string,
    effectiveDateObj: Date,
    expiryDateObj: Date | null
  ): void {
    if (Number.isNaN(effectiveDateObj.getTime())) {
      throw new AppError(422, "VALIDATION_FAILED", "Ngày hiệu lực hợp đồng không hợp lệ.");
    }
    if (contractType === "INDEFINITE_TERM") {
      if (expiryDateObj !== null) {
        throw new AppError(
          422,
          "VALIDATION_FAILED",
          "Hợp đồng không xác định thời hạn không được có ngày kết thúc."
        );
      }
      return;
    }
    if (!expiryDateObj || Number.isNaN(expiryDateObj.getTime()) || expiryDateObj <= effectiveDateObj) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        "Hợp đồng có thời hạn bắt buộc có ngày kết thúc sau ngày hiệu lực."
      );
    }
  }

  private static async findOverlappingActiveContract(
    tx: Prisma.TransactionClient,
    employeeId: string,
    effectiveDateObj: Date,
    expiryDateObj: Date | null,
    excludeContractId?: string
  ) {
    return tx.employmentContract.findFirst({
      where: {
        employeeId,
        ...(excludeContractId ? { id: { not: excludeContractId } } : {}),
        status: "ACTIVE",
        AND: [
          {
            OR: [{ expiryDate: null }, { expiryDate: { gte: effectiveDateObj } }],
          },
          ...(expiryDateObj ? [{ effectiveDate: { lte: expiryDateObj } }] : []),
        ],
      },
      select: { id: true, contractNumber: true },
    });
  }

  private static toContractDto(
    contract: {
      id: string;
      employeeId: string;
      contractNumber: string;
      contractType: string;
      signedDate: Date;
      effectiveDate: Date;
      expiryDate: Date | null;
      salaryCoefficient: unknown;
      status: string;
      parentContractId: string | null;
      createdAt: Date;
    },
    employee: {
      employeeCode: string;
      fullName: string;
      assignments: Array<{ unit?: { name: string } | null; position?: { name: string } | null }>;
    },
    now: Date = new Date()
  ): ContractDto {
    const primaryAssignment = employee.assignments[0];
    const { daysRemaining, alertLevel } = this.calculateExpiryAlert(
      contract.contractType,
      contract.expiryDate,
      now
    );

    return {
      id: contract.id,
      employeeId: contract.employeeId,
      employeeCode: employee.employeeCode,
      employeeName: employee.fullName,
      unitName: primaryAssignment?.unit?.name || null,
      positionName: primaryAssignment?.position?.name || null,
      contractNumber: contract.contractNumber,
      contractType: contract.contractType as any,
      signedDate: contract.signedDate.toISOString().split("T")[0],
      effectiveDate: contract.effectiveDate.toISOString().split("T")[0],
      expiryDate: contract.expiryDate ? contract.expiryDate.toISOString().split("T")[0] : null,
      salaryCoefficient: Number(contract.salaryCoefficient),
      status: contract.status as any,
      daysRemaining,
      alertLevel,
      parentContractId: contract.parentContractId,
      createdAt: contract.createdAt.toISOString(),
    };
  }
  private static getVnTodayUtcDate(now: Date = new Date()): Date {
    const vnNow = new Date(now.getTime() + 7 * 60 * 60 * 1000);
    return new Date(Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate()));
  }

  private static toUtcDateOnly(date: Date): Date {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  }

  private static addDaysUtc(utcDate: Date, days: number): Date {
    return new Date(utcDate.getTime() + days * 24 * 60 * 60 * 1000);
  }

  /**
   * Tính toán số ngày còn lại và mức độ cảnh báo của hợp đồng theo ranh giới ngày dương lịch (UTC+7)
   */
  public static calculateExpiryAlert(
    contractType: string,
    expiryDate: Date | null,
    now: Date = new Date()
  ): { daysRemaining: number | null; alertLevel: ContractAlertLevel } {
    if (!expiryDate || contractType === "INDEFINITE_TERM") {
      return { daysRemaining: null, alertLevel: "INDEFINITE" };
    }

    const todayUtc = this.getVnTodayUtcDate(now);
    const expiryUtc = this.toUtcDateOnly(expiryDate);
    const diffTime = expiryUtc.getTime() - todayUtc.getTime();
    const daysRemaining = Math.round(diffTime / (1000 * 60 * 60 * 24));

    if (daysRemaining < 0) {
      return { daysRemaining, alertLevel: "EXPIRED" };
    }
    if (daysRemaining <= 30) {
      return { daysRemaining, alertLevel: "CRITICAL_30" };
    }
    if (daysRemaining <= 60) {
      return { daysRemaining, alertLevel: "WARNING_60" };
    }
    if (daysRemaining <= 90) {
      return { daysRemaining, alertLevel: "WARNING_90" };
    }
    return { daysRemaining, alertLevel: "NORMAL" };
  }

  /**
   * Lấy danh sách hợp đồng có phân trang, bộ lọc thời hạn 30/60/90 ngày và kiểm soát Scope
   */
  public static async getContracts(
    query: ContractFilterQuery,
    currentUser?: AuthUser
  ): Promise<{
    items: ContractDto[];
    pagination: {
      page: number;
      pageSize: number;
      totalItems: number;
      totalPages: number;
      hasNextPage: boolean;
      hasPreviousPage: boolean;
    };
  }> {
    const user = this.assertAuthenticated(currentUser);
    const page = Math.max(1, Math.floor(Number(query.page) || 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(Number(query.pageSize) || 20)));
    const skip = (page - 1) * pageSize;
    const now = new Date();

    const where: any = {};
    const andConditions: any[] = [];

    // 1. Phân quyền dữ liệu (Scope) - ROLE_SYSADMIN không có quyền truy cập hợp đồng
    const isGlobalHR = user.roles.some((r) => ["ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r));
    const isUnitHeadWithUnits = Boolean(
      user.roles.includes("ROLE_UNIT_HEAD") &&
        user.unitsManaged &&
        user.unitsManaged.length > 0
    );

    if (isGlobalHR) {
      // Global HR / Ban Giám hiệu có thể lọc theo bất kỳ employeeId hoặc unitId nào
      if (query.employeeId) {
        where.employeeId = query.employeeId;
      }
      if (query.unitId) {
        // Mở rộng theo cây đơn vị con (giống ROLE_UNIT_HEAD) để tránh sót nhân sự đơn vị con
        const descendantIds = await UnitService.getDescendantUnitIds(query.unitId);
        where.employee = {
          assignments: {
            some: {
              unitId: { in: descendantIds },
              status: "ACTIVE",
            },
          },
        };
      }
    } else if (isUnitHeadWithUnits) {
      // Quản lý đơn vị: Chỉ xem hợp đồng thuộc đơn vị mình hoặc đơn vị con
      const unitLists = await Promise.all(
        user.unitsManaged.map((unitId) => UnitService.getDescendantUnitIds(unitId))
      );
      const allAllowedUnitIds = new Set(unitLists.flat());

      if (query.unitId) {
        if (!allAllowedUnitIds.has(query.unitId)) {
          throw new AppError(403, "FORBIDDEN", "Bạn không có quyền xem hợp đồng của đơn vị này.");
        }
        where.employee = {
          assignments: {
            some: {
              unitId: query.unitId,
              status: "ACTIVE",
            },
          },
        };
      } else {
        where.employee = {
          assignments: {
            some: {
              unitId: { in: Array.from(allAllowedUnitIds) },
              status: "ACTIVE",
            },
          },
        };
      }

      if (query.employeeId) {
        where.employeeId = query.employeeId;
      }
    } else {
      const isPureSysAdmin =
        user.roles.includes("ROLE_SYSADMIN") &&
        !user.roles.some((r) => ["ROLE_EMPLOYEE", "ROLE_UNIT_HEAD"].includes(r));
      if (isPureSysAdmin) {
        throw new AppError(403, "FORBIDDEN", "Bạn không có quyền truy cập phân hệ hợp đồng.");
      }

      // Cán bộ thông thường (hoặc Trưởng đơn vị chưa có đơn vị quản lý): Chỉ xem hợp đồng của chính mình
      if (query.employeeId && query.employeeId !== user.employeeId) {
        throw new AppError(403, "FORBIDDEN", "Bạn không có quyền xem hợp đồng của nhân sự khác.");
      }
      if (!user.employeeId) {
        return {
          items: [],
          pagination: {
            page,
            pageSize,
            totalItems: 0,
            totalPages: 1,
            hasNextPage: false,
            hasPreviousPage: false,
          },
        };
      }
      where.employeeId = user.employeeId;
    }

    if (query.status) {
      andConditions.push({ status: query.status as ContractStatus });
    }

    if (query.contractType) {
      andConditions.push({ contractType: query.contractType as ContractType });
    }

    // 3. Lọc theo thời hạn cảnh báo hết hạn (expiringInDays = 30 | 60 | 90) theo ranh giới ngày dương lịch
    if (query.expiringInDays) {
      const todayUtc = this.getVnTodayUtcDate(now);
      const targetDate = this.addDaysUtc(todayUtc, query.expiringInDays);
      andConditions.push({ status: "ACTIVE" });
      andConditions.push({ contractType: { not: "INDEFINITE_TERM" } });
      andConditions.push({
        expiryDate: {
          not: null,
          gte: todayUtc,
          lte: targetDate,
        },
      });
    }

    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    // 4. Tìm kiếm từ khóa
    if (query.search?.trim()) {
      const term = query.search.trim();
      where.OR = [
        { contractNumber: { contains: term, mode: "insensitive" } },
        { employee: { fullName: { contains: term, mode: "insensitive" } } },
        { employee: { employeeCode: { contains: term, mode: "insensitive" } } },
      ];
    }

    const [totalItems, contracts] = await Promise.all([
      prisma.employmentContract.count({ where }),
      prisma.employmentContract.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ status: "asc" }, { expiryDate: "asc" }, { createdAt: "desc" }, { id: "asc" }],
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              assignments: {
                where: { assignmentType: "PRIMARY", status: "ACTIVE" },
                include: {
                  unit: { select: { name: true } },
                  position: { select: { name: true } },
                },
                take: 1,
              },
            },
          },
        },
      }),
    ]);

    const items: ContractDto[] = contracts.map((c) => {
      const primaryAssignment = c.employee.assignments[0];
      const { daysRemaining, alertLevel } = this.calculateExpiryAlert(
        c.contractType,
        c.expiryDate,
        now
      );

      return {
        id: c.id,
        employeeId: c.employeeId,
        employeeCode: c.employee.employeeCode,
        employeeName: c.employee.fullName,
        unitName: primaryAssignment?.unit?.name || null,
        positionName: primaryAssignment?.position?.name || null,
        contractNumber: c.contractNumber,
        contractType: c.contractType as any,
        signedDate: c.signedDate.toISOString().split("T")[0],
        effectiveDate: c.effectiveDate.toISOString().split("T")[0],
        expiryDate: c.expiryDate ? c.expiryDate.toISOString().split("T")[0] : null,
        salaryCoefficient: Number(c.salaryCoefficient),
        status: c.status as any,
        daysRemaining,
        alertLevel,
        parentContractId: c.parentContractId,
        createdAt: c.createdAt.toISOString(),
      };
    });

    const totalPages = Math.ceil(totalItems / pageSize) || 1;

    return {
      items,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    };
  }

  /**
   * Thống kê tổng hợp số lượng hợp đồng sắp hết hạn theo các mốc 30, 60, 90 ngày
   */
  public static async getContractAlertSummary(
    currentUser?: AuthUser
  ): Promise<ContractAlertSummaryDto> {
    const user = this.assertAuthenticated(currentUser);
    const todayUtc = this.getVnTodayUtcDate(new Date());
    const date30 = this.addDaysUtc(todayUtc, 30);
    const date31 = this.addDaysUtc(todayUtc, 31);
    const date60 = this.addDaysUtc(todayUtc, 60);
    const date61 = this.addDaysUtc(todayUtc, 61);
    const date90 = this.addDaysUtc(todayUtc, 90);

    const baseWhere: any = {};
    const isGlobalHR = user.roles.some((r) => ["ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r));
    const isUnitHead = user.roles.includes("ROLE_UNIT_HEAD");

    if (!isGlobalHR && !isUnitHead) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền xem thống kê cảnh báo hợp đồng.");
    }

    if (!isGlobalHR) {
      if (!user.unitsManaged || user.unitsManaged.length === 0) {
        return {
          totalActive: 0,
          totalDefinite: 0,
          totalIndefinite: 0,
          totalExpiring30: 0,
          totalExpiring60: 0,
          totalExpiring90: 0,
        };
      }

      const unitLists = await Promise.all(
        user.unitsManaged.map((unitId) => UnitService.getDescendantUnitIds(unitId))
      );
      const allAllowedUnitIds = Array.from(new Set(unitLists.flat()));

      baseWhere.employee = {
        assignments: {
          some: {
            unitId: { in: allAllowedUnitIds },
            status: "ACTIVE",
          },
        },
      };
    }

    const [
      totalActive,
      totalDefinite,
      totalIndefinite,
      totalExpiring30,
      totalExpiring60,
      totalExpiring90,
    ] = await Promise.all([
      prisma.employmentContract.count({
        where: { ...baseWhere, status: "ACTIVE" },
      }),
      prisma.employmentContract.count({
        where: {
          ...baseWhere,
          status: "ACTIVE",
          contractType: { in: ["DEFINITE_TERM_12M", "DEFINITE_TERM_36M"] },
        },
      }),
      prisma.employmentContract.count({
        where: { ...baseWhere, status: "ACTIVE", contractType: "INDEFINITE_TERM" },
      }),
      prisma.employmentContract.count({
        where: {
          ...baseWhere,
          status: "ACTIVE",
          contractType: { not: "INDEFINITE_TERM" },
          expiryDate: { not: null, gte: todayUtc, lte: date30 },
        },
      }),
      prisma.employmentContract.count({
        where: {
          ...baseWhere,
          status: "ACTIVE",
          contractType: { not: "INDEFINITE_TERM" },
          expiryDate: { not: null, gte: date31, lte: date60 },
        },
      }),
      prisma.employmentContract.count({
        where: {
          ...baseWhere,
          status: "ACTIVE",
          contractType: { not: "INDEFINITE_TERM" },
          expiryDate: { not: null, gte: date61, lte: date90 },
        },
      }),
    ]);

    return {
      totalActive,
      totalDefinite,
      totalIndefinite,
      totalExpiring30,
      totalExpiring60,
      totalExpiring90,
    };
  }

  /**
   * Lấy chi tiết hợp đồng và toàn bộ cây phả hệ chuỗi liên kết (parent & children)
   */
  public static async getContractById(
    id: string,
    currentUser?: AuthUser
  ): Promise<ContractDetailDto> {
    const user = this.assertAuthenticated(currentUser);
    const c = await prisma.employmentContract.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            assignments: {
              orderBy: { startDate: "desc" },
              take: 50,
              include: {
                unit: { select: { name: true } },
                position: { select: { name: true } },
              },
            },
          },
        },
        parentContract: true,
        renewedContracts: {
          orderBy: { effectiveDate: "asc" },
        },
      },
    });

    if (!c) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy hợp đồng lao động yêu cầu.");
    }

    // Kiểm tra quyền (ROLE_SYSADMIN không có quyền truy cập phân hệ hợp đồng)
    const isGlobalHR = user.roles.some((r) => ["ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r));
    const isSelf = Boolean(
      user.employeeId &&
        user.employeeId === c.employeeId &&
        user.roles.some((r) =>
          ["ROLE_EMPLOYEE", "ROLE_UNIT_HEAD", "ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r)
        )
    );

    if (!isSelf && !isGlobalHR) {
      let hasUnitAccess = false;
      if (
        user.roles.includes("ROLE_UNIT_HEAD") &&
        user.unitsManaged &&
        user.unitsManaged.length > 0
      ) {
        const unitLists = await Promise.all(
          user.unitsManaged.map((unitId) => UnitService.getDescendantUnitIds(unitId))
        );
        const allAllowedUnitIds = new Set(unitLists.flat());
        const activeAssignments = c.employee.assignments.filter((a) => a.status === "ACTIVE");
        const targetAssignments =
          activeAssignments.length > 0 ? activeAssignments : c.employee.assignments.slice(0, 1);
        hasUnitAccess = targetAssignments.some((a) => allAllowedUnitIds.has(a.unitId));
      }
      if (!hasUnitAccess) {
        throw new AppError(403, "FORBIDDEN", "Bạn không có quyền xem thông tin hợp đồng này.");
      }
    }

    const primaryAssignment = c.employee.assignments.find(
      (a) => a.assignmentType === "PRIMARY" && a.status === "ACTIVE"
    );
    const { daysRemaining, alertLevel } = this.calculateExpiryAlert(
      c.contractType,
      c.expiryDate,
      new Date()
    );

    return {
      id: c.id,
      employeeId: c.employeeId,
      employeeCode: c.employee.employeeCode,
      employeeName: c.employee.fullName,
      unitName: primaryAssignment?.unit?.name || null,
      positionName: primaryAssignment?.position?.name || null,
      contractNumber: c.contractNumber,
      contractType: c.contractType as any,
      signedDate: c.signedDate.toISOString().split("T")[0],
      effectiveDate: c.effectiveDate.toISOString().split("T")[0],
      expiryDate: c.expiryDate ? c.expiryDate.toISOString().split("T")[0] : null,
      salaryCoefficient: Number(c.salaryCoefficient),
      status: c.status as any,
      daysRemaining,
      alertLevel,
      parentContractId: c.parentContractId,
      parentContract: c.parentContract
        ? {
            id: c.parentContract.id,
            contractNumber: c.parentContract.contractNumber,
            contractType: c.parentContract.contractType as any,
            status: c.parentContract.status as any,
            signedDate: c.parentContract.signedDate.toISOString().split("T")[0],
            effectiveDate: c.parentContract.effectiveDate.toISOString().split("T")[0],
            expiryDate: c.parentContract.expiryDate
              ? c.parentContract.expiryDate.toISOString().split("T")[0]
              : null,
            salaryCoefficient: Number(c.parentContract.salaryCoefficient),
          }
        : null,
      renewedContracts: c.renewedContracts.map((rc) => ({
        id: rc.id,
        contractNumber: rc.contractNumber,
        contractType: rc.contractType as any,
        status: rc.status as any,
        signedDate: rc.signedDate.toISOString().split("T")[0],
        effectiveDate: rc.effectiveDate.toISOString().split("T")[0],
        expiryDate: rc.expiryDate ? rc.expiryDate.toISOString().split("T")[0] : null,
        salaryCoefficient: Number(rc.salaryCoefficient),
      })),
      fileAssetId: c.fileAssetId,
      createdAt: c.createdAt.toISOString(),
    };
  }

  /**
   * Tạo hợp đồng lao động mới (chặn nhân sự đã nghỉ việc & chặn hợp đồng hiệu lực chồng chéo)
   * Hỗ trợ tạo ở trạng thái DRAFT hoặc ACTIVE (mặc định ACTIVE).
   */
  public static async createContract(
    input: CreateContractInput,
    currentUser?: AuthUser
  ): Promise<ContractDto> {
    const user = this.assertCanManageContracts(currentUser);
    const targetStatus: ContractStatus = input.status === "DRAFT" ? "DRAFT" : "ACTIVE";
    const signedDateObj = new Date(`${input.signedDate}T00:00:00.000Z`);
    const effectiveDateObj = new Date(`${input.effectiveDate}T00:00:00.000Z`);
    const expiryDateObj =
      input.contractType === "INDEFINITE_TERM" || !input.expiryDate
        ? null
        : new Date(`${input.expiryDate}T00:00:00.000Z`);

    this.validateContractDates(input.contractType, effectiveDateObj, expiryDateObj);

    const { emp, contract } = await prisma.$transaction(async (tx) => {
      await this.acquireEmployeeContractLock(tx, input.employeeId);

      // 1. Kiểm tra tồn tại và trạng thái nhân sự
      const employee = await tx.employee.findUnique({
        where: { id: input.employeeId },
        include: {
          assignments: {
            where: { assignmentType: "PRIMARY", status: "ACTIVE" },
            include: {
              unit: { select: { name: true } },
              position: { select: { name: true } },
            },
            take: 1,
          },
        },
      });

      if (!employee) {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy hồ sơ nhân sự.");
      }

      if (["RESIGNED", "RETIRED"].includes(employee.employmentStatus)) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          "Không thể tạo hợp đồng cho nhân sự đã thôi việc hoặc nghỉ hưu."
        );
      }

      // 2. Kiểm tra trùng số hợp đồng
      const existing = await tx.employmentContract.findUnique({
        where: { contractNumber: input.contractNumber },
      });

      if (existing) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          `Số hợp đồng ${input.contractNumber} đã tồn tại.`
        );
      }

      // 3. Kiểm tra trùng lặp khoảng thời gian với hợp đồng ACTIVE hiện có (khi tạo hợp đồng ACTIVE)
      if (targetStatus === "ACTIVE") {
        const overlapping = await this.findOverlappingActiveContract(
          tx,
          input.employeeId,
          effectiveDateObj,
          expiryDateObj
        );

        if (overlapping) {
          throw new AppError(
            409,
            "CONFLICT_STATE",
            `Nhân sự đã có hợp đồng đang hiệu lực (${overlapping.contractNumber}) trong khoảng thời gian này.`
          );
        }
      }

      if (input.fileAssetId) {
        const asset = await tx.fileAsset.findUnique({
          where: { id: input.fileAssetId },
          select: { id: true },
        });
        if (!asset) {
          throw new AppError(422, "VALIDATION_FAILED", "Tệp đính kèm (fileAssetId) không tồn tại.");
        }
      }

      // 4. Tạo hợp đồng mới
      const created = await tx.employmentContract.create({
        data: {
          employeeId: input.employeeId,
          contractNumber: input.contractNumber,
          contractType: input.contractType as ContractType,
          signedDate: signedDateObj,
          effectiveDate: effectiveDateObj,
          expiryDate: expiryDateObj,
          salaryCoefficient: input.salaryCoefficient,
          fileAssetId: input.fileAssetId || null,
          status: targetStatus,
        },
      });

      // 5. Nếu tạo hợp đồng ACTIVE cho nhân sự chưa có sự kiện HIRED, đồng bộ tạo EmploymentEvent nguyên tử
      if (targetStatus === "ACTIVE") {
        const hasHiredEvent = await tx.employmentEvent.findFirst({
          where: { employeeId: input.employeeId, eventType: "HIRED" },
          select: { id: true },
        });
        if (!hasHiredEvent) {
          const primaryAssignment = employee.assignments[0];
          await tx.employmentEvent.create({
            data: {
              employeeId: input.employeeId,
              eventType: EmploymentEventType.HIRED,
              decisionNumber: created.contractNumber,
              decisionDate: signedDateObj,
              effectiveDate: effectiveDateObj,
              toUnitId: primaryAssignment?.unitId ?? null,
              toPositionId: primaryAssignment?.positionId ?? null,
              note: `Ký kết hợp đồng lao động ${created.contractNumber} (${created.contractType})`,
              fileAssetId: input.fileAssetId || null,
            },
          });
        }
      }

      await tx.auditEvent.create({
        data: {
          userId: user.id,
          action: "CONTRACT_CREATED",
          entityName: "EmploymentContract",
          entityId: created.id,
          diffData: {
            employeeId: input.employeeId,
            contractNumber: created.contractNumber,
            contractType: created.contractType,
            status: created.status,
            effectiveDate: input.effectiveDate,
            expiryDate: input.expiryDate ?? null,
          },
        },
      });

      return { emp: employee, contract: created };
    });

    return this.toContractDto(contract, emp);
  }

  /**
   * Chỉnh sửa hợp đồng ở trạng thái DRAFT (chặn sửa hợp đồng đã ký ACTIVE / RENEWED / TERMINATED / EXPIRED)
   */
  public static async updateContract(
    id: string,
    input: UpdateContractInput,
    currentUser?: AuthUser
  ): Promise<ContractDto> {
    const user = this.assertCanManageContracts(currentUser);

    const { emp, contract } = await prisma.$transaction(async (tx) => {
      const existing = await tx.employmentContract.findUnique({
        where: { id },
        select: { id: true, employeeId: true },
      });

      if (!existing) {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy hợp đồng lao động.");
      }

      await this.acquireEmployeeContractLock(tx, existing.employeeId);

      const current = await tx.employmentContract.findUnique({
        where: { id },
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              employmentStatus: true,
              assignments: {
                where: { assignmentType: "PRIMARY", status: "ACTIVE" },
                include: {
                  unit: { select: { name: true } },
                  position: { select: { name: true } },
                },
                take: 1,
              },
            },
          },
        },
      });

      if (!current) {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy hợp đồng lao động.");
      }

      if (current.status !== "DRAFT") {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          `Không thể chỉnh sửa hợp đồng đang ở trạng thái ${current.status}. Chỉ hợp đồng DRAFT mới được phép chỉnh sửa.`
        );
      }

      const nextContractType = (input.contractType ?? current.contractType) as ContractType;
      const nextSignedDate = input.signedDate
        ? new Date(`${input.signedDate}T00:00:00.000Z`)
        : current.signedDate;
      const nextEffectiveDate = input.effectiveDate
        ? new Date(`${input.effectiveDate}T00:00:00.000Z`)
        : current.effectiveDate;
      const nextExpiryDate =
        nextContractType === "INDEFINITE_TERM" && input.expiryDate === undefined
          ? null
          : input.expiryDate === undefined
          ? current.expiryDate
          : input.expiryDate === null
          ? null
          : new Date(`${input.expiryDate}T00:00:00.000Z`);

      this.validateContractDates(nextContractType, nextEffectiveDate, nextExpiryDate);

      if (input.contractNumber && input.contractNumber !== current.contractNumber) {
        const dup = await tx.employmentContract.findUnique({
          where: { contractNumber: input.contractNumber },
          select: { id: true },
        });
        if (dup) {
          throw new AppError(
            409,
            "CONFLICT_STATE",
            `Số hợp đồng ${input.contractNumber} đã tồn tại.`
          );
        }
      }

      if (input.fileAssetId) {
        const asset = await tx.fileAsset.findUnique({
          where: { id: input.fileAssetId },
          select: { id: true },
        });
        if (!asset) {
          throw new AppError(422, "VALIDATION_FAILED", "Tệp đính kèm (fileAssetId) không tồn tại.");
        }
      }

      const updatedCount = await tx.employmentContract.updateMany({
        where: { id, status: "DRAFT" },
        data: {
          ...(input.contractNumber !== undefined ? { contractNumber: input.contractNumber } : {}),
          ...(input.contractType !== undefined ? { contractType: nextContractType } : {}),
          ...(input.signedDate !== undefined ? { signedDate: nextSignedDate } : {}),
          ...(input.effectiveDate !== undefined ? { effectiveDate: nextEffectiveDate } : {}),
          expiryDate: nextExpiryDate,
          ...(input.salaryCoefficient !== undefined
            ? { salaryCoefficient: input.salaryCoefficient }
            : {}),
          ...(input.fileAssetId !== undefined ? { fileAssetId: input.fileAssetId } : {}),
        },
      });

      if (updatedCount.count !== 1) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          "Hợp đồng đã thay đổi trạng thái bởi giao dịch khác, không thể chỉnh sửa."
        );
      }

      const updated = await tx.employmentContract.findUniqueOrThrow({ where: { id } });

      await tx.auditEvent.create({
        data: {
          userId: user.id,
          action: "CONTRACT_UPDATED",
          entityName: "EmploymentContract",
          entityId: id,
          diffData: {
            contractNumber: updated.contractNumber,
            contractType: updated.contractType,
            effectiveDate: updated.effectiveDate.toISOString().split("T")[0],
            expiryDate: updated.expiryDate ? updated.expiryDate.toISOString().split("T")[0] : null,
          },
        },
      });

      return { emp: current.employee, contract: updated };
    });

    return this.toContractDto(contract, emp);
  }

  /**
   * Ký duyệt & kích hoạt hợp đồng (DRAFT -> ACTIVE) và tạo EmploymentEvent nguyên tử trong cùng transaction
   */
  public static async signContract(
    id: string,
    input: SignContractInput = {},
    currentUser?: AuthUser
  ): Promise<ContractDto> {
    const user = this.assertCanManageContracts(currentUser);

    const { emp, contract } = await prisma.$transaction(async (tx) => {
      const existing = await tx.employmentContract.findUnique({
        where: { id },
        select: { id: true, employeeId: true },
      });

      if (!existing) {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy hợp đồng lao động.");
      }

      await this.acquireEmployeeContractLock(tx, existing.employeeId);

      const current = await tx.employmentContract.findUnique({
        where: { id },
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              employmentStatus: true,
              assignments: {
                where: { assignmentType: "PRIMARY", status: "ACTIVE" },
                include: {
                  unit: { select: { id: true, name: true } },
                  position: { select: { id: true, name: true } },
                },
                take: 1,
              },
            },
          },
        },
      });

      if (!current) {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy hợp đồng lao động.");
      }

      if (current.status !== "DRAFT") {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          `Không thể ký hợp đồng đang ở trạng thái ${current.status}. Chỉ hợp đồng DRAFT mới được phép ký kích hoạt.`
        );
      }

      if (["RESIGNED", "RETIRED"].includes(current.employee.employmentStatus)) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          "Không thể ký kích hoạt hợp đồng cho nhân sự đã thôi việc hoặc nghỉ hưu."
        );
      }

      this.validateContractDates(current.contractType, current.effectiveDate, current.expiryDate);

      const overlapping = await this.findOverlappingActiveContract(
        tx,
        current.employeeId,
        current.effectiveDate,
        current.expiryDate,
        id
      );

      if (overlapping) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          `Nhân sự đã có hợp đồng đang hiệu lực (${overlapping.contractNumber}) trong khoảng thời gian này.`
        );
      }

      const finalSignedDate = input.signedDate
        ? new Date(`${input.signedDate}T00:00:00.000Z`)
        : current.signedDate;

      const updatedCount = await tx.employmentContract.updateMany({
        where: { id, status: "DRAFT" },
        data: {
          status: "ACTIVE",
          signedDate: finalSignedDate,
        },
      });

      if (updatedCount.count !== 1) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          "Hợp đồng đã được ký hoặc thay đổi trạng thái bởi giao dịch khác."
        );
      }

      const updated = await tx.employmentContract.findUniqueOrThrow({ where: { id } });

      const hasHiredEvent = await tx.employmentEvent.findFirst({
        where: { employeeId: current.employeeId, eventType: "HIRED" },
        select: { id: true },
      });

      const resolvedEventType: EmploymentEventType =
        input.eventType ?? (hasHiredEvent ? EmploymentEventType.PROMOTED : EmploymentEventType.HIRED);
      const primaryAssignment = current.employee.assignments[0];

      const createdEvent = await tx.employmentEvent.create({
        data: {
          employeeId: current.employeeId,
          eventType: resolvedEventType,
          decisionNumber: input.decisionNumber || updated.contractNumber,
          decisionDate: finalSignedDate,
          effectiveDate: updated.effectiveDate,
          toUnitId: primaryAssignment?.unitId ?? null,
          toPositionId: primaryAssignment?.positionId ?? null,
          note:
            input.note ||
            `Ký kết và kích hoạt hợp đồng ${updated.contractNumber} (${updated.contractType})`,
          fileAssetId: updated.fileAssetId,
        },
      });

      await tx.auditEvent.create({
        data: {
          userId: user.id,
          action: "CONTRACT_SIGNED",
          entityName: "EmploymentContract",
          entityId: id,
          diffData: {
            previousStatus: "DRAFT",
            newStatus: "ACTIVE",
            contractNumber: updated.contractNumber,
            employmentEventId: createdEvent.id,
            employmentEventType: resolvedEventType,
          },
        },
      });

      return { emp: current.employee, contract: updated };
    });

    return this.toContractDto(contract, emp);
  }

  /**
   * Chấm dứt hợp đồng đang hiệu lực (ACTIVE -> TERMINATED)
   */
  public static async terminateContract(
    id: string,
    input: TerminateContractInput = {},
    currentUser?: AuthUser
  ): Promise<ContractDto> {
    const user = this.assertCanManageContracts(currentUser);

    const { emp, contract } = await prisma.$transaction(async (tx) => {
      const existing = await tx.employmentContract.findUnique({
        where: { id },
        select: { id: true, employeeId: true },
      });

      if (!existing) {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy hợp đồng lao động.");
      }

      await this.acquireEmployeeContractLock(tx, existing.employeeId);

      const current = await tx.employmentContract.findUnique({
        where: { id },
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              assignments: {
                where: { assignmentType: "PRIMARY", status: "ACTIVE" },
                include: {
                  unit: { select: { name: true } },
                  position: { select: { name: true } },
                },
                take: 1,
              },
            },
          },
        },
      });

      if (!current) {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy hợp đồng lao động.");
      }

      if (current.status !== "ACTIVE") {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          `Chỉ hợp đồng đang ở trạng thái ACTIVE mới có thể chấm dứt (trạng thái hiện tại: ${current.status}).`
        );
      }

      const updatedCount = await tx.employmentContract.updateMany({
        where: { id, status: "ACTIVE" },
        data: { status: "TERMINATED" },
      });

      if (updatedCount.count !== 1) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          "Hợp đồng đã thay đổi trạng thái bởi giao dịch khác."
        );
      }

      const updated = await tx.employmentContract.findUniqueOrThrow({ where: { id } });

      await tx.auditEvent.create({
        data: {
          userId: user.id,
          action: "CONTRACT_TERMINATED",
          entityName: "EmploymentContract",
          entityId: id,
          diffData: {
            previousStatus: "ACTIVE",
            newStatus: "TERMINATED",
            contractNumber: updated.contractNumber,
            reason: input.reason || null,
          },
        },
      });

      return { emp: current.employee, contract: updated };
    });

    return this.toContractDto(contract, emp);
  }

  /**
   * Gia hạn hợp đồng / Ký phụ lục chuỗi bất biến trong Prisma Transaction
   */
  public static async renewContract(
    parentContractId: string,
    input: RenewContractInput,
    currentUser?: AuthUser
  ): Promise<ContractDto> {
    const user = this.assertCanManageContracts(currentUser);
    const signedDateObj = new Date(`${input.signedDate}T00:00:00.000Z`);
    const effectiveDateObj = new Date(`${input.effectiveDate}T00:00:00.000Z`);
    const expiryDateObj =
      input.contractType === "INDEFINITE_TERM" || !input.expiryDate
        ? null
        : new Date(`${input.expiryDate}T00:00:00.000Z`);

    this.validateContractDates(input.contractType, effectiveDateObj, expiryDateObj);

    // Toàn bộ kiểm tra trạng thái + khóa theo employeeId + cập nhật có điều kiện + tạo hợp đồng mới chạy nguyên tử trong $transaction
    const { parentContract, newContract } = await prisma.$transaction(async (tx) => {
      const parentSeed = await tx.employmentContract.findUnique({
        where: { id: parentContractId },
        select: { id: true, employeeId: true },
      });

      if (!parentSeed) {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy hợp đồng gốc cần gia hạn.");
      }

      await this.acquireEmployeeContractLock(tx, parentSeed.employeeId);

      const parent = await tx.employmentContract.findUnique({
        where: { id: parentContractId },
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              employmentStatus: true,
              assignments: {
                where: { assignmentType: "PRIMARY", status: "ACTIVE" },
                include: {
                  unit: { select: { name: true } },
                  position: { select: { name: true } },
                },
                take: 1,
              },
            },
          },
        },
      });

      if (!parent) {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy hợp đồng gốc cần gia hạn.");
      }

      if (["RESIGNED", "RETIRED"].includes(parent.employee.employmentStatus)) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          "Không thể gia hạn hợp đồng cho nhân sự đã thôi việc hoặc nghỉ hưu."
        );
      }

      if (parent.contractType === "INDEFINITE_TERM") {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          "Hợp đồng không xác định thời hạn không thể thực hiện gia hạn."
        );
      }

      if (!["ACTIVE", "EXPIRED"].includes(parent.status)) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          `Hợp đồng hiện tại đang ở trạng thái ${parent.status}, không thể gia hạn.`
        );
      }

      // Kiểm tra trùng số hợp đồng mới
      const duplicate = await tx.employmentContract.findUnique({
        where: { contractNumber: input.contractNumber },
      });

      if (duplicate) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          `Số hợp đồng mới ${input.contractNumber} đã tồn tại.`
        );
      }

      if (input.fileAssetId) {
        const asset = await tx.fileAsset.findUnique({
          where: { id: input.fileAssetId },
          select: { id: true },
        });
        if (!asset) {
          throw new AppError(422, "VALIDATION_FAILED", "Tệp đính kèm (fileAssetId) không tồn tại.");
        }
      }

      // Chặn trường hợp nhân sự còn hợp đồng ACTIVE khác chồng chéo thời gian
      const overlappingOther = await this.findOverlappingActiveContract(
        tx,
        parent.employeeId,
        effectiveDateObj,
        expiryDateObj,
        parentContractId
      );

      if (overlappingOther) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          `Nhân sự đã có hợp đồng hiệu lực khác (${overlappingOther.contractNumber}) trùng thời gian.`
        );
      }

      // Ngày hiệu lực HĐ mới phải nằm sau ngày hiệu lực và sau ngày hết hạn của HĐ gốc.
      if (effectiveDateObj < parent.effectiveDate) {
        throw new AppError(
          422,
          "VALIDATION_FAILED",
          `Ngày hiệu lực hợp đồng gia hạn (${input.effectiveDate}) không được trước ngày hiệu lực hợp đồng gốc (${parent.effectiveDate.toISOString().split("T")[0]}).`
        );
      }
      if (parent.expiryDate && effectiveDateObj <= parent.expiryDate) {
        throw new AppError(
          422,
          "VALIDATION_FAILED",
          `Ngày hiệu lực hợp đồng gia hạn (${input.effectiveDate}) phải sau ngày hết hạn hợp đồng gốc (${parent.expiryDate.toISOString().split("T")[0]}).`
        );
      }
      if (expiryDateObj && expiryDateObj <= effectiveDateObj) {
        throw new AppError(
          422,
          "VALIDATION_FAILED",
          "Ngày kết thúc hợp đồng gia hạn phải sau ngày hiệu lực."
        );
      }

      // Cập nhật có điều kiện chống race-condition khi 2 request gia hạn cùng lúc
      const updatedParent = await tx.employmentContract.updateMany({
        where: {
          id: parentContractId,
          status: { in: ["ACTIVE", "EXPIRED"] },
        },
        data: { status: "RENEWED" },
      });

      if (updatedParent.count !== 1) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          "Hợp đồng gốc đã được gia hạn hoặc thay đổi trạng thái bởi giao dịch khác."
        );
      }

      // Tạo hợp đồng mới liên kết cha-con
      const created = await tx.employmentContract.create({
        data: {
          employeeId: parent.employeeId,
          contractNumber: input.contractNumber,
          contractType: input.contractType as ContractType,
          signedDate: signedDateObj,
          effectiveDate: effectiveDateObj,
          expiryDate: expiryDateObj,
          salaryCoefficient: input.salaryCoefficient,
          fileAssetId: input.fileAssetId || null,
          parentContractId: parentContractId,
          status: "ACTIVE",
        },
      });

      // Tạo EmploymentEvent audit record cho sự kiện gia hạn/tái ký hợp đồng
      const primaryAssignment = parent.employee.assignments[0];
      await tx.employmentEvent.create({
        data: {
          employeeId: parent.employeeId,
          eventType: EmploymentEventType.PROMOTED,
          decisionNumber: created.contractNumber,
          decisionDate: signedDateObj,
          effectiveDate: effectiveDateObj,
          toUnitId: primaryAssignment?.unitId ?? null,
          toPositionId: primaryAssignment?.positionId ?? null,
          note: input.note || `Gia hạn / Tái ký hợp đồng ${created.contractNumber} (${created.contractType}) từ HĐ gốc ${parent.contractNumber}`,
          fileAssetId: created.fileAssetId,
        },
      });

      await tx.auditEvent.create({
        data: {
          userId: user.id,
          action: "CONTRACT_RENEWED",
          entityName: "EmploymentContract",
          entityId: created.id,
          diffData: {
            parentContractId,
            parentContractNumber: parent.contractNumber,
            contractNumber: created.contractNumber,
            contractType: created.contractType,
            effectiveDate: input.effectiveDate,
            expiryDate: input.expiryDate ?? null,
            note: input.note ?? null,
          },
        },
      });

      return { parentContract: parent, newContract: created };
    });

    return this.toContractDto(newContract, parentContract.employee);
  }
}
