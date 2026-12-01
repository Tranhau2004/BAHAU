import { Request, Response, NextFunction } from "express";
import { DashboardScopeQuerySchema } from "@bahau/contracts";
import { AppError } from "../middlewares/error.middleware.js";
import { DashboardService, DashboardScope } from "../services/dashboard.service.js";

const ALLOWED_DASHBOARD_ROLES = new Set([
  "ROLE_UNIT_HEAD",
  "ROLE_HR_OFFICER",
  "ROLE_RECTOR",
  "ROLE_SYSADMIN",
]);

export class DashboardController {
  private static buildScope(req: Request): DashboardScope {
    const user = req.user;
    if (!user) {
      throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để xem Dashboard.");
    }

    const roles = user.roles ?? [];
    if (!roles.some((r) => ALLOWED_DASHBOARD_ROLES.has(r))) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Tài khoản của bạn không có quyền truy cập dữ liệu Dashboard quản trị."
      );
    }

    const parsedQuery = DashboardScopeQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        parsedQuery.error.issues[0]?.message || "Tham số truy vấn Dashboard không hợp lệ."
      );
    }

    return {
      role: roles[0],
      roles,
      unitsManaged: user.unitsManaged,
      employeeId: user.employeeId,
      unitId: parsedQuery.data.unitId,
    };
  }

  /**
   * GET /api/v1/dashboard/overview
   */
  static async getOverview(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await DashboardService.getOverview(DashboardController.buildScope(req));
      res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/dashboard/workforce-stats
   */
  static async getWorkforceStats(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await DashboardService.getWorkforceStats(DashboardController.buildScope(req));
      res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/dashboard/alerts
   */
  static async getAlerts(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await DashboardService.getExecutiveAlerts(DashboardController.buildScope(req));
      res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      next(error);
    }
  }
}
