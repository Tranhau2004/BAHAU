import { Router, type RequestHandler } from "express";
import { z } from "zod";
import {
  getMyCertificates,
  submitCertificate,
  getAllCertificates,
  getExpiringCertificates,
  getCourses,
  createCourse,
  registerCourse,
  updateCourseStatus,
  updateParticipantStatus,
} from "../../controllers/training.controller.js";
import { TrainingService } from "../../services/training.service.js";
import { validateBody, validateQuery } from "../../middlewares/validate.middleware.js";
import { requireAuth, requirePermission, requireRole } from "../../middlewares/auth.middleware.js";
import { asyncHandler } from "../../middlewares/async.middleware.js";
import { AppError } from "../../middlewares/error.middleware.js";
import {
  CreateCertificateSchema,
  VerifyCertificateSchema,
  CreateTrainingCourseSchema,
  RegisterTrainingCourseSchema,
  UpdateParticipantStatusSchema,
  TrainingCourseStatusEnum,
  CertificateFilterQuerySchema,
} from "@bahau/contracts";

const UpdateCourseStatusSchema = z.object({
  status: TrainingCourseStatusEnum,
});

const router = Router();

/** Cho phép quyền xem chứng chỉ toàn trường (TCHC/BGH) hoặc theo đơn vị (Trưởng đơn vị) */
const requireCertificateViewScope: RequestHandler = (req, _res, next) => {
  if (!req.user) {
    throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để thực hiện thao tác này.");
  }
  const perms = req.user.permissions || [];
  if (
    !perms.includes("training:view_all_certificates") &&
    !perms.includes("training:view_unit_certificates")
  ) {
    throw new AppError(403, "FORBIDDEN", "Bạn không có quyền tra cứu danh sách chứng chỉ.");
  }
  next();
};

// ============================================================================
// CHỨNG CHỈ (CERTIFICATES)
// ============================================================================

// Tra cứu chứng chỉ cá nhân của CBGV
router.get(
  "/training/certificates/my",
  requireAuth,
  requirePermission("training:view_own_certificates"),
  asyncHandler(getMyCertificates)
);

// Khai báo / nộp chứng chỉ mới
router.post(
  "/training/certificates",
  requireAuth,
  requirePermission("training:submit_certificate"),
  validateBody(CreateCertificateSchema),
  asyncHandler(submitCertificate)
);

// Tra cứu danh sách chứng chỉ sắp hết hạn trong 30/60/90 ngày
router.get(
  "/training/certificates/expiring",
  requireAuth,
  requireCertificateViewScope,
  requireRole(["ROLE_UNIT_HEAD", "ROLE_HR_OFFICER", "ROLE_RECTOR"]),
  asyncHandler(getExpiringCertificates)
);

// Tra cứu chứng chỉ toàn trường / theo đơn vị (Phòng TCHC & Quản lý)
router.get(
  "/training/certificates",
  requireAuth,
  requireCertificateViewScope,
  requireRole(["ROLE_UNIT_HEAD", "ROLE_HR_OFFICER", "ROLE_RECTOR"]),
  validateQuery(CertificateFilterQuerySchema),
  asyncHandler(getAllCertificates)
);

// Phòng TCHC / Hiệu trưởng thẩm định chứng chỉ (VERIFIED hoặc REJECTED).
// ROLE_SYSADMIN is not an approver. The controller still rejects non-HR, so this
// handler calls the service after requireRole allows HR or Rector.
router.put(
  "/training/certificates/:id/verify",
  requireAuth,
  requirePermission("training:verify_certificate"),
  requireRole(["ROLE_HR_OFFICER", "ROLE_RECTOR"]),
  validateBody(VerifyCertificateSchema),
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new AppError(401, "UNAUTHENTICATED", "Yêu cầu đăng nhập để thực hiện thẩm định");
    }
    const canVerify = req.user.roles.some(
      (role) => role === "ROLE_HR_OFFICER" || role === "ROLE_RECTOR"
    );
    if (!canVerify) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Chỉ cán bộ Phòng Tổ chức - Hành chính hoặc Hiệu trưởng được thẩm định chứng chỉ."
      );
    }
    const verifierEmployeeId = req.user.employeeId;
    if (!verifierEmployeeId) {
      throw new AppError(403, "FORBIDDEN", "Tài khoản chưa được liên kết hồ sơ nhân sự để thực hiện thẩm định");
    }
    const updated = await TrainingService.verifyCertificate(
      String(req.params.id),
      verifierEmployeeId,
      req.body
    );
    res.json({ success: true, data: updated });
  })
);

// ============================================================================
// KHÓA ĐÀO TẠO & BỒI DƯỠNG (TRAINING COURSES)
// ============================================================================

// Tra cứu danh sách khóa bồi dưỡng
router.get(
  "/training/courses",
  requireAuth,
  requirePermission("training:view_courses"),
  asyncHandler(getCourses)
);

// Mở khóa đào tạo mới (Phòng TCHC)
router.post(
  "/training/courses",
  requireAuth,
  requirePermission("training:manage_courses"),
  requireRole(["ROLE_HR_OFFICER", "ROLE_RECTOR"]),
  validateBody(CreateTrainingCourseSchema),
  asyncHandler(createCourse)
);

// CBGV đăng ký tham gia khóa đào tạo
router.post(
  "/training/courses/:id/register",
  requireAuth,
  requirePermission("training:register_course"),
  validateBody(RegisterTrainingCourseSchema),
  asyncHandler(registerCourse)
);

// Chuyển trạng thái khóa đào tạo (Phòng TCHC / Ban Giám hiệu)
router.patch(
  "/training/courses/:id/status",
  requireAuth,
  requirePermission("training:manage_courses"),
  requireRole(["ROLE_HR_OFFICER", "ROLE_RECTOR"]),
  validateBody(UpdateCourseStatusSchema),
  asyncHandler(updateCourseStatus)
);

// Cập nhật kết quả / hoàn thành / cấp chứng nhận học viên khóa đào tạo
router.put(
  "/training/courses/:courseId/participants/:employeeId",
  requireAuth,
  requirePermission("training:manage_courses"),
  requireRole(["ROLE_HR_OFFICER", "ROLE_RECTOR"]),
  validateBody(UpdateParticipantStatusSchema),
  asyncHandler(updateParticipantStatus)
);

export default router;
