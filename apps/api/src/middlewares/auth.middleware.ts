import { Request, Response, NextFunction } from "express";
import { AuthService } from "../services/auth.service.js";
import { AppError } from "./error.middleware.js";
import type { AuthUser } from "@bahau/contracts";

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionId?: string;
    }
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  const bearerMatch = typeof authHeader === "string" ? /^Bearer\s+(\S+)$/i.exec(authHeader.trim()) : null;
  const bearerToken = bearerMatch ? bearerMatch[1] : undefined;
  const cookieToken =
    typeof req.cookies?.["bahau_session"] === "string"
      ? req.cookies["bahau_session"].trim()
      : undefined;
  const sessionId = bearerToken || cookieToken;

  if (!sessionId || !UUID_REGEX.test(sessionId)) {
    return next();
  }

  try {
    const user = await AuthService.getSessionUser(sessionId);
    if (user) {
      req.user = user;
      req.sessionId = sessionId;
    }
  } catch (err) {
    console.error("[Auth Middleware] Error resolving session:", err instanceof Error ? err.message : "Unknown error");
  }

  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để thực hiện thao tác này.");
  }
  next();
}

export function requirePermission(...permissionCodes: Array<string | string[]>) {
  const permissions = permissionCodes.flat();
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để thực hiện thao tác này.");
    }
    const hasPermission =
      permissions.length > 0 && permissions.some((p) => req.user!.permissions.includes(p));
    if (!hasPermission) {
      throw new AppError(
        403,
        "FORBIDDEN",
        `Bạn không có quyền '${permissions.join(" / ")}' để thực hiện thao tác này.`
      );
    }
    next();
  };
}

export function requireRole(...roleCodes: Array<string | string[]>) {
  const roles = roleCodes.flat();
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để thực hiện thao tác này.");
    }
    const hasRole = roles.length > 0 && roles.some((r) => req.user!.roles.includes(r));
    if (!hasRole) {
      throw new AppError(
        403,
        "FORBIDDEN",
        `Thao tác này chỉ dành cho vai trò: ${roles.join(", ")}.`
      );
    }
    next();
  };
}
