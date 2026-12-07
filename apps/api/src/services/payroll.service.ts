import { Prisma, prisma } from "@bahau/database";
import { AppError } from "../middlewares/error.middleware.js";
import { WorkloadService } from "./workload.service.js";
import { PkiService } from "./pki.service.js";
import { RewardsOvertimeService } from "./rewards-overtime.service.js";
import { buildOfficialPayslipPdf } from "./payslip-pdf.builder.js";
import type {
  PayslipDto,
  PayrollPeriodSummaryDto,
  PayrollPeriodDetailDto,
} from "@bahau/contracts";

const BASE_SALARY_RATE = 2340000; // Mức lương cơ sở hiện hành 2.340.000 VNĐ từ 01/07/2024 theo NĐ 73/2024/NĐ-CP
const BASE_KPI_FUND_PER_CAPITA = 4000000; // Định mức quỹ thu nhập tăng thêm theo KPI / người / tháng
const BHXH_BHYT_INSURANCE_CAP = 20 * BASE_SALARY_RATE; // Trần đóng BHXH/BHYT = 20 lần lương cơ sở (46.800.000 VNĐ)
const BHTN_INSURANCE_CAP = 88200000; // Trần đóng BHTN = 20 lần lương tối thiểu vùng (88.200.000 VNĐ)

function isPayrollDatabaseOffline(error: unknown): boolean {
  if (error instanceof AppError && error.code === "DATABASE_UNAVAILABLE") return true;
  if (typeof error !== "object" || error === null) return false;
  const { code, errorCode } = error as { code?: string; errorCode?: string };
  if (["P1001", "P1002", "P1008", "P1017", "P2024"].includes(code ?? errorCode ?? "")) return true;
  return error instanceof Prisma.PrismaClientInitializationError && /can't reach database server|connection timed out|server has closed the connection/i.test(error.message);
}

const NON_TEACHING_POSITION_CODES = new Set([
  "CHUYEN_VIEN",
  "NHAN_VIEN",
  "KE_TOAN",
  "VAN_THU",
  "THU_KY",
  "TRUONG_PHONG",
  "PHO_TRUONG_PHONG",
  "BAO_VE",
  "TAP_VU",
  "KY_THUAT_VIEN",
  "Y_TE",
  "THU_VIEN",
]);

function isTeachingPosition(positionType?: string, positionCode?: string): boolean {
  if (positionType === "ADMINISTRATIVE") return false;
  if (positionCode && NON_TEACHING_POSITION_CODES.has(positionCode)) return false;
  if (positionType === "ACADEMIC") return true;
  if (positionCode && (positionCode.startsWith("GIANG_VIEN") || positionCode === "TRO_GIANG")) {
    return true;
  }
  if (
    positionCode === "HIEU_TRUONG" ||
    positionCode === "PHO_HIEU_TRUONG" ||
    positionCode === "TRUONG_KHOA" ||
    positionCode === "PHO_TRUONG_KHOA" ||
    positionCode === "TRUONG_BO_MON" ||
    positionCode === "PHO_TRUONG_BO_MON"
  ) {
    return true;
  }
  if (positionType === "MANAGEMENT") return false;
  // Fallback cho các mock test giảng viên không truyền positionType/positionCode
  return true;
}

function mapKpiRankingToLetter(ranking?: string | null): "A" | "B" | "C" | "D" {
  switch (ranking) {
    case "EXCELLENT":
    case "A":
      return "A";
    case "GOOD":
    case "B":
      return "B";
    case "SATISFACTORY":
    case "C":
      return "C";
    case "UNSATISFACTORY":
    case "D":
      return "D";
    default:
      return "B";
  }
}

export interface FacultyMemberRecord {
  id: string;
  employeeId: string;
  employeeCode: string;
  fullName: string;
  employeeName: string;
  departmentName: string;
  academicTitle: string;
  positionName: string;
  positionCode: string;
  salaryCoefficient: number;
  hireYear: number;
  kpiRanking: "A" | "B" | "C" | "D";
  dependentCount: number;
  standardWorkDays: number;
  actualWorkDays: number;
  unpaidLeaveDays: number;
  overtimeTeachingHours: number;
}

export const DEFAULT_FACULTY_MEMBERS: FacultyMemberRecord[] = [
  {
    id: "DAU260001-ID",
    employeeId: "DAU260001-ID",
    employeeCode: "DAU260001",
    fullName: "PGS.TS. Trần Thị Bình",
    employeeName: "PGS.TS. Trần Thị Bình",
    departmentName: "Khoa Kiến trúc",
    academicTitle: "ASSOCIATE_PROFESSOR",
    positionName: "Trưởng khoa",
    positionCode: "TRUONG_KHOA",
    salaryCoefficient: 6.78,
    hireYear: 2014,
    kpiRanking: "A",
    dependentCount: 1,
    standardWorkDays: 22,
    actualWorkDays: 22,
    unpaidLeaveDays: 0,
    overtimeTeachingHours: 12.0,
  },
  {
    id: "DAU260003-ID",
    employeeId: "DAU260003-ID",
    employeeCode: "DAU260003",
    fullName: "ThS. Nguyễn Văn An",
    employeeName: "ThS. Nguyễn Văn An",
    departmentName: "Khoa Kiến trúc",
    academicTitle: "MASTER",
    positionName: "Giảng viên",
    positionCode: "GIANG_VIEN",
    salaryCoefficient: 4.98,
    hireYear: 2020,
    kpiRanking: "A" as const,
    dependentCount: 0,
    standardWorkDays: 22,
    actualWorkDays: 21,
    unpaidLeaveDays: 1,
    overtimeTeachingHours: 7.5,
  },
  {
    id: "DAU260002-ID",
    employeeId: "DAU260002-ID",
    employeeCode: "DAU260002",
    fullName: "TS. Lê Hoàng Nam",
    employeeName: "TS. Lê Hoàng Nam",
    departmentName: "Khoa Xây dựng",
    academicTitle: "DOCTOR",
    positionName: "Phó Trưởng khoa",
    positionCode: "PHO_TRUONG_KHOA",
    salaryCoefficient: 5.64,
    hireYear: 2017,
    kpiRanking: "B" as const,
    dependentCount: 2,
    standardWorkDays: 22,
    actualWorkDays: 22,
    unpaidLeaveDays: 0,
    overtimeTeachingHours: 5.0,
  },
  {
    id: "DAU260004-ID",
    employeeId: "DAU260004-ID",
    employeeCode: "DAU260004",
    fullName: "ThS. Phạm Thị Mai",
    employeeName: "ThS. Phạm Thị Mai",
    departmentName: "Khoa Quy hoạch",
    academicTitle: "MASTER",
    positionName: "Giảng viên",
    positionCode: "GIANG_VIEN",
    salaryCoefficient: 4.32,
    hireYear: 2022,
    kpiRanking: "B" as const,
    dependentCount: 0,
    standardWorkDays: 22,
    actualWorkDays: 22,
    unpaidLeaveDays: 0,
    overtimeTeachingHours: 0.0,
  },
  {
    id: "DAU260005-ID",
    employeeId: "DAU260005-ID",
    employeeCode: "DAU260005",
    fullName: "GS.TS. Nguyễn Hiệu Trưởng",
    employeeName: "GS.TS. Nguyễn Hiệu Trưởng",
    departmentName: "Ban Giám hiệu",
    academicTitle: "PROFESSOR",
    positionName: "Hiệu trưởng",
    positionCode: "HIEU_TRUONG",
    salaryCoefficient: 8.0,
    hireYear: 2008,
    kpiRanking: "A" as const,
    dependentCount: 1,
    standardWorkDays: 22,
    actualWorkDays: 22,
    unpaidLeaveDays: 0,
    overtimeTeachingHours: 15.0,
  },
];

export class PayrollService {
  private static async getPeriodRow(month: number, year: number) {
    try {
      return await prisma.payrollPeriod.findUnique({ where: { month_year: { month, year } } });
    } catch (err) {
      if (!isPayrollDatabaseOffline(err)) throw err;
      console.error("[Payroll] Could not load payroll period", err);
      throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể tải kỳ lương từ cơ sở dữ liệu.");
    }
  }

  private static snapshotJson(detail: PayrollPeriodDetailDto): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(detail)) as Prisma.InputJsonValue;
  }

  /** Payslip enum is DRAFT | APPROVED | PAID. Draft, calculated, and submitted periods stay DRAFT. */
  private static payslipStatusForPeriod(periodStatus: string): PayslipDto["status"] {
    if (periodStatus === "PAID") return "PAID";
    if (periodStatus === "APPROVED" || periodStatus === "LOCKED") return "APPROVED";
    return "DRAFT";
  }

  private static withPayslipStatuses(detail: PayrollPeriodDetailDto): PayrollPeriodDetailDto {
    if (!Array.isArray(detail.items)) return detail;
    const status = this.payslipStatusForPeriod(detail.status);
    return {
      ...detail,
      items: detail.items.map((item) => (item.status === status ? item : { ...item, status })),
    };
  }

  private static readSnapshot(snapshot: Prisma.JsonValue): PayrollPeriodDetailDto {
    return this.withPayslipStatuses(snapshot as unknown as PayrollPeriodDetailDto);
  }

  /**
   * Tax dependents are used only when the employee record actually stores them.
   * The Employee model has no dependent column; a missing field stays 0 and is not a confirmed declaration.
   */
  private static readStoredDependentCount(employee: object | null | undefined): number {
    if (!employee || typeof employee !== "object") return 0;
    const record = employee as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(record, "dependentCount")) return 0;
    const value = Number(record.dependentCount);
    if (!Number.isFinite(value) || value < 0) return 0;
    return Math.floor(value);
  }

  private static async saveSnapshot(detail: PayrollPeriodDetailDto, revision: number): Promise<boolean> {
    const { month, year, status } = detail;
    const result = await prisma.payrollPeriod.updateMany({
      where: { month, year, revision },
      data: { status, snapshot: this.snapshotJson(detail), revision: { increment: 1 } },
    });
    return result.count === 1;
  }

  /**
   * Làm mới cache kỳ lương khi phát sinh thưởng thành tích hoặc tiền công tăng ca mới (chỉ xóa khi còn DRAFT)
   */
  public static async invalidateDraftPeriod(month: number, year: number): Promise<void> {
    await prisma.payrollPeriod.updateMany({
      where: { month, year, status: { in: ["DRAFT", "CALCULATED"] } },
      data: { snapshot: Prisma.DbNull, revision: { increment: 1 } },
    });
  }

  /**
   * Cập nhật xếp loại KPI của cán bộ từ phân hệ KPI & Thi đua
   */
  public static updateFacultyKpiRanking(
    employeeIdOrCode: string,
    ranking: "A" | "B" | "C" | "D"
  ): void {
    const member = DEFAULT_FACULTY_MEMBERS.find(
      (m) =>
        m.employeeId === employeeIdOrCode ||
        m.employeeCode === employeeIdOrCode ||
        m.id === employeeIdOrCode
    );
    if (member) {
      member.kpiRanking = ranking;
    }
  }

  public static getFacultyMember(employeeIdOrCode: string) {
    return DEFAULT_FACULTY_MEMBERS.find(
      (m) =>
        m.employeeId === employeeIdOrCode ||
        m.employeeCode === employeeIdOrCode ||
        m.id === employeeIdOrCode
    );
  }

  /**
   * Cập nhật Chức danh nghề nghiệp và Hệ số lương khi được Bổ nhiệm chức danh GS/PGS/GVC/GVCC
   */
  public static updateFacultyCareerClass(
    employeeIdOrCode: string,
    newCareerClass: string,
    newSalaryCoeff: number,
    newAcademicRank?: string
  ): void {
    const member = DEFAULT_FACULTY_MEMBERS.find(
      (m) =>
        m.employeeId === employeeIdOrCode ||
        m.employeeCode === employeeIdOrCode ||
        m.id === employeeIdOrCode
    );
    if (member) {
      member.salaryCoefficient = newSalaryCoeff;
      if (newAcademicRank && newAcademicRank !== "NONE") {
        member.academicTitle = newAcademicRank;
      }
      if (newCareerClass === "SENIOR_LECTURER") {
        member.positionName = "Giảng viên cao cấp";
        if (member.positionCode === "GIANG_VIEN" || member.positionCode === "GIANG_VIEN_CHINH" || member.positionCode === "GIANG_VIEN_TAP_SU") {
          member.positionCode = "GIANG_VIEN_CAO_CAP";
        }
      } else if (newCareerClass === "PRINCIPAL_LECTURER") {
        member.positionName = "Giảng viên chính";
        if (member.positionCode === "GIANG_VIEN" || member.positionCode === "GIANG_VIEN_TAP_SU") {
          member.positionCode = "GIANG_VIEN_CHINH";
        }
      }
    }
  }

  /**
   * Khởi tạo hồ sơ lương và ngạch bậc cho Giảng viên mới trúng tuyển tập sự (Nghị định 115/2020/NĐ-CP)
   */
  public static registerProbationaryFaculty(candidate: {
    employeeId: string;
    employeeCode: string;
    fullName: string;
    departmentName: string;
    degree: "MASTER" | "DOCTOR";
    salaryCoefficient: number;
  }): void {
    const existing = DEFAULT_FACULTY_MEMBERS.find(
      (f) => f.employeeId === candidate.employeeId || f.employeeCode === candidate.employeeCode
    );
    if (!existing) {
      DEFAULT_FACULTY_MEMBERS.push({
        id: candidate.employeeId,
        employeeId: candidate.employeeId,
        employeeCode: candidate.employeeCode,
        fullName: candidate.fullName,
        employeeName: candidate.fullName,
        departmentName: candidate.departmentName,
        academicTitle: candidate.degree,
        positionName: "Giảng viên tập sự",
        positionCode: "GIANG_VIEN_TAP_SU",
        salaryCoefficient: candidate.salaryCoefficient,
        hireYear: 2026,
        kpiRanking: "B",
        dependentCount: 0,
        standardWorkDays: 22,
        actualWorkDays: 22,
        unpaidLeaveDays: 0,
        overtimeTeachingHours: 0,
      });
    }
  }

  /** Lấy tháng/năm hiện tại theo múi giờ Việt Nam (UTC+7) */
  private static getCurrentVnMonthYear(): { month: number; year: number } {
    const vn = new Date(Date.now() + 7 * 60 * 60 * 1000);
    return { month: vn.getUTCMonth() + 1, year: vn.getUTCFullYear() };
  }

  private static royaltyKey(employeeIdOrCode: string, month: number, year: number): string {
    return `${employeeIdOrCode}::${year}-${month}`;
  }

  // Quản lý thu nhập Nhuận bút Tác giả & Thù lao Đề tài NCKH chuyển giao
  // Key format: "${employeeIdOrCode}::${year}-${month}" để tránh bleeding giữa các kỳ lương
  private static allocatedRoyalties = new Map<string, number>();

  public static addRoyaltyPayment(employeeIdOrCode: string, amount: number, month?: number, year?: number): void {
    const { month: curMonth, year: curYear } = this.getCurrentVnMonthYear();
    const m = month ?? curMonth;
    const y = year ?? curYear;
    const key = this.royaltyKey(employeeIdOrCode, m, y);
    const current = this.allocatedRoyalties.get(key) || 0;
    this.allocatedRoyalties.set(key, current + amount);
    // Invalidate cached DRAFT/CALCULATED payroll snapshot cho kỳ này
    this.invalidateDraftPeriod(m, y).catch(() => {});
  }

  public static getRoyaltyPayment(employeeIdOrCode: string, month?: number, year?: number): number {
    const { month: curMonth, year: curYear } = this.getCurrentVnMonthYear();
    const m = month ?? curMonth;
    const y = year ?? curYear;
    return this.allocatedRoyalties.get(this.royaltyKey(employeeIdOrCode, m, y)) || 0;
  }

  // Quản lý thù lao Hội đồng chấm bảo vệ Luận văn Thạc sĩ & Luận án Tiến sĩ
  // Key format: "${employeeIdOrCode}::${year}-${month}" để tránh bleeding giữa các kỳ lương
  private static postgradHonorariums = new Map<string, number>();

  public static addPostgradCouncilHonorarium(employeeIdOrCode: string, amount: number, month?: number, year?: number): void {
    const { month: curMonth, year: curYear } = this.getCurrentVnMonthYear();
    const m = month ?? curMonth;
    const y = year ?? curYear;
    const key = this.royaltyKey(employeeIdOrCode, m, y);
    const current = this.postgradHonorariums.get(key) || 0;
    this.postgradHonorariums.set(key, current + amount);
    // Invalidate cached DRAFT/CALCULATED payroll snapshot cho kỳ này
    this.invalidateDraftPeriod(m, y).catch(() => {});
  }

  public static getPostgradCouncilHonorarium(employeeIdOrCode: string, month?: number, year?: number): number {
    const { month: curMonth, year: curYear } = this.getCurrentVnMonthYear();
    const m = month ?? curMonth;
    const y = year ?? curYear;
    return this.postgradHonorariums.get(this.royaltyKey(employeeIdOrCode, m, y)) || 0;
  }

  /**
   * Tính toán thuế TNCN theo biểu thuế lũy tiến từng phần 7 bậc (Thông tư 111/2013/TT-BTC)
   */
  public static calculatePit(taxableIncome: number): number {
    if (!Number.isFinite(taxableIncome) || taxableIncome <= 0) return 0;
    if (taxableIncome <= 5000000) {
      return Math.round(taxableIncome * 0.05);
    } else if (taxableIncome <= 10000000) {
      return Math.round(250000 + (taxableIncome - 5000000) * 0.1);
    } else if (taxableIncome <= 18000000) {
      return Math.round(750000 + (taxableIncome - 10000000) * 0.15);
    } else if (taxableIncome <= 32000000) {
      return Math.round(1950000 + (taxableIncome - 18000000) * 0.2);
    } else if (taxableIncome <= 52000000) {
      return Math.round(4750000 + (taxableIncome - 32000000) * 0.25);
    } else if (taxableIncome <= 80000000) {
      return Math.round(9750000 + (taxableIncome - 52000000) * 0.3);
    } else {
      return Math.round(18150000 + (taxableIncome - 80000000) * 0.35);
    }
  }

  /**
   * Hàm lõi tính toán chi tiết phiếu lương 2 thành phần cho 1 cán bộ
   */
  public static computeSinglePayslip(params: {
    employeeId: string;
    employeeName: string;
    employeeCode: string;
    departmentName: string;
    academicTitle?: string;
    positionName?: string;
    positionCode?: string;
    positionType?: string;
    month: number;
    year: number;
    salaryCoefficient: number;
    hireYear: number;
    hireDate?: string | Date;
    kpiRanking: "A" | "B" | "C" | "D";
    dependentCount: number;
    standardWorkDays?: number;
    actualWorkDays?: number;
    unpaidLeaveDays?: number;
    overtimeTeachingHours?: number;
    achievementBonus?: number;
    overtimeWorkHours?: number;
    overtimeWorkPay?: number;
    overtimeTaxExemptAmount?: number;
    status?: string;
  }): PayslipDto {
    const {
      employeeId,
      employeeName,
      employeeCode,
      departmentName,
      academicTitle,
      positionName,
      positionCode,
      positionType,
      month,
      year,
      salaryCoefficient,
      hireYear,
      hireDate,
      kpiRanking,
      dependentCount,
      standardWorkDays = 22,
      actualWorkDays = 22,
      unpaidLeaveDays = 0,
      overtimeTeachingHours = 0,
      achievementBonus = 0,
      overtimeWorkHours = 0,
      overtimeWorkPay = 0,
      overtimeTaxExemptAmount = 0,
      status = "DRAFT",
    } = params;

    const safeSalaryCoeff = Number.isFinite(salaryCoefficient) && salaryCoefficient >= 0 ? salaryCoefficient : 0;
    const safeDependentCount = Number.isFinite(dependentCount) && dependentCount >= 0 ? Math.floor(dependentCount) : 0;
    const safeStdDays = Number.isFinite(standardWorkDays) && standardWorkDays > 0 ? standardWorkDays : 0;
    const safeActualDays = Number.isFinite(actualWorkDays) ? Math.max(0, actualWorkDays) : 0;
    const safeUnpaidDays = Number.isFinite(unpaidLeaveDays) ? Math.max(0, unpaidLeaveDays) : 0;
    const safeOvertimeHours = Number.isFinite(overtimeTeachingHours) && overtimeTeachingHours >= 0 ? overtimeTeachingHours : 0;
    const safeAchievementBonus = Number.isFinite(achievementBonus) && achievementBonus > 0 ? Math.round(achievementBonus) : 0;
    const safeOvertimeWorkHours = Number.isFinite(overtimeWorkHours) && overtimeWorkHours > 0 ? Math.round(overtimeWorkHours * 100) / 100 : 0;
    const safeOvertimeWorkPay = Number.isFinite(overtimeWorkPay) && overtimeWorkPay > 0 ? Math.round(overtimeWorkPay) : 0;
    const safeOvertimeTaxExempt = Number.isFinite(overtimeTaxExemptAmount) && overtimeTaxExemptAmount > 0
      ? Math.min(safeOvertimeWorkPay, Math.round(overtimeTaxExemptAmount))
      : 0;

    // 1. Thành phần Cố định: Lương ngạch bậc
    const baseSalary = Math.round(safeSalaryCoeff * BASE_SALARY_RATE);

    // 2. Phụ cấp chức vụ lãnh đạo
    let leadershipCoefficient = 0;
    if (positionCode === "HIEU_TRUONG") leadershipCoefficient = 1.0;
    else if (positionCode === "PHO_HIEU_TRUONG") leadershipCoefficient = 0.8;
    else if (positionCode === "TRUONG_KHOA") leadershipCoefficient = 0.6;
    else if (positionCode === "PHO_TRUONG_KHOA" || positionCode === "TRUONG_BO_MON") leadershipCoefficient = 0.4;
    else if (positionCode === "PHO_TRUONG_BO_MON") leadershipCoefficient = 0.25;

    const rawLeadershipAllowance = Math.round(leadershipCoefficient * BASE_SALARY_RATE);

    // 3. Phụ cấp thâm niên nhà giáo (chỉ áp dụng cho vị trí giảng dạy, tính chính xác theo tháng khi có hireDate)
    const isTeaching = isTeachingPosition(positionType, positionCode);
    let seniorityYears = Math.max(0, year - hireYear);
    if (hireDate) {
      const parsedHireDate = new Date(hireDate);
      if (!Number.isNaN(parsedHireDate.getTime())) {
        const totalMonths =
          (year - parsedHireDate.getUTCFullYear()) * 12 +
          (month - (parsedHireDate.getUTCMonth() + 1));
        seniorityYears = Math.max(0, Math.floor(totalMonths / 12));
      }
    }
    const seniorityRate = isTeaching && seniorityYears >= 5 ? seniorityYears / 100 : 0;
    const rawSeniorityAllowance = Math.round(baseSalary * seniorityRate);

    // 4. Phụ cấp ưu đãi nhà giáo (chỉ áp dụng cho giảng viên / vị trí giảng dạy: 30% lương ngạch bậc + phụ cấp chức vụ)
    const rawPedagogicalAllowance = isTeaching
      ? Math.round((baseSalary + rawLeadershipAllowance) * 0.3)
      : 0;

    // 5. Khấu trừ ngày nghỉ không lương & phân bổ lương theo ngày công thực tế (mid-month / probation / resigned)
    let workDaysDeduction = 0;
    let leadershipAllowance = rawLeadershipAllowance;
    let seniorityAllowance = rawSeniorityAllowance;
    let pedagogicalAllowance = rawPedagogicalAllowance;

    if (safeStdDays > 0) {
      const expectedAttendedDays = Math.max(0, safeStdDays - safeUnpaidDays);
      if (safeActualDays < expectedAttendedDays) {
        const prorateRatio = Math.max(0, Math.min(1, safeActualDays / safeStdDays));
        workDaysDeduction = baseSalary - Math.round(baseSalary * prorateRatio);
        leadershipAllowance = Math.round(rawLeadershipAllowance * prorateRatio);
        seniorityAllowance = Math.round(rawSeniorityAllowance * prorateRatio);
        pedagogicalAllowance = Math.round(rawPedagogicalAllowance * prorateRatio);
      } else {
        // Giữ nguyên công thức khấu trừ chính xác cho nghỉ không lương (TC-PAY-01)
        workDaysDeduction =
          safeUnpaidDays > 0
            ? Math.min(baseSalary, Math.round((baseSalary / safeStdDays) * safeUnpaidDays))
            : 0;
      }
    }

    // 6. Thu nhập tăng thêm theo KPI tháng
    const kpiBonusMap: Record<string, number> = { A: 1.3, B: 1.0, C: 0.7, D: 0.0 };
    const kpiBonusCoefficient = kpiBonusMap[kpiRanking] ?? 1.0;
    const kpiExtraIncome = Math.round(BASE_KPI_FUND_PER_CAPITA * kpiBonusCoefficient);

    // 7. Thù lao vượt giờ giảng dạy / Đồ án Studio Kiến trúc & Thu nhập NCKH / Hội đồng sau đại học
    const isSeniorOrProf =
      academicTitle === "PROFESSOR" ||
      academicTitle === "ASSOCIATE_PROFESSOR" ||
      positionCode === "GIANG_VIEN_CHINH" ||
      positionCode === "GIANG_VIEN_CAO_CAP" ||
      WorkloadService.isPromotedSenior(employeeId) ||
      WorkloadService.isPromotedSenior(employeeCode);
    const hourlyRate = isSeniorOrProf ? 200000 : 160000;
    const overtimeTeachingPay = Math.round(safeOvertimeHours * hourlyRate);

    const royaltyPayment =
      this.getRoyaltyPayment(employeeId, month, year) ||
      (employeeCode ? this.getRoyaltyPayment(employeeCode, month, year) : 0);
    const postgradHonorarium =
      this.getPostgradCouncilHonorarium(employeeId, month, year) ||
      (employeeCode ? this.getPostgradCouncilHonorarium(employeeCode, month, year) : 0);

    // 8. Tổng thu nhập trước thuế & bảo hiểm (Gross Income)
    const effectiveBaseSalary = Math.max(0, baseSalary - workDaysDeduction);
    const grossIncome =
      effectiveBaseSalary +
      leadershipAllowance +
      seniorityAllowance +
      pedagogicalAllowance +
      kpiExtraIncome +
      overtimeTeachingPay +
      safeAchievementBonus +
      safeOvertimeWorkPay +
      royaltyPayment +
      postgradHonorarium;

    // 9. Khấu trừ bảo hiểm pháp định (miễn đóng nếu nghỉ không lương >= 14 ngày hoặc không có ngày công; trần 20x lương cơ sở cho BHXH/BHYT và 20x lương tối thiểu vùng cho BHTN)
    const nonWorkingDays = safeStdDays > 0 ? Math.max(safeUnpaidDays, safeStdDays - safeActualDays) : safeUnpaidDays;
    const waiveInsurance = safeUnpaidDays >= 14 || nonWorkingDays >= 14 || safeActualDays <= 0;

    let insurableBase = 0;
    let socialInsurance = 0;
    let healthInsurance = 0;
    let unemploymentInsurance = 0;
    let totalInsurance = 0;

    if (!waiveInsurance) {
      const rawInsurableBase =
        baseSalary + rawLeadershipAllowance + rawSeniorityAllowance;
      const bhxhBhytBase = Math.min(rawInsurableBase, BHXH_BHYT_INSURANCE_CAP);
      const bhtnBase = Math.min(rawInsurableBase, BHTN_INSURANCE_CAP);
      insurableBase = bhxhBhytBase;
      socialInsurance = Math.round(bhxhBhytBase * 0.08);
      healthInsurance = Math.round(bhxhBhytBase * 0.015);
      unemploymentInsurance = Math.round(bhtnBase * 0.01);
      totalInsurance = socialInsurance + healthInsurance + unemploymentInsurance;
    }

    // 10. Giảm trừ gia cảnh & Thuế TNCN lũy tiến 7 bậc (Miễn thuế phần chênh lệch tăng ca theo điểm i khoản 1 Điều 3 TT 111/2013/TT-BTC)
    const personalDeduction = 11000000;
    const dependentDeduction = safeDependentCount * 4400000;
    const taxableIncome = Math.max(
      0,
      grossIncome - safeOvertimeTaxExempt - totalInsurance - personalDeduction - dependentDeduction
    );
    const personalIncomeTax = this.calculatePit(taxableIncome);

    // 11. Thực lĩnh (Net Salary)
    const netSalary = grossIncome - totalInsurance - personalIncomeTax;

    return {
      employeeId,
      employeeName,
      employeeCode,
      departmentName,
      academicTitle,
      positionName,
      month,
      year,
      baseSalaryRate: BASE_SALARY_RATE,
      salaryCoefficient: safeSalaryCoeff,
      baseSalary,
      leadershipAllowance,
      seniorityAllowance,
      pedagogicalAllowance,
      standardWorkDays: safeStdDays,
      actualWorkDays: safeActualDays,
      unpaidLeaveDays: safeUnpaidDays,
      workDaysDeduction,
      kpiRanking,
      kpiBonusCoefficient,
      kpiExtraIncome,
      overtimeTeachingHours: safeOvertimeHours,
      overtimeTeachingPay,
      achievementBonus: safeAchievementBonus,
      overtimeWorkHours: safeOvertimeWorkHours,
      overtimeWorkPay: safeOvertimeWorkPay,
      overtimeTaxExemptAmount: safeOvertimeTaxExempt,
      royaltyPayment,
      postgradHonorarium,
      grossIncome,
      insurableBase,
      socialInsurance,
      healthInsurance,
      unemploymentInsurance,
      totalInsurance,
      personalDeduction,
      dependentCount: safeDependentCount,
      dependentDeduction,
      taxableIncome,
      personalIncomeTax,
      netSalary,
      status: status as PayslipDto["status"],
      createdAt: new Date().toISOString(),
    };
  }

  private static async getTeachingOvertimeHours(employeeId: string, year: number): Promise<number> {
    // Payroll supports 2000, before the earliest academic year covered by workload (2000–2001).
    if (year === 2000) return 0;
    const quota = await WorkloadService.getEmployeeQuota(employeeId, `${year - 1}-${year}`, {
      allowOfflineFallback: false,
    });
    return Math.round((quota.overtimeHours / 12) * 10) / 10;
  }

  /**
   * Tính toán phiếu lương cho 1 cán bộ (tự động truy vấn DB hoặc dùng danh bạ cơ hữu)
   */
  public static async calculateEmployeePayslip(
    employeeId: string,
    month = 9,
    year = 2026
  ): Promise<PayslipDto> {
    try {
      const stored = await this.getPeriodRow(month, year);
      if (stored?.snapshot && ["SUBMITTED", "APPROVED", "LOCKED", "PAID"].includes(stored.status)) {
        const payslip = this.readSnapshot(stored.snapshot).items.find((item) => item.employeeId === employeeId);
        if (payslip) return payslip;
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Không có phiếu lương của nhân sự này trong kỳ lương đã chốt.");
      }

      const employee = await prisma.employee.findUnique({
        where: { id: employeeId },
        include: {
          assignments: {
            orderBy: { startDate: "desc" },
            include: { position: true, unit: true },
          },
          contracts: {
            orderBy: { effectiveDate: "desc" },
          },
          monthlyTimesheets: {
            where: { period: { month, year } },
            include: { period: true },
            take: 1,
          },
          kpiEvaluations: {
            where: { period: { academicYear: { contains: String(year) } } },
            orderBy: { finalizedAt: "desc" },
            take: 1,
          },
        },
      }) as any;

      if (employee) {
        const activeContract =
          employee.contracts?.find((c: any) => c.status === "ACTIVE") ||
          employee.contracts?.[0];
        const salaryCoefficient = activeContract?.salaryCoefficient
          ? Number(activeContract.salaryCoefficient)
          : 4.98;
        const activeAssignment =
          employee.assignments?.find((a: any) => a.status === "ACTIVE") ||
          employee.assignments?.[0];
        const hireYear = employee.hireDate ? new Date(employee.hireDate).getFullYear() : 2020;

        const timesheet = employee.monthlyTimesheets?.[0];
        let standardWorkDays = 22;
        if (timesheet?.standardDays !== undefined) {
          standardWorkDays = Number(timesheet.standardDays);
        } else {
          const attPeriod = await prisma.attendancePeriod.findFirst({
            where: { month, year },
          });
          if (attPeriod?.standardWorkingDays) {
            standardWorkDays = Number(attPeriod.standardWorkingDays);
          }
        }
        const unpaidLeaveDays = timesheet ? Number(timesheet.unpaidLeaveDays || 0) : 0;
        // Missing timesheet must NOT default to full-month pay (22/22). Use 0 when absent.
        const actualWorkDays = timesheet
          ? Number(timesheet.totalPayableDays ?? timesheet.actualWorkingDays ?? 0)
          : 0;

        const kpiEval = employee.kpiEvaluations?.[0];
        const kpiRanking = mapKpiRankingToLetter(kpiEval?.ranking);

        const overtimeHours = await this.getTeachingOvertimeHours(employee.id, year);

        const rewardsOt = await RewardsOvertimeService.getApprovedTotalsForEmployee(
          employee.id,
          employee.employeeCode,
          month,
          year,
          { allowOfflineFallback: false },
        );

        return this.computeSinglePayslip({
          employeeId: employee.id,
          employeeName: employee.fullName,
          employeeCode: employee.employeeCode,
          departmentName: activeAssignment?.unit?.name || "Khoa Kiến trúc",
          academicTitle: employee.academicTitle,
          positionName: activeAssignment?.position?.name || "Giảng viên",
          positionCode: activeAssignment?.position?.code || "GIANG_VIEN",
          positionType: activeAssignment?.position?.positionType,
          month,
          year,
          salaryCoefficient,
          hireYear,
          hireDate: employee.hireDate,
          kpiRanking,
          dependentCount: this.readStoredDependentCount(employee),
          standardWorkDays,
          actualWorkDays,
          unpaidLeaveDays,
          overtimeTeachingHours: overtimeHours,
          status: "DRAFT",
          achievementBonus: rewardsOt.achievementBonus,
          overtimeWorkHours: rewardsOt.overtimeWorkHours,
          overtimeWorkPay: rewardsOt.overtimeWorkPay,
          overtimeTaxExemptAmount: rewardsOt.overtimeTaxExemptAmount,
        });
      }

      throw new AppError(
        404,
        "RESOURCE_NOT_FOUND",
        `Không tìm thấy hồ sơ cán bộ (${employeeId}) để tính phiếu lương.`
      );
    } catch (error) {
      if (!isPayrollDatabaseOffline(error)) throw error;
      // Giữ phiếu ước tính của hồ sơ mẫu trong môi trường phát triển khi CSDL ngoại tuyến.
      if (process.env["NODE_ENV"] !== "production") {
        const found = DEFAULT_FACULTY_MEMBERS.find(
          (m) =>
            m.id === employeeId ||
            m.employeeId === employeeId ||
            m.employeeCode === employeeId
        );
        if (found) {
          const rewardsOt = await RewardsOvertimeService.getApprovedTotalsForEmployee(
            found.employeeId,
            found.employeeCode,
            month,
            year
          );
          return this.computeSinglePayslip({
            ...found,
            month,
            year,
            achievementBonus: rewardsOt.achievementBonus,
            overtimeWorkHours: rewardsOt.overtimeWorkHours,
            overtimeWorkPay: rewardsOt.overtimeWorkPay,
            overtimeTaxExemptAmount: rewardsOt.overtimeTaxExemptAmount,
          });
        }
      }

      throw new AppError(
        503,
        "DATABASE_UNAVAILABLE",
        "Không thể kết nối cơ sở dữ liệu để tính phiếu lương."
      );
    }
  }

  /**
   * Tính toán toàn bộ kỳ lương cho tất cả cán bộ giảng viên (Full Period Calculation)
   */
  public static async calculateFullPeriod(
    month = 9,
    year = 2026,
    recalculate = false
  ): Promise<PayrollPeriodDetailDto> {
    let row = await this.getPeriodRow(month, year);
    if (!row) {
      await prisma.payrollPeriod.createMany({ data: { month, year }, skipDuplicates: true });
      row = await this.getPeriodRow(month, year);
    }

    for (let attempt = 0; row && attempt < 3; attempt++) {
      if (row.snapshot && !recalculate) return this.readSnapshot(row.snapshot);
      if (row.status !== "DRAFT" && row.status !== "CALCULATED") {
        throw new AppError(409, "PERIOD_LOCKED", "Kỳ lương đã trình duyệt, không thể tính lại.");
      }
      const detail = await this.computePayrollSnapshot(month, year);
      if (await this.saveSnapshot(detail, row.revision)) return detail;
      row = await this.getPeriodRow(month, year);
    }
    throw new AppError(409, "CONFLICT_STATE", "Kỳ lương vừa thay đổi. Vui lòng tải lại và thử lại.");
  }

  private static async computePayrollSnapshot(month: number, year: number): Promise<PayrollPeriodDetailDto> {
    let items: PayslipDto[] = [];

    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

    try {
      const attPeriod = await prisma.attendancePeriod.findFirst({
        where: { month, year },
        include: { _count: { select: { timesheetSummaries: true } } },
      }) as any;
      const defaultStdDays = attPeriod?.standardWorkingDays
        ? Number(attPeriod.standardWorkingDays)
        : 22;
      // AttendancePeriod đã được khởi tạo nếu đã khóa hoặc đã có ít nhất 1 tổng hợp công
      const attendancePeriodInitialized = Boolean(
        attPeriod && (attPeriod.isLocked || (attPeriod._count?.timesheetSummaries ?? 0) > 0)
      );

      const eligibleEmployees = await prisma.employee.findMany({
        where: {
          OR: [
            {
              employmentStatus: { in: ["ACTIVE", "PROBATION", "ON_LEAVE"] },
              hireDate: { lte: monthEnd },
            },
            {
              employmentStatus: { in: ["RESIGNED", "RETIRED"] },
              monthlyTimesheets: { some: { period: { month, year } } },
            },
            {
              employmentStatus: { in: ["RESIGNED", "RETIRED"] },
              contracts: {
                some: {
                  effectiveDate: { lte: monthEnd },
                  OR: [{ expiryDate: null }, { expiryDate: { gte: monthStart } }],
                },
              },
            },
          ],
        },
        include: {
          assignments: {
            orderBy: { startDate: "desc" },
            include: { position: true, unit: true },
          },
          contracts: {
            orderBy: { effectiveDate: "desc" },
          },
          monthlyTimesheets: {
            where: { period: { month, year } },
            take: 1,
          },
          kpiEvaluations: {
            where: { period: { academicYear: { contains: String(year) } } },
            orderBy: { finalizedAt: "desc" },
            take: 1,
          },
        },
      }) as any[];

      if (eligibleEmployees && eligibleEmployees.length > 0) {
        items = await Promise.all(
          eligibleEmployees.map(async (emp) => {
            const contract =
              emp.contracts?.find((c: any) => c.status === "ACTIVE") ||
              emp.contracts?.[0];
            const assignment =
              emp.assignments?.find((a: any) => a.status === "ACTIVE") ||
              emp.assignments?.[0];
            const salaryCoefficient = contract?.salaryCoefficient
              ? Number(contract.salaryCoefficient)
              : 4.98;
            const hireYear = emp.hireDate ? new Date(emp.hireDate).getFullYear() : 2020;

            const ts = emp.monthlyTimesheets?.[0];
            const standardWorkDays = ts?.standardDays !== undefined
              ? Number(ts.standardDays)
              : defaultStdDays;
            const unpaidLeaveDays = ts ? Number(ts.unpaidLeaveDays || 0) : 0;
            // If attendance period is already initialized, missing timesheet = 0 payable days.
            // Before initialization, draft calculation assumes full standard days.
            const actualWorkDays = ts
              ? Number(ts.totalPayableDays ?? ts.actualWorkingDays ?? 0)
              : attendancePeriodInitialized
                ? 0
                : standardWorkDays;

            const kpiEval = emp.kpiEvaluations?.[0];
            const kpiRanking = mapKpiRankingToLetter(kpiEval?.ranking);

            const overtimeTeachingHours = await this.getTeachingOvertimeHours(emp.id, year);

            const rewardsOt = await RewardsOvertimeService.getApprovedTotalsForEmployee(
              emp.id,
              emp.employeeCode,
              month,
              year,
              { allowOfflineFallback: false },
            );

            return this.computeSinglePayslip({
              employeeId: emp.id,
              employeeName: emp.fullName,
              employeeCode: emp.employeeCode,
              departmentName: assignment?.unit?.name || "Khoa Kiến trúc",
              academicTitle: emp.academicTitle,
              positionName: assignment?.position?.name || "Giảng viên",
              positionCode: assignment?.position?.code || "GIANG_VIEN",
              positionType: assignment?.position?.positionType,
              month,
              year,
              salaryCoefficient,
              hireYear,
              hireDate: emp.hireDate,
              kpiRanking,
              dependentCount: this.readStoredDependentCount(emp),
              standardWorkDays,
              actualWorkDays,
              unpaidLeaveDays,
              status: "DRAFT",
              overtimeTeachingHours,
              achievementBonus: rewardsOt.achievementBonus,
              overtimeWorkHours: rewardsOt.overtimeWorkHours,
              overtimeWorkPay: rewardsOt.overtimeWorkPay,
              overtimeTaxExemptAmount: rewardsOt.overtimeTaxExemptAmount,
            });
          })
        );
      }
    } catch (err) {
      console.error("[Payroll] Could not calculate payroll snapshot", err);
      throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể truy xuất đủ dữ liệu để tính kỳ lương.");
    }

    const totalGrossPayout = items.reduce((sum, item) => sum + item.grossIncome, 0);
    const totalNetPayout = items.reduce((sum, item) => sum + item.netSalary, 0);
    const totalInsurancePayout = items.reduce((sum, item) => sum + item.totalInsurance, 0);
    const totalTaxWithheld = items.reduce((sum, item) => sum + item.personalIncomeTax, 0);
    const totalRewardsPayout = items.reduce((sum, item) => sum + (item.achievementBonus || 0), 0);
    const totalOvertimeWorkPayout = items.reduce((sum, item) => sum + (item.overtimeWorkPay || 0), 0);

    return this.withPayslipStatuses({
      id: `PAYROLL-${year}-${month.toString().padStart(2, "0")}`,
      month,
      year,
      totalEmployees: items.length,
      totalGrossPayout,
      totalNetPayout,
      totalInsurancePayout,
      totalTaxWithheld,
      totalRewardsPayout,
      totalOvertimeWorkPayout,
      status: "DRAFT",
      items,
    });

  }

  /**
   * Lấy chi tiết kỳ lương (đọc từ DB nếu đã có; tính toán in-memory nếu chưa có, KHÔNG tạo row mới)
   * Dùng cho GET endpoints - không có tác dụng phụ ghi DB.
   */
  public static async getPeriodDetail(
    month = 9,
    year = 2026
  ): Promise<PayrollPeriodDetailDto> {
    const row = await this.getPeriodRow(month, year);
    if (row?.snapshot) return this.readSnapshot(row.snapshot);
    // Chưa có snapshot: tính toán ephemeral, trả về DRAFT nhưng KHÔNG ghi DB
    return this.computePayrollSnapshot(month, year);
  }

  private static async transitionPeriod(
    month: number,
    year: number,
    mutate: (detail: PayrollPeriodDetailDto) => void,
  ): Promise<PayrollPeriodDetailDto> {
    const row = await this.getPeriodRow(month, year);
    if (!row?.snapshot) {
      throw new AppError(409, "INVALID_STATE_TRANSITION", "Cần tính bảng lương trước khi xử lý kỳ lương.");
    }
    const detail = this.readSnapshot(row.snapshot);
    const previousStatus = detail.status;
    mutate(detail);
    if (detail.status === previousStatus || await this.saveSnapshot(detail, row.revision)) return detail;
    throw new AppError(409, "CONFLICT_STATE", "Kỳ lương vừa thay đổi. Vui lòng tải lại và thử lại.");
  }

  /**
   * Tổng hợp kỳ lương phục vụ Dashboard hoặc Ban Giám hiệu.
   * Read-only: find an existing period, never insert a DRAFT row. Creation is calculateFullPeriod only.
   */
  public static async getPeriodSummary(
    month = 9,
    year = 2026
  ): Promise<PayrollPeriodSummaryDto> {
    const { items, ...period } = await this.getPeriodDetail(month, year);
    return period;
  }

  /**
   * Lấy bảng lương chi tiết có hỗ trợ lọc theo đơn vị và tìm kiếm
   */
  public static async getPayrollTable(params: {
    month?: number;
    year?: number;
    unitName?: string;
    search?: string;
  }): Promise<{ period: PayrollPeriodSummaryDto; items: PayslipDto[] }> {
    const month = params.month || 9;
    const year = params.year || 2026;
    const { items, ...period } = await this.getPeriodDetail(month, year);
    let filteredItems = items;

    if (params.unitName && params.unitName !== "ALL") {
      filteredItems = filteredItems.filter((i) => i.departmentName === params.unitName);
    }

    if (params.search) {
      const q = params.search.toLowerCase();
      filteredItems = filteredItems.filter(
        (i) =>
          i.employeeName.toLowerCase().includes(q) ||
          i.employeeCode.toLowerCase().includes(q) ||
          (i.positionName && i.positionName.toLowerCase().includes(q))
      );
    }

    return {
      period,
      items: filteredItems,
    };
  }

  /** Fail closed: payroll workflow requires AttendancePeriod.isLocked === true for that month. */
  private static async assertAttendancePeriodLocked(month: number, year: number): Promise<void> {
    const attPeriod = await prisma.attendancePeriod.findFirst({ where: { month, year } });
    if (!attPeriod || attPeriod.isLocked !== true) {
      throw new AppError(
        409,
        "ATTENDANCE_NOT_LOCKED",
        `Kỳ chấm công tháng ${month}/${year} chưa được khóa. Vui lòng khóa kỳ chấm công trước khi trình, duyệt, khóa hoặc chi trả bảng lương.`
      );
    }
  }

  /**
   * Trình duyệt bảng lương (DRAFT -> SUBMITTED)
   */
  public static async submitPeriod(
    month: number,
    year: number,
    submitterName = "Kế toán viên KHTC",
    submitterId?: string
  ): Promise<PayrollPeriodDetailDto> {
    await this.assertAttendancePeriodLocked(month, year);
    // Đảm bảo row tồn tại trong DB (tạo snapshot nếu chưa có, hoặc dùng lại nếu đã có)
    await this.calculateFullPeriod(month, year);
    return this.transitionPeriod(month, year, (detail) => {
      if (detail.status !== "DRAFT" && detail.status !== "CALCULATED") {
        throw new AppError(409, "INVALID_STATE_TRANSITION", "Chỉ có thể trình duyệt kỳ lương nháp.");
      }
      if (detail.items.length === 0) {
        throw new AppError(422, "EMPTY_PAYROLL_PERIOD", "Không thể trình duyệt kỳ lương chưa có phiếu lương.");
      }
      detail.status = "SUBMITTED";
      detail.items = detail.items.map((item) => ({ ...item, status: "DRAFT" as const }));
      detail.submittedBy = submitterName;
      detail.submittedById = submitterId;
      detail.submittedAt = new Date().toISOString();
    });
  }

  /**
   * Phê duyệt & Ký số PKI bảng lương (SUBMITTED -> APPROVED)
   */
  public static async approvePeriod(
    month: number,
    year: number,
    approverName = "GS.TS. Nguyễn Hiệu Trưởng",
    customSignature?: string,
    approverId?: string
  ): Promise<PayrollPeriodDetailDto> {
    await this.assertAttendancePeriodLocked(month, year);
    return this.transitionPeriod(month, year, (detail) => {
      if (detail.status !== "SUBMITTED") {
        throw new AppError(409, "INVALID_STATE_TRANSITION", "Kỳ lương phải được trình duyệt trước khi phê duyệt.");
      }
      if (approverId && detail.submittedById === approverId) {
        throw new AppError(403, "FORBIDDEN", "Người trình duyệt không thể tự phê duyệt kỳ lương.");
      }

      const summaryPayload = `DAU-PAYROLL##${year}##${month}##GROSS:${detail.totalGrossPayout}##NET:${detail.totalNetPayout}##EMP:${detail.totalEmployees}`;
      detail.pkiSignature = customSignature ?? PkiService.signData(summaryPayload).signatureValue;
      detail.status = "APPROVED";
      detail.items = detail.items.map((item) => ({ ...item, status: "APPROVED" as const }));
      detail.approvedBy = approverName;
      detail.approvedById = approverId;
      detail.approvedAt = new Date().toISOString();
    });
  }

  /**
   * Khóa kỳ lương (APPROVED -> LOCKED)
   */
  public static async lockPeriod(
    month: number,
    year: number
  ): Promise<PayrollPeriodDetailDto> {
    await this.assertAttendancePeriodLocked(month, year);
    return this.transitionPeriod(month, year, (detail) => {
      if (detail.status !== "APPROVED") {
        throw new AppError(409, "INVALID_STATE_TRANSITION", "Kỳ lương phải được phê duyệt trước khi khóa.");
      }
      detail.status = "LOCKED";
      detail.items = detail.items.map((item) => ({ ...item, status: "APPROVED" as const }));
    });
  }

  /** Đánh dấu kỳ lương đã khóa là đã chi trả, đồng thời cập nhật trạng thái Reward/Overtime sang PAID. */
  public static async payPeriod(
    month: number,
    year: number,
    payerName: string
  ): Promise<PayrollPeriodDetailDto> {
    await this.assertAttendancePeriodLocked(month, year);
    const result = await this.transitionPeriod(month, year, (detail) => {
      if (detail.status === "PAID") return;
      if (detail.status !== "LOCKED") {
        throw new AppError(409, "INVALID_STATE_TRANSITION", "Kỳ lương phải được khóa trước khi chi trả.");
      }
      detail.status = "PAID";
      detail.paidBy = payerName;
      detail.paidAt = new Date().toISOString();
      detail.items = detail.items.map((item) => ({ ...item, status: "PAID" }));
    });

    const employeeIds = result.items
      .map((item) => item.employeeId)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    const relatedEmployee = employeeIds.length > 0 ? { employeeId: { in: employeeIds } } : { id: { in: [] as string[] } };

    try {
      await Promise.all([
        prisma.rewardRecord.updateMany({
          where: { month, year, status: "APPROVED", ...relatedEmployee },
          data: { status: "PAID" },
        }),
        prisma.overtimeRequest.updateMany({
          where: { month, year, status: "APPROVED", ...relatedEmployee },
          data: { status: "PAID" },
        }),
      ]);
    } catch (err) {
      console.error("[Payroll] Could not mark reward/overtime PAID", err);
      throw new AppError(
        503,
        "DATABASE_UNAVAILABLE",
        "Không thể chuyển thưởng và tăng ca đã duyệt sang trạng thái đã chi trả."
      );
    }

    return result;
  }

  /**
   * Xuất phiếu lương điện tử cá nhân ra file PDF chuẩn hành chính A4 (Mẫu 1 - DAU)
   */
  public static async exportPayslipPdf(payslip: PayslipDto): Promise<Uint8Array> {
    return await buildOfficialPayslipPdf(payslip);
  }
}
