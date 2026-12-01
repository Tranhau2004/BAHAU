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
  periodId: z.string().uuid().nullable().optional(),
  workDate: z.string(),
  checkInTime: z.string().nullable().optional(),
  checkOutTime: z.string().nullable().optional(),
  rawWorkingHours: z.number(),
  status: AttendanceStatusEnum,
  deviceSource: z.string().nullable().optional(),
  importBatchId: z.string().nullable().optional(),
  adjustmentRequestId: z.string().uuid().nullable().optional(),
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
