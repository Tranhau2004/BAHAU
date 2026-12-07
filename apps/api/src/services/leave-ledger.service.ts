import { prisma, Prisma } from "@bahau/database";
import { AppError } from "../middlewares/error.middleware.js";
import type { LeaveBalanceDto, LeaveLedgerEntryDto } from "@bahau/contracts";

export type LeaveDbClient = Prisma.TransactionClient | typeof prisma;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getCurrentVnYear(): number {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).getUTCFullYear();
}

function isDbConnectionError(err: any): boolean {
  return Boolean(
    err?.code === "P1001" ||
      err?.code === "P1002" ||
      err?.code === "P1008" ||
      err?.message?.includes("connect") ||
      err?.message?.includes("Can't reach database")
  );
}

function roundHalfDays(value: number): number {
  return Math.round(value * 10) / 10;
}

function assertValidLeaveDays(days: number): void {
  if (!Number.isFinite(days) || days < 0.5 || days > 365 || Math.abs(days * 2 - Math.round(days * 2)) >= 1e-9) {
    throw new AppError(422, "VALIDATION_FAILED", "Số ngày phép phải từ 0.5 đến 365 và là bội số của 0.5.");
  }
}

async function lockEmployeeInTx(db: LeaveDbClient, employeeId: string): Promise<void> {
  if (UUID_REGEX.test(employeeId) && typeof (db as any).$executeRaw === "function") {
    await (db as Prisma.TransactionClient).$executeRaw`SELECT id FROM employees WHERE id = ${employeeId}::uuid FOR UPDATE`;
  }
}

async function withLedgerTransaction<T>(
  db: LeaveDbClient,
  fn: (tx: LeaveDbClient) => Promise<T>
): Promise<T> {
  if (db === prisma && typeof prisma.$transaction === "function") {
    return await prisma.$transaction(async (tx) => fn(tx));
  }
  return await fn(db);
}

interface RequestLedgerTotals {
  held: number;
  used: number;
  restored: number;
}

function computeNetHeldAndUsed(entries: Array<{ action: string; amount: any; referenceLeaveRequestId: string | null }>): {
  totalGranted: number;
  carriedForward: number;
  used: number;
  pendingHold: number;
  expired: number;
  rawRemaining: number;
} {
  let totalGranted = 0;
  let carriedForward = 0;
  let expired = 0;
  let unreferencedRestore = 0;

  const byRequest = new Map<string, RequestLedgerTotals>();
  let unreferencedHold = 0;
  let unreferencedUse = 0;

  for (const entry of entries) {
    const amt = Number(entry.amount);
    if (!Number.isFinite(amt) || amt <= 0) continue;

    switch (entry.action) {
      case "GRANT_ANNUAL":
        totalGranted = roundHalfDays(totalGranted + amt);
        break;
      case "CARRY_FORWARD":
        carriedForward = roundHalfDays(carriedForward + amt);
        break;
      case "EXPIRE":
        expired = roundHalfDays(expired + amt);
        break;
      case "HOLD":
      case "USE":
      case "RESTORE":
      case "REVERSAL": {
        if (entry.referenceLeaveRequestId) {
          const agg = byRequest.get(entry.referenceLeaveRequestId) || { held: 0, used: 0, restored: 0 };
          if (entry.action === "HOLD") agg.held = roundHalfDays(agg.held + amt);
          else if (entry.action === "USE") agg.used = roundHalfDays(agg.used + amt);
          else /* RESTORE or REVERSAL */ agg.restored = roundHalfDays(agg.restored + amt);
          byRequest.set(entry.referenceLeaveRequestId, agg);
        } else {
          if (entry.action === "HOLD") unreferencedHold = roundHalfDays(unreferencedHold + amt);
          else if (entry.action === "USE") unreferencedUse = roundHalfDays(unreferencedUse + amt);
          else unreferencedRestore = roundHalfDays(unreferencedRestore + amt);
        }
        break;
      }
      default:
        break;
    }
  }

  let pendingHold = 0;
  let used = 0;

  // Per-request RESTORE offsets HOLD first, then USE (capped so RESTORE can never create negative holds or double-refunds)
  for (const agg of byRequest.values()) {
    const holdRestored = Math.min(agg.held, agg.restored);
    const remainingRestore = roundHalfDays(agg.restored - holdRestored);
    const useRestored = Math.min(agg.used, remainingRestore);
    pendingHold = roundHalfDays(pendingHold + (agg.held - holdRestored));
    used = roundHalfDays(used + (agg.used - useRestored));
  }

  const unrefHoldRestored = Math.min(unreferencedHold, unreferencedRestore);
  const unrefRemainingRestore = roundHalfDays(unreferencedRestore - unrefHoldRestored);
  const unrefUseRestored = Math.min(unreferencedUse, unrefRemainingRestore);
  pendingHold = roundHalfDays(pendingHold + (unreferencedHold - unrefHoldRestored));
  used = roundHalfDays(used + (unreferencedUse - unrefUseRestored));

  const rawRemaining = roundHalfDays(totalGranted + carriedForward - used - pendingHold - expired);

  return {
    totalGranted,
    carriedForward,
    used,
    pendingHold,
    expired,
    rawRemaining,
  };
}

async function getRequestNetState(
  employeeId: string,
  leaveRequestId: string,
  year: number,
  db: LeaveDbClient
): Promise<{ netHeld: number; netUsed: number }> {
  const entries = await db.leaveLedger.findMany({
    where: {
      employeeId,
      year,
      referenceLeaveRequestId: leaveRequestId,
    },
    orderBy: { createdAt: "asc" },
  });

  let held = 0;
  let used = 0;
  let restored = 0;
  for (const e of entries) {
    const amt = Number(e.amount);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    if (e.action === "HOLD") held = roundHalfDays(held + amt);
    else if (e.action === "USE") used = roundHalfDays(used + amt);
    else if (e.action === "RESTORE" || e.action === "REVERSAL") restored = roundHalfDays(restored + amt);
  }

  const holdRestored = Math.min(held, restored);
  const remainingRestore = roundHalfDays(restored - holdRestored);
  const useRestored = Math.min(used, remainingRestore);

  return {
    netHeld: Math.max(0, roundHalfDays(held - holdRestored)),
    netUsed: Math.max(0, roundHalfDays(used - useRestored)),
  };
}

export class LeaveLedgerService {
  private static async getRawBalance(
    employeeId: string,
    year = getCurrentVnYear(),
    db: LeaveDbClient = prisma
  ): Promise<LeaveBalanceDto & { rawRemaining: number }> {
    try {
      const entries = await db.leaveLedger.findMany({
        where: {
          employeeId,
          year,
        },
        orderBy: { createdAt: "asc" },
      });

      const summary = computeNetHeldAndUsed(entries);

      return {
        year,
        totalGranted: summary.totalGranted,
        carriedForward: summary.carriedForward,
        used: summary.used,
        pendingHold: summary.pendingHold,
        remaining: Math.max(0, summary.rawRemaining),
        rawRemaining: summary.rawRemaining,
      };
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối tới cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Tính toán số dư ngày phép hiện tại của nhân sự từ sổ cái bất biến (Double-entry Ledger)
   */
  public static async getBalance(
    employeeId: string,
    year = getCurrentVnYear(),
    db: LeaveDbClient = prisma
  ): Promise<LeaveBalanceDto> {
    const { rawRemaining: _raw, ...dto } = await this.getRawBalance(employeeId, year, db);
    return dto;
  }

  /**
   * Lấy lịch sử biến động sổ cái ngày phép của nhân sự (có giới hạn phân trang an toàn)
   */
  public static async getLedgerHistory(
    employeeId: string,
    year = getCurrentVnYear(),
    db: LeaveDbClient = prisma,
    limit = 100,
    page = 1
  ): Promise<LeaveLedgerEntryDto[]> {
    const safeLimit = Math.min(200, Math.max(1, Math.floor(limit || 100)));
    const safePage = Math.min(1000, Math.max(1, Math.floor(page || 1)));
    const skip = (safePage - 1) * safeLimit;

    try {
      const entries = await db.leaveLedger.findMany({
        where: {
          employeeId,
          year,
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: safeLimit,
      });

      return entries.map((entry) => ({
        id: entry.id,
        employeeId: entry.employeeId,
        year: entry.year,
        action: entry.action as any,
        amount: Number(entry.amount),
        balanceAfter: Number(entry.balanceAfter),
        referenceLeaveRequestId: entry.referenceLeaveRequestId || null,
        note: entry.note || null,
        createdAt: entry.createdAt.toISOString(),
      }));
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối tới cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Ghi nhận giao dịch TẠM GIỮ số ngày phép khi nộp đơn (HOLD)
   */
  public static async recordHold(
    employeeId: string,
    days: number,
    leaveRequestId: string,
    year = getCurrentVnYear(),
    db: LeaveDbClient = prisma
  ): Promise<void> {
    assertValidLeaveDays(days);

    try {
      await withLedgerTransaction(db, async (tx) => {
        await lockEmployeeInTx(tx, employeeId);

        const reqState = await getRequestNetState(employeeId, leaveRequestId, year, tx);
        if (reqState.netHeld > 0 || reqState.netUsed > 0) {
          throw new AppError(409, "CONFLICT_STATE", "Đơn nghỉ phép này đã được tạm giữ hoặc trừ phép trên sổ cái.");
        }

        const balance = await this.getRawBalance(employeeId, year, tx);
        if (balance.rawRemaining <= 0 || balance.rawRemaining < days) {
          throw new AppError(
            422,
            "INSUFFICIENT_LEAVE_BALANCE",
            `Số dư phép năm không đủ. Bạn còn ${balance.remaining} ngày khả dụng nhưng yêu cầu nghỉ ${days} ngày.`
          );
        }

        await tx.leaveLedger.create({
          data: {
            employeeId,
            year,
            action: "HOLD",
            amount: days,
            balanceAfter: Math.max(0, roundHalfDays(balance.rawRemaining - days)),
            referenceLeaveRequestId: leaveRequestId,
            note: `Tạm giữ ${days} ngày cho đơn nghỉ phép ${leaveRequestId}`,
          },
        });
      });
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối tới cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Ghi nhận TRỪ PHÉP CHÍNH THỨC khi đơn duyệt xong cấp cuối (USE) - Idempotent
   */
  public static async recordUse(
    employeeId: string,
    days: number,
    leaveRequestId: string,
    year = getCurrentVnYear(),
    db: LeaveDbClient = prisma
  ): Promise<void> {
    assertValidLeaveDays(days);

    try {
      await withLedgerTransaction(db, async (tx) => {
        await lockEmployeeInTx(tx, employeeId);

        const reqState = await getRequestNetState(employeeId, leaveRequestId, year, tx);
        if (reqState.netUsed > 0) {
          // Idempotent guard: already converted HOLD -> USE for this leaveRequestId
          return;
        }

        const balance = await this.getRawBalance(employeeId, year, tx);
        const heldForRequest = Math.min(days, reqState.netHeld);
        const effectiveAvailable = roundHalfDays(balance.rawRemaining + heldForRequest);

        if (effectiveAvailable < days) {
          throw new AppError(
            422,
            "INSUFFICIENT_LEAVE_BALANCE",
            `Số dư phép năm ${year} không đủ để phê duyệt (${Math.max(0, effectiveAvailable)} ngày khả dụng, cần ${days} ngày).`
          );
        }

        if (heldForRequest > 0) {
          // 1. Giải phóng HOLD
          await tx.leaveLedger.create({
            data: {
              employeeId,
              year,
              action: "RESTORE",
              amount: heldForRequest,
              balanceAfter: Math.max(0, roundHalfDays(balance.rawRemaining + heldForRequest)),
              referenceLeaveRequestId: leaveRequestId,
              note: `Giải phóng tạm giữ cho đơn đã duyệt ${leaveRequestId}`,
            },
          });
        }

        // 2. Trừ phép chính thức
        await tx.leaveLedger.create({
          data: {
            employeeId,
            year,
            action: "USE",
            amount: days,
            balanceAfter: Math.max(0, roundHalfDays(effectiveAvailable - days)),
            referenceLeaveRequestId: leaveRequestId,
            note: `Trừ ${days} ngày phép năm đã phê duyệt hoàn tất`,
          },
        });
      });
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối tới cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Giải phóng ngày phép bị tạm giữ khi đơn bị từ chối hoặc hủy (RESTORE) - Idempotent
   */
  public static async releaseHold(
    employeeId: string,
    days: number,
    leaveRequestId: string,
    year = getCurrentVnYear(),
    db: LeaveDbClient = prisma
  ): Promise<void> {
    assertValidLeaveDays(days);

    try {
      await withLedgerTransaction(db, async (tx) => {
        await lockEmployeeInTx(tx, employeeId);

        const reqState = await getRequestNetState(employeeId, leaveRequestId, year, tx);
        if (reqState.netHeld <= 0) {
          // Idempotent guard: nothing currently held for this request (already released or never held)
          return;
        }

        const amountToRestore = Math.min(days, reqState.netHeld);
        const balance = await this.getRawBalance(employeeId, year, tx);

        await tx.leaveLedger.create({
          data: {
            employeeId,
            year,
            action: "RESTORE",
            amount: amountToRestore,
            balanceAfter: Math.max(0, roundHalfDays(balance.rawRemaining + amountToRestore)),
            referenceLeaveRequestId: leaveRequestId,
            note: `Hoàn trả số ngày tạm giữ do đơn bị từ chối/hủy ${leaveRequestId}`,
          },
        });
      });
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối tới cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Hoàn trả ngày phép khi hủy đơn ĐÃ PHÊ DUYỆT (APPROVED -> CANCELLED) - Tuyệt đối Idempotent (chống hoàn trả 2 lần)
   */
  public static async reverseApprovedUse(
    employeeId: string,
    days: number,
    leaveRequestId: string,
    year = getCurrentVnYear(),
    db: LeaveDbClient = prisma
  ): Promise<void> {
    assertValidLeaveDays(days);

    try {
      await withLedgerTransaction(db, async (tx) => {
        await lockEmployeeInTx(tx, employeeId);

        const reqState = await getRequestNetState(employeeId, leaveRequestId, year, tx);
        const totalReversible = roundHalfDays(reqState.netHeld + reqState.netUsed);
        if (totalReversible <= 0) {
          // Idempotent guard: already reversed or nothing to reverse
          return;
        }

        const amountToRestore = Math.min(days, totalReversible);
        const balance = await this.getRawBalance(employeeId, year, tx);

        await tx.leaveLedger.create({
          data: {
            employeeId,
            year,
            action: "REVERSAL",
            amount: amountToRestore,
            balanceAfter: Math.max(0, roundHalfDays(balance.rawRemaining + amountToRestore)),
            referenceLeaveRequestId: leaveRequestId,
            note: `Hoàn trả ngày phép do hủy đơn đã duyệt ${leaveRequestId}`,
          },
        });
      });
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối tới cơ sở dữ liệu.");
      }
      throw err;
    }
  }
}
