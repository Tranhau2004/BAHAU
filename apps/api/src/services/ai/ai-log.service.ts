import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AppError } from "../../middlewares/error.middleware.js";
import type { AdminReplyItem, AgentProposedAction, AiConversationSession, AiSessionTurn } from "./ai-types.js";
import { AiLeaveDraftPayloadSchema } from "@bahau/contracts";
import { sanitizeLeaveDraftReason } from "./supervisor-guardrail.js";

export type { AdminReplyItem, AiConversationSession, AiSessionTurn };

const MAX_SESSIONS = 100;
type DraftAction = Exclude<AgentProposedAction, { type: "NAVIGATE" }>;

function draftKey(action: DraftAction) {
  if (action.type === "ATTENDANCE_ADJUSTMENT_DRAFT") {
    const { workDate, requestedCheckIn, requestedCheckOut, reason } = action.payload;
    return JSON.stringify([action.type, workDate, requestedCheckIn || "", requestedCheckOut || "", reason.trim()]);
  }
  const parsed = AiLeaveDraftPayloadSchema.safeParse(action.payload);
  if (!parsed.success) return undefined;
  const { leaveType, startDate, endDate, totalDays, reason, substituteEmployeeId } = parsed.data;
  return JSON.stringify([action.type, leaveType, startDate, endDate, totalDays, sanitizeLeaveDraftReason(reason), substituteEmployeeId || ""]);
}

function reconcileSubmittedDrafts(session: AiConversationSession) {
  const pending: DraftAction[] = [];
  const resolved = new Set<string>();
  for (const turn of session.turns) {
    for (const action of turn.proposedActions ?? []) {
      if (action.type === "NAVIGATE") continue;
      if (action.status === "SUBMITTED" && action.createdRecordId) {
        if (turn.modelUsed === "bahau-workflow" && !resolved.has(action.createdRecordId)) {
          const key = draftKey(action);
          const original = key && [...pending].reverse().find((draft) =>
            (!draft.status || draft.status === "CONFIRMATION_REQUIRED") && draftKey(draft) === key
          );
          if (original) {
            original.status = "SUBMITTED";
            original.createdRecordId = action.createdRecordId;
          }
        }
        resolved.add(action.createdRecordId);
      } else if (!action.status || action.status === "CONFIRMATION_REQUIRED") {
        pending.push(action);
      }
    }
  }
}

export interface SessionUserMeta {
  userId?: string | null;
  userEmail?: string | null;
  userName?: string | null;
}

export class AiLogService {
  private sessionsMap = new Map<string, AiConversationSession>();
  private readonly activeChats = new Map<string, { userId: string; count: number }>();
  private readonly activeDrafts = new Set<string>();
  private readonly filePath: string;

  constructor(filePath?: string) {
    this.filePath =
      filePath ?? process.env.BAHAU_AI_LOG_PATH ?? join(process.cwd(), ".data", "ai-sessions.json");
    this.loadSessions();
  }

  getSessionOwner(sessionId: string): string | null {
    return (
      this.getSession(sessionId)?.userId ??
      this.activeChats.get(sessionId)?.userId ??
      (sessionId.startsWith("user:") ? sessionId.slice("user:".length) : null)
    );
  }

  assertCanChat(sessionId: string, userId: string): void {
    const owner = this.getSessionOwner(sessionId);
    if (owner !== null && owner !== userId) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền gửi tin nhắn vào phiên hội thoại này.");
    }
  }

  async withChatSession<T>(sessionId: string, userId: string, operation: () => Promise<T>): Promise<T> {
    this.assertCanChat(sessionId, userId);
    const claim = this.activeChats.get(sessionId) ?? { userId, count: 0 };
    claim.count++;
    this.activeChats.set(sessionId, claim);
    try {
      return await operation();
    } finally {
      claim.count--;
      if (claim.count === 0) this.activeChats.delete(sessionId);
    }
  }

  recordTurn(
    sessionId: string,
    turnData: Omit<AiSessionTurn, "id" | "turnIndex" | "timestamp">,
    userMeta?: SessionUserMeta,
    clientTurnId?: string
  ): AiConversationSession {
    const cleanSessionId = sessionId.trim() || "session_guest_default";
    if (userMeta?.userId) this.assertCanChat(cleanSessionId, userMeta.userId);
    const now = new Date().toISOString();

    const session =
      this.sessionsMap.get(cleanSessionId) ??
      this.createEmptySession(cleanSessionId, turnData.modelUsed, now, userMeta);

    if (clientTurnId && session.turns.some((turn) => turn.id === clientTurnId)) return session;
    const newTurn: AiSessionTurn = {
      id: clientTurnId ?? `turn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      turnIndex: session.turns.length + 1,
      timestamp: now,
      ...turnData,
    };

    session.turns.push(newTurn);
    if (newTurn.modelUsed === "bahau-workflow" && newTurn.proposedActions?.length) {
      reconcileSubmittedDrafts(session);
    }
    session.turnsCount = session.turns.length;
    session.updatedAt = now;
    session.lastModelUsed = turnData.modelUsed;
    if (userMeta?.userId) session.userId = userMeta.userId;
    if (userMeta?.userEmail !== undefined) session.userEmail = userMeta.userEmail;
    if (userMeta?.userName !== undefined) session.userName = userMeta.userName;

    this.sessionsMap.set(cleanSessionId, session);
    this.persistSessions();
    return session;
  }

  private getPendingDraft(sessionId: string, userId: string, turnId: string, type: DraftAction["type"], actionIndex?: number) {
    this.assertCanChat(sessionId, userId);
    const session = this.sessionsMap.get(sessionId);
    if (session && session.userId !== userId) {
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thay đổi đơn nháp này.");
    }
    const actions = session?.turns.find((turn) => turn.id === turnId)?.proposedActions;
    const index = actionIndex ?? actions?.findIndex((proposal) => proposal.type === type);
    const action = index === undefined ? undefined : actions?.[index];
    if (!session || !action || action.type !== type) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Không tìm thấy thẻ đơn nháp trong cuộc trò chuyện.");
    }
    const key = `${sessionId}:${turnId}:${index}`;
    if (this.activeDrafts.has(key) || (action.status && action.status !== "CONFIRMATION_REQUIRED")) {
      throw new AppError(409, "CONFLICT", "Đơn nháp này đã được xử lý hoặc đang được gửi.");
    }
    return { session, action, key };
  }

  async submitDraft<T extends { proposedActions?: AgentProposedAction[] }>(
    sessionId: string,
    userId: string,
    turnId: string,
    type: DraftAction["type"],
    actionIndex: number | undefined,
    submit: (action: DraftAction) => Promise<T>
  ) {
    const { session, action, key } = this.getPendingDraft(sessionId, userId, turnId, type, actionIndex);
    this.activeDrafts.add(key);
    try {
      const response = await submit(action);
      const submitted = response.proposedActions?.find(
        (proposal): proposal is DraftAction => proposal.type === type && proposal.status === "SUBMITTED"
      );
      if (submitted?.createdRecordId) {
        action.status = "SUBMITTED";
        action.createdRecordId = submitted.createdRecordId;
        session.updatedAt = new Date().toISOString();
        this.persistSessions();
      }
      return response;
    } finally {
      this.activeDrafts.delete(key);
    }
  }

  cancelDraft(sessionId: string, userId: string, turnId: string, type: DraftAction["type"], actionIndex?: number) {
    const { session, action } = this.getPendingDraft(sessionId, userId, turnId, type, actionIndex);
    action.status = "CANCELLED";
    session.updatedAt = new Date().toISOString();
    this.persistSessions();
  }

  markEscalated(
    sessionId: string,
    opts?: {
      customerContact?: string | null;
      reason?: string | null;
      userMeta?: SessionUserMeta;
    }
  ): AiConversationSession {
    const cleanId = sessionId.trim() || "session_guest_default";
    if (opts?.userMeta?.userId) this.assertCanChat(cleanId, opts.userMeta.userId);
    const now = new Date().toISOString();
    const session =
      this.sessionsMap.get(cleanId) ??
      this.createEmptySession(cleanId, "human-handoff", now, opts?.userMeta);

    session.needsHumanSupport = true;
    session.escalatedAt = session.escalatedAt ?? now;
    if (opts?.customerContact?.trim()) session.customerContact = opts.customerContact.trim();
    if (opts?.reason?.trim()) session.escalationReason = opts.reason.trim();
    if (opts?.userMeta?.userId) session.userId = opts.userMeta.userId;
    if (opts?.userMeta?.userEmail !== undefined) session.userEmail = opts.userMeta.userEmail;
    if (opts?.userMeta?.userName !== undefined) session.userName = opts.userMeta.userName;
    session.adminReplies = session.adminReplies ?? [];
    session.updatedAt = now;

    this.sessionsMap.set(cleanId, session);
    this.persistSessions();
    return session;
  }

  addAdminReply(
    sessionId: string,
    opts: { sender: string; message: string; resolveEscalation?: boolean }
  ): AiConversationSession | null {
    const session = this.sessionsMap.get(sessionId);
    if (!session) return null;

    const now = new Date().toISOString();
    const item: AdminReplyItem = {
      id: `reply_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now,
      sender: opts.sender,
      message: opts.message.trim(),
    };

    session.adminReplies = [...(session.adminReplies ?? []), item];
    if (opts.resolveEscalation === true) {
      session.needsHumanSupport = false;
    }
    session.updatedAt = now;

    this.sessionsMap.set(sessionId, session);
    this.persistSessions();
    return session;
  }

  getSessions(limit = 50): AiConversationSession[] {
    const list = Array.from(this.sessionsMap.values());
    list.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return list.slice(0, limit);
  }

  getSession(sessionId: string): AiConversationSession | null {
    return this.sessionsMap.get(sessionId) ?? null;
  }

  clearSessions(): void {
    this.sessionsMap.clear();
    this.persistSessions();
  }

  deleteSession(sessionId: string): boolean {
    const deleted = this.sessionsMap.delete(sessionId);
    if (deleted) this.persistSessions();
    return deleted;
  }

  private createEmptySession(
    sessionId: string,
    lastModelUsed: string,
    now: string,
    userMeta?: SessionUserMeta
  ): AiConversationSession {
    return {
      sessionId,
      userId: userMeta?.userId ?? null,
      userEmail: userMeta?.userEmail ?? null,
      userName: userMeta?.userName ?? null,
      createdAt: now,
      updatedAt: now,
      turnsCount: 0,
      lastModelUsed,
      turns: [],
      needsHumanSupport: false,
      escalatedAt: null,
      escalationReason: null,
      customerContact: null,
      adminReplies: [],
    };
  }

  private loadSessions(): void {
    try {
      if (!existsSync(this.filePath)) return;
      const raw = readFileSync(this.filePath, "utf-8");
      const parsed = JSON.parse(raw) as AiConversationSession[];
      if (Array.isArray(parsed)) {
        for (const s of parsed) {
          if (s.sessionId && Array.isArray(s.turns)) {
            reconcileSubmittedDrafts(s);
            this.sessionsMap.set(s.sessionId, s);
          }
        }
      }
    } catch {
      this.sessionsMap.clear();
    }
  }

  private persistSessions(): void {
    try {
      const dir = dirname(this.filePath);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      const list = Array.from(this.sessionsMap.values())
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        .slice(0, MAX_SESSIONS);
      writeFileSync(this.filePath, JSON.stringify(list, null, 2), "utf-8");
    } catch {
      // Ignore file persistence errors
    }
  }
}

export const aiLogService = new AiLogService();
