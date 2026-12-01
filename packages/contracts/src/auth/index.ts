import { z } from "zod";

// Login Request
export const LoginRequestSchema = z.object({
  email: z.string().email("Email không đúng định dạng"),
  password: z.string().min(6, "Mật khẩu tối thiểu 6 ký tự"),
  remember: z.boolean().optional(),
});

export type LoginRequest = z.infer<typeof LoginRequestSchema>;

// Authenticated User Profile DTO
export const AuthUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  employeeId: z.string().uuid().nullable(),
  employeeCode: z.string().nullable(),
  fullName: z.string().nullable(),
  roles: z.array(z.string()),
  permissions: z.array(z.string()),
  unitsManaged: z.array(z.string()), // Danh sách các unitId mà user làm lãnh đạo
});

export type AuthUser = z.infer<typeof AuthUserSchema>;

// Login Response
export const LoginResponseDataSchema = z.object({
  user: AuthUserSchema,
  message: z.string(),
});

export type LoginResponseData = z.infer<typeof LoginResponseDataSchema>;

// Change Password Request
export const ChangePasswordRequestSchema = z
  .object({
    currentPassword: z.string().min(1, "Vui lòng nhập mật khẩu hiện tại"),
    newPassword: z
      .string()
      .min(8, "Mật khẩu mới tối thiểu 8 ký tự")
      .max(128, "Mật khẩu mới tối đa 128 ký tự")
      .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), {
        message: "Mật khẩu mới phải bao gồm cả chữ cái và chữ số",
      }),
  })
  .refine((d) => d.currentPassword !== d.newPassword, {
    message: "Mật khẩu mới phải khác mật khẩu hiện tại",
    path: ["newPassword"],
  });

export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

// Update User Status Request (Suspend / Activate / Deactivate)
export const UpdateUserStatusSchema = z.object({
  status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED"]),
  reason: z.string().trim().max(500).optional(),
});

export type UpdateUserStatusInput = z.infer<typeof UpdateUserStatusSchema>;

const isoDateOnlySchema = (label: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${label} phải có định dạng YYYY-MM-DD`)
    .refine(
      (val) => {
        const d = new Date(`${val}T00:00:00.000Z`);
        return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(val);
      },
      { message: `${label} không phải là ngày hợp lệ` }
    );

// Create Role Assignment Request
export const CreateRoleAssignmentSchema = z
  .object({
    userId: z.string().uuid("Mã người dùng không hợp lệ"),
    roleCode: z.enum([
      "ROLE_EMPLOYEE",
      "ROLE_UNIT_HEAD",
      "ROLE_HR_OFFICER",
      "ROLE_RECTOR",
      "ROLE_SYSADMIN",
    ]),
    scopeUnitId: z.string().uuid("Mã đơn vị phạm vi không hợp lệ").nullable().optional(),
    validFrom: isoDateOnlySchema("Ngày bắt đầu hiệu lực").optional(),
    validTo: isoDateOnlySchema("Ngày kết thúc hiệu lực").nullable().optional(),
  })
  .refine(
    (d) => {
      if (d.validFrom && d.validTo) {
        return d.validTo >= d.validFrom;
      }
      return true;
    },
    {
      message: "Ngày kết thúc hiệu lực (validTo) phải lớn hơn hoặc bằng ngày bắt đầu (validFrom)",
      path: ["validTo"],
    }
  );

export type CreateRoleAssignmentInput = z.infer<typeof CreateRoleAssignmentSchema>;
