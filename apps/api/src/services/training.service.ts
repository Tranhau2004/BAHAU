import { prisma } from "@bahau/database";
import {
  AuthUser,
  CreateCertificateInput,
  VerifyCertificateInput,
  CreateTrainingCourseInput,
  RegisterTrainingCourseInput,
  UpdateParticipantStatusInput,
  CertificateFilterQuery,
  CertificateDto,
  TrainingCourseDto,
  TrainingParticipantDto,
  CertificateExpiryAlertStatus,
} from "@bahau/contracts";
import { AppError } from "../middlewares/error.middleware.js";
import { UnitService } from "./unit.service.js";

export class TrainingService {
  private static courseLocks = new Map<string, Promise<void>>();
  private static readonly COURSE_META_RE = /<!--bahau-course-meta:([\s\S]*?)-->/;
  private static readonly VN_OFFSET_MS = 7 * 60 * 60 * 1000;

  /** Persist capacity/commitment on the course row. Prisma TrainingCourse has no columns for them. */
  private static packCourseDescription(
    description: string | null | undefined,
    meta: { maxParticipants?: number | null; commitmentMonths?: number | null }
  ): string | null {
    const clean = (description ?? "")
      .replace(/\n?<!--bahau-course-meta:[\s\S]*?-->/g, "")
      .trim();
    const payload: { maxParticipants?: number; commitmentMonths?: number } = {};
    if (meta.maxParticipants != null) payload.maxParticipants = meta.maxParticipants;
    if (meta.commitmentMonths != null) payload.commitmentMonths = meta.commitmentMonths;
    if (Object.keys(payload).length === 0) return clean || null;
    const marker = `<!--bahau-course-meta:${JSON.stringify(payload)}-->`;
    return clean ? `${clean}\n${marker}` : marker;
  }

  private static readCourseMeta(description: string | null | undefined): {
    description: string | null;
    maxParticipants: number | null;
    commitmentMonths: number | null;
  } {
    if (!description) {
      return { description: null, maxParticipants: null, commitmentMonths: null };
    }
    const match = description.match(this.COURSE_META_RE);
    let maxParticipants: number | null = null;
    let commitmentMonths: number | null = null;
    if (match) {
      try {
        const parsed = JSON.parse(match[1]) as {
          maxParticipants?: unknown;
          commitmentMonths?: unknown;
        };
        if (typeof parsed.maxParticipants === "number" && Number.isInteger(parsed.maxParticipants)) {
          maxParticipants = parsed.maxParticipants;
        }
        if (typeof parsed.commitmentMonths === "number" && Number.isInteger(parsed.commitmentMonths)) {
          commitmentMonths = parsed.commitmentMonths;
        }
      } catch {
        // Corrupt marker is ignored; the visible description is still returned.
      }
    }
    const clean = description.replace(/\n?<!--bahau-course-meta:[\s\S]*?-->/g, "").trim();
    return { description: clean || null, maxParticipants, commitmentMonths };
  }

  private static vnTodayYmd(now: Date = new Date()): string {
    const vn = new Date(now.getTime() + this.VN_OFFSET_MS);
    const month = String(vn.getUTCMonth() + 1).padStart(2, "0");
    const day = String(vn.getUTCDate()).padStart(2, "0");
    return `${vn.getUTCFullYear()}-${month}-${day}`;
  }

  private static dateOnlyYmd(value: Date | string): string {
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return String(value).slice(0, 10);
  }

  private static toCourseDto(
    course: {
      id: string;
      code: string;
      name: string;
      category: TrainingCourseDto["category"];
      provider: string;
      startDate: Date;
      endDate: Date;
      location: string | null;
      budget: { toString(): string } | number | null;
      status: TrainingCourseDto["status"];
      description: string | null;
      createdAt: Date;
      updatedAt: Date;
      participants: { employeeId: string; status: string }[];
    },
    currentEmployeeId?: string
  ): TrainingCourseDto {
    const meta = this.readCourseMeta(course.description);
    const myParticipation = currentEmployeeId
      ? course.participants.find((p) => p.employeeId === currentEmployeeId)
      : undefined;
    const activeParticipation =
      myParticipation && myParticipation.status !== "DROPPED" ? myParticipation : null;

    return {
      id: course.id,
      code: course.code,
      name: course.name,
      category: course.category,
      provider: course.provider,
      startDate: this.dateOnlyYmd(course.startDate),
      endDate: this.dateOnlyYmd(course.endDate),
      location: course.location,
      budget: course.budget ? Number(course.budget) : 0,
      maxParticipants: meta.maxParticipants,
      commitmentMonths: meta.commitmentMonths,
      status: course.status,
      description: meta.description,
      participantCount: course.participants.filter((p) => p.status !== "DROPPED").length,
      isRegisteredByMe: !!activeParticipation,
      myParticipantStatus: (activeParticipation?.status ??
        myParticipation?.status ??
        null) as TrainingCourseDto["myParticipantStatus"],
      createdAt: course.createdAt.toISOString(),
      updatedAt: course.updatedAt.toISOString(),
    };
  }

  private static async withCourseLock<T>(courseId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.courseLocks.get(courseId) || Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => gate, () => gate);
    this.courseLocks.set(courseId, chained);

    await previous.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (this.courseLocks.get(courseId) === chained) {
        this.courseLocks.delete(courseId);
      }
    }
  }

  /**
   * Tính toán tình trạng cảnh báo hạn sử dụng của chứng chỉ (so sánh ngày lịch theo UTC+7)
   */
  private static calculateExpiryAlert(expiryDate: Date | null): {
    daysUntilExpiry: number | null;
    alertStatus: CertificateExpiryAlertStatus | null;
  } {
    if (!expiryDate) {
      return { daysUntilExpiry: null, alertStatus: null };
    }

    const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
    const nowVn = new Date(Date.now() + VN_OFFSET_MS);
    const todayUtcMidnight = Date.UTC(
      nowVn.getUTCFullYear(),
      nowVn.getUTCMonth(),
      nowVn.getUTCDate()
    );

    const expDate = new Date(expiryDate);
    const expUtcMidnight = Date.UTC(
      expDate.getUTCFullYear(),
      expDate.getUTCMonth(),
      expDate.getUTCDate()
    );

    const diffTime = expUtcMidnight - todayUtcMidnight;
    const daysUntilExpiry = Math.round(diffTime / (1000 * 60 * 60 * 24));

    let alertStatus: CertificateExpiryAlertStatus;
    if (daysUntilExpiry < 0) {
      alertStatus = "EXPIRED";
    } else if (daysUntilExpiry <= 30) {
      alertStatus = "CRITICAL_30";
    } else if (daysUntilExpiry <= 60) {
      alertStatus = "WARNING_60";
    } else if (daysUntilExpiry <= 90) {
      alertStatus = "WARNING_90";
    } else {
      alertStatus = "VALID";
    }

    return { daysUntilExpiry, alertStatus };
  }

  /**
   * 1. Tra cứu danh sách chứng chỉ của cá nhân CBGV hiện tại
   */
  static async getMyCertificates(employeeId: string): Promise<CertificateDto[]> {
    const certs = await prisma.certificate.findMany({
      where: { employeeId },
      include: {
        employee: {
          include: {
            assignments: {
              where: { assignmentType: "PRIMARY", status: "ACTIVE" },
              include: { unit: true },
            },
          },
        },
        verifiedBy: true,
      },
      orderBy: { createdAt: "desc" },
    });

    return certs.map((c) => {
      const primaryAssignment = c.employee.assignments[0];
      const { daysUntilExpiry, alertStatus } = this.calculateExpiryAlert(c.expiryDate);

      return {
        id: c.id,
        employeeId: c.employeeId,
        employeeCode: c.employee.employeeCode,
        employeeName: c.employee.fullName,
        unitName: primaryAssignment?.unit?.name || "Chưa phân bổ",
        certificateType: c.certificateType,
        name: c.name,
        certificateNumber: c.certificateNumber,
        issuedBy: c.issuedBy,
        issuedDate: c.issuedDate.toISOString().split("T")[0],
        expiryDate: c.expiryDate ? c.expiryDate.toISOString().split("T")[0] : null,
        score: c.score,
        fileUrl: c.fileUrl,
        status: c.status,
        verifiedById: c.verifiedById,
        verifierName: c.verifiedBy?.fullName || null,
        verifiedAt: c.verifiedAt ? c.verifiedAt.toISOString() : null,
        rejectionReason: c.rejectionReason,
        daysUntilExpiry,
        expiryAlertStatus: alertStatus,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      };
    });
  }

  /**
   * 2. CBGV nộp / khai báo chứng chỉ mới (Trạng thái mặc định: PENDING)
   */
  static async submitCertificate(employeeId: string, input: CreateCertificateInput): Promise<CertificateDto> {
    const employee = await prisma.employee.findUnique({
      where: { id: employeeId },
      include: {
        assignments: {
          where: { assignmentType: "PRIMARY", status: "ACTIVE" },
          include: { unit: true },
        },
      },
    });

    if (!employee) {
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy hồ sơ nhân sự của bạn trong hệ thống");
    }

    const certNumber = input.certificateNumber.trim();
    const certInclude = {
      employee: {
        include: {
          assignments: {
            where: { assignmentType: "PRIMARY" as const, status: "ACTIVE" as const },
            include: { unit: true },
          },
        },
      },
    };

    let created;
    try {
      created = await prisma.$transaction(async (tx) => {
        // Kiểm tra trùng số hiệu chứng chỉ trên toàn hệ thống (ngoại trừ các chứng chỉ đã REJECTED)
        const existingActive = await tx.certificate.findFirst({
          where: {
            certificateNumber: certNumber,
            status: { not: "REJECTED" },
          },
        });

        if (existingActive) {
          throw new AppError(
            409,
            "DUPLICATE_ENTRY",
            existingActive.employeeId === employeeId
              ? `Số hiệu chứng chỉ '${input.certificateNumber}' đã được bạn khai báo trước đó`
              : `Số hiệu chứng chỉ '${input.certificateNumber}' đã được khai báo trên hệ thống`
          );
        }

        // Cho phép CBGV nộp lại chứng chỉ nếu bản ghi trước đó của chính họ bị REJECTED
        const existingRejected = await tx.certificate.findFirst({
          where: {
            employeeId,
            certificateNumber: certNumber,
            status: "REJECTED",
          },
        });

        return existingRejected
          ? await tx.certificate.update({
              where: { id: existingRejected.id },
              data: {
                certificateType: input.certificateType,
                name: input.name.trim(),
                issuedBy: input.issuedBy.trim(),
                issuedDate: new Date(input.issuedDate),
                expiryDate: input.expiryDate ? new Date(input.expiryDate) : null,
                score: input.score ? input.score.trim() : null,
                fileUrl: input.fileUrl || null,
                status: "PENDING",
                verifiedById: null,
                verifiedAt: null,
                rejectionReason: null,
              },
              include: certInclude,
            })
          : await tx.certificate.create({
              data: {
                employeeId,
                certificateType: input.certificateType,
                name: input.name.trim(),
                certificateNumber: certNumber,
                issuedBy: input.issuedBy.trim(),
                issuedDate: new Date(input.issuedDate),
                expiryDate: input.expiryDate ? new Date(input.expiryDate) : null,
                score: input.score ? input.score.trim() : null,
                fileUrl: input.fileUrl || null,
                status: "PENDING",
              },
              include: certInclude,
            });
      });
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (err?.code === "P2002") {
        throw new AppError(
          409,
          "DUPLICATE_ENTRY",
          `Số hiệu chứng chỉ '${input.certificateNumber}' đã được khai báo trên hệ thống`
        );
      }
      throw err;
    }

    const primaryAssignment = created.employee.assignments[0];
    const { daysUntilExpiry, alertStatus } = this.calculateExpiryAlert(created.expiryDate);

    return {
      id: created.id,
      employeeId: created.employeeId,
      employeeCode: created.employee.employeeCode,
      employeeName: created.employee.fullName,
      unitName: primaryAssignment?.unit?.name || "Chưa phân bổ",
      certificateType: created.certificateType,
      name: created.name,
      certificateNumber: created.certificateNumber,
      issuedBy: created.issuedBy,
      issuedDate: created.issuedDate.toISOString().split("T")[0],
      expiryDate: created.expiryDate ? created.expiryDate.toISOString().split("T")[0] : null,
      score: created.score,
      fileUrl: created.fileUrl,
      status: created.status,
      verifiedById: null,
      verifierName: null,
      verifiedAt: null,
      rejectionReason: null,
      daysUntilExpiry,
      expiryAlertStatus: alertStatus,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  /**
   * Xác định tập unitId hợp lệ khi tra cứu chứng chỉ theo vai trò và cây đơn vị quản lý
   */
  private static async resolveAllowedCertificateUnitIds(
    requestedUnitId?: string,
    currentUser?: AuthUser
  ): Promise<string[] | null> {
    if (!currentUser) {
      throw new AppError(401, "UNAUTHENTICATED", "Yêu cầu đăng nhập để tra cứu chứng chỉ.");
    }

    const isGlobalHR = currentUser.roles.some((r) =>
      ["ROLE_HR_OFFICER", "ROLE_RECTOR"].includes(r)
    );
    const isUnitHead = currentUser.roles.includes("ROLE_UNIT_HEAD");

    if (!isGlobalHR) {
      if (!isUnitHead) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Bạn không có quyền tra cứu danh sách chứng chỉ của đơn vị hoặc toàn trường."
        );
      }

      const managedRoots = currentUser.unitsManaged || [];
      if (managedRoots.length === 0) {
        return [];
      }

      const trees = await Promise.all(
        Array.from(new Set(managedRoots)).map((uid) => UnitService.getDescendantUnitIds(uid))
      );
      const allowedSet = new Set<string>();
      for (const tree of trees) {
        for (const id of tree) allowedSet.add(id);
      }

      if (allowedSet.size === 0) {
        return [];
      }

      if (requestedUnitId) {
        if (!allowedSet.has(requestedUnitId)) {
          throw new AppError(
            403,
            "FORBIDDEN",
            "Bạn không có quyền xem chứng chỉ thuộc đơn vị ngoài phạm vi quản lý."
          );
        }
        const requestedTree = await UnitService.getDescendantUnitIds(requestedUnitId);
        return requestedTree.filter((id) => allowedSet.has(id));
      }

      return Array.from(allowedSet);
    }

    if (requestedUnitId) {
      return UnitService.getDescendantUnitIds(requestedUnitId);
    }

    return null;
  }

  /**
   * 3. Tra cứu danh sách chứng chỉ toàn trường / theo đơn vị (Phòng TCHC & Quản lý)
   */
  static async getAllCertificates(
    query: CertificateFilterQuery,
    currentUser?: AuthUser
  ): Promise<CertificateDto[]> {
    const targetUnitIds = await this.resolveAllowedCertificateUnitIds(query.unitId, currentUser);
    if (targetUnitIds !== null && targetUnitIds.length === 0) {
      return [];
    }

    const where: any = {};

    if (query.certificateType) where.certificateType = query.certificateType;
    if (query.status) where.status = query.status;
    if (query.employeeId) where.employeeId = query.employeeId;

    if (targetUnitIds !== null) {
      where.employee = {
        assignments: {
          some: {
            unitId: { in: targetUnitIds },
            status: "ACTIVE",
          },
        },
      };
    }

    if (query.search && query.search.trim() !== "") {
      const term = query.search.trim();
      where.OR = [
        { name: { contains: term, mode: "insensitive" } },
        { certificateNumber: { contains: term, mode: "insensitive" } },
        { issuedBy: { contains: term, mode: "insensitive" } },
        { employee: { fullName: { contains: term, mode: "insensitive" } } },
        { employee: { employeeCode: { contains: term, mode: "insensitive" } } },
      ];
    }

    const certs = await prisma.certificate.findMany({
      where,
      include: {
        employee: {
          include: {
            assignments: {
              where: { assignmentType: "PRIMARY", status: "ACTIVE" },
              include: { unit: true },
            },
          },
        },
        verifiedBy: true,
      },
      orderBy: { createdAt: "desc" },
    });

    return certs.map((c) => {
      const primaryAssignment = c.employee.assignments[0];
      const { daysUntilExpiry, alertStatus } = this.calculateExpiryAlert(c.expiryDate);

      return {
        id: c.id,
        employeeId: c.employeeId,
        employeeCode: c.employee.employeeCode,
        employeeName: c.employee.fullName,
        unitName: primaryAssignment?.unit?.name || "Chưa phân bổ",
        certificateType: c.certificateType,
        name: c.name,
        certificateNumber: c.certificateNumber,
        issuedBy: c.issuedBy,
        issuedDate: c.issuedDate.toISOString().split("T")[0],
        expiryDate: c.expiryDate ? c.expiryDate.toISOString().split("T")[0] : null,
        score: c.score,
        fileUrl: c.fileUrl,
        status: c.status,
        verifiedById: c.verifiedById,
        verifierName: c.verifiedBy?.fullName || null,
        verifiedAt: c.verifiedAt ? c.verifiedAt.toISOString() : null,
        rejectionReason: c.rejectionReason,
        daysUntilExpiry,
        expiryAlertStatus: alertStatus,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      };
    });
  }

  /**
   * 4. Phòng TCHC thẩm định chứng chỉ (VERIFIED hoặc REJECTED)
   */
  static async verifyCertificate(
    certificateId: string,
    verifierEmployeeId: string,
    input: VerifyCertificateInput
  ): Promise<CertificateDto> {
    const certificate = await prisma.certificate.findUnique({
      where: { id: certificateId },
      include: {
        employee: {
          include: {
            assignments: {
              where: { assignmentType: "PRIMARY", status: "ACTIVE" },
              include: { unit: true },
            },
          },
        },
      },
    });

    if (!certificate) {
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy chứng chỉ yêu cầu thẩm định");
    }

    // Anti-Self-Approval: Không cho phép cán bộ tự thẩm định/phê duyệt chứng chỉ của chính mình
    if (certificate.employeeId === verifierEmployeeId) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Quy tắc Anti-Self-Approval: Bạn không được tự thẩm định chứng chỉ của chính mình."
      );
    }

    if (certificate.status !== "PENDING") {
      throw new AppError(
        409,
        "INVALID_STATE_TRANSITION",
        `Chỉ có thể thẩm định chứng chỉ đang ở trạng thái PENDING (trạng thái hiện tại: ${certificate.status}).`
      );
    }

    if (input.status === "VERIFIED" && certificate.expiryDate) {
      const { alertStatus } = this.calculateExpiryAlert(certificate.expiryDate);
      if (alertStatus === "EXPIRED") {
        throw new AppError(
          422,
          "CERTIFICATE_EXPIRED",
          "Chứng chỉ đã hết hạn sử dụng, không thể phê duyệt VERIFIED."
        );
      }
    }

    const updated = await prisma.certificate.update({
      where: { id: certificateId },
      data: {
        status: input.status,
        verifiedById: verifierEmployeeId,
        verifiedAt: new Date(),
        rejectionReason: input.status === "REJECTED" ? input.rejectionReason : null,
      },
      include: {
        employee: {
          include: {
            assignments: {
              where: { assignmentType: "PRIMARY", status: "ACTIVE" },
              include: { unit: true },
            },
          },
        },
        verifiedBy: true,
      },
    });

    const primaryAssignment = updated.employee.assignments[0];
    const { daysUntilExpiry, alertStatus } = this.calculateExpiryAlert(updated.expiryDate);

    return {
      id: updated.id,
      employeeId: updated.employeeId,
      employeeCode: updated.employee.employeeCode,
      employeeName: updated.employee.fullName,
      unitName: primaryAssignment?.unit?.name || "Chưa phân bổ",
      certificateType: updated.certificateType,
      name: updated.name,
      certificateNumber: updated.certificateNumber,
      issuedBy: updated.issuedBy,
      issuedDate: updated.issuedDate.toISOString().split("T")[0],
      expiryDate: updated.expiryDate ? updated.expiryDate.toISOString().split("T")[0] : null,
      score: updated.score,
      fileUrl: updated.fileUrl,
      status: updated.status,
      verifiedById: updated.verifiedById,
      verifierName: updated.verifiedBy?.fullName || null,
      verifiedAt: updated.verifiedAt ? updated.verifiedAt.toISOString() : null,
      rejectionReason: updated.rejectionReason,
      daysUntilExpiry,
      expiryAlertStatus: alertStatus,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  /**
   * 5. Tra cứu chứng chỉ sắp hết hạn trong N ngày (mặc định 90 ngày)
   */
  static async getExpiringCertificates(
    days: number = 90,
    currentUser?: AuthUser
  ): Promise<CertificateDto[]> {
    if (!Number.isFinite(days) || days < 0 || days > 3650) {
      throw new AppError(422, "VALIDATION_FAILED", "Tham số days phải nằm trong khoảng 0 đến 3650.");
    }
    const certs = await this.getAllCertificates({}, currentUser);
    return certs.filter(
      (c) =>
        c.status !== "REJECTED" &&
        c.daysUntilExpiry !== null &&
        c.daysUntilExpiry !== undefined &&
        c.daysUntilExpiry <= days
    );
  }

  /**
   * 6. Tra cứu danh sách khóa đào tạo bồi dưỡng
   */
  static async getCourses(currentEmployeeId?: string): Promise<TrainingCourseDto[]> {
    const courses = await prisma.trainingCourse.findMany({
      include: {
        participants: true,
      },
      orderBy: { startDate: "desc" },
    });

    return courses.map((c) => this.toCourseDto(c, currentEmployeeId));
  }

  /**
   * 7. Mở khóa đào tạo bồi dưỡng mới (Phòng TCHC)
   */
  static async createCourse(input: CreateTrainingCourseInput): Promise<TrainingCourseDto> {
    const code = input.code.trim();
    return this.withCourseLock(`code:${code}`, async () => {
      if (input.endDate < input.startDate) {
        throw new AppError(
          422,
          "VALIDATION_FAILED",
          "Ngày kết thúc khóa đào tạo phải lớn hơn hoặc bằng ngày bắt đầu."
        );
      }

      const existing = await prisma.trainingCourse.findUnique({
        where: { code },
      });

      if (existing) {
        throw new AppError(409, "DUPLICATE_ENTRY", `Mã khóa đào tạo '${input.code}' đã tồn tại trong hệ thống`);
      }

      const course = await prisma.trainingCourse.create({
        data: {
          code,
          name: input.name.trim(),
          category: input.category,
          provider: input.provider.trim(),
          startDate: new Date(`${input.startDate}T00:00:00.000Z`),
          endDate: new Date(`${input.endDate}T00:00:00.000Z`),
          location: input.location ? input.location.trim() : null,
          budget: input.budget ? input.budget : 0,
          description: this.packCourseDescription(input.description, {
            maxParticipants: input.maxParticipants ?? null,
            commitmentMonths: input.commitmentMonths ?? null,
          }),
          status: "PLANNING",
        },
        include: {
          participants: true,
        },
      });

      return this.toCourseDto(course);
    });
  }

  /**
   * 8. CBGV đăng ký tham gia khóa đào tạo
   */
  static async registerCourse(
    courseId: string,
    employeeId: string,
    input: RegisterTrainingCourseInput
  ): Promise<TrainingParticipantDto> {
    return this.withCourseLock(courseId, async () => {
    const course = await prisma.trainingCourse.findUnique({
      where: { id: courseId },
      include: {
        participants: {
          where: { status: { not: "DROPPED" } },
          select: { id: true },
        },
      },
    });

    if (!course) {
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy khóa đào tạo yêu cầu đăng ký");
    }

    if (course.status === "COMPLETED" || course.status === "CANCELLED") {
      throw new AppError(400, "INVALID_STATE", "Khóa đào tạo đã kết thúc hoặc bị hủy, không thể đăng ký");
    }

    // Date-only in UTC+7. A UTC-midnight timestamp would close the VN morning of the start day.
    const todayVn = this.vnTodayYmd();
    const courseStartDate = this.dateOnlyYmd(course.startDate);
    const courseEndDate = this.dateOnlyYmd(course.endDate);
    // Calendar dates in UTC+7. todayVn === courseStartDate stays open, including
    // after 07:00 VN, when Date.now() is already past that date's UTC midnight.
    const lastOpenDay = courseEndDate > courseStartDate ? courseEndDate : courseStartDate;
    if (todayVn > lastOpenDay) {
      throw new AppError(
        409,
        "REGISTRATION_CLOSED",
        "Đã quá thời hạn đăng ký (khóa đào tạo đã kết thúc)."
      );
    }

    const { maxParticipants, commitmentMonths } = this.readCourseMeta(course.description);
    if (maxParticipants !== null && course.participants.length >= maxParticipants) {
      throw new AppError(
        409,
        "COURSE_FULL",
        `Khóa đào tạo đã đạt sĩ số tối đa (${maxParticipants} học viên).`
      );
    }

    const existing = await prisma.trainingParticipant.findUnique({
      where: {
        courseId_employeeId: {
          courseId,
          employeeId,
        },
      },
    });

    if (existing && existing.status !== "DROPPED") {
      throw new AppError(409, "DUPLICATE_ENTRY", "Bạn đã đăng ký tham gia khóa đào tạo này rồi");
    }

    const participantInclude = {
      course: true,
      employee: {
        include: {
          assignments: {
            where: { assignmentType: "PRIMARY" as const, status: "ACTIVE" as const },
            include: { unit: true },
          },
        },
      },
    };

    let participant;
    try {
      participant = existing
        ? await prisma.trainingParticipant.update({
            where: { id: existing.id },
            data: {
              status: "REGISTERED",
              grade: null,
              certificateIssued: false,
              note: input.note || null,
            },
            include: participantInclude,
          })
        : await prisma.trainingParticipant.create({
            data: {
              courseId,
              employeeId,
              status: "REGISTERED",
              note: input.note || null,
            },
            include: participantInclude,
          });
    } catch (err: any) {
      if (err?.code === "P2002") {
        throw new AppError(409, "DUPLICATE_ENTRY", "Bạn đã đăng ký tham gia khóa đào tạo này rồi");
      }
      throw err;
    }

    const primaryAssignment = participant.employee.assignments[0];

    return {
      id: participant.id,
      courseId: participant.courseId,
      courseCode: participant.course.code,
      courseName: participant.course.name,
      employeeId: participant.employeeId,
      employeeCode: participant.employee.employeeCode,
      employeeName: participant.employee.fullName,
      unitName: primaryAssignment?.unit?.name || "Chưa phân bổ",
      status: participant.status,
      grade: participant.grade,
      certificateIssued: participant.certificateIssued,
      note: participant.note,
      commitmentMonths,
      createdAt: participant.createdAt.toISOString(),
      updatedAt: participant.updatedAt.toISOString(),
    };
    }); // end withCourseLock
  }

  /**
   * 9. Chuyển đổi trạng thái vòng đời khóa đào tạo (PLANNING -> ONGOING -> COMPLETED | CANCELLED)
   */
  static async updateCourseStatus(
    courseId: string,
    nextStatus: "PLANNING" | "ONGOING" | "COMPLETED" | "CANCELLED"
  ): Promise<TrainingCourseDto> {
    return this.withCourseLock(courseId, async () => {
    const course = await prisma.trainingCourse.findUnique({
      where: { id: courseId },
      include: { participants: true },
    });

    if (!course) {
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy khóa đào tạo");
    }

    const allowedTransitions: Record<string, string[]> = {
      PLANNING: ["ONGOING", "CANCELLED"],
      ONGOING: ["COMPLETED", "CANCELLED"],
      COMPLETED: [],
      CANCELLED: [],
    };

    const allowed = allowedTransitions[course.status] || [];
    if (!allowed.includes(nextStatus)) {
      throw new AppError(
        409,
        "INVALID_STATE_TRANSITION",
        `Không thể chuyển trạng thái khóa đào tạo từ ${course.status} sang ${nextStatus}.`
      );
    }

    const updated = await prisma.trainingCourse.update({
      where: { id: courseId },
      data: { status: nextStatus },
      include: { participants: true },
    });

    return this.toCourseDto(updated);
    });
  }

  /**
   * 10. Cập nhật trạng thái học viên, chấm điểm & cấp chứng nhận hoàn thành khóa đào tạo
   */
  static async updateParticipantStatus(
    courseId: string,
    employeeId: string,
    input: UpdateParticipantStatusInput
  ): Promise<TrainingParticipantDto> {
    return this.withCourseLock(courseId, async () => {
    const existing = await prisma.trainingParticipant.findUnique({
      where: {
        courseId_employeeId: {
          courseId,
          employeeId,
        },
      },
    });

    if (!existing) {
      throw new AppError(
        404,
        "NOT_FOUND",
        "Không tìm thấy học viên trong danh sách khóa đào tạo này"
      );
    }

    const nextStatus = input.status ?? existing.status;
    const nextCertificateIssued =
      input.certificateIssued !== undefined ? input.certificateIssued : existing.certificateIssued;
    const parentCourse = await prisma.trainingCourse.findUnique({
      where: { id: courseId },
      select: { status: true, description: true },
    });
    if (nextCertificateIssued === true && (nextStatus === "DROPPED" || nextStatus === "FAILED")) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        "Không thể cấp chứng nhận hoàn thành cho học viên đã bỏ học hoặc không đạt."
      );
    }
    if (nextCertificateIssued === true && parentCourse?.status === "CANCELLED") {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        "Không thể cấp chứng nhận cho học viên thuộc khóa đào tạo đã bị hủy."
      );
    }

    const updated = await prisma.trainingParticipant.update({
      where: { id: existing.id },
      data: {
        status: input.status,
        grade: input.grade !== undefined ? input.grade : existing.grade,
        certificateIssued:
          input.certificateIssued !== undefined
            ? input.certificateIssued
            : existing.certificateIssued,
        note: input.note !== undefined ? input.note : existing.note,
      },
      include: {
        course: true,
        employee: {
          include: {
            assignments: {
              where: { assignmentType: "PRIMARY", status: "ACTIVE" },
              include: { unit: true },
            },
          },
        },
      },
    });

    const primaryAssignment = updated.employee.assignments[0];

    return {
      id: updated.id,
      courseId: updated.courseId,
      courseCode: updated.course.code,
      courseName: updated.course.name,
      employeeId: updated.employeeId,
      employeeCode: updated.employee.employeeCode,
      employeeName: updated.employee.fullName,
      unitName: primaryAssignment?.unit?.name || "Chưa phân bổ",
      status: updated.status,
      grade: updated.grade,
      certificateIssued: updated.certificateIssued,
      note: updated.note,
      commitmentMonths: this.readCourseMeta(parentCourse?.description).commitmentMonths,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
    });
  }
}
