import { Router, Request, Response, NextFunction, raw } from "express";
import { z } from "zod";
import {
  createLeaveRequest,
  decodeLeaveMultipart,
  downloadLeaveEvidence,
  MAX_LEAVE_EVIDENCE_BYTES,
  getMyLeaveRequests,
  getLeaveRequestById,
  cancelLeaveRequest,
  getMyLeaveBalance,
  getMyLeaveLedger,
  getLeaveDayCount,
  findLeaveSubstitutes,
  getSchoolLeaveLedger,
  exportSchoolLeaveLedger,
  createTripRequest,
  getMyTripRequests,
  getTripRequestById,
  cancelTripRequest,
} from "../../controllers/leave.controller.js";
import { validateBody } from "../../middlewares/validate.middleware.js";
import { requireAuth, requirePermission, requireRole } from "../../middlewares/auth.middleware.js";
import { asyncHandler } from "../../middlewares/async.middleware.js";
import { AppError } from "../../middlewares/error.middleware.js";
import {
  CreateLeaveRequestSchema,
  CreateTripRequestSchema,
} from "@bahau/contracts";

const UuidParamSchema = z.string().uuid("Mã định danh không đúng định dạng UUID");

function validateUuidParam(paramName = "id") {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      UuidParamSchema.parse(req.params[paramName]);
      next();
    } catch (err) {
      next(err);
    }
  };
}

const router = Router();
const parseLeaveMultipart = raw({ type: "multipart/form-data", limit: MAX_LEAVE_EVIDENCE_BYTES + 32 * 1024, inflate: false });

// =============================================================================
// LEAVE ROUTES
// =============================================================================
router.post(
  "/leave/requests",
  requireAuth,
  (req, res, next) => parseLeaveMultipart(req, res, (err) => {
    if (err) {
      next(err.type === "entity.too.large"
        ? new AppError(413, "EVIDENCE_TOO_LARGE", "Minh chứng không được vượt quá 5 MB.")
        : new AppError(400, "INVALID_MULTIPART", "Không thể đọc dữ liệu đơn nghỉ phép."));
      return;
    }
    decodeLeaveMultipart(req, res).then(() => next(), next);
  }),
  validateBody(CreateLeaveRequestSchema),
  asyncHandler(createLeaveRequest)
);
router.get("/leave/requests/my", requireAuth, asyncHandler(getMyLeaveRequests));
router.get("/leave/requests/:id", requireAuth, validateUuidParam("id"), asyncHandler(getLeaveRequestById));
router.get("/leave/requests/:id/evidence", requireAuth, validateUuidParam("id"), asyncHandler(downloadLeaveEvidence));
router.post("/leave/requests/:id/cancel", requireAuth, validateUuidParam("id"), asyncHandler(cancelLeaveRequest));

router.get("/leave/balance/my", requireAuth, asyncHandler(getMyLeaveBalance));
router.get("/leave/ledger/my", requireAuth, asyncHandler(getMyLeaveLedger));
router.get("/leave/ledger", requireAuth, requireRole("ROLE_HR_OFFICER"), asyncHandler(getSchoolLeaveLedger));
router.get("/leave/ledger/export", requireAuth, requireRole("ROLE_HR_OFFICER"), asyncHandler(exportSchoolLeaveLedger));
router.get("/leave/day-count", requireAuth, asyncHandler(getLeaveDayCount));
router.get("/leave/substitutes", requireAuth, requirePermission("leave:create_request"), asyncHandler(findLeaveSubstitutes));

// =============================================================================
// BUSINESS TRIP ROUTES
// =============================================================================
router.post(
  "/trips/requests",
  requireAuth,
  validateBody(CreateTripRequestSchema),
  asyncHandler(createTripRequest)
);
router.get("/trips/requests/my", requireAuth, asyncHandler(getMyTripRequests));
router.get("/trips/requests/:id", requireAuth, validateUuidParam("id"), asyncHandler(getTripRequestById));
router.post("/trips/requests/:id/cancel", requireAuth, validateUuidParam("id"), asyncHandler(cancelTripRequest));

export default router;
