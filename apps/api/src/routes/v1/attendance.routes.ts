import { Router } from "express";
import {
  getMyAttendance,
  getUnitAttendance,
  createAdjustmentRequest,
  importAttendanceData,
  lockPeriod,
  getPunchStatus,
  punchAttendance,
  listAttendanceSites,
  getAttendanceCurrentIp,
  createAttendanceSite,
  updateAttendanceSitePolicy,
  getAttendanceRecordEvidence,
  getAttendanceEventPhoto,
  retireLegacyAttendanceEndpoint,
} from "../../controllers/attendance.controller.js";
import {
  validateBody,
  validateQuery,
  validateParams,
} from "../../middlewares/validate.middleware.js";
import { requireAuth, requirePermission } from "../../middlewares/auth.middleware.js";
import { attendancePunchRateLimiter } from "../../middlewares/rate-limit.middleware.js";
import { asyncHandler } from "../../middlewares/async.middleware.js";
import {
  AttendanceQuerySchema,
  CreateAttendanceAdjustmentSchema,
  ImportAttendanceBatchSchema,
  LockPeriodSchema,
  AttendancePunchRequestSchema,
  CreateAttendanceSiteSchema,
  UpdateAttendanceSitePolicySchema,
  AttendanceSiteIdParamSchema,
  AttendanceRecordIdParamSchema,
  AttendancePunchEventIdParamSchema,
} from "@bahau/contracts";

const router = Router();

// Lấy trạng thái chấm công cá nhân hôm nay (chỉ đọc, không tạo period/record)
router.get(
  "/attendance/punch-status",
  requireAuth,
  requirePermission("attendance:view_own", "attendance:punch_own"),
  asyncHandler(getPunchStatus)
);

// Chấm công cá nhân bằng IP công cộng trường + vị trí GPS
router.post(
  "/attendance/punch",
  requireAuth,
  requirePermission("attendance:punch_own"),
  attendancePunchRateLimiter,
  validateBody(AttendancePunchRequestSchema),
  asyncHandler(punchAttendance)
);

// Quản trị danh mục cơ sở & phiên bản chính sách IP/GPS (HR/Admin)
router.get(
  "/attendance/sites",
  requireAuth,
  requirePermission("attendance:manage_policy"),
  asyncHandler(listAttendanceSites)
);

router.get(
  "/attendance/sites/current-ip",
  requireAuth,
  requirePermission("attendance:manage_policy"),
  asyncHandler(getAttendanceCurrentIp)
);

router.post(
  "/attendance/sites",
  requireAuth,
  requirePermission("attendance:manage_policy"),
  validateBody(CreateAttendanceSiteSchema),
  asyncHandler(createAttendanceSite)
);

router.put(
  "/attendance/sites/:siteId/policy",
  requireAuth,
  requirePermission("attendance:manage_policy"),
  validateParams(AttendanceSiteIdParamSchema),
  validateBody(UpdateAttendanceSitePolicySchema),
  asyncHandler(updateAttendanceSitePolicy)
);

// Xem bằng chứng IP/GPS chi tiết của một bản ghi chấm công (kiểm tra phạm vi đơn vị/ALL + ghi AuditEvent)
router.get(
  "/attendance/records/:recordId/evidence",
  requireAuth,
  requirePermission("attendance:view_evidence"),
  validateParams(AttendanceRecordIdParamSchema),
  asyncHandler(getAttendanceRecordEvidence)
);

// Xem ảnh khuôn mặt chấm công của một sự kiện (kiểm tra phạm vi RBAC)
router.get(
  "/attendance/events/:eventId/photo",
  requireAuth,
  requirePermission("attendance:view_evidence"),
  validateParams(AttendancePunchEventIdParamSchema),
  asyncHandler(getAttendanceEventPhoto)
);

// Lấy dữ liệu chấm công cá nhân theo tháng (Lớp 1, 2, 3)
router.get(
  "/attendance/me",
  requireAuth,
  requirePermission("attendance:view_own"),
  validateQuery(AttendanceQuerySchema),
  asyncHandler(getMyAttendance)
);

router.get(
  "/attendance/my",
  requireAuth,
  requirePermission("attendance:view_own"),
  validateQuery(AttendanceQuerySchema),
  asyncHandler(getMyAttendance)
);

// Lấy bảng công tổng hợp cấp đơn vị + bản ghi ngày để đối soát nguồn/cơ sở (Dành cho Quản lý & Phòng TCHC)
router.get(
  "/attendance/unit",
  requireAuth,
  requirePermission("attendance:view_unit"),
  validateQuery(AttendanceQuerySchema),
  asyncHandler(getUnitAttendance)
);

// Gửi đơn giải trình / điều chỉnh giờ công (Lớp 2)
router.post(
  "/attendance/adjustments",
  requireAuth,
  requirePermission("attendance:adjust_request"),
  validateBody(CreateAttendanceAdjustmentSchema),
  asyncHandler(createAdjustmentRequest)
);

// Nạp dữ liệu quẹt thẻ thô từ máy điểm danh vân tay/khuôn mặt (Lớp 1 - thao tác đặc quyền có audit)
router.post(
  "/attendance/import",
  requireAuth,
  requirePermission("attendance:import_raw"),
  validateBody(ImportAttendanceBatchSchema),
  asyncHandler(importAttendanceData)
);

// Chốt & Khóa kỳ công tháng sang trạng thái bất biến (Lớp 3 - thao tác đặc quyền có audit)
router.post(
  "/attendance/lock-period",
  requireAuth,
  requirePermission("attendance:lock_period"),
  validateBody(LockPeriodSchema),
  asyncHandler(lockPeriod)
);

// =============================================================================
// RETIRED LEGACY ENDPOINTS — luôn trả 410 ENDPOINT_RETIRED bất kể auth/API key/NODE_ENV/feature flag
// =============================================================================
router.all("/attendance/face-checkin", retireLegacyAttendanceEndpoint);
router.all("/attendance/face-checkout", retireLegacyAttendanceEndpoint);
router.all("/attendance/kiosk-status", retireLegacyAttendanceEndpoint);
router.all("/attendance/kiosk-punch", retireLegacyAttendanceEndpoint);
router.all("/attendance/kiosk-enroll", retireLegacyAttendanceEndpoint);
router.all("/attendance/kiosk-reset", retireLegacyAttendanceEndpoint);
router.all("/attendance/kiosk-descriptors", retireLegacyAttendanceEndpoint);

export default router;
