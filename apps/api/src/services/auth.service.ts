import { prisma } from "@bahau/database";
import { hash, verify } from "@node-rs/argon2";
import { randomUUID } from "node:crypto";
import { AppError } from "../middlewares/error.middleware.js";
import type {
  AuthUser,
  CreateRoleAssignmentInput,
  UpdateUserStatusInput,
} from "@bahau/contracts";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRIVILEGED_ROLES = new Set(["ROLE_SYSADMIN", "ROLE_RECTOR"]);

export class AuthService {
  private static devSessionsStore: Map<string, { user: AuthUser; expiresAt: Date }> = new Map();

  private static getDevUserFallback(email: string): AuthUser | null {
    const cleanEmail = email.toLowerCase().trim();
    if (
      cleanEmail === "hrspecialist@dau.edu.vn" ||
      cleanEmail === "hrmanager@dau.edu.vn" ||
      cleanEmail === "cuong.lm@dau.edu.vn"
    ) {
      return {
        id: "usr-hr-03",
        email: cleanEmail,
        employeeId: "DAU260008-ID",
        employeeCode: "DAU260008",
        fullName: "ThS. Lê Minh Cường",
        roles: ["ROLE_HR_OFFICER"],
        permissions: [
          "payroll:view_all",
          "payroll:calculate",
          "payroll:submit",
          "attendance:view_all",
          "attendance:view_unit",
          "attendance:view_own",
          "attendance:punch_own",
          "attendance:manage_policy",
          "attendance:view_evidence",
          "attendance:lock_period",
          "ai:chat",
        ],
        unitsManaged: [],
      };
    }
    if (cleanEmail === "admin@dau.edu.vn" || cleanEmail === "quantri@dau.edu.vn") {
      return {
        id: "usr-admin-05",
        email: cleanEmail,
        employeeId: "DAU260000-ID",
        employeeCode: "DAU260000",
        fullName: "KS. Phạm Quản Trị",
        // Technical SysAdmin only — never inherit HR/Rector business roles in fallback.
        roles: ["ROLE_SYSADMIN"],
        permissions: [
          "system:manage_users",
          "system:view_audit_logs",
          "system:backup_restore",
          "employee:read_basic",
          "unit:read_tree",
          "unit:manage_structure",
          "attendance:view_own",
          "attendance:punch_own",
          "dashboard:view_overview",
          "notification:view_own",
          "notification:mark_read",
          "worker:process_outbox",
          "ai:chat",
        ],
        unitsManaged: [],
      };
    }
    if (cleanEmail === "rector@dau.edu.vn" || cleanEmail === "dung.hd@dau.edu.vn") {
      return {
        id: "usr-rector-04",
        email: cleanEmail,
        employeeId: "DAU260002-ID",
        employeeCode: "DAU260002",
        fullName: "GS.TS. Hoàng Đức Dũng",
        roles: ["ROLE_RECTOR"],
        permissions: [
          "payroll:view_all",
          "payroll:approve",
          "attendance:view_all",
          "attendance:view_own",
          "attendance:punch_own",
          "attendance:view_evidence",
          "executive:all",
          "ai:chat",
        ],
        unitsManaged: [],
      };
    }
    if (cleanEmail === "unithead@dau.edu.vn" || cleanEmail === "binh.tt@dau.edu.vn") {
      return {
        id: "usr-tk-02",
        email: cleanEmail,
        employeeId: "DAU260001-ID",
        employeeCode: "DAU260001",
        fullName: "PGS.TS. Trần Thị Bình",
        roles: ["ROLE_UNIT_HEAD"],
        permissions: [
          "attendance:view_unit",
          "attendance:view_own",
          "attendance:punch_own",
          "attendance:view_evidence",
          "workflow:approve_unit",
          "payroll:view_all",
          "ai:chat",
        ],
        unitsManaged: ["unit-arch"],
      };
    }
    if (cleanEmail === "employee@dau.edu.vn" || cleanEmail === "an.nv@dau.edu.vn") {
      return {
        id: "usr-gv-01",
        email: cleanEmail,
        employeeId: "DAU260003-ID",
        employeeCode: "DAU260003",
        fullName: "ThS. Nguyễn Văn An",
        roles: ["ROLE_EMPLOYEE"],
        permissions: [
          "attendance:view_own",
          "attendance:punch_own",
          "attendance:adjust_request",
          "leave:create_request",
          "payroll:view_own",
          "ai:chat",
        ],
        unitsManaged: [],
      };
    }
    return null;
  }

  private static getTodayStartUtc(now: Date = new Date()): Date {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }

  private static async withDatabaseTimeout<T>(promise: Promise<T>, timeoutMs = 3000): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("DATABASE_TIMEOUT")), timeoutMs);
    });
    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  /**
   * Xác thực tài khoản và khởi tạo phiên làm việc mới (Stateful Session)
   */
  public static async login(
    email: string,
    plainPassword: string,
    ipAddress?: string,
    userAgent?: string
  ): Promise<{ sessionId: string; expiresAt: Date; user: AuthUser }> {
    const now = new Date();
    const todayStartUtc = this.getTodayStartUtc(now);
    let user;
    try {
      user = await this.withDatabaseTimeout(
        prisma.user.findUnique({
          where: { email: email.toLowerCase().trim() },
          include: {
            employee: {
              include: {
                assignments: {
                  where: { status: "ACTIVE" },
                  include: { unit: true, position: true },
                },
              },
            },
            roleAssignments: {
              where: {
                validFrom: { lte: now },
                OR: [{ validTo: null }, { validTo: { gte: todayStartUtc } }],
              },
              include: {
                role: {
                  include: {
                    rolePermissions: {
                      include: { permission: true },
                    },
                  },
                },
                scopeUnit: true,
              },
            },
          },
        })
      );
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      console.warn("[AuthService] Database connection/query failed:", errorMsg);

      if (process.env.NODE_ENV !== "production") {
        const devUser = this.getDevUserFallback(email);
        if (devUser && plainPassword === "Admin@123456") {
          const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
          const sessionId = randomUUID();
          this.devSessionsStore.set(sessionId, { user: devUser, expiresAt });
          console.log(`[AuthService] In-Memory Dev Session activated for ${email} (${devUser.fullName})`);
          return { sessionId, expiresAt, user: devUser };
        }
      }

      throw new AppError(
        503,
        "DATABASE_UNAVAILABLE",
        "Không thể kết nối tới cơ sở dữ liệu PostgreSQL. Vui lòng kiểm tra cấu hình DATABASE_URL."
      );
    }

    // Hash giả định chuẩn Argon2 để chống tấn công Timing Attack / User Enumeration
    const DUMMY_HASH =
      "$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHRzb21lc2FsdA$R9yHn92D40wE9dO3zP12v6b4X1K7Y1p5N3k6L8v0Q1c";

    const isTerminatedEmployee =
      user?.employee?.employmentStatus === "RESIGNED" ||
      user?.employee?.employmentStatus === "RETIRED";

    if (!user || user.status !== "ACTIVE" || isTerminatedEmployee) {
      try {
        await verify(DUMMY_HASH, plainPassword);
      } catch {
        // Nuốt lỗi hash không khớp
      }
      throw new AppError(401, "UNAUTHENTICATED", "Email hoặc mật khẩu không chính xác.");
    }

    let isPasswordValid = false;
    try {
      isPasswordValid = await verify(user.passwordHash, plainPassword);
    } catch {
      isPasswordValid = false;
    }

    if (!isPasswordValid) {
      throw new AppError(401, "UNAUTHENTICATED", "Email hoặc mật khẩu không chính xác.");
    }

    // Thời hạn phiên 7 ngày
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const session = await prisma.session.create({
      data: {
        userId: user.id,
        ipAddress: ipAddress || null,
        userAgent: userAgent || null,
        expiresAt,
      },
    });

    // Cập nhật lastLoginAt
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const authUser = this.mapToAuthUser(user, now);

    return {
      sessionId: session.id,
      expiresAt,
      user: authUser,
    };
  }

  /**
   * Đăng xuất và xóa bản ghi Session khỏi Database (Revoke ngay lập tức)
   */
  public static async logout(sessionId: string): Promise<void> {
    this.devSessionsStore.delete(sessionId);
    if (!UUID_REGEX.test(sessionId)) {
      return;
    }
    try {
      await prisma.session.deleteMany({
        where: { id: sessionId },
      });
    } catch {
      // Bỏ qua lỗi nếu DB tạm thời không phản hồi trong khi logout
    }
  }

  /**
   * Thu hồi toàn bộ phiên đăng nhập của người dùng (dùng khi đổi mật khẩu hoặc khóa tài khoản)
   */
  public static async revokeAllUserSessions(userId: string, tx: any = prisma): Promise<number> {
    const res = await tx.session.deleteMany({
      where: { userId },
    });
    return res.count;
  }

  /**
   * Đổi mật khẩu và thu hồi toàn bộ phiên làm việc hiện có để tránh đánh cắp session cũ
   */
  public static async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string
  ): Promise<void> {
    if (currentPassword === newPassword) {
      throw new AppError(422, "VALIDATION_FAILED", "Mật khẩu mới phải khác mật khẩu hiện tại.");
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true, status: true },
    });

    if (!user || user.status !== "ACTIVE") {
      throw new AppError(401, "UNAUTHENTICATED", "Tài khoản không tồn tại hoặc đã bị vô hiệu hóa.");
    }

    let isCurrentValid = false;
    try {
      isCurrentValid = await verify(user.passwordHash, currentPassword);
    } catch {
      isCurrentValid = false;
    }

    if (!isCurrentValid) {
      throw new AppError(401, "UNAUTHENTICATED", "Mật khẩu hiện tại không chính xác.");
    }

    const nextHash = await hash(newPassword, {
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
    });

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash: nextHash },
      });

      await tx.session.deleteMany({
        where: { userId },
      });

      await tx.auditEvent.create({
        data: {
          userId,
          action: "PASSWORD_CHANGED",
          entityName: "User",
          entityId: userId,
          diffData: { sessionsRevoked: true },
        },
      });
    });
  }

  /**
   * Cập nhật trạng thái tài khoản (ACTIVE / SUSPENDED / INACTIVE) và thu hồi toàn bộ phiên khi khóa
   */
  public static async updateUserStatus(
    targetUserId: string,
    input: UpdateUserStatusInput,
    currentUser: AuthUser
  ): Promise<{ id: string; email: string; status: string; sessionsRevoked: number }> {
    if (targetUserId === currentUser.id) {
      throw new AppError(403, "FORBIDDEN", "Không được tự thay đổi trạng thái khóa/mở khóa tài khoản của chính mình.");
    }

    const target = await prisma.user.findUnique({
      where: { id: targetUserId },
      include: {
        employee: { select: { id: true, employmentStatus: true } },
        roleAssignments: { include: { role: { select: { code: true } } } },
      },
    });

    if (!target) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy tài khoản người dùng.");
    }

    const callerIsSysadmin = currentUser.roles.includes("ROLE_SYSADMIN");
    const targetHasPrivilegedRole = target.roleAssignments.some((ra) =>
      PRIVILEGED_ROLES.has(ra.role.code)
    );
    if (!callerIsSysadmin && targetHasPrivilegedRole) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Chỉ Quản trị Hệ thống (ROLE_SYSADMIN) mới có quyền thay đổi trạng thái tài khoản lãnh đạo hoặc quản trị viên."
      );
    }

    if (
      input.status === "ACTIVE" &&
      target.employee &&
      ["RESIGNED", "RETIRED"].includes(target.employee.employmentStatus)
    ) {
      throw new AppError(
        409,
        "CONFLICT_STATE",
        "Không thể kích hoạt lại tài khoản của nhân sự đã thôi việc hoặc nghỉ hưu."
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: targetUserId },
        data: { status: input.status },
        select: { id: true, email: true, status: true },
      });

      let sessionsRevoked = 0;
      if (input.status !== "ACTIVE") {
        sessionsRevoked = await this.revokeAllUserSessions(targetUserId, tx);
      }

      await tx.auditEvent.create({
        data: {
          userId: currentUser.id,
          action: "USER_STATUS_UPDATED",
          entityName: "User",
          entityId: targetUserId,
          diffData: {
            before: { status: target.status },
            after: { status: input.status },
            reason: input.reason || null,
            sessionsRevoked,
          },
        },
      });

      return { ...updated, sessionsRevoked };
    });

    return result;
  }

  /**
   * Phân quyền vai trò (RoleAssignment) có kiểm soát chống leo thang đặc quyền (Privilege Escalation)
   */
  public static async createRoleAssignment(
    input: CreateRoleAssignmentInput,
    currentUser: AuthUser
  ): Promise<{
    id: string;
    userId: string;
    roleCode: string;
    scopeUnitId: string | null;
    validFrom: string;
    validTo: string | null;
  }> {
    if (input.userId === currentUser.id) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Chống leo thang đặc quyền: Không được tự gán vai trò cho chính mình."
      );
    }

    const callerIsSysadmin = currentUser.roles.includes("ROLE_SYSADMIN");
    if (!callerIsSysadmin && PRIVILEGED_ROLES.has(input.roleCode)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        `Chỉ Quản trị Hệ thống (ROLE_SYSADMIN) mới được phép gán vai trò '${input.roleCode}'.`
      );
    }

    const scopeUnitId = input.scopeUnitId ?? null;
    if (input.roleCode === "ROLE_UNIT_HEAD" && !scopeUnitId) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        "Vai trò Quản lý Đơn vị (ROLE_UNIT_HEAD) bắt buộc phải gắn phạm vi đơn vị (scopeUnitId)."
      );
    }
    if (input.roleCode === "ROLE_EMPLOYEE" && scopeUnitId) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        "Vai trò CBGVNV (ROLE_EMPLOYEE) chỉ áp dụng phạm vi cá nhân, không gắn scopeUnitId."
      );
    }

    const [targetUser, role, scopeUnit] = await Promise.all([
      prisma.user.findUnique({
        where: { id: input.userId },
        include: { employee: { select: { employmentStatus: true } } },
      }),
      prisma.role.findUnique({ where: { code: input.roleCode } }),
      scopeUnitId
        ? prisma.organizationalUnit.findUnique({ where: { id: scopeUnitId } })
        : Promise.resolve(null),
    ]);

    if (!targetUser) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy tài khoản người dùng.");
    }
    if (
      targetUser.status !== "ACTIVE" ||
      (targetUser.employee && ["RESIGNED", "RETIRED"].includes(targetUser.employee.employmentStatus))
    ) {
      throw new AppError(
        409,
        "CONFLICT_STATE",
        "Không thể gán vai trò cho tài khoản đang bị khóa hoặc nhân sự đã nghỉ việc."
      );
    }
    if (!role) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", `Vai trò '${input.roleCode}' không tồn tại.`);
    }
    if (scopeUnitId && (!scopeUnit || !scopeUnit.isActive)) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        "Đơn vị phạm vi (scopeUnitId) không tồn tại hoặc đã ngừng hoạt động."
      );
    }

    const validFrom = input.validFrom
      ? new Date(`${input.validFrom}T00:00:00.000Z`)
      : this.getTodayStartUtc();
    const validTo = input.validTo ? new Date(`${input.validTo}T00:00:00.000Z`) : null;
    if (validTo && validTo < validFrom) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        "Ngày kết thúc hiệu lực phải lớn hơn hoặc bằng ngày bắt đầu."
      );
    }

    const created = await prisma.$transaction(async (tx) => {
      const duplicate = await tx.roleAssignment.findFirst({
        where: {
          userId: input.userId,
          roleId: role.id,
          scopeUnitId,
          OR: [{ validTo: null }, { validTo: { gte: validFrom } }],
        },
      });
      if (duplicate) {
        throw new AppError(
          409,
          "CONFLICT_STATE",
          "Người dùng đã được gán vai trò và phạm vi đơn vị này còn hiệu lực."
        );
      }

      const assignment = await tx.roleAssignment.create({
        data: {
          userId: input.userId,
          roleId: role.id,
          scopeUnitId,
          validFrom,
          validTo,
        },
      });

      await tx.auditEvent.create({
        data: {
          userId: currentUser.id,
          action: "ROLE_ASSIGNMENT_CREATED",
          entityName: "RoleAssignment",
          entityId: assignment.id,
          diffData: {
            targetUserId: input.userId,
            roleCode: input.roleCode,
            scopeUnitId,
            validFrom: validFrom.toISOString().split("T")[0],
            validTo: validTo ? validTo.toISOString().split("T")[0] : null,
          },
        },
      });

      return assignment;
    });

    return {
      id: created.id,
      userId: created.userId,
      roleCode: role.code,
      scopeUnitId: created.scopeUnitId,
      validFrom: created.validFrom.toISOString().split("T")[0],
      validTo: created.validTo ? created.validTo.toISOString().split("T")[0] : null,
    };
  }

  /**
   * Thu hồi một phân quyền vai trò (RoleAssignment)
   */
  public static async revokeRoleAssignment(
    assignmentId: string,
    currentUser: AuthUser
  ): Promise<void> {
    const existing = await prisma.roleAssignment.findUnique({
      where: { id: assignmentId },
      include: { role: { select: { code: true } } },
    });

    if (!existing) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy phân quyền vai trò yêu cầu.");
    }
    if (existing.userId === currentUser.id) {
      throw new AppError(403, "FORBIDDEN", "Không được tự thu hồi vai trò của chính mình.");
    }

    const callerIsSysadmin = currentUser.roles.includes("ROLE_SYSADMIN");
    if (!callerIsSysadmin && PRIVILEGED_ROLES.has(existing.role.code)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        `Chỉ Quản trị Hệ thống (ROLE_SYSADMIN) mới được phép thu hồi vai trò '${existing.role.code}'.`
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.roleAssignment.delete({ where: { id: assignmentId } });
      await tx.auditEvent.create({
        data: {
          userId: currentUser.id,
          action: "ROLE_ASSIGNMENT_REVOKED",
          entityName: "RoleAssignment",
          entityId: assignmentId,
          diffData: {
            targetUserId: existing.userId,
            roleCode: existing.role.code,
            scopeUnitId: existing.scopeUnitId,
          },
        },
      });
    });
  }

  /**
   * Lấy thông tin người dùng từ Session ID
   */
  public static async getSessionUser(sessionId: string): Promise<AuthUser | null> {
    const devSession = this.devSessionsStore.get(sessionId);
    if (devSession) {
      if (devSession.expiresAt > new Date()) {
        return devSession.user;
      }
      this.devSessionsStore.delete(sessionId);
    }

    if (!UUID_REGEX.test(sessionId)) {
      return null;
    }
    const now = new Date();
    const todayStartUtc = this.getTodayStartUtc(now);
    try {
      const session = await this.withDatabaseTimeout(
        prisma.session.findUnique({
          where: { id: sessionId },
          include: {
            user: {
              include: {
                employee: {
                  include: {
                    assignments: {
                      where: { status: "ACTIVE" },
                      include: { unit: true, position: true },
                    },
                  },
                },
                roleAssignments: {
                  where: {
                    validFrom: { lte: now },
                    OR: [{ validTo: null }, { validTo: { gte: todayStartUtc } }],
                  },
                  include: {
                    role: {
                      include: {
                        rolePermissions: {
                          include: { permission: true },
                        },
                      },
                    },
                    scopeUnit: true,
                  },
                },
              },
            },
          },
        })
      );

      const isTerminatedEmployee =
        session?.user?.employee?.employmentStatus === "RESIGNED" ||
        session?.user?.employee?.employmentStatus === "RETIRED";

      if (
        !session ||
        session.expiresAt <= now ||
        session.user.status !== "ACTIVE" ||
        isTerminatedEmployee
      ) {
        if (session) {
          try {
            await prisma.session.deleteMany({ where: { id: sessionId } });
          } catch {
            // Bỏ qua lỗi dọn dẹp phiên hết hạn/vô hiệu
          }
        }
        return null;
      }

      return this.mapToAuthUser(session.user, now);
    } catch {
      return null;
    }
  }

  /**
   * Helper tổng hợp thông tin quyền, vai trò và đơn vị quản lý
   */
  private static mapToAuthUser(user: any, now: Date = new Date()): AuthUser {
    const rolesSet = new Set<string>();
    const permissionsSet = new Set<string>();
    const unitsManagedSet = new Set<string>();
    const todayStartUtc = this.getTodayStartUtc(now);

    for (const ra of user.roleAssignments || []) {
      const validFrom = ra.validFrom ? new Date(ra.validFrom) : null;
      const validTo = ra.validTo ? new Date(ra.validTo) : null;
      if ((validFrom && validFrom > now) || (validTo && validTo < todayStartUtc)) {
        continue;
      }

      if (ra.role) {
        rolesSet.add(ra.role.code);
        for (const rp of ra.role.rolePermissions || []) {
          if (rp.permission?.code) {
            permissionsSet.add(rp.permission.code);
          }
        }
      }
      if (ra.scopeUnitId && (!ra.scopeUnit || ra.scopeUnit.isActive)) {
        unitsManagedSet.add(ra.scopeUnitId);
      }
    }

    if (user.employee?.assignments) {
      for (const assignment of user.employee.assignments) {
        if (
          assignment.isHeadOfUnit &&
          assignment.unitId &&
          (!assignment.unit || assignment.unit.isActive)
        ) {
          unitsManagedSet.add(assignment.unitId);
        }
      }
    }

    // NOTE: ROLE_SYSADMIN no longer inherits ROLE_RECTOR automatically.
    // SysAdmin is a technical role and must NOT gain PII/salary read-access intended only for
    // ROLE_RECTOR and ROLE_HR_OFFICER. Rector accounts use the dedicated rector@dau.edu.vn login.

    return {
      id: user.id,
      email: user.email,
      employeeId: user.employee?.id || null,
      employeeCode: user.employee?.employeeCode || null,
      fullName: user.employee?.fullName || null,
      roles: Array.from(rolesSet),
      permissions: Array.from(permissionsSet),
      unitsManaged: Array.from(unitsManagedSet),
    };
  }
}
