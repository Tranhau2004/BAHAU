import { Router } from "express";
import {
  login,
  logout,
  getMe,
  changePassword,
  updateUserStatus,
  createRoleAssignment,
  revokeRoleAssignment,
} from "../../controllers/auth.controller.js";
import { validateBody } from "../../middlewares/validate.middleware.js";
import { requireAuth, requirePermission, requireRole } from "../../middlewares/auth.middleware.js";
import { asyncHandler } from "../../middlewares/async.middleware.js";
import {
  LoginRequestSchema,
  ChangePasswordRequestSchema,
  UpdateUserStatusSchema,
  CreateRoleAssignmentSchema,
} from "@bahau/contracts";

import { authRateLimiter } from "../../middlewares/rate-limit.middleware.js";

const router = Router();

router.post("/auth/login", authRateLimiter, validateBody(LoginRequestSchema), asyncHandler(login));
router.post("/auth/logout", asyncHandler(logout));
router.get("/auth/me", requireAuth, asyncHandler(getMe));
router.post(
  "/auth/change-password",
  requireAuth,
  authRateLimiter,
  validateBody(ChangePasswordRequestSchema),
  asyncHandler(changePassword)
);
router.patch(
  "/auth/users/:id/status",
  requireAuth,
  requireRole("ROLE_SYSADMIN", "ROLE_HR_OFFICER"),
  requirePermission("system:manage_users"),
  validateBody(UpdateUserStatusSchema),
  asyncHandler(updateUserStatus)
);
router.post(
  "/auth/role-assignments",
  requireAuth,
  requireRole("ROLE_SYSADMIN", "ROLE_HR_OFFICER"),
  requirePermission("system:manage_users"),
  validateBody(CreateRoleAssignmentSchema),
  asyncHandler(createRoleAssignment)
);
router.delete(
  "/auth/role-assignments/:id",
  requireAuth,
  requireRole("ROLE_SYSADMIN", "ROLE_HR_OFFICER"),
  requirePermission("system:manage_users"),
  asyncHandler(revokeRoleAssignment)
);

export default router;
