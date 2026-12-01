import { Request, Response } from "express";
import { LeaveService } from "../services/leave.service.js";
import { AppError } from "../middlewares/error.middleware.js";

export async function createLeaveRequest(req: Request, res: Response): Promise<void> {
  const result = await LeaveService.createLeaveRequest(req.user!, req.body);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(201).json({
    success: true,
    data: result,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

function parsePaginationQuery(req: Request, maxLimit = 100, defaultLimit = 50): { limit: number; page: number } {
  let limit = defaultLimit;
  let page = 1;

  const rawLimit = req.query["limit"];
  if (rawLimit !== undefined && rawLimit !== "") {
    const num = Number(rawLimit);
    if (!Number.isInteger(num) || num < 1 || num > maxLimit) {
      throw new AppError(422, "VALIDATION_FAILED", `Tham số limit phải là số nguyên từ 1 đến ${maxLimit}.`);
    }
    limit = num;
  }

  const rawPage = req.query["page"];
  if (rawPage !== undefined && rawPage !== "") {
    const num = Number(rawPage);
    if (!Number.isInteger(num) || num < 1 || num > 1000) {
      throw new AppError(422, "VALIDATION_FAILED", "Tham số page phải là số nguyên từ 1 đến 1000.");
    }
    page = num;
  }

  return { limit, page };
}

export async function getMyLeaveRequests(req: Request, res: Response): Promise<void> {
  const { limit, page } = parsePaginationQuery(req, 100, 50);
  const list = await LeaveService.getMyLeaveRequests(req.user!, limit, page);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: list,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function getLeaveRequestById(req: Request, res: Response): Promise<void> {
  const id = String(req.params["id"]);
  const detail = await LeaveService.getLeaveRequestById(id, req.user!);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: detail,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function cancelLeaveRequest(req: Request, res: Response): Promise<void> {
  const id = String(req.params["id"]);
  await LeaveService.cancelLeaveRequest(id, req.user!);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: { message: "Đã hủy đơn xin nghỉ phép thành công." },
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function getMyLeaveBalance(req: Request, res: Response): Promise<void> {
  const balance = await LeaveService.getMyLeaveBalance(req.user!);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: balance,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function getMyLeaveLedger(req: Request, res: Response): Promise<void> {
  let year: number | undefined;
  const rawYear = req.query["year"];
  if (rawYear !== undefined && rawYear !== "") {
    const parsedYear = Number(rawYear);
    if (!Number.isInteger(parsedYear) || parsedYear < 2000 || parsedYear > 2100) {
      throw new AppError(422, "VALIDATION_FAILED", "Tham số year không hợp lệ (2000-2100).");
    }
    year = parsedYear;
  }

  const { limit, page } = parsePaginationQuery(req, 200, 100);
  const ledger = await LeaveService.getMyLeaveLedger(req.user!, year, limit, page);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: ledger,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function createTripRequest(req: Request, res: Response): Promise<void> {
  const result = await LeaveService.createTripRequest(req.user!, req.body);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(201).json({
    success: true,
    data: result,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function getMyTripRequests(req: Request, res: Response): Promise<void> {
  const { limit, page } = parsePaginationQuery(req, 100, 50);
  const list = await LeaveService.getMyTripRequests(req.user!, limit, page);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: list,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function getTripRequestById(req: Request, res: Response): Promise<void> {
  const id = String(req.params["id"]);
  const detail = await LeaveService.getTripRequestById(id, req.user!);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: detail,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function cancelTripRequest(req: Request, res: Response): Promise<void> {
  const id = String(req.params["id"]);
  await LeaveService.cancelTripRequest(id, req.user!);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: { message: "Đã hủy đơn đăng ký công tác thành công." },
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}
