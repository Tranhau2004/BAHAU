import crypto from "node:crypto";
import fs from "node:fs";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { hash } from "@node-rs/argon2";
import { prisma } from "@bahau/database";
import { AppError } from "../middlewares/error.middleware.js";
import { PkiService } from "./pki.service.js";
import { PayrollService } from "./payroll.service.js";
import { WorkloadService } from "./workload.service.js";
import {
  RecruitmentCandidateDto,
  CreateCandidateApplicationInput,
  ScoreRound1Input,
  ScoreRound2Input,
  ApproveRecruitmentWithPkiInput,
  RecruitmentFilterQuery,
  DOMAIN_EVENTS,
} from "@bahau/contracts";
import { DomainEventBus, initEventSubscribers } from "../events/index.js";

export class RecruitmentService {
  // Cache after DB — Prisma RecruitmentCandidate is source of truth
  private static candidates = new Map<string, RecruitmentCandidateDto>();

  private static async persistCandidate(candidate: RecruitmentCandidateDto): Promise<void> {
    this.candidates.set(candidate.id, candidate);
    try {
      await prisma.recruitmentCandidate.upsert({
        where: { id: candidate.id },
        create: {
          id: candidate.id,
          status: candidate.status,
          appointedEmployeeCode: (candidate as any).appointedEmployeeCode || null,
          payload: candidate as any,
        },
        update: {
          status: candidate.status,
          appointedEmployeeCode: (candidate as any).appointedEmployeeCode || null,
          payload: candidate as any,
        },
      });
    } catch {
      throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể lưu hồ sơ tuyển dụng vào cơ sở dữ liệu.");
    }
  }

  private static async loadCandidate(id: string): Promise<RecruitmentCandidateDto | null> {
    const cached = this.candidates.get(id);
    if (cached) return cached;
    try {
      const row = await prisma.recruitmentCandidate.findUnique({ where: { id } });
      if (!row) return null;
      const dto = {
        ...(row.payload as RecruitmentCandidateDto),
        id: row.id,
        status: row.status as any,
        appointedEmployeeCode: row.appointedEmployeeCode || undefined,
      } as RecruitmentCandidateDto;
      this.candidates.set(id, dto);
      return dto;
    } catch {
      throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể tải hồ sơ tuyển dụng.");
    }
  }

  private static async loadAllCandidates(): Promise<RecruitmentCandidateDto[]> {
    try {
      const rows = await prisma.recruitmentCandidate.findMany({ orderBy: { createdAt: "desc" } });
      return rows.map((row) => {
        const dto = {
          ...(row.payload as RecruitmentCandidateDto),
          id: row.id,
          status: row.status as any,
          appointedEmployeeCode: row.appointedEmployeeCode || undefined,
        } as RecruitmentCandidateDto;
        this.candidates.set(dto.id, dto);
        return dto;
      });
    } catch {
      throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể tải danh sách ứng viên.");
    }
  }

  static {
    initEventSubscribers();
    // Bootstrap demo fixtures into cache + Prisma (business string IDs)
        const sampleCandidates: RecruitmentCandidateDto[] = [
      {
        id: "cand-dau-001",
        candidateCode: "TD2026-001",
        fullName: "ThS.KTS. Hoàng Minh Trí",
        email: "tri.hm@arch-design.vn",
        phone: "0905123456",
        birthYear: 1993,
        degree: "MASTER",
        graduatedSchool: "Đại học Kiến trúc Hà Nội",
        applyingPosition: "LECTURER_ARCHITECTURE",
        targetDepartment: "Khoa Kiến trúc",
        portfolioUrl: "https://dau.edu.vn/portfolios/tri-hoang-arch",
        cvUrl: "https://dau.edu.vn/cvs/tri-hoang.pdf",
        portfolioSummary: "05 năm kinh nghiệm chủ trì thiết kế tại Studio kiến trúc; 01 giải nhì Festival Sinh viên Kiến trúc; 01 bài báo Tạp chí Kiến trúc.",
        status: "ROUND_2_AUDITION",
        portfolioScore: {
          academicRecordScore: 22.0,
          architecturalProjectsScore: 36.0,
          scientificPapersScore: 14.0,
          foreignLanguageScore: 13.0,
          totalScore: 85.0,
          isPassed: true,
          reviewerName: "PGS.TS. Trần Thị Bình",
          reviewNotes: "Hồ sơ thiết kế đồ án xuất sắc, tư duy không gian tốt, đủ điều kiện vào vòng giảng thử Studio.",
          reviewedAt: "2026-09-20T10:00:00.000Z",
        },
        auditionScore: null,
        appointmentResolutionNumber: null,
        probationSalaryCoeff: null,
        appointedEmployeeCode: null,
        pkiSignature: null,
        pkiSignedAt: null,
        createdAt: "2026-09-10T08:00:00.000Z",
        updatedAt: "2026-09-20T10:00:00.000Z",
      },
      {
        id: "cand-dau-002",
        candidateCode: "TD2026-002",
        fullName: "TS. Vũ Thanh Hà",
        email: "ha.vu@polimi.it",
        phone: "0912345678",
        birthYear: 1989,
        degree: "DOCTOR",
        graduatedSchool: "Politecnico di Milano (Ý)",
        applyingPosition: "LECTURER_URBAN_PLANNING",
        targetDepartment: "Khoa Quy hoạch",
        portfolioUrl: "https://dau.edu.vn/portfolios/ha-vu-urban",
        cvUrl: "https://dau.edu.vn/cvs/ha-vu.pdf",
        portfolioSummary: "Tiến sĩ Đô thị sinh thái tại Ý; 03 bài báo WoS/Scopus Q1; đồ án tái thiết đô thị Venice và sông Hàn.",
        status: "PASSED",
        portfolioScore: {
          academicRecordScore: 24.5,
          architecturalProjectsScore: 38.0,
          scientificPapersScore: 19.0,
          foreignLanguageScore: 14.5,
          totalScore: 96.0,
          isPassed: true,
          reviewerName: "TS. Lê Hoàng Nam",
          reviewNotes: "Hồ sơ xuất sắc, bài báo quốc tế uy tín, chuyên môn quy hoạch sinh thái phù hợp định hướng DAU.",
          reviewedAt: "2026-09-21T14:30:00.000Z",
        },
        auditionScore: {
          pedagogyScore: 28.0,
          studioPracticalScore: 27.5,
          liveSketchingScore: 18.0,
          defenseInterviewScore: 18.5,
          totalScore: 92.0,
          isPassed: true,
          councilPresidentName: "GS.TS. Nguyễn Hiệu Trưởng",
          auditionNotes: "Giảng thử đồ án xưởng lôi cuốn, phương pháp truyền đạt sư phạm tốt, trả lời phản biện xuất sắc.",
          auditionDate: "2026-09-28T09:00:00.000Z",
        },
        appointmentResolutionNumber: null,
        probationSalaryCoeff: null,
        appointedEmployeeCode: null,
        pkiSignature: null,
        pkiSignedAt: null,
        createdAt: "2026-09-12T09:00:00.000Z",
        updatedAt: "2026-09-28T11:00:00.000Z",
      },
      {
        id: "cand-dau-003",
        candidateCode: "TD2026-003",
        fullName: "ThS. Đặng Quốc Bảo",
        email: "bao.dq@civil-eng.com",
        phone: "0934567890",
        birthYear: 1995,
        degree: "MASTER",
        graduatedSchool: "Đại học Bách Khoa Đà Nẵng",
        applyingPosition: "LECTURER_CIVIL_ENG",
        targetDepartment: "Khoa Xây dựng",
        portfolioUrl: null,
        cvUrl: "https://dau.edu.vn/cvs/bao-dang.pdf",
        portfolioSummary: "Thạc sĩ Kỹ thuật Xây dựng; 02 năm kinh nghiệm tính toán kết cấu nhà cao tầng.",
        status: "SUBMITTED",
        portfolioScore: null,
        auditionScore: null,
        appointmentResolutionNumber: null,
        probationSalaryCoeff: null,
        appointedEmployeeCode: null,
        pkiSignature: null,
        pkiSignedAt: null,
        createdAt: "2026-09-15T14:00:00.000Z",
        updatedAt: "2026-09-15T14:00:00.000Z",
      },
    ];

    for (const c of sampleCandidates) {
        this.candidates.set(c.id, c);
        void this.persistCandidate(c).catch(() => undefined);
      }
  }

  private static hasRecruitmentReadRole(roles: string[]): boolean {
    return roles.some((r) =>
      ["ROLE_RECTOR", "ROLE_HR_OFFICER", "ROLE_UNIT_HEAD", "ROLE_DEAN", "ROLE_COUNCIL_MEMBER"].includes(r)
    );
  }

  private static isUuid(val?: string | null): boolean {
    return Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val));
  }

  private static isGlobalRecruitmentReader(roles: string[]): boolean {
    return roles.some((r) => r === "ROLE_HR_OFFICER" || r === "ROLE_RECTOR");
  }

  private static async scopeLabels(unitsManaged: string[]): Promise<Set<string>> {
    const labels = new Set<string>();
    for (const raw of unitsManaged) {
      const token = String(raw || "").trim();
      if (!token || this.isUuid(token)) continue;
      labels.add(token.toLowerCase());
    }
    const ids = unitsManaged.filter((u) => this.isUuid(u));
    if (ids.length === 0) return labels;
    try {
      const units = await prisma.organizationalUnit.findMany({
        where: { id: { in: ids } },
        select: { name: true, code: true },
      });
      for (const unit of units) {
        if (unit.name) labels.add(unit.name.toLowerCase());
        if (unit.code) labels.add(unit.code.toLowerCase());
      }
    } catch {
      // Unresolved unit ids do not grant university-wide access.
    }
    return labels;
  }

  private static textInLabels(value: string | undefined | null, labels: Set<string>): boolean {
    const name = (value || "").trim().toLowerCase();
    if (!name || labels.size === 0) return false;
    for (const label of labels) {
      if (label.length < 2) continue;
      if (name === label || name.includes(label)) return true;
    }
    return false;
  }

  private static async assertRecruitmentUnitScope(
    candidate: RecruitmentCandidateDto,
    currentUser: any
  ): Promise<void> {
    const roles: string[] = currentUser?.roles ?? [];
    if (!roles.includes("ROLE_UNIT_HEAD") || this.isGlobalRecruitmentReader(roles)) return;
    const labels = await this.scopeLabels(currentUser?.unitsManaged ?? []);
    if (!this.textInLabels(candidate.targetDepartment, labels)) {
      throw new AppError(403, "FORBIDDEN", "Bạn chỉ được xem hồ sơ tuyển dụng thuộc đơn vị mình quản lý.");
    }
  }

  private static isSelfReview(candidate: RecruitmentCandidateDto, currentUser: any): boolean {
    if (!currentUser) return false;
    const email = String(currentUser.email || "").trim().toLowerCase();
    if (email && email === candidate.email.trim().toLowerCase()) return true;
    const name = String(currentUser.fullName || "").trim().toLowerCase();
    if (name && name === candidate.fullName.trim().toLowerCase()) return true;
    const code = String(currentUser.employeeCode || "");
    if (code && candidate.appointedEmployeeCode && code === candidate.appointedEmployeeCode) return true;
    return false;
  }

  private static async nextCandidateCode(): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `TD${year}-`;
    const used = new Set<string>();
    for (const existing of this.candidates.values()) {
      if (existing.candidateCode) used.add(existing.candidateCode);
    }
    try {
      const rows = await prisma.recruitmentCandidate.findMany({ select: { payload: true } });
      for (const row of rows) {
        const code = (row.payload as { candidateCode?: string } | null)?.candidateCode;
        if (code) used.add(code);
      }
    } catch {
      // Memory set still prevents collisions inside this process.
    }
    let max = 0;
    for (const code of used) {
      if (!code.startsWith(prefix)) continue;
      const n = Number(code.slice(prefix.length));
      if (Number.isInteger(n) && n > max) max = n;
    }
    let seq = Math.max(max, this.candidateCodeSeq) + 1;
    let candidateCode = `${prefix}${String(seq).padStart(4, "0")}`;
    while (used.has(candidateCode)) {
      seq += 1;
      candidateCode = `${prefix}${String(seq).padStart(4, "0")}`;
    }
    this.candidateCodeSeq = seq;
    return candidateCode;
  }

  /**
   * Lấy danh sách ứng viên tuyển dụng có bộ lọc
   */
  public static async getAllCandidates(
    query?: RecruitmentFilterQuery,
    currentUser?: any
  ): Promise<RecruitmentCandidateDto[]> {
    if (currentUser?.roles && !this.hasRecruitmentReadRole(currentUser.roles)) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền xem danh sách ứng viên tuyển dụng.");
    }

    let list = await this.loadAllCandidates();

    if (
      currentUser?.roles?.includes("ROLE_UNIT_HEAD") &&
      !this.isGlobalRecruitmentReader(currentUser.roles)
    ) {
      const labels = await this.scopeLabels(currentUser?.unitsManaged ?? []);
      list = list.filter((c) => this.textInLabels(c.targetDepartment, labels));
    }

    if (query?.status) {
      list = list.filter((c) => c.status === query.status);
    }
    if (query?.applyingPosition) {
      list = list.filter((c) => c.applyingPosition === query.applyingPosition);
    }
    if (query?.targetDepartment) {
      list = list.filter((c) => c.targetDepartment.toLowerCase().includes(query.targetDepartment!.toLowerCase()));
    }
    if (query?.search) {
      const q = query.search.toLowerCase();
      list = list.filter(
        (c) =>
          c.fullName.toLowerCase().includes(q) ||
          c.candidateCode.toLowerCase().includes(q) ||
          c.graduatedSchool.toLowerCase().includes(q)
      );
    }

    return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  /**
   * Lấy chi tiết hồ sơ ứng viên theo ID
   */
  public static async getCandidateById(id: string, currentUser?: any): Promise<RecruitmentCandidateDto> {
    if (currentUser?.roles && !this.hasRecruitmentReadRole(currentUser.roles)) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền xem chi tiết hồ sơ ứng viên tuyển dụng.");
    }

    const candidate = await this.loadCandidate(id);
    if (!candidate) {
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy hồ sơ ứng viên tuyển dụng.");
    }
    if (currentUser) {
      await this.assertRecruitmentUnitScope(candidate, currentUser);
    }
    return candidate;
  }

  /**
   * Ứng viên đăng ký nộp hồ sơ & e-Portfolio trực tuyến
   */
  // Monotonic counter for collision-resistant candidateCode
  private static candidateCodeSeq = 0;

  public static async createApplication(
    input: CreateCandidateApplicationInput,
    _currentUser?: any
  ): Promise<RecruitmentCandidateDto> {
    const candidateId = `cand-dau-${Date.now()}`;
    const candidateCode = await this.nextCandidateCode();

    const newCandidate: RecruitmentCandidateDto = {
      id: candidateId,
      candidateCode,
      fullName: input.fullName,
      email: input.email,
      phone: input.phone,
      birthYear: input.birthYear,
      degree: input.degree,
      graduatedSchool: input.graduatedSchool,
      applyingPosition: input.applyingPosition,
      targetDepartment: input.targetDepartment,
      portfolioUrl: input.portfolioUrl || null,
      cvUrl: input.cvUrl || null,
      portfolioSummary: input.portfolioSummary || null,
      status: "SUBMITTED",
      portfolioScore: null,
      auditionScore: null,
      appointmentResolutionNumber: null,
      probationSalaryCoeff: null,
      appointedEmployeeCode: null,
      pkiSignature: null,
      pkiSignedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await this.persistCandidate(newCandidate);
    return newCandidate;
  }

  /**
   * Chấm điểm Vòng 1: Thẩm định e-Portfolio Sáng tác & Hồ sơ Khoa học
   * RÀO CHẮN: Tổng điểm phải đạt >= 50.0/100đ mới qua vòng 1.
   */
  public static async scoreRound1(
    id: string,
    input: ScoreRound1Input,
    currentUser: any
  ): Promise<RecruitmentCandidateDto> {
    if (
      currentUser?.roles &&
      !currentUser.roles.some((r: string) =>
        ["ROLE_UNIT_HEAD", "ROLE_DEAN", "ROLE_COUNCIL_MEMBER", "ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r)
      )
    ) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền chấm điểm thẩm định Vòng 1.");
    }

    const candidate = await this.loadCandidate(id);
    if (!candidate) {
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy hồ sơ ứng viên tuyển dụng.");
    }
    if (this.isSelfReview(candidate, currentUser)) {
      throw new AppError(403, "FORBIDDEN", "Không được tự chấm thẩm định Vòng 1 cho hồ sơ của chính mình.");
    }
    await this.assertRecruitmentUnitScope(candidate, currentUser);

    if (candidate.status === "APPOINTED_PROBATION") {
      throw new AppError(409, "CONFLICT_STATE", "Ứng viên đã được bổ nhiệm tập sự, không thể chấm lại Vòng 1.");
    }
    if (candidate.status !== "SUBMITTED" && candidate.status !== "ROUND_1_REVIEW") {
      throw new AppError(
        409,
        "CONFLICT_STATE",
        `Không thể chấm điểm Vòng 1 khi hồ sơ đang ở trạng thái ${candidate.status}.`
      );
    }

    const totalScore = Math.round(
      (input.academicRecordScore +
        input.architecturalProjectsScore +
        input.scientificPapersScore +
        input.foreignLanguageScore) * 10
    ) / 10;

    // Rào chắn pháp lý: Đạt >= 50 điểm
    const isPassed = totalScore >= 50.0;

    candidate.portfolioScore = {
      academicRecordScore: input.academicRecordScore,
      architecturalProjectsScore: input.architecturalProjectsScore,
      scientificPapersScore: input.scientificPapersScore,
      foreignLanguageScore: input.foreignLanguageScore,
      totalScore,
      isPassed,
      reviewerName: input.reviewerName || currentUser?.fullName || "Ban Thẩm định Chuyên môn",
      reviewNotes: input.reviewNotes || (isPassed ? "Đạt điều kiện vào Vòng 2 Giảng thử Studio." : "Chưa đạt tiêu chuẩn Vòng 1."),
      reviewedAt: new Date().toISOString(),
    };

    candidate.status = isPassed ? "ROUND_1_PASSED" : "ROUND_1_FAILED";
    candidate.updatedAt = new Date().toISOString();

    await this.persistCandidate(candidate);
    return candidate;
  }

  /**
   * Chấm điểm Vòng 2: Giảng thử Đồ án Studio & Phỏng vấn Chuyên môn
   * RÀO CHẮN: Phải đạt Vòng 1 trước; Điểm Vòng 2 phải đạt >= 50.0/100đ để trúng tuyển.
   */
  public static async scoreRound2(
    id: string,
    input: ScoreRound2Input,
    currentUser: any
  ): Promise<RecruitmentCandidateDto> {
    if (
      currentUser?.roles &&
      !currentUser.roles.some((r: string) =>
        ["ROLE_RECTOR", "ROLE_UNIT_HEAD", "ROLE_DEAN", "ROLE_COUNCIL_MEMBER", "ROLE_HR_OFFICER"].includes(r)
      )
    ) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền chấm điểm giảng thử Vòng 2.");
    }

    const candidate = await this.loadCandidate(id);
    if (!candidate) {
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy hồ sơ ứng viên tuyển dụng.");
    }
    if (this.isSelfReview(candidate, currentUser)) {
      throw new AppError(403, "FORBIDDEN", "Không được tự chấm giảng thử Vòng 2 cho hồ sơ của chính mình.");
    }
    await this.assertRecruitmentUnitScope(candidate, currentUser);

    if (candidate.status === "APPOINTED_PROBATION") {
      throw new AppError(409, "CONFLICT_STATE", "Ứng viên đã được bổ nhiệm tập sự, không thể chấm lại Vòng 2.");
    }

    if (!candidate.portfolioScore || !candidate.portfolioScore.isPassed) {
      throw new AppError(400, "ROUND_1_NOT_PASSED", "Ứng viên chưa vượt qua Vòng 1 (thẩm định Portfolio).");
    }

    if (candidate.status !== "ROUND_1_PASSED" && candidate.status !== "ROUND_2_AUDITION") {
      throw new AppError(
        409,
        "CONFLICT_STATE",
        `Không thể chấm điểm Vòng 2 khi hồ sơ đang ở trạng thái ${candidate.status}.`
      );
    }

    const totalScore = Math.round(
      (input.pedagogyScore +
        input.studioPracticalScore +
        input.liveSketchingScore +
        input.defenseInterviewScore) * 10
    ) / 10;

    // Rào chắn pháp lý: Đạt >= 50 điểm ở Vòng 2
    const isPassed = totalScore >= 50.0;

    candidate.auditionScore = {
      pedagogyScore: input.pedagogyScore,
      studioPracticalScore: input.studioPracticalScore,
      liveSketchingScore: input.liveSketchingScore,
      defenseInterviewScore: input.defenseInterviewScore,
      totalScore,
      isPassed,
      councilPresidentName: input.councilPresidentName || currentUser?.fullName || "Hội đồng Tuyển dụng DAU",
      auditionNotes: input.auditionNotes || (isPassed ? "Đạt tiêu chuẩn trúng tuyển giảng viên." : "Không đạt yêu cầu giảng thử."),
      auditionDate: new Date().toISOString(),
    };

    candidate.status = isPassed ? "PASSED" : "FAILED";
    candidate.updatedAt = new Date().toISOString();

    await this.persistCandidate(candidate);
    return candidate;
  }

  /**
   * Hiệu trưởng phê duyệt và ký số PKI RSA-2048 ban hành Quyết định Tuyển dụng Tập sự
   * Tự động liên thông toàn hệ thống:
   * 1. Cấp mã CBGV mới (`DAU26...`)
   * 2. Xếp lương tập sự sang PayrollService (85% bậc 1 cho ThS = 1.99; bậc 2 cho TS = 2.67 theo NĐ 115)
   * 3. Giảm 50% giờ chuẩn giảng dạy sang WorkloadService
   */
  public static async appointWithPki(
    id: string,
    input: ApproveRecruitmentWithPkiInput,
    _currentUser: any
  ): Promise<RecruitmentCandidateDto> {
    if (_currentUser?.roles && !_currentUser.roles.includes("ROLE_RECTOR")) {
      throw new AppError(403, "FORBIDDEN", "Chỉ Hiệu trưởng mới có quyền phê duyệt bổ nhiệm tuyển dụng bằng PKI.");
    }

    const candidate = await this.loadCandidate(id);
    if (!candidate) {
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy hồ sơ ứng viên tuyển dụng.");
    }

    if (candidate.status === "APPOINTED_PROBATION") {
      throw new AppError(
        409,
        "CONFLICT_STATE",
        "Ứng viên đã được ban hành Quyết định tuyển dụng tập sự trước đó."
      );
    }

    if (candidate.status !== "PASSED" || !candidate.auditionScore || !candidate.auditionScore.isPassed) {
      throw new AppError(
        400,
        "NOT_ELIGIBLE_FOR_APPOINTMENT",
        "Ứng viên chưa trúng tuyển qua 2 vòng thẩm định và giảng thử Studio."
      );
    }

    const resolutionNumber = input.resolutionNumber || `${Math.floor(200 + Math.random() * 800)}/QĐ-ĐHKTĐN`;
    const appointedEmployeeCode = input.appointedEmployeeCode || `DAU26${Math.floor(1000 + Math.random() * 9000)}`;

    for (const existing of this.candidates.values()) {
      if (existing.id !== candidate.id && existing.appointedEmployeeCode === appointedEmployeeCode) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          `Mã nhân sự '${appointedEmployeeCode}' đã được cấp cho ứng viên khác.`
        );
      }
    }

    // Hệ số lương tập sự theo Điều 23 Nghị định 115/2020/NĐ-CP:
    // Thạc sĩ: Hưởng 85% bậc 1 (2.34 x 85% = 1.989 ~ 1.99)
    // Tiến sĩ: Hưởng 100% bậc 2 (2.67)
    const probationSalaryCoeff =
      candidate.degree === "DOCTOR"
        ? 2.67
        : Math.round(2.34 * 0.85 * 1000) / 1000;

    const signerName = input.signerName || "GS.TS. Nguyễn Hiệu Trưởng";

    // Ký số PKI RSA-2048
    const payloadToSign = [
      resolutionNumber,
      appointedEmployeeCode,
      candidate.fullName,
      candidate.degree,
      candidate.targetDepartment,
      probationSalaryCoeff.toString(),
      signerName,
    ].join("##");

    const signatureResult = PkiService.signData(payloadToSign);

    const effectiveDate = input.effectiveDate ? new Date(input.effectiveDate) : new Date();
    const hireDate = Number.isNaN(effectiveDate.getTime()) ? new Date() : effectiveDate;
    const probationExpiry = new Date(hireDate);
    probationExpiry.setFullYear(probationExpiry.getFullYear() + 1);
    const normalizedEmail = candidate.email.trim().toLowerCase();
    const passwordHash = await hash(crypto.randomBytes(24).toString("base64url"), {
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
    });

    let provisionNotes = "";
    try {
      provisionNotes = await prisma.$transaction(async (tx) => {
        const skipReasons: string[] = [];
        const existingDbEmployee = await tx.employee.findUnique({
          where: { employeeCode: appointedEmployeeCode },
          select: { id: true },
        });
        if (existingDbEmployee) {
          throw new AppError(
            409,
            "CONFLICT_STATE",
            `Mã nhân sự '${appointedEmployeeCode}' đã tồn tại trong hồ sơ nhân sự.`
          );
        }

        const emailOwner = await tx.employee.findFirst({
          where: { workEmail: { equals: normalizedEmail, mode: "insensitive" } },
          select: { employeeCode: true },
        });
        if (emailOwner) {
          skipReasons.push(
            `SKIP_EMPLOYEE: email ${normalizedEmail} đã thuộc hồ sơ ${emailOwner.employeeCode}, không tạo hồ sơ trùng`
          );
          return skipReasons.join("; ");
        }

        let linkedUserId: string | null = null;
        const existingUser = await tx.user.findUnique({ where: { email: normalizedEmail } });
        if (existingUser) {
          const linked = await tx.employee.findFirst({
            where: { userId: existingUser.id },
            select: { employeeCode: true },
          });
          if (linked) {
            skipReasons.push(
              `SKIP_USER: email ${normalizedEmail} đã liên kết hồ sơ ${linked.employeeCode}, không tạo tài khoản giả`
            );
          } else {
            linkedUserId = existingUser.id;
          }
        } else {
          const employeeRole = await tx.role.findUnique({ where: { code: "ROLE_EMPLOYEE" } });
          if (!employeeRole) {
            skipReasons.push(
              "SKIP_USER: hệ thống chưa cấu hình vai trò ROLE_EMPLOYEE, bỏ qua tạo tài khoản (không tạo user giả)"
            );
          } else {
            const createdUser = await tx.user.create({
              data: { email: normalizedEmail, passwordHash, status: "ACTIVE" },
            });
            await tx.roleAssignment.create({
              data: { userId: createdUser.id, roleId: employeeRole.id, validFrom: new Date() },
            });
            linkedUserId = createdUser.id;
          }
        }

        const createdEmployee = await tx.employee.create({
          data: {
            employeeCode: appointedEmployeeCode,
            fullName: candidate.fullName,
            gender: "OTHER",
            dateOfBirth: new Date(`${candidate.birthYear}-01-01`),
            idCardNumber: `REC-${appointedEmployeeCode}`.slice(0, 20),
            workEmail: normalizedEmail,
            phoneNumber: candidate.phone,
            academicTitle: "NONE",
            academicDegree: candidate.degree === "DOCTOR" ? "DOCTOR" : "MASTER",
            employmentStatus: "PROBATION",
            hireDate,
            userId: linkedUserId,
          },
        });

        await tx.employmentContract.create({
          data: {
            employeeId: createdEmployee.id,
            contractNumber: `HDTS-${appointedEmployeeCode}-${resolutionNumber}`.slice(0, 100),
            contractType: "PROBATION",
            signedDate: new Date(),
            effectiveDate: hireDate,
            expiryDate: probationExpiry,
            salaryCoefficient: probationSalaryCoeff,
            status: "ACTIVE",
          },
        });

        const dept = candidate.targetDepartment.trim();
        const matchingUnit = await tx.organizationalUnit.findFirst({
          where: {
            isActive: true,
            OR: [
              { name: { equals: dept, mode: "insensitive" } },
              { code: { equals: dept, mode: "insensitive" } },
              { name: { contains: dept, mode: "insensitive" } },
            ],
          },
          select: { id: true, name: true },
        });
        const lecturerPosition =
          (await tx.position.findFirst({
            where: { isActive: true, code: "GIANG_VIEN" },
            select: { id: true },
          })) ||
          (await tx.position.findFirst({
            where: { isActive: true, positionType: "ACADEMIC" },
            select: { id: true },
          }));
        if (matchingUnit && lecturerPosition) {
          await tx.employmentAssignment.create({
            data: {
              employeeId: createdEmployee.id,
              unitId: matchingUnit.id,
              positionId: lecturerPosition.id,
              assignmentType: "PRIMARY",
              status: "ACTIVE",
              startDate: hireDate,
            },
          });
        } else if (!matchingUnit) {
          skipReasons.push(`SKIP_ASSIGNMENT: không tìm thấy đơn vị khớp '${dept}'`);
        } else {
          skipReasons.push("SKIP_ASSIGNMENT: không tìm thấy chức danh giảng viên (GIANG_VIEN)");
        }

        await tx.employmentEvent.create({
          data: {
            employeeId: createdEmployee.id,
            eventType: "HIRED",
            decisionNumber: resolutionNumber,
            decisionDate: new Date(),
            effectiveDate: hireDate,
            toUnitId: matchingUnit?.id,
            toPositionId: lecturerPosition?.id,
            note: [
              `Tuyển dụng tập sự tại ${candidate.targetDepartment} theo QĐ ${resolutionNumber}`,
              ...skipReasons,
            ].join(" | "),
          },
        });

        return skipReasons.join("; ");
      });
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      throw new AppError(
        503,
        "DATABASE_UNAVAILABLE",
        "Không thể ghi nhận tuyển dụng vào hồ sơ nhân sự. Thao tác đã dừng để tránh trạng thái thành công giả."
      );
    }

    candidate.status = "APPOINTED_PROBATION";
    if (provisionNotes) {
      Object.assign(candidate, { provisionNotes });
    }
    candidate.appointmentResolutionNumber = resolutionNumber;
    candidate.appointedEmployeeCode = appointedEmployeeCode;
    candidate.probationSalaryCoeff = probationSalaryCoeff;
    candidate.pkiSignature = signatureResult.signatureValue;
    candidate.pkiSignedAt = signatureResult.signedAt;
    candidate.updatedAt = new Date().toISOString();

    // Phát Domain Event để Decouple sang PayrollService và WorkloadService
    DomainEventBus.getInstance().publishSync(
      DomainEventBus.createEvent(
        DOMAIN_EVENTS.CANDIDATE_APPOINTED,
        candidate.id,
        {
          candidateId: candidate.id,
          candidateCode: candidate.candidateCode,
          fullName: candidate.fullName,
          degree: candidate.degree,
          targetDepartment: candidate.targetDepartment,
          appointedEmployeeCode,
          probationSalaryCoeff,
          isProbation: true,
          quotaReductionPercentage: 50,
          resolutionNumber,
          signedAt: signatureResult.signedAt,
        },
        {
          actorId: _currentUser?.id,
          actorRole: _currentUser?.roles?.[0],
          source: "BAHAU_RECRUITMENT_SERVICE",
        }
      )
    );

    await this.persistCandidate(candidate);
    return candidate;
  }

  /**
   * Xuất Quyết định Tuyển dụng và Bổ nhiệm Tập sự viên chức chuẩn thể thức Nghị định 30/2020/NĐ-CP (PDF)
   */
  public static async exportAppointmentPdf(id: string, currentUser?: any): Promise<Uint8Array> {
    if (currentUser?.roles && !this.hasRecruitmentReadRole(currentUser.roles)) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền tải Quyết định tuyển dụng.");
    }

    const candidate = await this.loadCandidate(id);
    if (!candidate) {
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy hồ sơ ứng viên tuyển dụng.");
    }
    if (currentUser) {
      await this.assertRecruitmentUnitScope(candidate, currentUser);
    }

    if (candidate.status !== "APPOINTED_PROBATION" || !candidate.pkiSignature) {
      throw new AppError(
        409,
        "CONFLICT_STATE",
        "Ứng viên chưa được Hiệu trưởng phê duyệt bổ nhiệm và ký số PKI nên không thể xuất Quyết định PDF."
      );
    }

    const pdfDoc = await PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);

    const page = pdfDoc.addPage([595.28, 841.89]); // A4 Portrait
    const { width, height } = page.getSize();

    let fontRegular: any;
    let fontBold: any;
    let isUnicode = false;

    try {
      const candidates = [
        "C:/Windows/Fonts/times.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
      ];
      for (const fontPath of candidates) {
        if (fs.existsSync(fontPath)) {
          const fontBytes = fs.readFileSync(fontPath);
          fontRegular = await pdfDoc.embedFont(fontBytes);
          fontBold = fontRegular;
          isUnicode = true;
          break;
        }
      }
    } catch {
      isUnicode = false;
    }

    if (!fontRegular) {
      fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
      fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    }

    const sanitize = (text: string) => {
      if (isUnicode) return text;
      return text
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D");
    };

    // Header Quốc huy / Bộ GD&ĐT
    page.drawText(sanitize("BỘ GIÁO DỤC VÀ ĐÀO TẠO"), {
      x: 45,
      y: height - 40,
      size: 9.5,
      font: fontRegular,
      color: rgb(0.2, 0.2, 0.2),
    });
    page.drawText(sanitize("TRƯỜNG ĐẠI HỌC KIẾN TRÚC ĐÀ NẴNG"), {
      x: 45,
      y: height - 54,
      size: 10,
      font: fontBold,
      color: rgb(0.1, 0.2, 0.4),
    });
    page.drawText(sanitize(`Số: ${candidate.appointmentResolutionNumber || "205/QĐ-ĐHKTĐN"}`), {
      x: 45,
      y: height - 68,
      size: 9.5,
      font: fontRegular,
      color: rgb(0.3, 0.3, 0.3),
    });

    // Bên phải: Quốc hiệu
    page.drawText(sanitize("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM"), {
      x: 310,
      y: height - 40,
      size: 10,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    page.drawText(sanitize("Độc lập - Tự do - Hạnh phúc"), {
      x: 350,
      y: height - 54,
      size: 10,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    page.drawLine({
      start: { x: 360, y: height - 60 },
      end: { x: 470, y: height - 60 },
      thickness: 1,
      color: rgb(0.2, 0.2, 0.2),
    });

    // Tiêu đề Quyết định
    page.drawText(sanitize("QUYẾT ĐỊNH"), {
      x: 245,
      y: height - 105,
      size: 14,
      font: fontBold,
      color: rgb(0.08, 0.2, 0.45),
    });
    page.drawText(sanitize("Về việc công nhận kết quả tuyển dụng và tuyển dụng tập sự viên chức"), {
      x: 65,
      y: height - 122,
      size: 10,
      font: fontBold,
      color: rgb(0.2, 0.2, 0.2),
    });

    // Căn cứ pháp lý
    const grounds = [
      "Căn cứ Luật Viên chức năm 2010 và Luật sửa đổi, bổ sung một số điều của Luật Cán bộ, công chức và Luật Viên chức năm 2019;",
      "Căn cứ Nghị định số 115/2020/NĐ-CP và Nghị định số 85/2023/NĐ-CP của Chính phủ quy định về tuyển dụng, sử dụng và quản lý viên chức;",
      "Căn cứ Thông tư 40/2020/TT-BGDĐT quy định mã số, tiêu chuẩn chức danh nghề nghiệp giảng viên đại học;",
      `Căn cứ Biên bản kết quả kiểm tra sát hạch Vòng 1 (${candidate.portfolioScore?.totalScore || 85}đ) và Giảng thử Studio Vòng 2 (${candidate.auditionScore?.totalScore || 90}đ);`,
      "Xét đề nghị của Trưởng phòng Tổ chức - Cán bộ và Trưởng đơn vị chuyên môn,",
    ];

    let currentY = height - 150;
    for (const g of grounds) {
      page.drawText(sanitize(g), {
        x: 45,
        y: currentY,
        size: 8.5,
        font: fontRegular,
        color: rgb(0.25, 0.25, 0.25),
      });
      currentY -= 15;
    }

    currentY -= 10;
    page.drawText(sanitize("HIỆU TRƯỞNG TRƯỜNG ĐẠI HỌC KIẾN TRÚC ĐÀ NẴNG QUYẾT ĐỊNH:"), {
      x: 100,
      y: currentY,
      size: 9.5,
      font: fontBold,
      color: rgb(0.1, 0.2, 0.4),
    });

    currentY -= 25;

    // Điều 1
    page.drawText(sanitize("Điều 1. Công nhận kết quả trúng tuyển và tuyển dụng tập sự đối với:"), {
      x: 45,
      y: currentY,
      size: 9,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    currentY -= 16;
    page.drawText(sanitize(`- Ông/Bà: ${candidate.fullName}        Mã số CBGV: ${candidate.appointedEmployeeCode || "DAU260010"}`), {
      x: 65,
      y: currentY,
      size: 9,
      font: fontRegular,
      color: rgb(0.1, 0.1, 0.1),
    });
    currentY -= 15;
    page.drawText(sanitize(`- Trình độ đào tạo: ${candidate.degree === "DOCTOR" ? "Tiến sĩ" : "Thạc sĩ"} (${candidate.graduatedSchool})`), {
      x: 65,
      y: currentY,
      size: 9,
      font: fontRegular,
      color: rgb(0.1, 0.1, 0.1),
    });
    currentY -= 15;
    page.drawText(sanitize(`- Vị trí việc làm: Giảng viên (Hạng III - Mã số V.07.01.03) tại ${candidate.targetDepartment}`), {
      x: 65,
      y: currentY,
      size: 9,
      font: fontRegular,
      color: rgb(0.1, 0.1, 0.1),
    });
    currentY -= 15;
    page.drawText(sanitize("- Thời gian tập sự: 12 tháng kể từ ngày ký quyết định."), {
      x: 65,
      y: currentY,
      size: 9,
      font: fontRegular,
      color: rgb(0.1, 0.1, 0.1),
    });

    currentY -= 22;

    // Điều 2
    const salary = candidate.probationSalaryCoeff || (candidate.degree === "DOCTOR" ? 2.67 : 1.989);
    page.drawText(sanitize(`Điều 2. Chế độ tiền lương trong thời gian tập sự:`), {
      x: 45,
      y: currentY,
      size: 9,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    currentY -= 16;
    page.drawText(sanitize(`- Hưởng hệ số lương: ${salary.toFixed(3)} (${candidate.degree === "DOCTOR" ? "100% bậc 2 theo NĐ 115" : "85% bậc 1 theo NĐ 115"}).`), {
      x: 65,
      y: currentY,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.2, 0.2, 0.2),
    });
    currentY -= 15;
    page.drawText(sanitize("- Đóng bảo hiểm xã hội, bảo hiểm y tế và các khoản phụ cấp theo quy định hiện hành."), {
      x: 65,
      y: currentY,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.2, 0.2, 0.2),
    });

    currentY -= 22;

    // Điều 3
    page.drawText(sanitize("Điều 3. Định mức nhiệm vụ chuyên môn trong thời gian tập sự:"), {
      x: 45,
      y: currentY,
      size: 9,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    currentY -= 16;
    page.drawText(sanitize("- Được giảm 50% định mức giờ giảng dạy (áp dụng 135 giờ chuẩn/năm học)."), {
      x: 65,
      y: currentY,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.2, 0.2, 0.2),
    });
    currentY -= 15;
    page.drawText(sanitize("- Dành thời gian dự giờ xưởng Studio, nghiên cứu học liệu và bồi dưỡng nghiệp vụ sư phạm."), {
      x: 65,
      y: currentY,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.2, 0.2, 0.2),
    });

    currentY -= 22;

    // Điều 4
    page.drawText(sanitize("Điều 4. Trưởng phòng TC-CB, Trưởng phòng KHTC, Trưởng đơn vị và viên chức có tên chịu trách nhiệm thi hành."), {
      x: 45,
      y: currentY,
      size: 9,
      font: fontRegular,
      color: rgb(0.1, 0.1, 0.1),
    });

    // Footer Nơi nhận & Dấu số PKI
    currentY -= 40;

    page.drawText(sanitize("Nơi nhận:"), {
      x: 45,
      y: currentY,
      size: 8.5,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    page.drawText(sanitize("- Như Điều 4;"), { x: 45, y: currentY - 14, size: 8, font: fontRegular, color: rgb(0.3, 0.3, 0.3) });
    page.drawText(sanitize("- Ban Giám hiệu (để b/c);"), { x: 45, y: currentY - 26, size: 8, font: fontRegular, color: rgb(0.3, 0.3, 0.3) });
    page.drawText(sanitize("- Lưu VT, TCCB."), { x: 45, y: currentY - 38, size: 8, font: fontRegular, color: rgb(0.3, 0.3, 0.3) });

    // Dấu chữ ký số điện tử PKI RSA-2048
    page.drawText(sanitize("HIỆU TRƯỞNG"), {
      x: 375,
      y: currentY,
      size: 10,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });

    const sealX = 330;
    const sealY = currentY - 80;
    page.drawRectangle({
      x: sealX,
      y: sealY,
      width: 190,
      height: 65,
      borderColor: rgb(0.85, 0.15, 0.15),
      borderWidth: 1.5,
      color: rgb(0.99, 0.95, 0.95),
    });

    page.drawText(sanitize("KÝ BỞI: TRƯỜNG ĐẠI HỌC KIẾN TRÚC ĐÀ NẴNG"), {
      x: sealX + 8,
      y: sealY + 48,
      size: 7,
      font: fontBold,
      color: rgb(0.85, 0.15, 0.15),
    });
    page.drawText(sanitize("CƠ QUAN: BAN GIÁM HIỆU - HIỆU TRƯỞNG"), {
      x: sealX + 8,
      y: sealY + 36,
      size: 6.5,
      font: fontBold,
      color: rgb(0.85, 0.15, 0.15),
    });
    page.drawText(sanitize(`NGÀY KÝ: ${candidate.pkiSignedAt ? new Date(candidate.pkiSignedAt).toLocaleDateString("vi-VN") : "01/10/2026"}`), {
      x: sealX + 8,
      y: sealY + 24,
      size: 6.5,
      font: fontRegular,
      color: rgb(0.85, 0.15, 0.15),
    });
    page.drawText(sanitize("CHỨNG THƯ SỐ: VN-DAU-CA-8899A1-2026 (RSA-2048)"), {
      x: sealX + 8,
      y: sealY + 12,
      size: 6,
      font: fontRegular,
      color: rgb(0.85, 0.15, 0.15),
    });

    page.drawText(sanitize("GS.TS. Nguyễn Hiệu Trưởng"), {
      x: 355,
      y: sealY - 18,
      size: 9.5,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });

    return pdfDoc.save();
  }
}
