import { z } from "zod";

// =============================================================================
// REWARDS & OVERTIME ENUMS
// =============================================================================

export const RewardCategoryEnum = z.enum([
  "ACHIEVEMENT",
  "SALES_TARGET",
  "INNOVATION",
  "SPOT_BONUS",
  "ANNUAL_EXCELLENCE",
]);
export type RewardCategory = z.infer<typeof RewardCategoryEnum>;

export const RewardStatusEnum = z.enum([
  "PENDING",
  "APPROVED",
  "REJECTED",
  "PAID",
]);
export type RewardStatus = z.infer<typeof RewardStatusEnum>;

export const OvertimeDayTypeEnum = z.enum(["WEEKDAY", "WEEKEND", "HOLIDAY"]);
export type OvertimeDayType = z.infer<typeof OvertimeDayTypeEnum>;

export const OvertimeStatusEnum = z.enum([
  "PENDING",
  "APPROVED",
  "REJECTED",
  "PAID",
]);
export type OvertimeStatus = z.infer<typeof OvertimeStatusEnum>;

// =============================================================================
// REWARD RECORD SCHEMAS
// =============================================================================

export const RewardRecordDtoSchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeCode: z.string(),
  employeeName: z.string(),
  departmentName: z.string(),
  positionName: z.string().optional(),
  title: z.string(),
  category: RewardCategoryEnum,
  amount: z.number().nonnegative(),
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2000).max(2100),
  awardDate: z.string(),
  achievementMetric: z.string().nullable().optional(),
  reason: z.string(),
  decisionNumber: z.string().nullable().optional(),
  status: RewardStatusEnum,
  createdByName: z.string().nullable().optional(),
  approvedByName: z.string().nullable().optional(),
  approvedAt: z.string().nullable().optional(),
  rejectionReason: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type RewardRecordDto = z.infer<typeof RewardRecordDtoSchema>;

export const CreateRewardInputSchema = z.object({
  employeeId: z.string().min(1, "Vui lòng chọn nhân sự nhận thưởng"),
  title: z.string().trim().min(3, "Tiêu đề phần thưởng tối thiểu 3 ký tự").max(255),
  category: RewardCategoryEnum.default("ACHIEVEMENT"),
  amount: z.coerce.number().positive("Số tiền thưởng phải lớn hơn 0").max(500_000_000),
  month: z.coerce.number().int().min(1).max(12).optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  awardDate: z.string().optional(),
  achievementMetric: z.string().trim().max(255).optional().nullable(),
  reason: z.string().trim().min(5, "Vui lòng nhập lý do khen thưởng tối thiểu 5 ký tự").max(2000),
  decisionNumber: z.string().trim().max(100).optional().nullable(),
  autoApprove: z.boolean().optional().default(false),
});
export type CreateRewardInput = z.infer<typeof CreateRewardInputSchema>;

export const ReviewRewardInputSchema = z.object({
  note: z.string().trim().max(1000).optional(),
  reason: z.string().trim().max(1000).optional(),
  decisionNumber: z.string().trim().max(100).optional(),
});
export type ReviewRewardInput = z.infer<typeof ReviewRewardInputSchema>;

export const RewardFilterQuerySchema = z.object({
  month: z.coerce.number().int().min(1).max(12).optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  category: RewardCategoryEnum.optional(),
  status: RewardStatusEnum.optional(),
  employeeId: z.string().optional(),
  search: z.string().optional(),
  scope: z.enum(["all", "own", "recognition"]).optional(),
});
export type RewardFilterQuery = z.infer<typeof RewardFilterQuerySchema>;

// =============================================================================
// OVERTIME REQUEST SCHEMAS
// =============================================================================

export const OvertimeRequestDtoSchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeCode: z.string(),
  employeeName: z.string(),
  departmentName: z.string(),
  positionName: z.string().optional(),
  workDate: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  hours: z.number().positive(),
  dayType: OvertimeDayTypeEnum,
  multiplier: z.number().positive(),
  hourlyRate: z.number().nonnegative(),
  totalAmount: z.number().nonnegative(),
  taxExemptAmount: z.number().nonnegative(),
  taxableAmount: z.number().nonnegative(),
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2000).max(2100),
  reason: z.string(),
  status: OvertimeStatusEnum,
  approvedByName: z.string().nullable().optional(),
  approvedAt: z.string().nullable().optional(),
  rejectionReason: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OvertimeRequestDto = z.infer<typeof OvertimeRequestDtoSchema>;

export const EstimateOvertimeInputSchema = z.object({
  employeeId: z.string().optional(),
  hours: z.coerce.number().min(0.5, "Tối thiểu 0.5 giờ tăng ca").max(12, "Tối đa 12 giờ tăng ca mỗi phiếu"),
  dayType: OvertimeDayTypeEnum.default("WEEKDAY"),
  customHourlyRate: z.coerce.number().positive().max(2_000_000).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
});
export type EstimateOvertimeInput = z.infer<typeof EstimateOvertimeInputSchema>;

export const OvertimeEstimateDtoSchema = z.object({
  employeeId: z.string(),
  salaryCoefficient: z.number(),
  hourlyRate: z.number(),
  dayType: OvertimeDayTypeEnum,
  multiplier: z.number(),
  hours: z.number(),
  totalAmount: z.number(),
  taxExemptAmount: z.number(),
  taxableAmount: z.number(),
  monthlyUsedHours: z.number(),
  monthlyLimitHours: z.number(),
  remainingHours: z.number(),
});
export type OvertimeEstimateDto = z.infer<typeof OvertimeEstimateDtoSchema>;

export const CreateOvertimeInputSchema = z.object({
  employeeId: z.string().optional(),
  workDate: z.string().min(8, "Vui lòng chọn ngày tăng ca"),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "Giờ bắt đầu phải theo định dạng HH:mm"),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, "Giờ kết thúc phải theo định dạng HH:mm"),
  hours: z.coerce.number().min(0.5, "Số giờ tăng ca tối thiểu là 0.5 giờ").max(12, "Số giờ tăng ca tối đa là 12 giờ/phiếu"),
  dayType: OvertimeDayTypeEnum.default("WEEKDAY"),
  customHourlyRate: z.coerce.number().positive().max(2_000_000).optional(),
  reason: z.string().trim().min(5, "Vui lòng mô tả công việc tăng ca tối thiểu 5 ký tự").max(2000),
});
export type CreateOvertimeInput = z.infer<typeof CreateOvertimeInputSchema>;

export const ReviewOvertimeInputSchema = z.object({
  note: z.string().trim().max(1000).optional(),
  reason: z.string().trim().max(1000).optional(),
});
export type ReviewOvertimeInput = z.infer<typeof ReviewOvertimeInputSchema>;

export const OvertimeFilterQuerySchema = z.object({
  month: z.coerce.number().int().min(1).max(12).optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  dayType: OvertimeDayTypeEnum.optional(),
  status: OvertimeStatusEnum.optional(),
  employeeId: z.string().optional(),
  search: z.string().optional(),
  scope: z.enum(["all", "own"]).optional(),
});
export type OvertimeFilterQuery = z.infer<typeof OvertimeFilterQuerySchema>;

// =============================================================================
// SUMMARY & RECOGNITION WALL SCHEMA
// =============================================================================

export const RewardsOvertimeSummaryDtoSchema = z.object({
  month: z.number().int().min(1).max(12),
  year: z.number().int(),
  totalApprovedRewardsAmount: z.number().nonnegative(),
  totalApprovedRewardsCount: z.number().int().nonnegative(),
  pendingRewardsCount: z.number().int().nonnegative(),
  totalApprovedOvertimeAmount: z.number().nonnegative(),
  totalApprovedOvertimeHours: z.number().nonnegative(),
  totalOvertimeTaxExemptAmount: z.number().nonnegative(),
  pendingOvertimeCount: z.number().int().nonnegative(),
  myMonthlyOvertimeHours: z.number().nonnegative(),
  monthlyOvertimeLimitHours: z.number().positive(),
  myApprovedRewardsAmount: z.number().nonnegative(),
  myApprovedOvertimeAmount: z.number().nonnegative(),
  recognitionWall: z.array(RewardRecordDtoSchema),
  departmentBreakdown: z.array(
    z.object({
      departmentName: z.string(),
      rewardAmount: z.number().nonnegative(),
      overtimeAmount: z.number().nonnegative(),
      overtimeHours: z.number().nonnegative(),
      recipientCount: z.number().int().nonnegative(),
    })
  ),
});
export type RewardsOvertimeSummaryDto = z.infer<typeof RewardsOvertimeSummaryDtoSchema>;
