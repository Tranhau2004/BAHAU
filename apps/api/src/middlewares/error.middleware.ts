import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";

export class AppError extends Error {
  public statusCode: number;
  public code: string;
  public details?: Array<{ field?: string; message: string }>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Array<{ field?: string; message: string }>
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export function notFoundHandler(req: Request, res: Response): void {
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";
  const safePath = (req.path || "/").slice(0, 120);
  res.status(404).json({
    success: false,
    error: {
      code: "RESOURCE_NOT_FOUND",
      message: `Tài nguyên '${req.method} ${safePath}' không tồn tại trên hệ thống.`,
      requestId,
      timestamp: new Date().toISOString(),
    },
  });
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";
  const timestamp = new Date().toISOString();

  const isAppError =
    err instanceof AppError ||
    (typeof err === "object" &&
      err !== null &&
      (err as { name?: unknown }).name === "AppError" &&
      "statusCode" in err &&
      typeof (err as { statusCode: unknown }).statusCode === "number" &&
      "code" in err &&
      typeof (err as { code: unknown }).code === "string");

  if (isAppError) {
    const appErr = err as AppError;
    const statusCode =
      appErr.statusCode >= 400 && appErr.statusCode <= 599 ? appErr.statusCode : 500;
    res.status(statusCode).json({
      success: false,
      error: {
        code: appErr.code,
        message:
          statusCode >= 500 && statusCode !== 503
            ? "Đã xảy ra lỗi nội bộ trên máy chủ."
            : appErr.message,
        details: statusCode < 500 ? appErr.details : undefined,
        requestId,
        timestamp,
      },
    });
    return;
  }

  const isZodError =
    err instanceof ZodError ||
    (typeof err === "object" && err !== null && (err as { name?: string }).name === "ZodError");

  if (isZodError) {
    const zodErr = err as ZodError;
    const details = (zodErr.errors || zodErr.issues || []).map((e) => ({
      field: Array.isArray(e.path) ? e.path.join(".") : String(e.path),
      message: e.message,
    }));
    res.status(422).json({
      success: false,
      error: {
        code: "VALIDATION_FAILED",
        message: "Dữ liệu gửi lên không đúng định dạng.",
        details,
        requestId,
        timestamp,
      },
    });
    return;
  }

  // SyntaxError (JSON parse error)
  if (err instanceof SyntaxError && "status" in err && err.status === 400) {
    res.status(400).json({
      success: false,
      error: {
        code: "INVALID_JSON",
        message: "Định dạng JSON gửi lên không hợp lệ.",
        requestId,
        timestamp,
      },
    });
    return;
  }

  // Prisma known request errors (do not leak internal DB/schema/constraint details)
  const isPrismaKnownError =
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    typeof (err as { code?: unknown }).code === "string" &&
    ((err as { name?: string }).name === "PrismaClientKnownRequestError" ||
      /^P20\d{2}$/.test((err as { code: string }).code));

  if (isPrismaKnownError) {
    const prismaCode = (err as { code: string }).code;
    const prismaMapping: Record<string, { status: number; code: string; message: string }> = {
      P2000: {
        status: 422,
        code: "VALIDATION_FAILED",
        message: "Giá trị dữ liệu vượt quá độ dài cho phép.",
      },
      P2002: {
        status: 409,
        code: "CONFLICT_STATE",
        message: "Dữ liệu bị trùng lặp với bản ghi đã tồn tại.",
      },
      P2003: {
        status: 422,
        code: "VALIDATION_FAILED",
        message: "Tham chiếu dữ liệu liên kết không tồn tại hoặc không hợp lệ.",
      },
      P2023: {
        status: 400,
        code: "BAD_REQUEST",
        message: "Định dạng mã định danh (UUID) hoặc dữ liệu truy vấn không hợp lệ.",
      },
      P2024: {
        status: 503,
        code: "DATABASE_UNAVAILABLE",
        message: "Hệ thống cơ sở dữ liệu đang quá tải, vui lòng thử lại sau.",
      },
      P2025: {
        status: 404,
        code: "RESOURCE_NOT_FOUND",
        message: "Không tìm thấy bản ghi dữ liệu yêu cầu.",
      },
      P2034: {
        status: 409,
        code: "CONFLICT_STATE",
        message: "Xung đột cập nhật đồng thời, vui lòng thử lại.",
      },
    };

    const mapped = prismaMapping[prismaCode];
    if (mapped) {
      res.status(mapped.status).json({
        success: false,
        error: {
          code: mapped.code,
          message: mapped.message,
          requestId,
          timestamp,
        },
      });
      return;
    }
  }

  if (err instanceof Error) {
    console.error(`[Unhandled Error] [${requestId}] ${err.name}: ${err.message}`, {
      stack: process.env["NODE_ENV"] !== "production" ? err.stack : undefined,
    });
  } else {
    console.error(`[Unhandled Error] [${requestId}] Non-Error thrown`);
  }

  res.status(500).json({
    success: false,
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "Đã xảy ra lỗi nội bộ trên máy chủ.",
      requestId,
      timestamp,
    },
  });
}
