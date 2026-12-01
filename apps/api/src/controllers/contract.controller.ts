import { Request, Response } from "express";
import { z } from "zod";
import { ContractService } from "../services/contract.service.js";
import { AppError } from "../middlewares/error.middleware.js";

const uuidParamSchema = z.string().uuid("Mã hợp đồng không đúng định dạng UUID.");

function parseContractIdParam(rawId: unknown): string {
  const parsed = uuidParamSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new AppError(422, "VALIDATION_FAILED", parsed.error.issues[0]?.message || "Mã hợp đồng không hợp lệ.");
  }
  return parsed.data;
}

export async function getContracts(req: Request, res: Response): Promise<void> {
  const result = await ContractService.getContracts(req.query as any, req.user);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: result.items,
    pagination: result.pagination,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function getContractAlertSummary(req: Request, res: Response): Promise<void> {
  const summary = await ContractService.getContractAlertSummary(req.user);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: summary,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function getContractById(req: Request, res: Response): Promise<void> {
  const id = parseContractIdParam(req.params["id"]);
  const detail = await ContractService.getContractById(id, req.user);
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

export async function createContract(req: Request, res: Response): Promise<void> {
  const created = await ContractService.createContract(req.body, req.user);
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

export async function updateContract(req: Request, res: Response): Promise<void> {
  const id = parseContractIdParam(req.params["id"]);
  const updated = await ContractService.updateContract(id, req.body, req.user);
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

export async function signContract(req: Request, res: Response): Promise<void> {
  const id = parseContractIdParam(req.params["id"]);
  const signed = await ContractService.signContract(id, req.body, req.user);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: signed,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function terminateContract(req: Request, res: Response): Promise<void> {
  const id = parseContractIdParam(req.params["id"]);
  const terminated = await ContractService.terminateContract(id, req.body, req.user);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(200).json({
    success: true,
    data: terminated,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}

export async function renewContract(req: Request, res: Response): Promise<void> {
  const id = parseContractIdParam(req.params["id"]);
  const renewed = await ContractService.renewContract(id, req.body, req.user);
  const requestId = req.id || "00000000-0000-0000-0000-000000000000";

  res.status(201).json({
    success: true,
    data: renewed,
    meta: {
      timestamp: new Date().toISOString(),
      requestId,
    },
  });
}
