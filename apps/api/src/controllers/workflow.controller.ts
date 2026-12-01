import { Request, Response } from "express";
import { WorkflowService } from "../services/workflow.service.js";
import { AppError } from "../middlewares/error.middleware.js";

export async function getPendingTasks(req: Request, res: Response): Promise<void> {
  let limit = 100;
  const rawLimit = req.query["limit"];
  if (rawLimit !== undefined && rawLimit !== "") {
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200) {
      throw new AppError(422, "VALIDATION_FAILED", "Tham số limit phải là số nguyên từ 1 đến 200.");
    }
    limit = parsed;
  }

  const tasks = await WorkflowService.getPendingTasks(req.user!, limit);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: tasks,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function getInstanceDetails(req: Request, res: Response): Promise<void> {
  const instanceId = String(req.params["id"]);
  const detail = await WorkflowService.getInstanceDetails(instanceId, req.user!);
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

export async function approveStep(req: Request, res: Response): Promise<void> {
  const stepId = String(req.params["id"]);
  const { comment } = req.body;

  await WorkflowService.approveStep(stepId, req.user!, comment);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: { message: "Phê duyệt bước thành công." },
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function rejectStep(req: Request, res: Response): Promise<void> {
  const stepId = String(req.params["id"]);
  const { reason } = req.body;

  await WorkflowService.rejectStep(stepId, req.user!, reason);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: { message: "Đã từ chối đơn thành công." },
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}
