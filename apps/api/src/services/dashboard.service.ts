import { prisma } from "@bahau/database";
import {
  DashboardOverviewDto,
  WorkforceStatsDto,
  ExecutiveAlertsDto,
} from "@bahau/contracts";
import { AppError } from "../middlewares/error.middleware.js";
import { UnitService } from "./unit.service.js";

export interface DashboardScope {
  role?: string;
  unitId?: string;
  roles?: string[];
  unitsManaged?: string[];
  employeeId?: string | null;
}

export class DashboardService {
  private static readonly ACTIVE_EMPLOYMENT_STATUSES = [
    "ACTIVE",
    "PROBATION",
    "ON_LEAVE",
  ] as const;

  /** Calendar today in UTC+7, stored as a UTC midnight — same boundary as /contracts. */
  private static vnTodayUtc(now: Date = new Date()): Date {
    const vnNow = new Date(now.getTime() + 7 * 60 * 60 * 1000);
    return new Date(Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate()));
  }

  private static addUtcDays(utcDate: Date, days: number): Date {
    return new Date(utcDate.getTime() + days * 24 * 60 * 60 * 1000);
  }

  /** Active definite-term contracts expiring within 90 VN calendar days (expiringInDays=90). */
  private static expiringContractWhere(todayUtc: Date, in90Days: Date) {
    return {
      status: "ACTIVE" as const,
      contractType: { not: "INDEFINITE_TERM" as const },
      expiryDate: { not: null, gte: todayUtc, lte: in90Days },
    };
  }

  private static buildWhereActiveEmployee(allowedUnitIds: string[] | null) {
    return {
      employmentStatus: { in: [...this.ACTIVE_EMPLOYMENT_STATUSES] },
      ...(allowedUnitIds
        ? {
            assignments: {
              some: {
                unitId: { in: allowedUnitIds },
                status: "ACTIVE" as const,
              },
            },
          }
        : {}),
    };
  }

  /**
   * Mở rộng phạm vi cây đơn vị cho ROLE_UNIT_HEAD; fail-closed nếu không có quyền xem đơn vị nào.
   */
  private static async resolveUnitScope(scope?: DashboardScope): Promise<{
    isEmptyScope: boolean;
    allowedUnitIds: string[] | null;
  }> {
    if (!scope) {
      return { isEmptyScope: true, allowedUnitIds: [] };
    }

    const roles = scope.roles ?? (scope.role ? [scope.role] : []);
    if (roles.length === 0) {
      return { isEmptyScope: true, allowedUnitIds: [] };
    }

    const isGlobal = roles.some((r) =>
      ["ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r)
    );

    if (isGlobal) {
      if (scope.unitId) {
        const expanded = await UnitService.getDescendantUnitIds(scope.unitId);
        return { isEmptyScope: expanded.length === 0, allowedUnitIds: expanded };
      }
      return { isEmptyScope: false, allowedUnitIds: null };
    }

    // Chỉ ROLE_UNIT_HEAD mới có quyền xem Dashboard phạm vi đơn vị quản lý; ROLE_EMPLOYEE fail-closed
    if (!roles.includes("ROLE_UNIT_HEAD")) {
      return { isEmptyScope: true, allowedUnitIds: [] };
    }

    const managed = scope.unitsManaged ?? [];
    if (managed.length === 0) {
      return { isEmptyScope: true, allowedUnitIds: [] };
    }

    const unitSet = new Set<string>();
    for (const rootUnitId of managed) {
      const descendants = await UnitService.getDescendantUnitIds(rootUnitId);
      for (const id of descendants) {
        unitSet.add(id);
      }
    }

    if (scope.unitId) {
      if (!unitSet.has(scope.unitId)) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Bạn không có quyền truy cập thống kê của đơn vị ngoài phạm vi quản lý."
        );
      }
      const requestedSubtree = await UnitService.getDescendantUnitIds(scope.unitId);
      const scopedUnitIds = requestedSubtree.filter((id) => unitSet.has(id));
      return {
        isEmptyScope: scopedUnitIds.length === 0,
        allowedUnitIds: scopedUnitIds,
      };
    }

    const allowedUnitIds = Array.from(unitSet);
    return {
      isEmptyScope: allowedUnitIds.length === 0,
      allowedUnitIds,
    };
  }

  /**
   * Lấy tổng quan các chỉ số vận hành nhân sự toàn trường (hoặc theo đơn vị)
   */
  static async getOverview(scope?: DashboardScope): Promise<DashboardOverviewDto> {
    const { isEmptyScope, allowedUnitIds } = await this.resolveUnitScope(scope);
    if (isEmptyScope) {
      return {
        totalEmployees: 0,
        activeEmployees: 0,
        onLeaveEmployees: 0,
        probationEmployees: 0,
        doctorCount: 0,
        masterCount: 0,
        bachelorCount: 0,
        professorCount: 0,
        associateProfessorCount: 0,
        verifiedCertificatesCount: 0,
        expiringCertificatesCount: 0,
        expiringContractsCount: 0,
        pendingRequestsCount: 0,
      };
    }

    const whereEmployee = this.buildWhereActiveEmployee(allowedUnitIds);
    const whereEmployeeRelation = { employee: whereEmployee };

    const todayUtc = this.vnTodayUtc();
    const in90Days = this.addUtcDays(todayUtc, 90);

    const [
      statusGroups,
      degreeGroups,
      titleGroups,
      verifiedCertificatesCount,
      expiringCertificatesCount,
      expiringContractsCount,
      pendingLeaves,
      pendingKpi,
      pendingCerts,
      pendingTrips,
      pendingAdjustments,
      pendingRewards,
      pendingOvertime,
    ] = await Promise.all([
      prisma.employee.groupBy({
        by: ["employmentStatus"],
        where: whereEmployee,
        _count: { _all: true },
      }),
      prisma.employee.groupBy({
        by: ["academicDegree"],
        where: whereEmployee,
        _count: { _all: true },
      }),
      prisma.employee.groupBy({
        by: ["academicTitle"],
        where: whereEmployee,
        _count: { _all: true },
      }),
      prisma.certificate.count({
        where: { status: "VERIFIED", ...whereEmployeeRelation },
      }),
      prisma.certificate.count({
        where: {
          status: "VERIFIED",
          expiryDate: {
            lte: in90Days,
          },
          ...whereEmployeeRelation,
        },
      }),
      prisma.employmentContract.count({
        where: {
          ...this.expiringContractWhere(todayUtc, in90Days),
          ...whereEmployeeRelation,
        },
      }),
      prisma.leaveRequest.count({
        where: { status: "PENDING", ...whereEmployeeRelation },
      }),
      prisma.kpiEvaluation.count({
        where: {
          status: {
            in: ["SUBMITTED", "IN_REVIEW"],
          },
          ...whereEmployeeRelation,
        },
      }),
      prisma.certificate.count({
        where: { status: "PENDING", ...whereEmployeeRelation },
      }),
      prisma.businessTripRequest.count({
        where: { status: "PENDING", ...whereEmployeeRelation },
      }),
      prisma.attendanceAdjustmentRequest.count({
        where: { status: "PENDING", ...whereEmployeeRelation },
      }),
      prisma.rewardRecord.count({
        where: { status: "PENDING", ...whereEmployeeRelation },
      }),
      prisma.overtimeRequest.count({
        where: { status: "PENDING", ...whereEmployeeRelation },
      }),
    ]);

    const statusCounts = new Map(statusGroups.map((g) => [g.employmentStatus, g._count._all]));
    const degreeCounts = new Map(degreeGroups.map((g) => [g.academicDegree, g._count._all]));
    const titleCounts = new Map(titleGroups.map((g) => [g.academicTitle, g._count._all]));

    const activeEmployees = statusCounts.get("ACTIVE") ?? 0;
    const onLeaveEmployees = statusCounts.get("ON_LEAVE") ?? 0;
    const probationEmployees = statusCounts.get("PROBATION") ?? 0;
    const totalEmployees = activeEmployees + onLeaveEmployees + probationEmployees;

    return {
      totalEmployees,
      activeEmployees,
      onLeaveEmployees,
      probationEmployees,
      doctorCount: degreeCounts.get("DOCTOR") ?? 0,
      masterCount: degreeCounts.get("MASTER") ?? 0,
      bachelorCount: degreeCounts.get("BACHELOR") ?? 0,
      professorCount: titleCounts.get("PROFESSOR") ?? 0,
      associateProfessorCount: titleCounts.get("ASSOCIATE_PROFESSOR") ?? 0,
      verifiedCertificatesCount,
      expiringCertificatesCount,
      expiringContractsCount,
      pendingRequestsCount:
        pendingLeaves +
        pendingKpi +
        pendingCerts +
        pendingTrips +
        pendingAdjustments +
        pendingRewards +
        pendingOvertime,
    };
  }

  /**
   * Thống kê cơ cấu nhân sự: Học vị, Chức danh, Vị trí việc làm, Hợp đồng và Biến động
   */
  static async getWorkforceStats(scope?: DashboardScope): Promise<WorkforceStatsDto> {
    const { isEmptyScope, allowedUnitIds } = await this.resolveUnitScope(scope);

    const degrees = ["DOCTOR", "MASTER", "BACHELOR"];
    const degreeLabels: Record<string, string> = {
      DOCTOR: "Tiến sĩ",
      MASTER: "Thạc sĩ",
      BACHELOR: "Đại học / KTS / Kỹ sư",
    };
    const titles = ["PROFESSOR", "ASSOCIATE_PROFESSOR", "NONE"];
    const titleLabels: Record<string, string> = {
      PROFESSOR: "Giáo sư",
      ASSOCIATE_PROFESSOR: "Phó Giáo sư",
      NONE: "Giảng viên / Chuyên viên",
    };
    const positionTypes = ["MANAGEMENT", "ACADEMIC", "ADMINISTRATIVE"];
    const posLabels: Record<string, string> = {
      MANAGEMENT: "Cán bộ Quản lý",
      ACADEMIC: "Giảng viên Giảng dạy",
      ADMINISTRATIVE: "Chuyên viên Hành chính",
    };
    const contractTypes = [
      "INDEFINITE_TERM",
      "DEFINITE_TERM_36M",
      "DEFINITE_TERM_12M",
      "VISITING_LECTURER",
      "PROBATION",
    ];
    const contractLabels: Record<string, string> = {
      INDEFINITE_TERM: "Không xác định thời hạn",
      DEFINITE_TERM_36M: "Xác định thời hạn 36 tháng",
      DEFINITE_TERM_12M: "Xác định thời hạn 12 tháng",
      VISITING_LECTURER: "Giảng viên Thỉnh giảng",
      PROBATION: "Hợp đồng Thử việc",
    };

    if (isEmptyScope) {
      return {
        byDegree: degrees.map((key) => ({ key, label: degreeLabels[key] || key, count: 0, percentage: 0 })),
        byTitle: titles.map((key) => ({ key, label: titleLabels[key] || key, count: 0, percentage: 0 })),
        byPositionType: positionTypes.map((key) => ({ key, label: posLabels[key] || key, count: 0, percentage: 0 })),
        byContractType: contractTypes.map((key) => ({ key, label: contractLabels[key] || key, count: 0, percentage: 0 })),
        recentTurnover: [],
      };
    }

    const whereEmployee = this.buildWhereActiveEmployee(allowedUnitIds);
    const whereEmployeeRelation = { employee: whereEmployee };
    const whereTurnoverRelation = allowedUnitIds
      ? {
          employee: {
            assignments: {
              some: {
                unitId: { in: allowedUnitIds },
                status: "ACTIVE" as const,
              },
            },
          },
        }
      : {};

    const [
      total,
      degreeGroups,
      titleGroups,
      positionTypeCounts,
      contractGroups,
      recentEvents,
    ] = await Promise.all([
      prisma.employee.count({ where: whereEmployee }),
      prisma.employee.groupBy({
        by: ["academicDegree"],
        where: whereEmployee,
        _count: { _all: true },
      }),
      prisma.employee.groupBy({
        by: ["academicTitle"],
        where: whereEmployee,
        _count: { _all: true },
      }),
      Promise.all(
        positionTypes.map((pt) =>
          prisma.employee.count({
            where: {
              ...whereEmployee,
              assignments: {
                some: {
                  status: "ACTIVE",
                  ...(allowedUnitIds ? { unitId: { in: allowedUnitIds } } : {}),
                  position: { positionType: pt as any },
                },
              },
            },
          })
        )
      ),
      prisma.employmentContract.groupBy({
        by: ["contractType"],
        where: { status: "ACTIVE", ...whereEmployeeRelation },
        _count: { _all: true },
      }),
      prisma.employmentEvent.findMany({
        where: whereTurnoverRelation,
        take: 6,
        orderBy: { effectiveDate: "desc" },
        select: {
          id: true,
          eventType: true,
          decisionNumber: true,
          effectiveDate: true,
          note: true,
          employee: {
            select: {
              employeeCode: true,
              fullName: true,
            },
          },
        },
      }),
    ]);

    const safeTotal = total > 0 ? total : 1;

    // 1. Phân bố theo Trình độ học vị (Academic Degree)
    const degreeCountMap = new Map(degreeGroups.map((g) => [g.academicDegree, g._count._all]));
    const byDegree = degrees.map((deg) => {
      const count = degreeCountMap.get(deg as any) ?? 0;
      return {
        key: deg,
        label: degreeLabels[deg] || deg,
        count,
        percentage: Number(((count / safeTotal) * 100).toFixed(1)),
      };
    });

    // 2. Phân bố theo Chức danh học thuật (Academic Title)
    const titleCountMap = new Map(titleGroups.map((g) => [g.academicTitle, g._count._all]));
    const byTitle = titles.map((t) => {
      const count = titleCountMap.get(t as any) ?? 0;
      return {
        key: t,
        label: titleLabels[t] || t,
        count,
        percentage: Number(((count / safeTotal) * 100).toFixed(1)),
      };
    });

    // 3. Phân bố theo Vị trí việc làm (Position Type) - đếm trực tiếp ở DB (O(1) memory)
    const byPositionType = positionTypes.map((pt, idx) => {
      const count = positionTypeCounts[idx] ?? 0;
      return {
        key: pt,
        label: posLabels[pt] || pt,
        count,
        percentage: Number(((count / safeTotal) * 100).toFixed(1)),
      };
    });

    // 4. Phân bố theo Loại Hợp đồng (Contract Type)
    const contractCountMap = new Map(contractGroups.map((g) => [g.contractType, g._count._all]));
    const totalContracts = contractGroups.reduce((sum, g) => sum + g._count._all, 0);
    const safeContractTotal = totalContracts > 0 ? totalContracts : 1;
    const byContractType = contractTypes.map((ct) => {
      const count = contractCountMap.get(ct as any) ?? 0;
      return {
        key: ct,
        label: contractLabels[ct] || ct,
        count,
        percentage: Number(((count / safeContractTotal) * 100).toFixed(1)),
      };
    });

    // 5. Nhật ký Biến động nhân sự gần nhất (Recent Turnover Events)

    const recentTurnover = recentEvents.map((ev) => ({
      id: ev.id,
      employeeCode: ev.employee.employeeCode,
      fullName: ev.employee.fullName,
      eventType: ev.eventType,
      decisionNumber: ev.decisionNumber,
      effectiveDate: ev.effectiveDate.toISOString().split("T")[0],
      note: ev.note,
    }));

    return {
      byDegree,
      byTitle,
      byPositionType,
      byContractType,
      recentTurnover,
    };
  }

  /**
   * Danh sách cảnh báo điều hành tập trung (Hợp đồng, Chứng chỉ, Việc chờ duyệt)
   */
  static async getExecutiveAlerts(scope?: DashboardScope): Promise<ExecutiveAlertsDto> {
    const { isEmptyScope, allowedUnitIds } = await this.resolveUnitScope(scope);
    if (isEmptyScope) {
      return {
        expiringContracts: [],
        expiringCertificates: [],
        pendingApprovals: [],
      };
    }

    const whereEmployeeRelation = {
      employee: this.buildWhereActiveEmployee(allowedUnitIds),
    };

    const todayUtc = this.vnTodayUtc();
    const in90Days = this.addUtcDays(todayUtc, 90);

    const employeeAlertSelect = {
      employeeCode: true,
      fullName: true,
      assignments: {
        where: {
          status: "ACTIVE" as const,
          ...(allowedUnitIds ? { unitId: { in: allowedUnitIds } } : {}),
        },
        orderBy: [{ assignmentType: "asc" as const }, { startDate: "desc" as const }],
        take: 1,
        select: {
          unit: {
            select: { name: true },
          },
        },
      },
    };

    // 1. Cảnh báo Hợp đồng sắp hết hạn trong 90 ngày (cùng cửa sổ với /contracts)
    const contracts = await prisma.employmentContract.findMany({
      where: {
        ...this.expiringContractWhere(todayUtc, in90Days),
        ...whereEmployeeRelation,
      },
      select: {
        id: true,
        contractNumber: true,
        contractType: true,
        expiryDate: true,
        employee: {
          select: employeeAlertSelect,
        },
      },
      orderBy: { expiryDate: "asc" },
      take: 10,
    });

    const expiringContracts = contracts.map((c) => {
      const exp = new Date(
        Date.UTC(c.expiryDate!.getUTCFullYear(), c.expiryDate!.getUTCMonth(), c.expiryDate!.getUTCDate())
      );
      const daysRemaining = Math.round((exp.getTime() - todayUtc.getTime()) / (1000 * 60 * 60 * 24));
      const primaryUnit = c.employee.assignments[0]?.unit?.name;

      return {
        id: c.id,
        employeeCode: c.employee.employeeCode,
        fullName: c.employee.fullName,
        unitName: primaryUnit,
        contractNumber: c.contractNumber,
        contractType: c.contractType,
        expiryDate: exp.toISOString().split("T")[0],
        daysRemaining,
      };
    });

    // 2. Cảnh báo Chứng chỉ sắp hết hạn trong 90 ngày hoặc đã hết hạn
    const certificates = await prisma.certificate.findMany({
      where: {
        status: "VERIFIED",
        expiryDate: {
          lte: in90Days,
        },
        ...whereEmployeeRelation,
      },
      select: {
        id: true,
        name: true,
        certificateType: true,
        expiryDate: true,
        employee: {
          select: employeeAlertSelect,
        },
      },
      orderBy: { expiryDate: "asc" },
      take: 10,
    });

    const expiringCertificates = certificates.map((cert) => {
      let daysRemaining = 0;
      let alertLevel = "VALID";

      if (cert.expiryDate) {
        const exp = new Date(
          Date.UTC(
            cert.expiryDate.getUTCFullYear(),
            cert.expiryDate.getUTCMonth(),
            cert.expiryDate.getUTCDate()
          )
        );
        daysRemaining = Math.round((exp.getTime() - todayUtc.getTime()) / (1000 * 60 * 60 * 24));

        if (daysRemaining < 0) {
          alertLevel = "EXPIRED";
        } else if (daysRemaining <= 30) {
          alertLevel = "CRITICAL_30";
        } else if (daysRemaining <= 60) {
          alertLevel = "WARNING_60";
        } else if (daysRemaining <= 90) {
          alertLevel = "WARNING_90";
        }
      }

      const primaryUnit = cert.employee.assignments[0]?.unit?.name;

      return {
        id: cert.id,
        employeeCode: cert.employee.employeeCode,
        fullName: cert.employee.fullName,
        unitName: primaryUnit,
        certificateName: cert.name,
        certificateType: cert.certificateType,
        expiryDate: cert.expiryDate ? cert.expiryDate.toISOString().split("T")[0] : "",
        daysRemaining,
        alertLevel,
      };
    });

    // 3. Hồ sơ chờ phê duyệt (Leave, KPI, Certificate) - lấy đủ bản ghi gần nhất mỗi loại trước khi gộp/sắp xếp
    const MAX_PENDING_ALERTS = 15;
    const [pendingLeaves, pendingKpis, pendingCerts] = await Promise.all([
      prisma.leaveRequest.findMany({
        where: { status: "PENDING", ...whereEmployeeRelation },
        select: {
          id: true,
          leaveType: true,
          reason: true,
          createdAt: true,
          employee: {
            select: employeeAlertSelect,
          },
        },
        take: MAX_PENDING_ALERTS,
        orderBy: { createdAt: "desc" },
      }),
      prisma.kpiEvaluation.findMany({
        where: {
          status: { in: ["SUBMITTED", "IN_REVIEW"] },
          ...whereEmployeeRelation,
        },
        select: {
          id: true,
          totalSelfScore: true,
          updatedAt: true,
          employee: {
            select: employeeAlertSelect,
          },
          period: {
            select: { name: true },
          },
        },
        take: MAX_PENDING_ALERTS,
        orderBy: { updatedAt: "desc" },
      }),
      prisma.certificate.findMany({
        where: { status: "PENDING", ...whereEmployeeRelation },
        select: {
          id: true,
          name: true,
          certificateType: true,
          createdAt: true,
          employee: {
            select: employeeAlertSelect,
          },
        },
        take: MAX_PENDING_ALERTS,
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const pendingApprovals = [
      ...pendingLeaves.map((l) => ({
        id: l.id,
        type: "LEAVE" as const,
        title: `Đơn xin nghỉ phép (${l.leaveType}) - ${l.reason || "Việc cá nhân"}`,
        submittedBy: l.employee.fullName,
        unitName: l.employee.assignments[0]?.unit?.name,
        submittedAt: l.createdAt.toISOString(),
      })),
      ...pendingKpis.map((k) => ({
        id: k.id,
        type: "KPI" as const,
        title: `Đánh giá KPI ${k.period.name} - Tự chấm ${k.totalSelfScore ?? 0}đ`,
        submittedBy: k.employee.fullName,
        unitName: k.employee.assignments[0]?.unit?.name,
        submittedAt: k.updatedAt.toISOString(),
      })),
      ...pendingCerts.map((c) => ({
        id: c.id,
        type: "CERTIFICATE" as const,
        title: `Thẩm định chứng chỉ: ${c.name} (${c.certificateType})`,
        submittedBy: c.employee.fullName,
        unitName: c.employee.assignments[0]?.unit?.name,
        submittedAt: c.createdAt.toISOString(),
      })),
    ]
      .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime())
      .slice(0, MAX_PENDING_ALERTS);

    return {
      expiringContracts,
      expiringCertificates,
      pendingApprovals,
    };
  }
}
