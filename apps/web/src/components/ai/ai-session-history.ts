"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  getAiAuthHeaders,
  type AgentProposedAction,
  type AiChatResponsePayload,
} from "./ai-stream-client";

export interface AiSessionMessage {
  id: string;
  draftTurnId?: string;
  role: "user" | "assistant" | "admin";
  content: string;
  timestamp: string;
  authorName?: string;
  sources?: AiChatResponsePayload["sources"];
  draftProposal?: AiChatResponsePayload["draftProposal"];
  toolTraces?: AiChatResponsePayload["toolTraces"];
  proposedActions?: AgentProposedAction[];
  quickFollowUps?: string[];
  meta?: AiChatResponsePayload["meta"];
  excludeFromHistory?: boolean;
}

interface StoredTurn extends Omit<AiSessionMessage, "role" | "content" | "timestamp"> {
  timestamp?: string;
  createdAt?: string;
  userMessage: string;
  assistantReply: string;
  modelUsed: string;
  fallbackTier: number;
  latencyMs: number;
}

type StoredMessage = Omit<AiSessionMessage, "timestamp"> & { timestamp?: string; createdAt?: string };

export interface StoredSession {
  turns?: Array<StoredTurn | StoredMessage>;
  messages?: StoredMessage[];
  updatedAt?: string;
  needsHumanSupport?: boolean;
  escalated?: boolean;
  adminReplies?: Array<{ id: string; message: string; sender: string; timestamp: string }>;
}

export type AiDraftActionType = "LEAVE_DRAFT" | "ATTENDANCE_ADJUSTMENT_DRAFT";
const AI_SESSION_UPDATED = "bahau:ai-session-updated";

export function getAiSessionId(userId: string) {
  try {
    const existing = window.sessionStorage.getItem(`bahau_ai_session_id:${userId}`);
    if (existing?.trim()) return existing.trim();
  } catch {
    // The shared default also works when browser storage is disabled.
  }
  return `drawer-${userId}`;
}

export function createAiTurnId() {
  return `chat_${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

export function notifyAiSessionUpdated() {
  window.dispatchEvent(new Event(AI_SESSION_UPDATED));
}

export function formatAiTime(value?: string) {
  const date = value ? new Date(value) : new Date();
  return (Number.isNaN(date.getTime()) ? new Date() : date).toLocaleTimeString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function cancelAiDraft(sessionId: string, turnId: string, actionType: AiDraftActionType, actionIndex?: number) {
  const response = await fetch("/api/v1/ai/session/draft/cancel", {
    method: "POST",
    credentials: "include",
    headers: getAiAuthHeaders(true),
    body: JSON.stringify({ sessionId, turnId, actionType, actionIndex }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.success !== true) {
    throw new Error(result?.error?.message || "Không thể hủy đơn nháp. Vui lòng thử lại.");
  }
}

export function getSessionMessages(session: StoredSession, formatTimestamp = formatAiTime) {
  const timeline: Array<{ time: number; message: AiSessionMessage }> = [];
  const turns = session.turns ?? session.messages ?? [];
  for (const [index, turn] of turns.entries()) {
    const rawTime = turn.timestamp || turn.createdAt;
    const time = Date.parse(rawTime ?? "") || index;
    const timestamp = formatTimestamp(rawTime);
    if ("role" in turn) {
      timeline.push({ time, message: { ...turn, id: turn.id || `legacy-${index}`, timestamp } });
      continue;
    }
    if (turn.userMessage?.trim()) {
      timeline.push({
        time,
        message: { id: `${turn.id}-user`, role: "user", content: turn.userMessage, timestamp },
      });
    }
    if (turn.assistantReply?.trim() || turn.toolTraces?.length || turn.proposedActions?.length) {
      timeline.push({
        time,
        message: {
          id: `${turn.id}-assistant`,
          draftTurnId: turn.id,
          role: "assistant",
          content: turn.assistantReply ?? "",
          timestamp,
          sources: turn.sources,
          toolTraces: turn.toolTraces,
          proposedActions: turn.proposedActions,
          quickFollowUps: turn.quickFollowUps,
          meta: turn.meta ?? {
            modelUsed: turn.modelUsed,
            fallbackTier: turn.fallbackTier,
            latencyMs: turn.latencyMs,
          },
        },
      });
    }
  }
  for (const reply of session.adminReplies ?? []) {
    timeline.push({
      time: Date.parse(reply.timestamp) || 0,
      message: {
        id: `admin:${reply.id}`,
        role: "admin",
        content: reply.message,
        authorName: reply.sender,
        timestamp: formatTimestamp(reply.timestamp),
        excludeFromHistory: true,
      },
    });
  }
  return timeline.sort((left, right) => left.time - right.time).map(({ message }) => message);
}

export function useAiSessionHistory(
  userId: string,
  setMessages: Dispatch<SetStateAction<AiSessionMessage[]>>,
  enabled = true
) {
  const [isEscalated, setIsEscalated] = useState(false);
  const requestVersion = useRef(0);
  const lastRevision = useRef<string | undefined>(undefined);

  const syncSession = useCallback(async () => {
    const version = ++requestVersion.current;
    try {
      const response = await fetch(
        `/api/v1/ai/session?sessionId=${encodeURIComponent(getAiSessionId(userId))}`,
        { credentials: "include", headers: getAiAuthHeaders(), cache: "no-store" }
      );
      const result = await response.json();
      if (version !== requestVersion.current || !response.ok || !result?.success || !result.data) return;
      const session: StoredSession = result.data;
      setIsEscalated(Boolean(session.needsHumanSupport || session.escalated));
      const revision = session.updatedAt && [
        session.updatedAt,
        (session.turns ?? session.messages ?? []).length,
        session.adminReplies?.length ?? 0,
      ].join(":");
      if (revision && revision === lastRevision.current) return;
      lastRevision.current = revision;
      const stored = getSessionMessages(session);
      const storedById = new Map(stored.map((message) => [message.id, message]));
      setMessages((previous) => {
        const previousById = new Map(previous.map((message) => [message.id, message]));
        const timeline = stored.map((message) => {
          const local = previousById.get(message.id);
          return local ? { ...local, ...message } : message;
        });
        const localMessages = previous.filter((message) => !storedById.has(message.id));
        return [
          ...localMessages.filter((message) => message.id.startsWith("welcome")),
          ...timeline,
          ...localMessages.filter((message) => !message.id.startsWith("welcome")),
        ];
      });
    } catch {
      // Chat can remain available while the history request is temporarily unavailable.
    }
  }, [setMessages, userId]);

  useEffect(() => {
    if (!enabled) return;
    void syncSession();
    window.addEventListener(AI_SESSION_UPDATED, syncSession);
    return () => {
      requestVersion.current++;
      window.removeEventListener(AI_SESSION_UPDATED, syncSession);
    };
  }, [enabled, syncSession]);

  useEffect(() => {
    if (!enabled || !isEscalated) return;
    const timer = window.setInterval(syncSession, 5000);
    return () => window.clearInterval(timer);
  }, [enabled, isEscalated, syncSession]);

  return { isEscalated, setIsEscalated, syncSession };
}

export function useAiDraftActions(
  userId: string,
  setMessages: Dispatch<SetStateAction<AiSessionMessage[]>>,
  setChatError: Dispatch<SetStateAction<string | null>>,
  syncSession: () => Promise<void>
) {
  const [confirmingMsgId, setConfirmingMsgId] = useState<string | null>(null);
  const processing = useRef(false);

  async function submitDraft(message: AiSessionMessage, actionType: AiDraftActionType, payload: Record<string, unknown>, actionIndex?: number) {
    if (processing.current) return;
    processing.current = true;
    setConfirmingMsgId(message.id);
    setChatError(null);
    const clientTurnId = createAiTurnId();
    try {
      const isLeave = actionType === "LEAVE_DRAFT";
      const response = await fetch("/api/v1/ai/chat", {
        method: "POST",
        credentials: "include",
        headers: getAiAuthHeaders(true),
        body: JSON.stringify({
          message: isLeave ? "Xác nhận gửi đơn nghỉ phép" : "Xác nhận gửi đơn giải trình công",
          sessionId: getAiSessionId(userId),
          draftTurnId: message.draftTurnId,
          draftActionIndex: actionIndex,
          clientTurnId,
          ...(isLeave ? { confirmDraft: true, draftPayload: payload } : { confirmAction: { type: actionType, payload } }),
        }),
      });
      const result = await response.json().catch(() => null);
      const data: AiChatResponsePayload | undefined = result?.data;
      const submitted = data?.proposedActions?.find(
        (action) => action.type === actionType && action.status === "SUBMITTED" && action.createdRecordId
      );
      if (!response.ok || result?.success !== true || !data || !submitted || submitted.type === "NAVIGATE") {
        throw new Error(result?.error?.message || data?.reply || "Không thể gửi đơn nháp.");
      }
      setMessages((previous) => [
        ...previous.map((item) => updateDraft(item, message.id, actionType, "SUBMITTED", actionIndex, submitted.createdRecordId))
          .filter((item) => item.id !== `${clientTurnId}-assistant`),
        { id: `${clientTurnId}-assistant`, role: "assistant", content: data.reply, timestamp: formatAiTime() },
      ]);
      notifyAiSessionUpdated();
    } catch (error) {
      setChatError(error instanceof Error ? error.message : "Lỗi kết nối khi gửi đơn.");
      void syncSession();
    } finally {
      processing.current = false;
      setConfirmingMsgId(null);
    }
  }

  async function discardDraft(message: AiSessionMessage, actionType: AiDraftActionType, actionIndex?: number) {
    if (processing.current) return;
    processing.current = true;
    setConfirmingMsgId(message.id);
    setChatError(null);
    try {
      if (message.draftTurnId) await cancelAiDraft(getAiSessionId(userId), message.draftTurnId, actionType, actionIndex);
      setMessages((previous) => previous.map((item) => updateDraft(item, message.id, actionType, "CANCELLED", actionIndex)));
      if (message.draftTurnId) notifyAiSessionUpdated();
    } catch (error) {
      setChatError(error instanceof Error ? error.message : "Không thể hủy đơn nháp.");
      void syncSession();
    } finally {
      processing.current = false;
      setConfirmingMsgId(null);
    }
  }

  return { confirmingMsgId, submitDraft, discardDraft };
}

function updateDraft(
  message: AiSessionMessage,
  id: string,
  actionType: AiDraftActionType,
  status: "SUBMITTED" | "CANCELLED",
  actionIndex?: number,
  createdRecordId?: string
): AiSessionMessage {
  if (message.id !== id) return message;
  return {
    ...message,
    proposedActions: message.proposedActions?.map((action, index) =>
      action.type === actionType && (actionIndex === undefined || index === actionIndex)
        ? { ...action, status, createdRecordId }
        : action
    ),
    draftProposal: actionType === "LEAVE_DRAFT" && message.draftProposal
      ? { ...message.draftProposal, status, createdRecordId }
      : message.draftProposal,
  };
}
