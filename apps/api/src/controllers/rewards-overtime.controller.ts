import { Request, Response } from "express";
import { RewardsOvertimeService } from "../services/rewards-overtime.service.js";
import { AppError } from "../middlewares/error.middleware.js";

function meta(req: Request) {
  return {
    timestamp: new Date().toISOString(),
    requestId: req.id || "00000000-0000-0000-0000-000000000000",
  };
}

export async function getRewardsOvertimeSummary(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
  const month = req.query["month"] !== undefined ? Number(req.query["month"]) : 9;
  const year = req.query["year"] !== undefined ? Number(req.query["year"]) : 2026;
  const summary = await RewardsOvertimeService.getSummary(month, year, req.user);
  res.status(200).json({ success: true, data: summary, meta: meta(req) });
}

export async function listRewards(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
  const items = await RewardsOvertimeService.listRewards(req.query as any, req.user);
  res.status(200).json({ success: true, data: items, meta: meta(req) });
}

export async function createReward(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
  const created = await RewardsOvertimeService.createReward(req.body, req.user);
  res.status(201).json({ success: true, data: created, meta: meta(req) });
}

export async function approveReward(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
  const id = String(req.params["id"] || "");
  const updated = await RewardsOvertimeService.approveReward(
    id,
    req.user,
    req.body?.decisionNumber
  );
  res.status(200).json({ success: true, data: updated, meta: meta(req) });
}

export async function rejectReward(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
  const id = String(req.params["id"] || "");
  const updated = await RewardsOvertimeService.rejectReward(
    id,
    req.user,
    req.body?.reason || req.body?.note
  );
  res.status(200).json({ success: true, data: updated, meta: meta(req) });
}

export async function deleteReward(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
  const id = String(req.params["id"] || "");
  const deleted = await RewardsOvertimeService.deleteReward(id, req.user);
  res.status(200).json({ success: true, data: deleted, meta: meta(req) });
}

export async function listOvertimes(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
  const items = await RewardsOvertimeService.listOvertimes(req.query as any, req.user);
  res.status(200).json({ success: true, data: items, meta: meta(req) });
}

export async function estimateOvertime(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
  const estimate = await RewardsOvertimeService.estimateOvertime(req.body, req.user);
  res.status(200).json({ success: true, data: estimate, meta: meta(req) });
}

export async function createOvertime(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
  const created = await RewardsOvertimeService.createOvertime(req.body, req.user);
  res.status(201).json({ success: true, data: created, meta: meta(req) });
}

export async function approveOvertime(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
  const id = String(req.params["id"] || "");
  const updated = await RewardsOvertimeService.approveOvertime(id, req.user);
  res.status(200).json({ success: true, data: updated, meta: meta(req) });
}

export async function rejectOvertime(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
  const id = String(req.params["id"] || "");
  const updated = await RewardsOvertimeService.rejectOvertime(
    id,
    req.user,
    req.body?.reason || req.body?.note
  );
  res.status(200).json({ success: true, data: updated, meta: meta(req) });
}

export async function deleteOvertime(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
  const id = String(req.params["id"] || "");
  const deleted = await RewardsOvertimeService.deleteOvertime(id, req.user);
  res.status(200).json({ success: true, data: deleted, meta: meta(req) });
}
