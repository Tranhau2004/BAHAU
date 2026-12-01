import { Router } from "express";
import {
  getMyQuota,
  getSettlement,
  convertWorkload,
} from "../../controllers/workload.controller.js";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { validateBody, validateQuery } from "../../middlewares/validate.middleware.js";
import { asyncHandler } from "../../middlewares/async.middleware.js";
import { ConvertWorkloadInputSchema, WorkloadQuerySchema } from "@bahau/contracts";

const router = Router();

router.get(
  "/workload/my-quota",
  requireAuth,
  validateQuery(WorkloadQuerySchema),
  asyncHandler(getMyQuota)
);
router.get(
  "/workload/settlement",
  requireAuth,
  validateQuery(WorkloadQuerySchema),
  asyncHandler(getSettlement)
);
router.post(
  "/workload/convert",
  requireAuth,
  validateBody(ConvertWorkloadInputSchema),
  asyncHandler(convertWorkload)
);

export default router;
