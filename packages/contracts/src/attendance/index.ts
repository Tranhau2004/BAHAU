import { z } from "zod";
import { WorkflowStatusEnum, WorkflowInstanceDetailDtoSchema } from "../leave/index.js";

// =============================================================================
// ENUMS
// =============================================================================
export const AttendanceStatusEnum = z.enum([
  "PRESENT",        // Đi làm đầy đủ đúng giờ
  "LATE",           // Đi muộn (vào sau 08:00)
  "EARLY_LEAVE",    // Về sớm (ra trước 17:00)
  "ABSENT",         // Vắng mặt không lý do
  "ON_LEAVE",       // Nghỉ phép đã duyệt
  "BUSINESS_TRIP",  // Đi công tác đã duyệt
  "HOLIDAY",        // Nghỉ Lễ/Tết theo quy định
  "WEEKEND",        // Thứ Bảy / Chủ Nhật
]);

export type AttendanceStatus = z.infer<typeof AttendanceStatusEnum>;

export const AttendancePunchActionEnum = z.enum(["IN", "OUT"]);
export type AttendancePunchAction = z.infer<typeof AttendancePunchActionEnum>;

export const AttendancePunchOutcomeEnum = z.enum(["RECORDED", "ALREADY_RECORDED"]);
export type AttendancePunchOutcome = z.infer<typeof AttendancePunchOutcomeEnum>;

export const AttendancePunchStatusReasonEnum = z.enum([
  "READY_CHECK_IN",
  "READY_CHECK_OUT",
  "COMPLETED_TODAY",
  "PERIOD_LOCKED",
  "EMPLOYEE_PROFILE_MISSING",
  "NO_PERMISSION",
  "ATTENDANCE_POLICY_UNAVAILABLE",
  "ON_LEAVE",
  "BUSINESS_TRIP",
  "HOLIDAY",
  "FEATURE_DISABLED",
]);
export type AttendancePunchStatusReason = z.infer<typeof AttendancePunchStatusReasonEnum>;

export const ATTENDANCE_ERROR_CODES = {
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  EMPLOYEE_PROFILE_REQUIRED: "EMPLOYEE_PROFILE_REQUIRED",
  NETWORK_NOT_ALLOWED: "NETWORK_NOT_ALLOWED",
  LOCATION_OUTSIDE_SITE: "LOCATION_OUTSIDE_SITE",
  PERIOD_LOCKED: "PERIOD_LOCKED",
  NO_CHECKIN_RECORD: "NO_CHECKIN_RECORD",
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  POLICY_VERSION_CONFLICT: "POLICY_VERSION_CONFLICT",
  SITE_CODE_CONFLICT: "SITE_CODE_CONFLICT",
  SITE_NOT_FOUND: "SITE_NOT_FOUND",
  RECORD_NOT_FOUND: "RECORD_NOT_FOUND",
  VALIDATION_FAILED: "VALIDATION_FAILED",
  LOCATION_TOO_INACCURATE: "LOCATION_TOO_INACCURATE",
  LOCATION_STALE: "LOCATION_STALE",
  LOCATION_TIME_INVALID: "LOCATION_TIME_INVALID",
  RATE_LIMIT_EXCEEDED: "RATE_LIMIT_EXCEEDED",
  ATTENDANCE_POLICY_UNAVAILABLE: "ATTENDANCE_POLICY_UNAVAILABLE",
  DATABASE_UNAVAILABLE: "DATABASE_UNAVAILABLE",
  ENDPOINT_RETIRED: "ENDPOINT_RETIRED",
} as const;

export const AttendanceErrorCodeEnum = z.enum([
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "EMPLOYEE_PROFILE_REQUIRED",
  "NETWORK_NOT_ALLOWED",
  "LOCATION_OUTSIDE_SITE",
  "PERIOD_LOCKED",
  "NO_CHECKIN_RECORD",
  "IDEMPOTENCY_CONFLICT",
  "POLICY_VERSION_CONFLICT",
  "SITE_CODE_CONFLICT",
  "SITE_NOT_FOUND",
  "RECORD_NOT_FOUND",
  "VALIDATION_FAILED",
  "LOCATION_TOO_INACCURATE",
  "LOCATION_STALE",
  "LOCATION_TIME_INVALID",
  "RATE_LIMIT_EXCEEDED",
  "ATTENDANCE_POLICY_UNAVAILABLE",
  "DATABASE_UNAVAILABLE",
  "ENDPOINT_RETIRED",
]);

export type AttendanceErrorCode = z.infer<typeof AttendanceErrorCodeEnum>;

// =============================================================================
// DTO SCHEMAS
// =============================================================================

export const AttendancePeriodDtoSchema = z.object({
  id: z.string().uuid(),
  month: z.number().int(),
  year: z.number().int(),
  startDate: z.string(),
  endDate: z.string(),
  standardWorkingDays: z.number(),
  isLocked: z.boolean(),
  lockedAt: z.string().nullable().optional(),
  lockedById: z.string().uuid().nullable().optional(),
  lockedByName: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  createdAt: z.string(),
});

export type AttendancePeriodDto = z.infer<typeof AttendancePeriodDtoSchema>;

export const AttendanceRecordDtoSchema = z.object({
  id: z.string().uuid(),
  employeeId: z.string().uuid(),
  employeeCode: z.string().optional(),
  fullName: z.string().optional(),
  unitName: z.string().optional(),
  periodId: z.string().uuid().nullable().optional(),
  workDate: z.string(),
  checkInTime: z.string().nullable().optional(),
  checkOutTime: z.string().nullable().optional(),
  rawWorkingHours: z.number(),
  status: AttendanceStatusEnum,
  deviceSource: z.string().nullable().optional(),
  importBatchId: z.string().nullable().optional(),
  adjustmentRequestId: z.string().uuid().nullable().optional(),
  siteName: z.string().nullable().optional(),
  checkInSiteId: z.string().uuid().nullable().optional(),
  checkInSiteName: z.string().nullable().optional(),
  checkOutSiteId: z.string().uuid().nullable().optional(),
  checkOutSiteName: z.string().nullable().optional(),
  hasEvidence: z.boolean().optional(),
  hasPhoto: z.boolean().optional(),
  isLegacySource: z.boolean().optional(),
  createdAt: z.string(),
});

export type AttendanceRecordDto = z.infer<typeof AttendanceRecordDtoSchema>;

export const MonthlyTimesheetSummaryDtoSchema = z.object({
  id: z.string().uuid(),
  employeeId: z.string().uuid(),
  employeeCode: z.string().optional(),
  fullName: z.string().optional(),
  unitName: z.string().optional(),
  periodId: z.string().uuid(),
  standardDays: z.number(),
  actualWorkingDays: z.number(),
  paidLeaveDays: z.number(),
  unpaidLeaveDays: z.number(),
  businessTripDays: z.number(),
  lateCount: z.number(),
  earlyLeaveCount: z.number(),
  totalPayableDays: z.number(),
  isFinalized: z.boolean(),
  createdAt: z.string().optional(),
});

export type MonthlyTimesheetSummaryDto = z.infer<typeof MonthlyTimesheetSummaryDtoSchema>;

export const AttendanceAdjustmentDtoSchema = z.object({
  id: z.string().uuid(),
  employeeId: z.string().uuid(),
  employeeName: z.string().optional(),
  employeeCode: z.string().optional(),
  workDate: z.string(),
  originalCheckIn: z.string().nullable().optional(),
  originalCheckOut: z.string().nullable().optional(),
  adjustedCheckIn: z.string().nullable().optional(),
  adjustedCheckOut: z.string().nullable().optional(),
  reason: z.string(),
  status: WorkflowStatusEnum,
  workflowInstanceId: z.string().uuid().nullable().optional(),
  workflowInstance: WorkflowInstanceDetailDtoSchema.nullable().optional(),
  createdAt: z.string(),
});

export type AttendanceAdjustmentDto = z.infer<typeof AttendanceAdjustmentDtoSchema>;

export const AttendanceMonthDtoSchema = z.object({
  period: AttendancePeriodDtoSchema.nullable().optional(),
  records: z.array(AttendanceRecordDtoSchema),
  summary: MonthlyTimesheetSummaryDtoSchema.nullable().optional(),
  adjustments: z.array(AttendanceAdjustmentDtoSchema).optional(),
});

export type AttendanceMonthDto = z.infer<typeof AttendanceMonthDtoSchema>;

// =============================================================================
// INPUT REQUEST SCHEMAS
// =============================================================================

const IsoDateTimeOptionalSchema = z
  .string()
  .refine(
    (val) => !Number.isNaN(Date.parse(val)),
    "Thời gian không đúng định dạng ISO datetime hợp lệ"
  )
  .optional()
  .nullable();

const MAX_SHIFT_WINDOW_MS = 24 * 60 * 60 * 1000;

function isValidCalendarDate(dateStr: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2020 || year > 2100) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export const CreateAttendanceAdjustmentSchema = z
  .object({
    workDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày điều chỉnh công không hợp lệ (YYYY-MM-DD)")
      .refine(isValidCalendarDate, "Ngày điều chỉnh công không tồn tại hoặc nằm ngoài phạm vi (2020-2100)"),
    adjustedCheckIn: IsoDateTimeOptionalSchema,
    adjustedCheckOut: IsoDateTimeOptionalSchema,
    reason: z.string().trim().min(5, "Lý do điều chỉnh tối thiểu 5 ký tự").max(1000, "Lý do điều chỉnh tối đa 1000 ký tự"),
  })
  .superRefine((data, ctx) => {
    if (!data.adjustedCheckIn && !data.adjustedCheckOut) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["adjustedCheckIn"],
        message: "Vui lòng cung cấp ít nhất giờ vào hoặc giờ ra cần điều chỉnh",
      });
    }
    if (data.adjustedCheckIn && data.adjustedCheckOut) {
      const checkInMs = Date.parse(data.adjustedCheckIn);
      const checkOutMs = Date.parse(data.adjustedCheckOut);
      if (checkOutMs <= checkInMs) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["adjustedCheckOut"],
          message: "Giờ ra điều chỉnh phải sau giờ vào điều chỉnh",
        });
      } else if (checkOutMs - checkInMs > MAX_SHIFT_WINDOW_MS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["adjustedCheckOut"],
          message: "Thời lượng ca làm việc điều chỉnh không được vượt quá 24 giờ",
        });
      }
    }
  });

export type CreateAttendanceAdjustmentInput = z.infer<typeof CreateAttendanceAdjustmentSchema>;

export const ImportAttendanceItemSchema = z
  .object({
    employeeCode: z.string().trim().min(1, "Mã CBGV không được để trống").max(50, "Mã CBGV tối đa 50 ký tự"),
    workDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày công không đúng định dạng YYYY-MM-DD")
      .refine(isValidCalendarDate, "Ngày công không tồn tại hoặc nằm ngoài phạm vi (2020-2100)"),
    checkInTime: IsoDateTimeOptionalSchema,
    checkOutTime: IsoDateTimeOptionalSchema,
    deviceSource: z.string().trim().max(100).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.checkInTime && data.checkOutTime) {
      const checkInMs = Date.parse(data.checkInTime);
      const checkOutMs = Date.parse(data.checkOutTime);
      if (checkOutMs <= checkInMs) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["checkOutTime"],
          message: "Giờ ra phải sau giờ vào",
        });
      } else if (checkOutMs - checkInMs > MAX_SHIFT_WINDOW_MS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["checkOutTime"],
          message: "Thời lượng ca làm việc không được vượt quá 24 giờ",
        });
      }
    }
  });

export type ImportAttendanceItem = z.infer<typeof ImportAttendanceItemSchema>;

export const ImportAttendanceBatchSchema = z.object({
  batchId: z.string().trim().max(100).optional(),
  month: z.coerce.number().int().min(1).max(12),
  year: z.coerce.number().int().min(2020).max(2100),
  records: z
    .array(ImportAttendanceItemSchema)
    .min(1, "Danh sách điểm danh import tối thiểu 1 bản ghi")
    .max(5000, "Tối đa 5.000 bản ghi trong một lần import"),
});

export type ImportAttendanceBatchInput = z.infer<typeof ImportAttendanceBatchSchema>;

export const LockPeriodSchema = z.object({
  month: z.coerce.number().int().min(1).max(12),
  year: z.coerce.number().int().min(2020).max(2100),
  isLocked: z.boolean().default(true),
  note: z.string().trim().max(255).optional(),
});

export type LockPeriodInput = z.infer<typeof LockPeriodSchema>;

export const AttendanceQuerySchema = z.object({
  month: z.coerce.number().int().min(1).max(12).optional(),
  year: z.coerce.number().int().min(2020).max(2100).optional(),
  employeeId: z.string().uuid().optional(),
  unitId: z.string().uuid().optional(),
});

export type AttendanceQuery = z.infer<typeof AttendanceQuerySchema>;

// =============================================================================
// PERSONAL IP + GEOLOCATION PUNCH & SITE POLICY CONTRACTS
// =============================================================================

const IsoDateTimeStrictSchema = z
  .string()
  .datetime({
    offset: true,
    message: "Thời gian không đúng định dạng ISO 8601 có múi giờ hợp lệ",
  });

const SiteCodeSchema = z
  .string()
  .trim()
  .min(2, "Mã cơ sở tối thiểu 2 ký tự")
  .max(50, "Mã cơ sở tối đa 50 ký tự")
  .regex(/^[A-Z0-9_-]+$/, "Mã cơ sở chỉ gồm chữ in hoa (A-Z), số (0-9), '_' hoặc '-'");

const CidrListSchema = z
  .array(
    z
      .string()
      .trim()
      .min(3, "Địa chỉ IP/CIDR không hợp lệ")
      .max(64, "Địa chỉ IP/CIDR quá dài")
  )
  .min(1, "Cần cấu hình ít nhất 1 dải IP/CIDR cho cơ sở")
  .max(100, "Tối đa 100 dải IP/CIDR cho mỗi cơ sở");

// --- GET /attendance/punch-status ---
export const AttendancePunchAvailabilitySchema = z.object({
  canCheckIn: z.boolean(),
  canCheckOut: z.boolean(),
  nextAction: AttendancePunchActionEnum.nullable(),
});

export type AttendancePunchAvailability = z.infer<typeof AttendancePunchAvailabilitySchema>;

export const AttendancePunchStatusDtoSchema = z.object({
  serverTime: z.string(),
  timezone: z.string().default("Asia/Ho_Chi_Minh"),
  workDate: z.string(),
  employee: z
    .object({
      id: z.string().uuid(),
      employeeCode: z.string(),
      fullName: z.string(),
    })
    .nullable()
    .optional(),
  recordId: z.string().uuid().nullable(),
  checkInTime: z.string().nullable(),
  checkOutTime: z.string().nullable(),
  status: AttendanceStatusEnum.nullable(),
  source: z.string().nullable().optional(),
  checkInSiteName: z.string().nullable().optional(),
  checkOutSiteName: z.string().nullable().optional(),
  periodLocked: z.boolean(),
  punchEnabled: z.boolean().optional(),
  availability: AttendancePunchAvailabilitySchema,
  reasonCode: AttendancePunchStatusReasonEnum.nullable(),
  reasonMessage: z.string().nullable().optional(),
});

export type AttendancePunchStatusDto = z.infer<typeof AttendancePunchStatusDtoSchema>;

// --- POST /attendance/punch (strict: rejects employeeId, occurredAt, timestamp, clientIp, etc.) ---
export const AttendancePunchLocationSchema = z
  .object({
    latitude: z
      .number({
        required_error: "Thiếu vĩ độ (latitude)",
        invalid_type_error: "Vĩ độ phải là số hợp lệ",
      })
      .finite("Vĩ độ phải là số hữu hạn")
      .min(-90, "Vĩ độ phải nằm trong khoảng [-90, 90]")
      .max(90, "Vĩ độ phải nằm trong khoảng [-90, 90]"),
    longitude: z
      .number({
        required_error: "Thiếu kinh độ (longitude)",
        invalid_type_error: "Kinh độ phải là số hợp lệ",
      })
      .finite("Kinh độ phải là số hữu hạn")
      .min(-180, "Kinh độ phải nằm trong khoảng [-180, 180]")
      .max(180, "Kinh độ phải nằm trong khoảng [-180, 180]"),
    accuracyMeters: z
      .number({
        required_error: "Thiếu độ chính xác vị trí (accuracyMeters)",
        invalid_type_error: "Độ chính xác vị trí phải là số hợp lệ",
      })
      .finite("Độ chính xác vị trí phải là số hữu hạn")
      .positive("Độ chính xác vị trí phải lớn hơn 0"),
    sampledAt: IsoDateTimeStrictSchema,
  })
  .strict();

export type AttendancePunchLocation = z.infer<typeof AttendancePunchLocationSchema>;

export const AttendancePunchRequestSchema = z
  .object({
    action: AttendancePunchActionEnum,
    idempotencyKey: z
      .string()
      .uuid("Khóa chống trùng (idempotencyKey) phải có định dạng UUID hợp lệ"),
    location: AttendancePunchLocationSchema,
    photoDataUrl: z
      .string()
      .regex(
        /^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/,
        "Ảnh khuôn mặt chấm công phải là định dạng JPEG hoặc WebP hợp lệ"
      )
      .max(1_450_000, "Ảnh khuôn mặt chấm công vượt quá dung lượng tối đa (1 MB)")
      .optional(),
  })
  .strict();

export type AttendancePunchRequestInput = z.infer<typeof AttendancePunchRequestSchema>;

export const AttendancePunchResponseDtoSchema = z.object({
  receiptId: z.string().uuid(),
  eventId: z.string().uuid().nullable().optional(),
  recordId: z.string().uuid(),
  action: AttendancePunchActionEnum,
  occurredAt: z.string(),
  workDate: z.string(),
  siteId: z.string().uuid().nullable(),
  siteName: z.string().nullable(),
  policyVersion: z.number().int().nullable().optional(),
  checkInTime: z.string().nullable(),
  checkOutTime: z.string().nullable(),
  status: AttendanceStatusEnum,
  outcome: AttendancePunchOutcomeEnum,
  source: z.string().optional(),
  replayed: z.boolean().optional(),
});

export type AttendancePunchResponseDto = z.infer<typeof AttendancePunchResponseDtoSchema>;

// --- GET/POST /attendance/sites & PUT /attendance/sites/:siteId/policy ---
export const AttendancePolicyVersionDtoSchema = z.object({
  id: z.string().uuid(),
  siteId: z.string().uuid(),
  version: z.number().int().positive(),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  radiusMeters: z.number().int().positive(),
  allowedCidrs: z.array(z.string()),
  maxAccuracyMeters: z.number().int().positive(),
  maxLocationAgeSeconds: z.number().int().positive(),
  maxClockSkewSeconds: z.number().int().nonnegative(),
  effectiveAt: z.string(),
  createdById: z.string().uuid().nullable(),
  createdByName: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  createdAt: z.string(),
});

export type AttendancePolicyVersionDto = z.infer<typeof AttendancePolicyVersionDtoSchema>;

export const AttendanceSiteDtoSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  name: z.string(),
  isActive: z.boolean(),
  activePolicyVersionId: z.string().uuid().nullable(),
  activePolicy: AttendancePolicyVersionDtoSchema.nullable(),
  policyHistory: z.array(AttendancePolicyVersionDtoSchema).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type AttendanceSiteDto = z.infer<typeof AttendanceSiteDtoSchema>;

export const AttendanceSitesResponseDtoSchema = z.object({
  sites: z.array(AttendanceSiteDtoSchema),
  punchEnabled: z.boolean().optional(),
});

export type AttendanceSitesResponseDto = z.infer<typeof AttendanceSitesResponseDtoSchema>;

export const AttendanceSiteIdParamSchema = z.object({
  siteId: z.string().uuid("Mã cơ sở (siteId) không đúng định dạng UUID"),
});

export type AttendanceSiteIdParam = z.infer<typeof AttendanceSiteIdParamSchema>;

export const CreateAttendanceSiteSchema = z
  .object({
    code: SiteCodeSchema,
    name: z
      .string()
      .trim()
      .min(2, "Tên cơ sở tối thiểu 2 ký tự")
      .max(255, "Tên cơ sở tối đa 255 ký tự"),
    isActive: z.boolean().default(true),
    latitude: z
      .number()
      .finite("Vĩ độ phải là số hữu hạn")
      .min(-90, "Vĩ độ phải nằm trong khoảng [-90, 90]")
      .max(90, "Vĩ độ phải nằm trong khoảng [-90, 90]"),
    longitude: z
      .number()
      .finite("Kinh độ phải là số hữu hạn")
      .min(-180, "Kinh độ phải nằm trong khoảng [-180, 180]")
      .max(180, "Kinh độ phải nằm trong khoảng [-180, 180]"),
    radiusMeters: z
      .number()
      .int("Bán kính phải là số nguyên (mét)")
      .min(10, "Bán kính tối thiểu 10 mét")
      .max(50000, "Bán kính tối đa 50.000 mét"),
    allowedCidrs: CidrListSchema,
    maxAccuracyMeters: z
      .number()
      .int("Ngưỡng độ chính xác phải là số nguyên (mét)")
      .min(5, "Ngưỡng độ chính xác tối thiểu 5 mét")
      .max(500, "Ngưỡng độ chính xác tối đa 500 mét")
      .default(50),
    maxLocationAgeSeconds: z
      .number()
      .int("Tuổi mẫu vị trí tối đa phải là số nguyên (giây)")
      .min(5, "Tuổi mẫu vị trí tối thiểu 5 giây")
      .max(300, "Tuổi mẫu vị trí tối đa 300 giây")
      .default(30),
    maxClockSkewSeconds: z
      .number()
      .int("Ngưỡng lệch đồng hồ phải là số nguyên (giây)")
      .min(0, "Ngưỡng lệch đồng hồ không được âm")
      .max(300, "Ngưỡng lệch đồng hồ tối đa 300 giây")
      .default(60),
    effectiveAt: IsoDateTimeStrictSchema.optional(),
    note: z.string().trim().max(500, "Ghi chú tối đa 500 ký tự").optional(),
  })
  .strict();

export type CreateAttendanceSiteInput = z.infer<typeof CreateAttendanceSiteSchema>;

export const UpdateAttendanceSitePolicySchema = z
  .object({
    expectedVersion: z
      .number()
      .int("expectedVersion phải là số nguyên dương")
      .positive("expectedVersion phải lớn hơn 0"),
    name: z
      .string()
      .trim()
      .min(2, "Tên cơ sở tối thiểu 2 ký tự")
      .max(255, "Tên cơ sở tối đa 255 ký tự")
      .optional(),
    isActive: z.boolean().optional(),
    latitude: z
      .number()
      .finite("Vĩ độ phải là số hữu hạn")
      .min(-90, "Vĩ độ phải nằm trong khoảng [-90, 90]")
      .max(90, "Vĩ độ phải nằm trong khoảng [-90, 90]"),
    longitude: z
      .number()
      .finite("Kinh độ phải là số hữu hạn")
      .min(-180, "Kinh độ phải nằm trong khoảng [-180, 180]")
      .max(180, "Kinh độ phải nằm trong khoảng [-180, 180]"),
    radiusMeters: z
      .number()
      .int("Bán kính phải là số nguyên (mét)")
      .min(10, "Bán kính tối thiểu 10 mét")
      .max(50000, "Bán kính tối đa 50.000 mét"),
    allowedCidrs: CidrListSchema,
    maxAccuracyMeters: z
      .number()
      .int("Ngưỡng độ chính xác phải là số nguyên (mét)")
      .min(5, "Ngưỡng độ chính xác tối thiểu 5 mét")
      .max(500, "Ngưỡng độ chính xác tối đa 500 mét")
      .default(50),
    maxLocationAgeSeconds: z
      .number()
      .int("Tuổi mẫu vị trí tối đa phải là số nguyên (giây)")
      .min(5, "Tuổi mẫu vị trí tối thiểu 5 giây")
      .max(300, "Tuổi mẫu vị trí tối đa 300 giây")
      .default(30),
    maxClockSkewSeconds: z
      .number()
      .int("Ngưỡng lệch đồng hồ phải là số nguyên (giây)")
      .min(0, "Ngưỡng lệch đồng hồ không được âm")
      .max(300, "Ngưỡng lệch đồng hồ tối đa 300 giây")
      .default(60),
    effectiveAt: IsoDateTimeStrictSchema.optional(),
    note: z.string().trim().max(500, "Ghi chú tối đa 500 ký tự").optional(),
  })
  .strict();

export type UpdateAttendanceSitePolicyInput = z.infer<typeof UpdateAttendanceSitePolicySchema>;

// --- GET /attendance/records/:recordId/evidence & GET /attendance/events/:eventId/photo ---
export const AttendanceRecordIdParamSchema = z.object({
  recordId: z.string().uuid("Mã bản ghi chấm công (recordId) không đúng định dạng UUID"),
});

export type AttendanceRecordIdParam = z.infer<typeof AttendanceRecordIdParamSchema>;

export const AttendancePunchEventIdParamSchema = z.object({
  eventId: z.string().uuid("Mã sự kiện chấm công (eventId) không đúng định dạng UUID"),
});

export type AttendancePunchEventIdParam = z.infer<typeof AttendancePunchEventIdParamSchema>;

export const AttendancePunchEvidenceDetailDtoSchema = z.object({
  normalizedClientIp: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  accuracyMeters: z.number(),
  sampledAtClient: z.string(),
  distanceMeters: z.number(),
  capturedAt: z.string(),
  hasPhoto: z.boolean().optional(),
  photoUrl: z.string().nullable().optional(),
});

export type AttendancePunchEvidenceDetailDto = z.infer<typeof AttendancePunchEvidenceDetailDtoSchema>;

export const AttendancePunchEventEvidenceDtoSchema = z.object({
  eventId: z.string().uuid(),
  action: AttendancePunchActionEnum,
  occurredAt: z.string(),
  siteId: z.string().uuid(),
  siteCode: z.string(),
  siteName: z.string(),
  policyVersionId: z.string().uuid(),
  policyVersion: z.number().int().positive(),
  evidencePurged: z.boolean(),
  evidence: AttendancePunchEvidenceDetailDtoSchema.nullable(),
});

export type AttendancePunchEventEvidenceDto = z.infer<typeof AttendancePunchEventEvidenceDtoSchema>;

export const AttendanceRecordEvidenceDtoSchema = z.object({
  recordId: z.string().uuid(),
  employeeId: z.string().uuid(),
  employeeCode: z.string().optional(),
  fullName: z.string().optional(),
  workDate: z.string(),
  status: AttendanceStatusEnum,
  checkInTime: z.string().nullable(),
  checkOutTime: z.string().nullable(),
  deviceSource: z.string().nullable(),
  isLegacySource: z.boolean(),
  events: z.array(AttendancePunchEventEvidenceDtoSchema),
});

export type AttendanceRecordEvidenceDto = z.infer<typeof AttendanceRecordEvidenceDtoSchema>;

// --- GET /attendance/sites/current-ip ---
export const AttendanceCurrentNetworkDtoSchema = z.object({
  ip: z.string(),
  family: z.enum(["ipv4", "ipv6"]),
  cidr: z.string(),
  suggestedSubnetCidr: z.string(),
  source: z.enum(["socket", "x-forwarded-for"]),
  isPrivateOrLoopback: z.boolean(),
});

export type AttendanceCurrentNetworkDto = z.infer<typeof AttendanceCurrentNetworkDtoSchema>;
