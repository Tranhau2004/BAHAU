import { z } from "zod";

// =============================================================================
// ENUMS
// =============================================================================
export const LeaveTypeEnum = z.enum([
  "ANNUAL",       // Nghỉ phép năm
  "SICK",         // Nghỉ ốm đau / điều trị
  "MATERNITY",    // Nghỉ chế độ thai sản
  "UNPAID",       // Nghỉ việc riêng không hưởng lương
  "BEREAVEMENT",  // Nghỉ chế độ tang lễ
  "WEDDING",      // Nghỉ kết hôn
  "ACADEMIC",     // Nghỉ nghiên cứu học thuật / thi cử
]);

export type LeaveType = z.infer<typeof LeaveTypeEnum>;

export const WorkflowStatusEnum = z.enum([
  "PENDING",
  "APPROVED",
  "REJECTED",
  "RETURNED",
  "CANCELLED",
]);

export type WorkflowStatus = z.infer<typeof WorkflowStatusEnum>;

export const WorkflowStepStatusEnum = z.enum([
  "WAITING",
  "APPROVED",
  "REJECTED",
  "SKIPPED",
]);

export type WorkflowStepStatus = z.infer<typeof WorkflowStepStatusEnum>;

export const LeaveLedgerActionEnum = z.enum([
  "GRANT_ANNUAL",
  "CARRY_FORWARD",
  "HOLD",
  "USE",
  "RESTORE",
  "REVERSAL",
  "EXPIRE",
]);

export type LeaveLedgerAction = z.infer<typeof LeaveLedgerActionEnum>;

// =============================================================================
// WORKFLOW STEPS & INSTANCES SCHEMAS
// =============================================================================

export const WorkflowStepDetailDtoSchema = z.object({
  id: z.string().uuid(),
  instanceId: z.string().uuid(),
  stepIndex: z.number().int(),
  stepName: z.string(),
  approverRoleCode: z.string().nullable().optional(),
  approverEmployeeId: z.string().uuid().nullable().optional(),
  approverEmployeeName: z.string().nullable().optional(),
  status: WorkflowStepStatusEnum,
  comment: z.string().nullable().optional(),
  actionAt: z.string().nullable().optional(),
  createdAt: z.string(),
});

export type WorkflowStepDetailDto = z.infer<typeof WorkflowStepDetailDtoSchema>;

export const WorkflowInstanceDetailDtoSchema = z.object({
  id: z.string().uuid(),
  module: z.string(),
  recordId: z.string().uuid(),
  requesterEmployeeId: z.string().uuid(),
  requesterName: z.string().optional(),
  requesterCode: z.string().optional(),
  currentStepIndex: z.number().int(),
  status: WorkflowStatusEnum,
  steps: z.array(WorkflowStepDetailDtoSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type WorkflowInstanceDetailDto = z.infer<typeof WorkflowInstanceDetailDtoSchema>;

// =============================================================================
// LEAVE SCHEMAS
// =============================================================================

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const CalendarDateSchema = z
  .string()
  .regex(DATE_REGEX, "Ngày không đúng định dạng YYYY-MM-DD")
  .refine(isValidCalendarDate, "Ngày lịch không tồn tại");

const HalfDayCountSchema = z.coerce
  .number()
  .finite("Số ngày không hợp lệ")
  .min(0.5, "Số ngày phải từ 0.5 ngày trở lên")
  .max(365, "Số ngày không vượt quá 365 ngày")
  .refine(
    (v) => Number.isFinite(v) && Math.abs(v * 2 - Math.round(v * 2)) < 1e-9,
    "Số ngày phải là bội số của 0.5 ngày"
  );

export const CreateLeaveRequestSchema = z
  .object({
    leaveType: LeaveTypeEnum,
    startDate: CalendarDateSchema,
    endDate: CalendarDateSchema,
    totalDays: HalfDayCountSchema,
    reason: z.string().trim().min(5, "Lý do nghỉ phép tối thiểu 5 ký tự").max(2000, "Lý do tối đa 2000 ký tự"),
    substituteEmployeeId: z.string().uuid("Người thay thế không hợp lệ").nullable().optional(),
  })
  .refine((data) => data.endDate >= data.startDate, {
    message: "Ngày kết thúc không được nhỏ hơn ngày bắt đầu",
    path: ["endDate"],
  })
  .refine((data) => data.totalDays !== 0.5 || data.startDate === data.endDate, {
    message: "Nghỉ nửa ngày (0.5 ngày) phải có ngày bắt đầu và ngày kết thúc trong cùng một ngày",
    path: ["endDate"],
  });

export type CreateLeaveRequestInput = z.infer<typeof CreateLeaveRequestSchema>;

export const LeaveDayCountQuerySchema = z.object({
  leaveType: LeaveTypeEnum,
  startDate: CalendarDateSchema,
  endDate: CalendarDateSchema,
}).refine(({ startDate, endDate }) => endDate >= startDate, {
  message: "Ngày kết thúc không được nhỏ hơn ngày bắt đầu",
  path: ["endDate"],
});

export type LeaveDayCountQuery = z.infer<typeof LeaveDayCountQuerySchema>;

export const LeaveRequestDtoSchema = z.object({
  id: z.string().uuid(),
  employeeId: z.string().uuid(),
  employeeName: z.string().optional(),
  employeeCode: z.string().optional(),
  leaveType: LeaveTypeEnum,
  startDate: z.string(),
  endDate: z.string(),
  totalDays: z.number(),
  reason: z.string(),
  substituteEmployeeId: z.string().uuid().nullable().optional(),
  substituteEmployeeName: z.string().nullable().optional(),
  evidenceFilename: z.string().nullable().optional(),
  workflowInstanceId: z.string().uuid().nullable().optional(),
  status: WorkflowStatusEnum,
  createdAt: z.string(),
});

export type LeaveRequestDto = z.infer<typeof LeaveRequestDtoSchema>;

export const LeaveRequestDetailDtoSchema = LeaveRequestDtoSchema.extend({
  workflow: WorkflowInstanceDetailDtoSchema.optional(),
});

export type LeaveRequestDetailDto = z.infer<typeof LeaveRequestDetailDtoSchema>;

export const LeaveBalanceDtoSchema = z.object({
  year: z.number().int(),
  totalGranted: z.number(),
  carriedForward: z.number(),
  used: z.number(),
  pendingHold: z.number(),
  remaining: z.number(),
});

export type LeaveBalanceDto = z.infer<typeof LeaveBalanceDtoSchema>;

export const LeaveLedgerEntryDtoSchema = z.object({
  id: z.string().uuid(),
  employeeId: z.string().uuid(),
  year: z.number().int(),
  action: LeaveLedgerActionEnum,
  amount: z.number(),
  balanceAfter: z.number(),
  referenceLeaveRequestId: z.string().uuid().nullable().optional(),
  note: z.string().nullable().optional(),
  createdAt: z.string(),
});

export type LeaveLedgerEntryDto = z.infer<typeof LeaveLedgerEntryDtoSchema>;

// =============================================================================
// BUSINESS TRIP SCHEMAS
// =============================================================================

export const CreateTripRequestSchema = z
  .object({
    purpose: z.string().trim().min(5, "Mục đích công tác tối thiểu 5 ký tự").max(2000, "Mục đích tối đa 2000 ký tự"),
    destination: z.string().trim().min(2, "Địa điểm công tác không được để trống").max(255, "Địa điểm tối đa 255 ký tự"),
    startDate: CalendarDateSchema,
    endDate: CalendarDateSchema,
    totalDays: HalfDayCountSchema,
    budgetEstimate: z.coerce.number().finite("Kinh phí dự kiến không hợp lệ").nonnegative().max(10_000_000_000).optional(),
    fundingSource: z.string().trim().max(100, "Nguồn kinh phí tối đa 100 ký tự").optional(),
  })
  .refine((data) => data.endDate >= data.startDate, {
    message: "Ngày kết thúc không được nhỏ hơn ngày bắt đầu",
    path: ["endDate"],
  })
  .refine((data) => data.totalDays !== 0.5 || data.startDate === data.endDate, {
    message: "Công tác nửa ngày (0.5 ngày) phải có ngày bắt đầu và ngày kết thúc trong cùng một ngày",
    path: ["endDate"],
  });

export type CreateTripRequestInput = z.infer<typeof CreateTripRequestSchema>;

export const BusinessTripDtoSchema = z.object({
  id: z.string().uuid(),
  employeeId: z.string().uuid(),
  employeeName: z.string().optional(),
  purpose: z.string(),
  destination: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  totalDays: z.number(),
  budgetEstimate: z.number().nullable().optional(),
  fundingSource: z.string().nullable().optional(),
  workflowInstanceId: z.string().uuid().nullable().optional(),
  status: WorkflowStatusEnum,
  createdAt: z.string(),
});

export type BusinessTripDto = z.infer<typeof BusinessTripDtoSchema>;

export const BusinessTripDetailDtoSchema = BusinessTripDtoSchema.extend({
  workflow: WorkflowInstanceDetailDtoSchema.optional(),
});

export type BusinessTripDetailDto = z.infer<typeof BusinessTripDetailDtoSchema>;

// =============================================================================
// WORKFLOW ACTIONS
// =============================================================================

export const WorkflowApprovalActionSchema = z.object({
  comment: z.string().optional(),
});

export type WorkflowApprovalActionInput = z.infer<typeof WorkflowApprovalActionSchema>;

export const WorkflowRejectionActionSchema = z.object({
  reason: z.string().min(3, "Vui lòng nhập lý do từ chối (tối thiểu 3 ký tự)"),
});

export type WorkflowRejectionActionInput = z.infer<typeof WorkflowRejectionActionSchema>;

export const WorkflowReturnActionSchema = z.object({
  reason: z.string().min(3, "Vui lòng nhập lý do yêu cầu bổ sung (tối thiểu 3 ký tự)"),
});

export type WorkflowReturnActionInput = z.infer<typeof WorkflowReturnActionSchema>;

export const PendingWorkflowTaskDtoSchema = z.object({
  stepId: z.string().uuid(),
  instanceId: z.string().uuid(),
  module: z.string(),
  recordId: z.string().uuid(),
  requesterName: z.string(),
  requesterCode: z.string(),
  stepName: z.string(),
  stepIndex: z.number(),
  summary: z.string(),
  createdAt: z.string(),
  // Enriched request metadata (optional, batch-fetched to avoid N+1)
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  totalDays: z.number().optional(),
  leaveType: z.string().optional(),
  reason: z.string().optional(),
  substituteName: z.string().nullable().optional(),
  destination: z.string().optional(),
  workDate: z.string().optional(),
  requestedCheckIn: z.string().nullable().optional(),
  requestedCheckOut: z.string().nullable().optional(),
  hasEvidence: z.boolean().optional(),
});

export type PendingWorkflowTaskDto = z.infer<typeof PendingWorkflowTaskDtoSchema>;
