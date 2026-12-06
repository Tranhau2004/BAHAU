import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { AttendanceService, type AttendanceAuditMeta } from "../services/attendance.service.js";
import {
  AttendancePolicyService,
  extractTrustedClientIp,
  inspectTrustedClientIp,
} from "../services/attendance-policy.service.js";
import { AppError } from "../middlewares/error.middleware.js";

/**
 * Giữ export schema cũ để tránh gãy import biên dịch nếu có module/test cũ tham chiếu,
 * nhưng mọi endpoint face/kiosk đều trả 410 ENDPOINT_RETIRED vô điều kiện.
 */
export const FaceAttendanceSchema = z.object({}).passthrough();

const RETIRED_ENDPOINT_MESSAGE =
  "Endpoint chấm công khuôn mặt / Kiosk cũ đã ngừng hoạt động vĩnh viễn. Vui lòng sử dụng chấm công cá nhân qua IP trường và vị trí (POST /api/v1/attendance/punch) hoặc quy trình giải trình.";

function getRequestId(req: Request): string {
  return req.id || "00000000-0000-0000-0000-000000000000";
}

function getAuditMeta(req: Request): AttendanceAuditMeta {
  const ipResult = extractTrustedClientIp(req);
  const ipAddress = ipResult.ok ? ipResult.ip : null;
  const rawUa = req.headers["user-agent"];
  const userAgent = typeof rawUa === "string" ? rawUa.slice(0, 500) : null;
  return { ipAddress, userAgent };
}

function getCurrentVnMonthYear(): { month: number; year: number } {
  const vn = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return {
    month: vn.getUTCMonth() + 1,
    year: vn.getUTCFullYear(),
  };
}

// =============================================================================
// EXISTING ATTENDANCE ENDPOINTS (PERSONAL / UNIT / ADJUSTMENT / IMPORT / LOCK)
// =============================================================================

export async function getMyAttendance(req: Request, res: Response): Promise<void> {
  const vnNow = getCurrentVnMonthYear();
  const month = req.query["month"] !== undefined ? Number(req.query["month"]) : vnNow.month;
  const year = req.query["year"] !== undefined ? Number(req.query["year"]) : vnNow.year;

  const data = await AttendanceService.getMyMonthlyAttendance(month, year, req.user!);

  res.status(200).json({
    success: true,
    data,
    meta: {
      timestamp: new Date().toISOString(),
      requestId: getRequestId(req),
    },
  });
}

export async function getUnitAttendance(req: Request, res: Response): Promise<void> {
  const vnNow = getCurrentVnMonthYear();
  const month = req.query["month"] !== undefined ? Number(req.query["month"]) : vnNow.month;
  const year = req.query["year"] !== undefined ? Number(req.query["year"]) : vnNow.year;
  const unitId = req.query["unitId"] ? String(req.query["unitId"]) : undefined;

  const data = await AttendanceService.getUnitAttendance(unitId, month, year, req.user!);

  res.status(200).json({
    success: true,
    data,
    meta: {
      timestamp: new Date().toISOString(),
      requestId: getRequestId(req),
    },
  });
}

export async function createAdjustmentRequest(req: Request, res: Response): Promise<void> {
  const created = await AttendanceService.createAdjustmentRequest(req.body, req.user!);

  res.status(201).json({
    success: true,
    data: created,
    meta: {
      timestamp: new Date().toISOString(),
      requestId: getRequestId(req),
    },
  });
}

export async function importAttendanceData(req: Request, res: Response): Promise<void> {
  const result = await AttendanceService.importAttendanceData(
    req.body,
    req.user!,
    getAuditMeta(req)
  );

  res.status(200).json({
    success: true,
    data: result,
    meta: {
      timestamp: new Date().toISOString(),
      requestId: getRequestId(req),
    },
  });
}

export async function lockPeriod(req: Request, res: Response): Promise<void> {
  const result = await AttendanceService.lockPeriod(req.body, req.user!, getAuditMeta(req));

  res.status(200).json({
    success: true,
    data: result,
    meta: {
      timestamp: new Date().toISOString(),
      requestId: getRequestId(req),
    },
  });
}

// =============================================================================
// PERSONAL IP + GEOLOCATION PUNCH, SITE POLICY & EVIDENCE ENDPOINTS
// =============================================================================

export async function getPunchStatus(req: Request, res: Response): Promise<void> {
  const data = await AttendanceService.getPunchStatus(req.user!);

  res.status(200).json({
    success: true,
    data,
    meta: {
      timestamp: new Date().toISOString(),
      requestId: getRequestId(req),
    },
  });
}

export async function punchAttendance(req: Request, res: Response): Promise<void> {
  const data = await AttendanceService.punch(req.body, req.user!, req);

  res.status(200).json({
    success: true,
    data,
    meta: {
      timestamp: new Date().toISOString(),
      requestId: getRequestId(req),
    },
  });
}

export async function listAttendanceSites(req: Request, res: Response): Promise<void> {
  const data = await AttendancePolicyService.listSites();

  res.status(200).json({
    success: true,
    data,
    meta: {
      timestamp: new Date().toISOString(),
      requestId: getRequestId(req),
    },
  });
}

export async function getAttendanceCurrentIp(req: Request, res: Response): Promise<void> {
  const data = inspectTrustedClientIp(req);

  res.status(200).json({
    success: true,
    data,
    meta: {
      timestamp: new Date().toISOString(),
      requestId: getRequestId(req),
    },
  });
}

export async function createAttendanceSite(req: Request, res: Response): Promise<void> {
  const data = await AttendancePolicyService.createSite(req.body, req.user!, getAuditMeta(req));

  res.status(201).json({
    success: true,
    data,
    meta: {
      timestamp: new Date().toISOString(),
      requestId: getRequestId(req),
    },
  });
}

export async function updateAttendanceSitePolicy(req: Request, res: Response): Promise<void> {
  const siteId = String(req.params["siteId"] || "");
  const data = await AttendancePolicyService.updateSitePolicy(
    siteId,
    req.body,
    req.user!,
    getAuditMeta(req)
  );

  res.status(200).json({
    success: true,
    data,
    meta: {
      timestamp: new Date().toISOString(),
      requestId: getRequestId(req),
    },
  });
}

export async function getAttendanceRecordEvidence(req: Request, res: Response): Promise<void> {
  const recordId = String(req.params["recordId"] || "");
  const data = await AttendanceService.getRecordEvidence(recordId, req.user!, getAuditMeta(req));

  res.status(200).json({
    success: true,
    data,
    meta: {
      timestamp: new Date().toISOString(),
      requestId: getRequestId(req),
    },
  });
}

export async function getAttendanceEventPhoto(req: Request, res: Response): Promise<void> {
  const photo = await AttendanceService.getEventPhoto(String(req.params["eventId"]), req.user!);

  res.setHeader("Content-Type", photo.mimeType);
  res.setHeader("Content-Disposition", `inline; filename="${photo.filename}"`);
  res.setHeader("Cache-Control", "private, max-age=300");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.status(200).send(photo.bytes);
}

// =============================================================================
// RETIRED LEGACY FACE & KIOSK ENDPOINTS (ALWAYS 410 ENDPOINT_RETIRED)
// =============================================================================

export function retireLegacyAttendanceEndpoint(
  _req: Request,
  _res: Response,
  _next?: NextFunction
): never {
  throw new AppError(410, "ENDPOINT_RETIRED", RETIRED_ENDPOINT_MESSAGE);
}

export async function faceCheckIn(_req: Request, _res: Response): Promise<never> {
  throw new AppError(410, "ENDPOINT_RETIRED", RETIRED_ENDPOINT_MESSAGE);
}

export async function faceCheckOut(_req: Request, _res: Response): Promise<never> {
  throw new AppError(410, "ENDPOINT_RETIRED", RETIRED_ENDPOINT_MESSAGE);
}

export function requireKioskAccess(_req: Request, _res: Response, _next: NextFunction): never {
  throw new AppError(410, "ENDPOINT_RETIRED", RETIRED_ENDPOINT_MESSAGE);
}

export async function getKioskStatus(_req: Request, _res: Response): Promise<never> {
  throw new AppError(410, "ENDPOINT_RETIRED", RETIRED_ENDPOINT_MESSAGE);
}

export async function kioskPunch(_req: Request, _res: Response): Promise<never> {
  throw new AppError(410, "ENDPOINT_RETIRED", RETIRED_ENDPOINT_MESSAGE);
}

export async function kioskEnrollFace(_req: Request, _res: Response): Promise<never> {
  throw new AppError(410, "ENDPOINT_RETIRED", RETIRED_ENDPOINT_MESSAGE);
}
