import { Request, Response } from "express";
import { z } from "zod";
import { EmploymentEventService } from "../services/employment-event.service.js";
import { AppError } from "../middlewares/error.middleware.js";
import { EmploymentEventFilterQuerySchema } from "@bahau/contracts";

const uuidParamSchema = z.string().uuid("Mã nhân sự không đúng định dạng UUID.");

function parseEmployeeIdParam(rawId: unknown): string {
  const parsed = uuidParamSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new AppError(422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "Mã nhân sự không hợp lệ.");
  }
  return parsed.data;
}

export async function getEmployeeEvents(req: Request, res: Response): Promise<void> {
  const employeeId = parseEmployeeIdParam(req.params["id"]);
  const filter = EmploymentEventFilterQuerySchema.parse(req.query);
  const events = await EmploymentEventService.getEmployeeEvents(employeeId, req.user, filter);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: events,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function createEmploymentEvent(req: Request, res: Response): Promise<void> {
  const employeeId = parseEmployeeIdParam(req.params["id"]);
  if (req.body.employeeId !== employeeId) {
    throw new AppError(
      422,
      "VALIDATION_FAILED",
      "Mã nhân sự trong URL và nội dung yêu cầu không khớp."
    );
  }

  const created = await EmploymentEventService.createEmploymentEvent(req.body, req.user);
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
