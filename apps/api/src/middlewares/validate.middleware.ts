import { Request, Response, NextFunction } from "express";
import { ZodTypeAny } from "zod";
import { AppError } from "./error.middleware.js";

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_SANITIZE_DEPTH = 20;

function assertSafeInput(value: unknown, depth = 0): void {
  if (depth > MAX_SANITIZE_DEPTH) {
    throw new AppError(422, "VALIDATION_FAILED", "Cấu trúc dữ liệu lồng nhau vượt quá giới hạn cho phép.");
  }
  if (value === null || typeof value !== "object") {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      assertSafeInput(item, depth + 1);
    }
    return;
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (DANGEROUS_KEYS.has(key)) {
      throw new AppError(422, "VALIDATION_FAILED", `Dữ liệu chứa khóa không hợp lệ ('${key}').`);
    }
    assertSafeInput((value as Record<string, unknown>)[key], depth + 1);
  }
}

function cloneSafePlain<T>(value: T, depth = 0): T {
  if (depth > MAX_SANITIZE_DEPTH || value === null || typeof value !== "object") {
    return value;
  }
  if (value instanceof Date) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneSafePlain(item, depth + 1)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (!DANGEROUS_KEYS.has(key)) {
      clean[key] = cloneSafePlain(val, depth + 1);
    }
  }
  return clean as T;
}

export function validateBody(schema: ZodTypeAny) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      assertSafeInput(req.body);
      const parsed = await schema.parseAsync(req.body);
      req.body = cloneSafePlain(parsed);
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function validateQuery(schema: ZodTypeAny) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      assertSafeInput(req.query);
      const parsed = await schema.parseAsync(req.query);
      req.query = cloneSafePlain(parsed);
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function validateParams(schema: ZodTypeAny) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      assertSafeInput(req.params);
      const parsed = await schema.parseAsync(req.params);
      req.params = cloneSafePlain(parsed);
      next();
    } catch (err) {
      next(err);
    }
  };
}
