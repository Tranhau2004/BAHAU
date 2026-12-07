import crypto from "node:crypto";
import fs from "node:fs";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { prisma } from "@bahau/database";
import { AppError } from "../middlewares/error.middleware.js";
import { PkiService } from "./pki.service.js";
import { PayrollService } from "./payroll.service.js";
import { WorkloadService } from "./workload.service.js";
import { KpiService } from "./kpi.service.js";
import {
  PostgradStudentDto,
  CreatePostgradStudentInput,
  ScheduleDefenseCouncilInput,
  ScoreThesisDefenseInput,
  AwardPostgradDegreeWithPkiInput,
  PostgradFilterQuery,
  CouncilMemberScore,
  SupervisorInfo,
  DOMAIN_EVENTS,
} from "@bahau/contracts";
import { DomainEventBus, initEventSubscribers } from "../events/index.js";

export class PostgradService {
  // Cache after DB — Prisma PostgradStudent is source of truth
  private static students = new Map<string, PostgradStudentDto>();

  private static async persistStudent(student: PostgradStudentDto): Promise<void> {
    this.students.set(student.id, student);
    try {
      await prisma.postgradStudent.upsert({
        where: { id: student.id },
        create: {
          id: student.id,
          employeeId: null,
          status: student.status,
          degreeLevel: student.degreeLevel,
          payload: student as any,
        },
        update: {
          status: student.status,
          degreeLevel: student.degreeLevel,
          payload: student as any,
        },
      });
    } catch {
      throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể lưu hồ sơ sau đại học vào cơ sở dữ liệu.");
    }
  }

  private static async loadStudent(id: string): Promise<PostgradStudentDto | null> {
    const cached = this.students.get(id);
    if (cached) return cached;
    try {
      const row = await prisma.postgradStudent.findUnique({ where: { id } });
      if (!row) return null;
      const dto = {
        ...(row.payload as PostgradStudentDto),
        id: row.id,
        status: row.status as any,
        degreeLevel: row.degreeLevel as any,
      };
      this.students.set(id, dto);
      return dto;
    } catch {
      throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể tải hồ sơ sau đại học.");
    }
  }

  private static async loadAllStudents(): Promise<PostgradStudentDto[]> {
    try {
      const rows = await prisma.postgradStudent.findMany({ orderBy: { createdAt: "desc" } });
      return rows.map((row) => {
        const dto = {
          ...(row.payload as PostgradStudentDto),
          id: row.id,
          status: row.status as any,
          degreeLevel: row.degreeLevel as any,
        };
        this.students.set(dto.id, dto);
        return dto;
      });
    } catch {
      throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể tải danh sách học viên sau đại học.");
    }
  }

  static {
    initEventSubscribers();
    // Bootstrap demo fixtures into cache + Prisma (business string IDs)
        const sampleStudents: PostgradStudentDto[] = [
      {
        id: "pg-dau-001",
        studentCode: "NCS2023-KT01",
        fullName: "NCS. ThS.KTS. Phan Đăng Nhật Minh",
        degreeLevel: "DOCTORAL",
        specialization: "ARCHITECTURE",
        thesisTitle: "Cấu trúc không gian vi khí hậu trong tổ chức quy hoạch nhà ở cao tầng thích ứng biến đổi khí hậu duyên hải Nam Trung Bộ",
        cohortYear: 2023,
        departmentName: "Khoa Kiến trúc",
        status: "DEFENSE_SCHEDULED",
        supervisors: [
          {
            employeeId: "DAU260001-ID",
            employeeCode: "DAU260001",
            fullName: "GS.TS. Nguyễn Hiệu Trưởng",
            academicTitle: "GS.TS",
            role: "PRIMARY_SUPERVISOR",
            convertedHours: 50,
            kpiPoints: 20,
          },
          {
            employeeId: "DAU260002-ID",
            employeeCode: "DAU260002",
            fullName: "TS. Lê Hoàng Nam",
            academicTitle: "TS",
            role: "CO_SUPERVISOR",
            convertedHours: 25,
            kpiPoints: 10,
          },
        ],
        defenseMembers: [
          {
            employeeId: "DAU260006-ID",
            employeeCode: "DAU260006",
            fullName: "PGS.TS. Hoàng Minh Tuấn",
            role: "PRESIDENT",
            score: 0,
            isApproved: false,
            honorariumAmount: 2000000,
          },
          {
            employeeId: "DAU260003-ID",
            employeeCode: "DAU260003",
            fullName: "ThS. Nguyễn Văn An",
            role: "REVIEWER_1",
            score: 0,
            isApproved: false,
            honorariumAmount: 1500000,
          },
          {
            employeeId: "DAU260004-ID",
            employeeCode: "DAU260004",
            fullName: "ThS. Phạm Thị Mai",
            role: "REVIEWER_2",
            score: 0,
            isApproved: false,
            honorariumAmount: 1500000,
          },
          {
            employeeId: "DAU260007-ID",
            employeeCode: "DAU260007",
            fullName: "TS. Võ Quốc Hùng",
            role: "COMMISSIONER",
            score: 0,
            isApproved: false,
            honorariumAmount: 1000000,
          },
          {
            employeeId: "DAU260005-ID",
            employeeCode: "DAU260005",
            fullName: "ThS. Đỗ Thị Quỳnh Chi",
            role: "SECRETARY",
            score: 0,
            isApproved: false,
            honorariumAmount: 1000000,
          },
        ],
        defenseResult: null,
        degreeResolutionNumber: null,
        pkiSignature: null,
        pkiSignedAt: null,
        createdAt: "2023-11-01T08:00:00.000Z",
        updatedAt: "2026-09-15T10:00:00.000Z",
      },
      {
        id: "pg-dau-002",
        studentCode: "CH2024-QH03",
        fullName: "HVCH. KTS. Trần Thanh Trúc",
        degreeLevel: "MASTER",
        specialization: "URBAN_PLANNING",
        thesisTitle: "Tái thiết hành lang xanh cảnh quan sinh thái ven sông Cu Đê, quận Liên Chiểu, TP. Đà Nẵng",
        cohortYear: 2024,
        departmentName: "Khoa Quy hoạch",
        status: "ASSIGNED",
        supervisors: [
          {
            employeeId: "DAU260002-ID",
            employeeCode: "DAU260002",
            fullName: "TS. Lê Hoàng Nam",
            academicTitle: "TS",
            role: "PRIMARY_SUPERVISOR",
            convertedHours: 30,
            kpiPoints: 15,
          },
        ],
        defenseMembers: [],
        defenseResult: null,
        degreeResolutionNumber: null,
        pkiSignature: null,
        pkiSignedAt: null,
        createdAt: "2024-10-15T09:00:00.000Z",
        updatedAt: "2024-10-15T09:00:00.000Z",
      },
      {
        id: "pg-dau-003",
        studentCode: "CH2024-KT08",
        fullName: "HVCH. KTS. Nguyễn Lê Bảo Anh",
        degreeLevel: "MASTER",
        specialization: "ARCHITECTURE",
        thesisTitle: "Ứng dụng ngôn ngữ kiến trúc Chăm cổ trong thiết kế công trình văn hóa công cộng đương đại miền Trung",
        cohortYear: 2024,
        departmentName: "Khoa Kiến trúc",
        status: "RESEARCH_SUBMITTED",
        supervisors: [
          {
            employeeId: "DAU260003-ID",
            employeeCode: "DAU260003",
            fullName: "ThS. Nguyễn Văn An",
            academicTitle: "ThS.KTS",
            role: "PRIMARY_SUPERVISOR",
            convertedHours: 30,
            kpiPoints: 15,
          },
        ],
        defenseMembers: [],
        defenseResult: null,
        degreeResolutionNumber: null,
        pkiSignature: null,
        pkiSignedAt: null,
        createdAt: "2024-10-20T14:00:00.000Z",
        updatedAt: "2026-08-30T16:00:00.000Z",
      },
    ];

    for (const s of sampleStudents) {
        this.students.set(s.id, s);
        void this.persistStudent(s).catch(() => undefined);
      }
  }

  private static hasPostgradReadRole(roles: string[]): boolean {
    return roles.some((r) =>
      ["ROLE_RECTOR", "ROLE_HR_OFFICER", "ROLE_UNIT_HEAD", "ROLE_DEAN", "ROLE_COUNCIL_MEMBER"].includes(r)
    );
  }

  private static isUuid(val?: string | null): boolean {
    return Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val));
  }

  private static isGlobalPostgradReader(roles: string[]): boolean {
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

  private static async assertPostgradUnitScope(student: PostgradStudentDto, currentUser: any): Promise<void> {
    const roles: string[] = currentUser?.roles ?? [];
    if (!roles.includes("ROLE_UNIT_HEAD") || this.isGlobalPostgradReader(roles)) return;
    if (this.isPostgradParticipant(student, currentUser)) return;
    const labels = await this.scopeLabels(currentUser?.unitsManaged ?? []);
    if (!this.textInLabels(student.departmentName, labels)) {
      throw new AppError(403, "FORBIDDEN", "Bạn chỉ được xem hồ sơ Sau đại học thuộc đơn vị mình quản lý.");
    }
  }

  private static isPostgradParticipant(student: PostgradStudentDto, currentUser: any): boolean {
    return Boolean(
      (currentUser?.employeeId &&
        (student.supervisors.some((s) => s.employeeId === currentUser.employeeId) ||
          (student.defenseMembers ?? []).some((m) => m.employeeId === currentUser.employeeId))) ||
        (currentUser?.employeeCode &&
          (student.supervisors.some((s) => s.employeeCode === currentUser.employeeCode) ||
            (student.defenseMembers ?? []).some((m) => m.employeeCode === currentUser.employeeCode)))
    );
  }

  /**
   * Lấy danh sách học viên Sau đại học theo bộ lọc
   */
  public static async getAllStudents(
    filter?: PostgradFilterQuery,
    currentUser?: any
  ): Promise<PostgradStudentDto[]> {
    let list = await this.loadAllStudents();

    if (currentUser?.roles && !this.hasPostgradReadRole(currentUser.roles)) {
      if (!currentUser.roles.some((r: string) => ["ROLE_EMPLOYEE", "ROLE_LECTURER"].includes(r))) {
        throw new AppError(403, "FORBIDDEN", "Bạn không có quyền truy cập hồ sơ Sau đại học.");
      }
      list = list.filter((s) => this.isPostgradParticipant(s, currentUser));
    } else if (
      currentUser?.roles?.includes("ROLE_UNIT_HEAD") &&
      !this.isGlobalPostgradReader(currentUser.roles)
    ) {
      const labels = await this.scopeLabels(currentUser?.unitsManaged ?? []);
      list = list.filter(
        (s) => this.isPostgradParticipant(s, currentUser) || this.textInLabels(s.departmentName, labels)
      );
    }

    if (filter?.degreeLevel) {
      list = list.filter((s) => s.degreeLevel === filter.degreeLevel);
    }
    if (filter?.specialization) {
      list = list.filter((s) => s.specialization === filter.specialization);
    }
    if (filter?.status) {
      list = list.filter((s) => s.status === filter.status);
    }
    if (filter?.departmentName) {
      list = list.filter((s) =>
        s.departmentName.toLowerCase().includes(filter.departmentName!.toLowerCase())
      );
    }
    if (filter?.search) {
      const q = filter.search.toLowerCase();
      list = list.filter(
        (s) =>
          s.fullName.toLowerCase().includes(q) ||
          s.studentCode.toLowerCase().includes(q) ||
          s.thesisTitle.toLowerCase().includes(q)
      );
    }

    return list.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  /**
   * Xem chi tiết hồ sơ học viên Sau đại học theo ID
   */
  public static async getStudentById(id: string, currentUser?: any): Promise<PostgradStudentDto> {
    const student = await this.loadStudent(id);
    if (!student) {
      throw new AppError(404, "NOT_FOUND", `Không tìm thấy hồ sơ Sau đại học với ID: ${id}`);
    }
    if (
      currentUser?.roles &&
      !this.hasPostgradReadRole(currentUser.roles) &&
      !(
        currentUser.roles.some((r: string) => ["ROLE_EMPLOYEE", "ROLE_LECTURER"].includes(r)) &&
        this.isPostgradParticipant(student, currentUser)
      )
    ) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền xem hồ sơ học viên Sau đại học này.");
    }
    if (currentUser) {
      await this.assertPostgradUnitScope(student, currentUser);
    }
    return student;
  }

  private static readonly MAX_ACTIVE_SUPERVISEES = 7;

  /**
   * Đăng ký đề tài luận văn/luận án và phân công cán bộ hướng dẫn khoa học
   */
  public static async createStudent(input: CreatePostgradStudentInput, currentUser?: any): Promise<PostgradStudentDto> {
    if (
      currentUser?.roles &&
      !currentUser.roles.some((r: string) =>
        ["ROLE_RECTOR", "ROLE_HR_OFFICER", "ROLE_UNIT_HEAD", "ROLE_DEAN"].includes(r)
      )
    ) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền đăng ký hồ sơ học viên Sau đại học.");
    }

    for (const existing of this.students.values()) {
      if (existing.studentCode.toLowerCase() === input.studentCode.toLowerCase()) {
        throw new AppError(409, "CONFLICT_STATE", `Mã học viên '${input.studentCode}' đã tồn tại trong hệ thống.`);
      }
    }

    const seenSupervisorIds = new Set<string>();
    let hasPrimarySupervisor = false;
    for (const s of input.supervisors) {
      if (seenSupervisorIds.has(s.employeeId)) {
        throw new AppError(400, "DUPLICATE_SUPERVISOR", `Cán bộ hướng dẫn ${s.employeeId} bị trùng lặp.`);
      }
      seenSupervisorIds.add(s.employeeId);
      if (s.role === "PRIMARY_SUPERVISOR") {
        hasPrimarySupervisor = true;
      }

      const activeSuperviseeCount = Array.from(this.students.values()).filter(
        (st) =>
          st.status !== "DEGREE_AWARDED" &&
          st.status !== "REJECTED" &&
          st.supervisors.some((sup) => sup.employeeId === s.employeeId)
      ).length;

      if (activeSuperviseeCount >= this.MAX_ACTIVE_SUPERVISEES) {
        throw new AppError(
          400,
          "SUPERVISOR_QUOTA_EXCEEDED",
          `Cán bộ hướng dẫn ${s.fullName} đã đạt giới hạn tối đa ${this.MAX_ACTIVE_SUPERVISEES} học viên đang hướng dẫn.`
        );
      }
    }

    if (!hasPrimarySupervisor) {
      throw new AppError(
        400,
        "PRIMARY_SUPERVISOR_REQUIRED",
        "Học viên Sau đại học phải có ít nhất 1 Người hướng dẫn chính (PRIMARY_SUPERVISOR)."
      );
    }

    const id = `pg-dau-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
    const now = new Date().toISOString();

    const isDoc = input.degreeLevel === "DOCTORAL";
    const supervisors: SupervisorInfo[] = input.supervisors.map((s) => {
      // Giờ chuẩn & KPI quy đổi theo TT 20/2020: NCS = 50h (chính) / 25h (phụ); ThS = 30h
      let convertedHours = 30;
      let kpiPoints = 15;
      if (isDoc) {
        convertedHours = s.role === "PRIMARY_SUPERVISOR" ? 50 : 25;
        kpiPoints = s.role === "PRIMARY_SUPERVISOR" ? 20 : 10;
      }
      return {
        employeeId: s.employeeId,
        employeeCode: s.employeeCode,
        fullName: s.fullName,
        academicTitle: s.academicTitle || "TS",
        role: s.role,
        convertedHours,
        kpiPoints,
      };
    });

    const newStudent: PostgradStudentDto = {
      id,
      studentCode: input.studentCode,
      fullName: input.fullName,
      degreeLevel: input.degreeLevel,
      specialization: input.specialization,
      thesisTitle: input.thesisTitle,
      cohortYear: input.cohortYear,
      departmentName: input.departmentName || "Khoa Kiến trúc",
      status: "ASSIGNED",
      supervisors,
      defenseMembers: [],
      defenseResult: null,
      degreeResolutionNumber: null,
      pkiSignature: null,
      pkiSignedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    await this.persistStudent(newStudent);
    return newStudent;
  }

  /**
   * Thành lập Hội đồng đánh giá Luận văn Thạc sĩ / Luận án Tiến sĩ (5 thành viên)
   */
  public static async scheduleDefenseCouncil(
    id: string,
    input: ScheduleDefenseCouncilInput,
    currentUser?: any
  ): Promise<PostgradStudentDto> {
    if (
      currentUser?.roles &&
      !currentUser.roles.some((r: string) =>
        ["ROLE_RECTOR", "ROLE_UNIT_HEAD", "ROLE_DEAN", "ROLE_HR_OFFICER"].includes(r)
      )
    ) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thành lập Hội đồng đánh giá Sau đại học.");
    }

    const student = await this.getStudentById(id);

    if (student.status === "PASSED" || student.status === "REJECTED" || student.status === "DEGREE_AWARDED") {
      throw new AppError(
        409,
        "CONFLICT_STATE",
        `Không thể thành lập lại Hội đồng khi học viên đang ở trạng thái ${student.status}.`
      );
    }

    if (input.councilMembers.length !== 5) {
      throw new AppError(
        400,
        "INVALID_COUNCIL_SIZE",
        "Hội đồng đánh giá luận văn/luận án phải gồm đúng 5 thành viên theo quy chế của Bộ GD&ĐT."
      );
    }

    const supervisorIds = new Set(student.supervisors.map((s) => s.employeeId));
    const supervisorCodes = new Set(student.supervisors.map((s) => s.employeeCode));
    const memberIds = new Set<string>();
    const roles = new Set<string>();
    const requiredRoles = new Set(["PRESIDENT", "REVIEWER_1", "REVIEWER_2", "COMMISSIONER", "SECRETARY"]);

    for (const m of input.councilMembers) {
      if (memberIds.has(m.employeeId)) {
        throw new AppError(
          400,
          "DUPLICATE_COUNCIL_MEMBER",
          `Thành viên Hội đồng ${m.employeeId} bị trùng lặp.`
        );
      }
      memberIds.add(m.employeeId);
      roles.add(m.role);

      if (supervisorIds.has(m.employeeId) || supervisorCodes.has(m.employeeCode)) {
        throw new AppError(
          400,
          "CONFLICT_OF_INTEREST",
          `Cán bộ hướng dẫn (${m.fullName}) không được phép tham gia Hội đồng đánh giá của chính học viên mình hướng dẫn.`
        );
      }
    }

    if (roles.size !== requiredRoles.size || ![...requiredRoles].every((r) => roles.has(r))) {
      throw new AppError(
        400,
        "INVALID_COUNCIL_ROLES",
        "Hội đồng đánh giá phải gồm đủ 5 vai trò riêng biệt: PRESIDENT, REVIEWER_1, REVIEWER_2, COMMISSIONER, SECRETARY."
      );
    }

    const defenseMembers: CouncilMemberScore[] = input.councilMembers.map((m) => {
      let honorariumAmount = 1000000;
      if (m.role === "PRESIDENT") honorariumAmount = 2000000;
      else if (m.role === "REVIEWER_1" || m.role === "REVIEWER_2") honorariumAmount = 1500000;

      return {
        employeeId: m.employeeId,
        employeeCode: m.employeeCode,
        fullName: m.fullName,
        role: m.role,
        score: 0,
        isApproved: false,
        honorariumAmount,
      };
    });

    const updated: PostgradStudentDto = {
      ...student,
      status: "DEFENSE_SCHEDULED",
      defenseMembers,
      updatedAt: new Date().toISOString(),
    };

    await this.persistStudent(updated);
    return updated;
  }

  /**
   * Chấm điểm và kết luận của Hội đồng đánh giá luận văn / luận án
   * Rào chắn: Điểm trung bình >= 70/100 (hoặc >= 7.0/10) và tối thiểu 4/5 thành viên Tán thành
   */
  public static async scoreThesisDefense(
    id: string,
    input: ScoreThesisDefenseInput,
    currentUser?: any
  ): Promise<PostgradStudentDto> {
    if (
      currentUser?.roles &&
      !currentUser.roles.some((r: string) =>
        ["ROLE_RECTOR", "ROLE_UNIT_HEAD", "ROLE_DEAN", "ROLE_COUNCIL_MEMBER", "ROLE_HR_OFFICER"].includes(r)
      )
    ) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền chấm điểm Hội đồng bảo vệ luận văn/luận án.");
    }

    const student = await this.getStudentById(id);

    if (student.status === "DEGREE_AWARDED" || student.status === "PASSED" || student.status === "REJECTED") {
      throw new AppError(
        409,
        "CONFLICT_STATE",
        `Hội đồng đã kết thúc chấm bảo vệ ở trạng thái ${student.status}, không thể chấm điểm lại.`
      );
    }

    if (!student.defenseMembers || student.defenseMembers.length !== 5) {
      throw new AppError(
        400,
        "COUNCIL_NOT_SCHEDULED",
        "Hồ sơ chưa được thành lập Hội đồng đánh giá luận văn/luận án."
      );
    }

    if (input.memberScores.length !== 5) {
      throw new AppError(400, "INVALID_SCORE_COUNT", "Phải chấm đủ điểm của 5 thành viên Hội đồng.");
    }

    const seenScoreIds = new Set<string>();
    for (const s of input.memberScores) {
      if (seenScoreIds.has(s.employeeId)) {
        throw new AppError(400, "DUPLICATE_SCORE", `Trùng lặp điểm chấm cho thành viên ${s.employeeId}.`);
      }
      seenScoreIds.add(s.employeeId);
      if (!Number.isFinite(s.score) || s.score < 0 || s.score > 100) {
        throw new AppError(400, "INVALID_SCORE", "Điểm chấm của mỗi thành viên Hội đồng phải từ 0 đến 100.");
      }
    }

    const scoreMap = new Map(input.memberScores.map((s) => [s.employeeId, s]));

    const updatedMembers = student.defenseMembers.map((m) => {
      const s = scoreMap.get(m.employeeId);
      if (!s) {
        throw new AppError(
          400,
          "MISSING_MEMBER_SCORE",
          `Thiếu điểm đánh giá của thành viên: ${m.fullName}`
        );
      }
      return {
        ...m,
        score: s.score,
        isApproved: s.isApproved,
      };
    });

    const totalScore = updatedMembers.reduce((sum, m) => sum + m.score, 0);
    const averageScore = Math.round((totalScore / 5) * 10) / 10;
    const approvedVotes = updatedMembers.filter((m) => m.isApproved).length;

    // Rào chắn pháp lý: Điểm >= 70 và tối thiểu 4/5 phiếu Tán thành
    const isPassed = averageScore >= 70 && approvedVotes >= 4;

    let ranking: "EXCELLENT" | "GOOD" | "SATISFACTORY" | "UNSATISFACTORY" = "UNSATISFACTORY";
    if (isPassed) {
      if (averageScore >= 90) ranking = "EXCELLENT";
      else if (averageScore >= 80) ranking = "GOOD";
      else ranking = "SATISFACTORY";
    }

    const defenseResult = {
      defenseDate: new Date().toISOString(),
      averageScore,
      approvedVotes,
      totalMembers: 5,
      isPassed,
      ranking,
      councilNotes: input.councilNotes || null,
      councilResolutionNumber: `HĐ-SĐH-2026-${student.studentCode}`,
    };

    const updated: PostgradStudentDto = {
      ...student,
      status: isPassed ? "PASSED" : "REJECTED",
      defenseMembers: updatedMembers,
      defenseResult,
      updatedAt: new Date().toISOString(),
    };

    await this.persistStudent(updated);
    return updated;
  }

  /**
   * Hiệu trưởng ký số PKI RSA-2048 ban hành Quyết định Công nhận học vị Thạc sĩ / Tiến sĩ
   * Kích hoạt Triple-Coupling: PayrollService, WorkloadService, KpiService
   */
  public static async awardDegreeWithPki(
    id: string,
    input: AwardPostgradDegreeWithPkiInput,
    _currentUser?: any
  ): Promise<{ student: PostgradStudentDto; pkiSignature: string; resolutionNumber: string; signedAt: string }> {
    if (_currentUser?.roles && !_currentUser.roles.includes("ROLE_RECTOR")) {
      throw new AppError(403, "FORBIDDEN", "Chỉ Hiệu trưởng mới có quyền ký số PKI công nhận học vị Sau đại học.");
    }

    const student = await this.getStudentById(id);

    if (!student.defenseResult || !student.defenseResult.isPassed) {
      throw new AppError(
        400,
        "COUNCIL_NOT_PASSED",
        "Học viên / Nghiên cứu sinh chưa được Hội đồng đánh giá ĐẠT (yêu cầu điểm trung bình >= 70đ và >= 4/5 phiếu tán thành)."
      );
    }

    if (student.status === "DEGREE_AWARDED") {
      throw new AppError(
        409,
        "CONFLICT_STATE",
        "Học viên đã được ký số PKI công nhận học vị và chi trả thù lao Hội đồng trước đó."
      );
    }

    const pgYear = new Date().getFullYear();
    const pgSeq = this.students.size + 1;
    const resolutionNumber = input.resolutionNumber?.trim() || `SDH-${student.studentCode}-${new Date().getFullYear()}`;

    // Chuỗi dữ liệu chuẩn hóa ký số RSA-2048
    const canonical = [
      "DAU",
      "POSTGRAD_DEGREE_AWARD",
      student.id,
      student.studentCode,
      student.degreeLevel,
      student.thesisTitle,
      student.defenseResult.averageScore,
      resolutionNumber,
    ].join("##");

    const signResult = PkiService.signData(canonical);

    const updated: PostgradStudentDto = {
      ...student,
      status: "DEGREE_AWARDED",
      degreeResolutionNumber: resolutionNumber,
      pkiSignature: signResult.signatureValue,
      pkiSignedAt: signResult.signedAt,
      updatedAt: new Date().toISOString(),
    };

    await this.persistStudent(updated);

    // =========================================================================
    // DECOUPLED EVENT-DRIVEN ENGINE: Publish POSTGRAD_DEGREE_AWARDED
    // Kích hoạt đồng thời Payroll, Workload và KPI thông qua DomainEventBus
    // =========================================================================
    DomainEventBus.getInstance().publishSync(
      DomainEventBus.createEvent(
        DOMAIN_EVENTS.POSTGRAD_DEGREE_AWARDED,
        student.id,
        {
          studentId: student.id,
          studentCode: student.studentCode,
          fullName: student.fullName,
          degreeLevel: student.degreeLevel,
          thesisTitle: student.thesisTitle,
          resolutionNumber,
          signedAt: signResult.signedAt,
          supervisors: student.supervisors.map((s) => ({
            employeeId: s.employeeId,
            employeeCode: s.employeeCode,
            role: s.role,
            convertedHours: s.convertedHours,
            kpiPoints: s.kpiPoints,
          })),
          defenseMembers: (student.defenseMembers || []).map((m) => ({
            employeeId: m.employeeId,
            employeeCode: m.employeeCode,
            role: m.role,
            honorariumAmount: m.honorariumAmount,
          })),
        },
        {
          actorId: _currentUser?.id,
          actorRole: _currentUser?.roles?.[0],
          source: "BAHAU_POSTGRAD_SERVICE",
        }
      )
    );

    return {
      student: updated,
      pkiSignature: signResult.signatureValue,
      resolutionNumber,
      signedAt: signResult.signedAt,
    };
  }

  /**
   * Xuất Quyết định Công nhận học vị Thạc sĩ / Tiến sĩ chuẩn Nghị định 30/2020/NĐ-CP (PDF)
   */
  public static async exportDegreeResolutionPdf(id: string, currentUser?: any): Promise<Uint8Array> {
    const student = await this.getStudentById(id, currentUser);

    if (student.status !== "DEGREE_AWARDED" || !student.pkiSignature) {
      throw new AppError(
        409,
        "CONFLICT_STATE",
        "Học viên chưa được Hiệu trưởng ký số PKI công nhận học vị nên không thể xuất Quyết định PDF."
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
      const redacted = (text || "")
        .replace(/WorkloadService/g, "khối lượng công tác")
        .replace(/PayrollService/g, "tiền lương")
        .replace(/KpiService/g, "đánh giá thi đua");
      if (isUnicode) return redacted;
      return redacted
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D");
    };

    const degreeName = student.degreeLevel === "DOCTORAL" ? "Tiến sĩ" : "Thạc sĩ";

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
    page.drawText(
      sanitize(
        `Số: ${student.degreeResolutionNumber || `SDH-${student.studentCode}-${new Date().getFullYear()}`}`
      ),
      {
      x: 45,
      y: height - 68,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.3, 0.3, 0.3),
    });

    // Tiêu ngữ
    page.drawText(sanitize("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM"), {
      x: 330,
      y: height - 40,
      size: 10,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    page.drawText(sanitize("Độc lập - Tự do - Hạnh phúc"), {
      x: 355,
      y: height - 54,
      size: 10,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    page.drawLine({
      start: { x: 365, y: height - 60 },
      end: { x: 475, y: height - 60 },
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
    page.drawText(sanitize(`Về việc công nhận học vị và cấp bằng ${degreeName}`), {
      x: 155,
      y: height - 122,
      size: 10,
      font: fontBold,
      color: rgb(0.2, 0.2, 0.2),
    });

    // Căn cứ pháp lý
    const grounds = [
      "Căn cứ Luật Giáo dục đại học năm 2012 và Luật sửa đổi, bổ sung một số điều của Luật Giáo dục đại học năm 2018;",
      student.degreeLevel === "DOCTORAL"
        ? "Căn cứ Thông tư số 18/2021/TT-BGDĐT của Bộ GD&ĐT ban hành Quy chế tuyển sinh và đào tạo trình độ tiến sĩ;"
        : "Căn cứ Thông tư số 23/2021/TT-BGDĐT của Bộ GD&ĐT ban hành Quy chế tuyển sinh và đào tạo trình độ thạc sĩ;",
      "Căn cứ Quy chế Đào tạo Sau đại học của Trường Đại học Kiến trúc Đà Nẵng;",
      `Căn cứ Biên bản của Hội đồng đánh giá luận văn/luận án ngày ${student.defenseResult?.defenseDate.slice(0, 10) || "2026-09-15"} (Đạt ${student.defenseResult?.averageScore || 88.5}/100đ, ${student.defenseResult?.approvedVotes || 5}/5 phiếu tán thành);`,
      "Xét đề nghị của Trưởng phòng Đào tạo & QLKH Sau đại học,",
    ];

    let currentY = height - 148;
    for (const g of grounds) {
      page.drawText(sanitize(g), {
        x: 45,
        y: currentY,
        size: 8.5,
        font: fontRegular,
        color: rgb(0.25, 0.25, 0.25),
      });
      currentY -= 14;
    }

    currentY -= 8;
    page.drawText(sanitize("HIỆU TRƯỞNG TRƯỜNG ĐẠI HỌC KIẾN TRÚC ĐÀ NẴNG QUYẾT ĐỊNH:"), {
      x: 100,
      y: currentY,
      size: 9.5,
      font: fontBold,
      color: rgb(0.1, 0.2, 0.4),
    });

    currentY -= 22;

    // Điều 1
    page.drawText(sanitize(`Điều 1. Công nhận học vị và cấp bằng ${degreeName} cho học viên:`), {
      x: 45,
      y: currentY,
      size: 9,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    currentY -= 15;
    page.drawText(sanitize(`- Họ và tên: ${student.fullName}        Mã học viên/NCS: ${student.studentCode}`), {
      x: 65,
      y: currentY,
      size: 9,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    currentY -= 14;
    page.drawText(sanitize(`- Chuyên ngành: ${student.specialization}    Khóa tuyển sinh: ${student.cohortYear}`), {
      x: 65,
      y: currentY,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.1, 0.1, 0.1),
    });
    currentY -= 14;
    page.drawText(sanitize(`- Tên luận văn / luận án: "${student.thesisTitle}"`), {
      x: 65,
      y: currentY,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.1, 0.1, 0.1),
    });

    currentY -= 20;

    // Điều 2
    page.drawText(sanitize(`Điều 2. Ghi nhận kết quả đánh giá của Hội đồng và công lao của Cán bộ hướng dẫn:`), {
      x: 45,
      y: currentY,
      size: 9,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    currentY -= 15;
    page.drawText(
      sanitize(`- Điểm đánh giá trung bình: ${student.defenseResult?.averageScore || 88.5}/100đ (Xếp loại: ${student.defenseResult?.ranking || "TỐT"}).`),
      { x: 65, y: currentY, size: 8.5, font: fontRegular, color: rgb(0.2, 0.2, 0.2) }
    );
    currentY -= 14;

    const supNames = student.supervisors.map((s) => `${s.fullName} (${s.role})`).join("; ");
    page.drawText(sanitize(`- Cán bộ hướng dẫn khoa học: ${supNames}.`), {
      x: 65,
      y: currentY,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.2, 0.2, 0.2),
    });

    currentY -= 20;

    // Điều 3
    page.drawText(sanitize("Điều 3. Chế độ thù lao và quy đổi giờ chuẩn học thuật:"), {
      x: 45,
      y: currentY,
      size: 9,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    currentY -= 15;
    page.drawText(
      sanitize("- Quy đổi giờ chuẩn giảng dạy sau đại học vào Hệ thống Khối lượng Công tác và cộng điểm KPI cho Cán bộ hướng dẫn."),
      { x: 65, y: currentY, size: 8.5, font: fontRegular, color: rgb(0.2, 0.2, 0.2) }
    );
    currentY -= 14;
    page.drawText(
      sanitize("- Chi trả thù lao chấm bảo vệ cho các thành viên Hội đồng qua Hệ thống Tiền lương & Thù lao theo Quy chế chi tiêu nội bộ DAU."),
      { x: 65, y: currentY, size: 8.5, font: fontRegular, color: rgb(0.2, 0.2, 0.2) }
    );

    currentY -= 20;

    // Điều 4
    page.drawText(sanitize("Điều 4. Phòng Đào tạo & QLKH Sau đại học, Phòng KHTC, Trưởng khoa và người có tên chịu trách nhiệm thi hành."), {
      x: 45,
      y: currentY,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.1, 0.1, 0.1),
    });

    // Footer Nơi nhận & Dấu số PKI
    currentY -= 36;

    page.drawText(sanitize("Nơi nhận:"), {
      x: 45,
      y: currentY,
      size: 8.5,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    page.drawText(sanitize("- Như Điều 4;"), { x: 45, y: currentY - 14, size: 8, font: fontRegular, color: rgb(0.3, 0.3, 0.3) });
    page.drawText(sanitize("- Bộ Giáo dục và Đào tạo (để b/c);"), { x: 45, y: currentY - 26, size: 8, font: fontRegular, color: rgb(0.3, 0.3, 0.3) });
    page.drawText(sanitize("- Lưu VT, SĐH, KHTC."), { x: 45, y: currentY - 38, size: 8, font: fontRegular, color: rgb(0.3, 0.3, 0.3) });

    // Dấu chữ ký số điện tử PKI RSA-2048
    page.drawText(sanitize("HIỆU TRƯỞNG"), {
      x: 375,
      y: currentY,
      size: 10,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });

    // Khung mộc dấu số điện tử đỏ chuẩn Nghị định 30/2020/NĐ-CP
    page.drawRectangle({
      x: 330,
      y: currentY - 65,
      width: 195,
      height: 52,
      borderColor: rgb(0.85, 0.15, 0.15),
      borderWidth: 1.5,
      color: rgb(0.99, 0.95, 0.95),
    });

    page.drawText(sanitize("ĐÃ KÝ SỐ ĐIỆN TỬ BỞI:"), {
      x: 338,
      y: currentY - 23,
      size: 7.5,
      font: fontBold,
      color: rgb(0.85, 0.15, 0.15),
    });
    page.drawText(sanitize("TRƯỜNG ĐẠI HỌC KIẾN TRÚC ĐÀ NẴNG"), {
      x: 338,
      y: currentY - 34,
      size: 7.5,
      font: fontBold,
      color: rgb(0.85, 0.15, 0.15),
    });
    page.drawText(sanitize(`Thời gian ký: ${student.pkiSignedAt || new Date().toISOString()}`), {
      x: 338,
      y: currentY - 45,
      size: 6.5,
      font: fontRegular,
      color: rgb(0.4, 0.4, 0.4),
    });
    page.drawText(sanitize(`Mã chứng thư: VN-DAU-CA-8899A1-2026 (RSA-2048)`), {
      x: 338,
      y: currentY - 55,
      size: 6.5,
      font: fontRegular,
      color: rgb(0.4, 0.4, 0.4),
    });

    return await pdfDoc.save();
  }
}
