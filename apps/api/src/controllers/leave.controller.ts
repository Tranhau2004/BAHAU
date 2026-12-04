import { Request, Response } from "express";
import { LeaveService } from "../services/leave.service.js";
import { AppError } from "../middlewares/error.middleware.js";
import { LeaveDayCountQuerySchema } from "@bahau/contracts";
import { z } from "zod";

export const MAX_LEAVE_EVIDENCE_BYTES = 5 * 1024 * 1024;

export async function decodeLeaveMultipart(req: Request, res: Response): Promise<void> {
  if (!req.is("multipart/form-data")) return;
  const contentType = req.get("Content-Type");
  if (!contentType || !Buffer.isBuffer(req.body)) {
    throw new AppError(400, "INVALID_MULTIPART", "Không thể đọc dữ liệu đơn nghỉ phép.");
  }
  let form: FormData;
  try {
    form = await new globalThis.Response(new Uint8Array(req.body), {
      headers: { "Content-Type": contentType },
    }).formData();
    const payload = form.get("request");
    if (typeof payload !== "string") throw new Error("Missing request");
    req.body = JSON.parse(payload);
  } catch {
    throw new AppError(400, "INVALID_MULTIPART", "Không thể đọc dữ liệu đơn nghỉ phép.");
  }

  const files = form.getAll("evidence");
  if (files.length === 0) return;
  const [file] = files;
  if (files.length > 1 || !file || typeof file === "string" || file.size === 0) {
    throw new AppError(422, "INVALID_EVIDENCE", "Chọn một tệp minh chứng PDF hoặc JPEG hợp lệ.");
  }
  if (file.size > MAX_LEAVE_EVIDENCE_BYTES) {
    throw new AppError(413, "EVIDENCE_TOO_LARGE", "Minh chứng không được vượt quá 5 MB.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isPdf = file.type === "application/pdf" && Buffer.from(bytes.subarray(0, 5)).toString("ascii") === "%PDF-";
  const isJpeg = file.type === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!isPdf && !isJpeg) {
    throw new AppError(422, "INVALID_EVIDENCE", "Chỉ hỗ trợ minh chứng PDF hoặc JPEG.");
  }
  const filename = file.name.replace(/[\u0000-\u001f\u007f/\\]/g, "_").trim().slice(0, 255)
    || (isPdf ? "minh-chung.pdf" : "minh-chung.jpg");
  res.locals["leaveEvidence"] = { filename, mediaType: file.type, bytes };
}

export async function getLeaveDayCount(req: Request, res: Response): Promise<void> {
  const query = LeaveDayCountQuerySchema.parse(req.query);
  const data = await LeaveService.getLeaveDayCount(req.user!, query);
  res.json({ success: true, data, meta: { timestamp: new Date().toISOString(), requestId: req.id } });
}

export async function findLeaveSubstitutes(req: Request, res: Response): Promise<void> {
  const search = z.string().trim().min(2).max(100).parse(req.query["search"]);
  const data = await LeaveService.findSubstitutes(req.user!, search);
  res.json({ success: true, data, meta: { timestamp: new Date().toISOString(), requestId: req.id } });
}

export async function createLeaveRequest(req: Request, res: Response): Promise<void> {
  const result = await LeaveService.createLeaveRequest(req.user!, req.body, res.locals["leaveEvidence"]);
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

export async function downloadLeaveEvidence(req: Request, res: Response): Promise<void> {
  const evidence = await LeaveService.getLeaveEvidence(String(req.params["id"]), req.user!);
  res.attachment(evidence.filename);
  res.type(evidence.mediaType);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(Buffer.from(evidence.bytes));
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

function readSchoolLedgerYear(req: Request): number {
  const year = Number(req.query["year"]);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new AppError(422, "VALIDATION_FAILED", "Tham số year không hợp lệ (2000-2100).");
  }
  return year;
}

export async function getSchoolLeaveLedger(req: Request, res: Response): Promise<void> {
  const year = readSchoolLedgerYear(req);
  const { limit, page } = parsePaginationQuery(req, 100, 20);
  const data = await LeaveService.getSchoolLeaveLedger(year, limit, page);
  res.json({ success: true, data, meta: { timestamp: new Date().toISOString(), requestId: req.id } });
}

export async function exportSchoolLeaveLedger(req: Request, res: Response): Promise<void> {
  const year = readSchoolLedgerYear(req);
  const { entries } = await LeaveService.getSchoolLeaveLedger(year);
  const csvCell = (value: string | number) => {
    const text = String(value);
    const safe = typeof value === "string" && /^[\s=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const rows = entries.map((entry) => [entry.employeeCode, entry.fullName, entry.action, entry.amount, entry.balanceAfter, entry.createdAt]);
  rows.unshift(["Mã nhân sự", "Họ và tên", "Biến động", "Số ngày", "Số dư sau biến động", "Ngày ghi nhận (UTC)"]);
  res.attachment(`so-phep-${year}.csv`);
  res.setHeader("Cache-Control", "private, no-store");
  res.type("text/csv").send(`\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`);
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
