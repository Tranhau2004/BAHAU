import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { prisma } from "@bahau/database";
import {
  NotificationListQuerySchema,
  ProcessOutboxBatchInputSchema,
} from "@bahau/contracts";
import { OutboxService } from "../services/outbox.service.js";
import { AppError } from "../middlewares/error.middleware.js";

const UuidSchema = z.string().uuid("Mã định danh thông báo không đúng định dạng UUID.");

export class NotificationController {
  /**
   * GET /api/v1/notifications/my
   */
  static async getMyNotifications(req: Request, res: Response, next: NextFunction) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để xem thông báo.");
      }

      const parsedQuery = NotificationListQuerySchema.safeParse({
        limit: req.query.limit === "" ? undefined : req.query.limit,
        page: req.query.page === "" ? undefined : req.query.page,
      });
      if (!parsedQuery.success) {
        throw new AppError(
          422,
          "VALIDATION_ERROR",
          parsedQuery.error.issues[0]?.message || "Tham số phân trang thông báo không hợp lệ."
        );
      }

      const { limit, page } = parsedQuery.data;

      if (page === 1) {
        const data = await OutboxService.getMyNotifications(userId, limit);
        res.status(200).json({
          success: true,
          data,
        });
        return;
      }

      const skip = (page - 1) * limit;
      try {
        const [notifications, unreadCount] = await Promise.all([
          prisma.notification.findMany({
            where: { userId },
            orderBy: { createdAt: "desc" },
            skip,
            take: limit,
          }),
          prisma.notification.count({
            where: { userId, isRead: false },
          }),
        ]);

        res.status(200).json({
          success: true,
          data: {
            notifications: notifications.map((n) => ({
              id: n.id,
              userId: n.userId,
              title: n.title,
              content: n.content,
              type: n.type as any,
              isRead: n.isRead,
              metadata: n.metadata as any,
              createdAt: n.createdAt.toISOString(),
            })),
            unreadCount,
          },
        });
      } catch {
        res.status(200).json({
          success: true,
          data: {
            notifications: [],
            unreadCount: 0,
          },
        });
      }
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/v1/notifications/:id/read
   */
  static async markAsRead(req: Request, res: Response, next: NextFunction) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để thao tác thông báo.");
      }

      const id = String(req.params.id);
      if (!UuidSchema.safeParse(id).success) {
        throw new AppError(422, "VALIDATION_ERROR", "Mã thông báo không đúng định dạng UUID.");
      }

      const data = await OutboxService.markAsRead(id, userId);
      if (data.userId !== userId) {
        throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thao tác trên thông báo này.");
      }

      res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/notifications/read-all
   */
  static async markAllAsRead(req: Request, res: Response, next: NextFunction) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để thao tác thông báo.");
      }

      const data = await OutboxService.markAllAsRead(userId);
      res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/worker/outbox/process-batch
   */
  static async processBatch(req: Request, res: Response, next: NextFunction) {
    try {
      const parsedBody = ProcessOutboxBatchInputSchema.safeParse({
        limit:
          req.body?.limit === undefined || req.body?.limit === null || req.body?.limit === ""
            ? undefined
            : req.body.limit,
      });
      if (!parsedBody.success) {
        throw new AppError(
          422,
          "VALIDATION_ERROR",
          parsedBody.error.issues[0]?.message || "Tham số limit phải là số nguyên từ 1 đến 100."
        );
      }

      const data = await OutboxService.processBatch(parsedBody.data.limit);
      res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      next(error);
    }
  }
}
