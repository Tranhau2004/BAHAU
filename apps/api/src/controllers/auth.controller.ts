import { Request, Response } from "express";
import { z } from "zod";
import { AuthService } from "../services/auth.service.js";
import { AppError } from "../middlewares/error.middleware.js";

const uuidParamSchema = z.string().uuid();

function parseUuidParam(rawId: unknown, label: string): string {
  const parsed = uuidParamSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new AppError(400, "BAD_REQUEST", `${label} (UUID) không hợp lệ.`);
  }
  return parsed.data;
}

function setNoStoreHeaders(res: Response): void {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
}

function getCookieOptions(req: Request, expires?: Date) {
  return {
    httpOnly: true,
    secure: process.env["NODE_ENV"] === "production" || req.secure,
    sameSite: "lax" as const,
    path: "/",
    ...(expires ? { expires } : {}),
  };
}

export async function login(req: Request, res: Response): Promise<void> {
  const { email, password, remember } = req.body;
  const ipAddress = req.ip || req.socket.remoteAddress;
  const userAgent = req.headers["user-agent"];

  const { sessionId, expiresAt, user } = await AuthService.login(
    email,
    password,
    ipAddress,
    userAgent
  );

  setNoStoreHeaders(res);
  res.cookie("bahau_session", sessionId, getCookieOptions(req, remember === false ? undefined : expiresAt));

  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: {
      user,
      sessionId,
      message: "Đăng nhập thành công",
    },
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function logout(req: Request, res: Response): Promise<void> {
  const cookieSessionId = req.cookies?.["bahau_session"];
  const sessionId = req.sessionId || cookieSessionId;

  if (sessionId) {
    await AuthService.logout(sessionId);
  }
  if (cookieSessionId && cookieSessionId !== sessionId) {
    await AuthService.logout(cookieSessionId);
  }

  setNoStoreHeaders(res);
  res.clearCookie("bahau_session", getCookieOptions(req));

  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: {
      message: "Đăng xuất thành công",
    },
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function getMe(req: Request, res: Response): Promise<void> {
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";
  setNoStoreHeaders(res);

  res.status(200).json({
    success: true,
    data: {
      user: req.user,
    },
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function changePassword(req: Request, res: Response): Promise<void> {
  const { currentPassword, newPassword } = req.body;
  await AuthService.changePassword(req.user!.id, currentPassword, newPassword);

  setNoStoreHeaders(res);
  res.clearCookie("bahau_session", getCookieOptions(req));

  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: {
      message: "Đổi mật khẩu thành công. Toàn bộ phiên đăng nhập cũ đã được thu hồi.",
    },
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function updateUserStatus(req: Request, res: Response): Promise<void> {
  const targetUserId = parseUuidParam(req.params["id"], "Mã người dùng");
  const updated = await AuthService.updateUserStatus(targetUserId, req.body, req.user!);
  setNoStoreHeaders(res);

  const requestId = req.id || "00000000-0000-0000-0000-000000000000";
  res.status(200).json({
    success: true,
    data: updated,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function createRoleAssignment(req: Request, res: Response): Promise<void> {
  const created = await AuthService.createRoleAssignment(req.body, req.user!);
  setNoStoreHeaders(res);

  const requestId = req.id || "00000000-0000-0000-0000-000000000000";
  res.status(201).json({
    success: true,
    data: created,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function revokeRoleAssignment(req: Request, res: Response): Promise<void> {
  const assignmentId = parseUuidParam(req.params["id"], "Mã phân quyền vai trò");
  await AuthService.revokeRoleAssignment(assignmentId, req.user!);
  setNoStoreHeaders(res);

  const requestId = req.id || "00000000-0000-0000-0000-000000000000";
  res.status(200).json({
    success: true,
    data: { message: "Đã thu hồi phân quyền vai trò thành công." },
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}
