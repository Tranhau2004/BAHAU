import { Router } from "express";
import {
  CreateOvertimeInputSchema,
  CreateRewardInputSchema,
  EstimateOvertimeInputSchema,
  OvertimeFilterQuerySchema,
  PayrollPeriodQuerySchema,
  ReviewOvertimeInputSchema,
  ReviewRewardInputSchema,
  RewardFilterQuerySchema,
} from "@bahau/contracts";
import {
  approveOvertime,
  approveReward,
  createOvertime,
  createReward,
  deleteOvertime,
  deleteReward,
  estimateOvertime,
  getRewardsOvertimeSummary,
  listOvertimes,
  listRewards,
  rejectOvertime,
  rejectReward,
} from "../../controllers/rewards-overtime.controller.js";
import { requireAuth, requireRole } from "../../middlewares/auth.middleware.js";
import { asyncHandler } from "../../middlewares/async.middleware.js";
import { validateBody, validateQuery } from "../../middlewares/validate.middleware.js";

const router = Router();

// Tổng hợp quỹ thưởng & tăng ca trong kỳ
router.get(
  "/rewards/summary",
  requireAuth,
  validateQuery(PayrollPeriodQuerySchema),
  asyncHandler(getRewardsOvertimeSummary)
);

// Phần thưởng & Thành tích
router.get(
  "/rewards",
  requireAuth,
  validateQuery(RewardFilterQuerySchema),
  asyncHandler(listRewards)
);

router.post(
  "/rewards",
  requireAuth,
  requireRole(["ROLE_HR_OFFICER", "ROLE_UNIT_HEAD", "ROLE_RECTOR", "ROLE_SYSADMIN"]),
  validateBody(CreateRewardInputSchema),
  asyncHandler(createReward)
);

router.post(
  "/rewards/:id/approve",
  requireAuth,
  requireRole(["ROLE_RECTOR", "ROLE_SYSADMIN"]),
  validateBody(ReviewRewardInputSchema),
  asyncHandler(approveReward)
);

router.post(
  "/rewards/:id/reject",
  requireAuth,
  requireRole(["ROLE_RECTOR", "ROLE_SYSADMIN"]),
  validateBody(ReviewRewardInputSchema),
  asyncHandler(rejectReward)
);

router.delete(
  "/rewards/:id",
  requireAuth,
  requireRole(["ROLE_HR_OFFICER", "ROLE_UNIT_HEAD", "ROLE_RECTOR", "ROLE_SYSADMIN"]),
  asyncHandler(deleteReward)
);

// Tiền công Tăng ca (OT)
router.get(
  "/overtime",
  requireAuth,
  validateQuery(OvertimeFilterQuerySchema),
  asyncHandler(listOvertimes)
);

router.post(
  "/overtime/estimate",
  requireAuth,
  validateBody(EstimateOvertimeInputSchema),
  asyncHandler(estimateOvertime)
);

router.post(
  "/overtime",
  requireAuth,
  validateBody(CreateOvertimeInputSchema),
  asyncHandler(createOvertime)
);

router.post(
  "/overtime/:id/approve",
  requireAuth,
  requireRole(["ROLE_HR_OFFICER", "ROLE_UNIT_HEAD", "ROLE_RECTOR", "ROLE_SYSADMIN"]),
  validateBody(ReviewOvertimeInputSchema),
  asyncHandler(approveOvertime)
);

router.post(
  "/overtime/:id/reject",
  requireAuth,
  requireRole(["ROLE_HR_OFFICER", "ROLE_UNIT_HEAD", "ROLE_RECTOR", "ROLE_SYSADMIN"]),
  validateBody(ReviewOvertimeInputSchema),
  asyncHandler(rejectOvertime)
);

router.delete("/overtime/:id", requireAuth, asyncHandler(deleteOvertime));

export default router;
