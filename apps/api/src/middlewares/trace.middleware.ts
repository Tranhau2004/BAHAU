import { Request, Response, NextFunction } from "express";
import crypto from "node:crypto";

declare global {
  namespace Express {
    interface Request {
      traceId?: string;
    }
  }
}

const SAFE_TRACE_ID_REGEX = /^[a-zA-Z0-9._-]{1,128}$/;

export function traceIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const incomingTraceId =
    req.headers["x-trace-id"] || req.headers["x-correlation-id"];

  let traceId: string;
  if (typeof incomingTraceId === "string" && SAFE_TRACE_ID_REGEX.test(incomingTraceId.trim())) {
    traceId = incomingTraceId.trim();
  } else {
    traceId = `trace-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  }

  req.traceId = traceId;
  res.setHeader("X-Trace-Id", traceId);
  next();
}
