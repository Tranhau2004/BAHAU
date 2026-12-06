"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ExternalLink,
  Lightbulb,
  Loader2,
  Maximize2,
  MessageSquare,
  Send,

  X,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { AiMarkdown } from "./AiMarkdown";
import { AiToolTrace } from "./AiToolTrace";
import { AiActionCard } from "./AiActionCard";
import {
  streamAiChat,
  type AgentToolTraceItem,
} from "./ai-stream-client";

import {
  createAiTurnId,
  formatAiTime,
  getAiSessionId,
  notifyAiSessionUpdated,
  useAiDraftActions,
  useAiSessionHistory,
  type AiSessionMessage,
} from "./ai-session-history";

function getPathSuggestions(
  pathname: string,
  userRoles?: string[]
): { title: string; prompts: string[] } {
  const roles = userRoles ?? [];
  const isHrOrAdmin = roles.some(
    (r) => r === "ROLE_HR_OFFICER" || r === "ROLE_RECTOR" || r === "ROLE_SYSADMIN"
  );
  const isAdmin = roles.includes("ROLE_SYSADMIN");

  if (pathname.startsWith("/payroll")) {
    return {
      title: "Gợi ý nghiệp vụ Tiền lương & BHXH",
      prompts: [
        "Giải thích các khoản trích đóng BHXH tháng này",
        "Xem tổng lương thực lĩnh kỳ gần nhất của tôi",
        "Cách tính thuế TNCN và giảm trừ gia cảnh",
      ],
    };
  }
  if (pathname.startsWith("/attendance")) {
    return {
      title: "Gợi ý nghiệp vụ Chấm công & Giờ làm",
      prompts: [
        "Soạn giải trình chấm công quên check-in hôm nay",
        "Xem tổng số giờ công & đi muộn tháng này",
        "Quy định chấm công & xử lý vi phạm (CC-DAU-2026)",
      ],
    };
  }
  if (pathname.startsWith("/leave")) {
    return {
      title: "Gợi ý nghiệp vụ Nghỉ phép & Chế độ",
      prompts: [
        "Tôi còn bao nhiêu ngày phép trong năm nay?",
        "Soạn đơn xin nghỉ phép 2 ngày việc gia đình",
        "Quy chế nghỉ bù & chế độ nghỉ hè (QĐ 45)",
      ],
    };
  }
  if (pathname.startsWith("/contracts") || pathname.startsWith("/employees")) {
    if (!isHrOrAdmin) {
      return {
        title: "Gợi ý câu hỏi nhanh",
        prompts: [
          "Tôi còn bao nhiêu ngày phép trong năm nay?",
          "Xem bảng công và phiếu lương kỳ gần nhất",
          "Định mức giờ chuẩn giảng viên KTS (QĐ 128)?",
        ],
      };
    }
    return {
      title: "Gợi ý nghiệp vụ Hồ sơ & Hợp đồng",
      prompts: [
        "Cảnh báo hợp đồng lao động sắp hết hạn",
        "Quy chế nâng bậc lương trước hạn (QyĐ 89)",
        "Tiêu chuẩn bổ nhiệm giảng viên chính KTS",
      ],
    };
  }
  if (pathname.startsWith("/admin")) {
    if (!isAdmin) {
      return {
        title: "Gợi ý câu hỏi nhanh",
        prompts: [
          "Tôi còn bao nhiêu ngày phép trong năm nay?",
          "Xem bảng công và phiếu lương kỳ gần nhất",
          "Định mức giờ chuẩn giảng viên KTS (QĐ 128)?",
        ],
      };
    }
    return {
      title: "Gợi ý Quản trị Nhân sự",
      prompts: [
        "Danh sách đơn đang chờ phê duyệt",
        "Cảnh báo hợp đồng lao động sắp hết hạn",
        "Tổng hợp biến động nhân sự toàn trường",
      ],
    };
  }
  return {
    title: "Gợi ý câu hỏi nhanh",
    prompts: [
      "Tôi còn bao nhiêu ngày phép trong năm nay?",
      "Xem bảng công và phiếu lương kỳ gần nhất",
      "Định mức giờ chuẩn giảng viên KTS (QĐ 128)?",
    ],
  };
}

export function FloatingAiWidget() {
  const { user, isAuthenticated } = useAuth();
  if (!isAuthenticated || !user) return null;
  return <FloatingAiConversation key={user.id} userId={user.id} />;
}

function FloatingAiConversation({ userId }: { userId: string }) {
  const { user } = useAuth();
  const pathname = usePathname();

  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<AiSessionMessage[]>([]);
  const [inputQuery, setInputQuery] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [agentStatus, setAgentStatus] = useState("");
  const [liveTraces, setLiveTraces] = useState<AgentToolTraceItem[]>([]);
  const [streamingContent, setStreamingContent] = useState("");
  const [chatError, setChatError] = useState<string | null>(null);
  const { setIsEscalated, syncSession } = useAiSessionHistory(userId, setMessages, isOpen && pathname !== "/ai-assistant");
  const { confirmingMsgId, submitDraft, discardDraft } = useAiDraftActions(userId, setMessages, setChatError, syncSession);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Initialize welcome message once
  useEffect(() => {
    if (messages.length === 0) {
      setMessages([
        {
          id: "welcome-widget",
          role: "assistant",
          content:
            "Xin chào! Tôi là **Trợ lý AI DAU**. Tôi có thể tra cứu nhanh quy chế DAU, số dư phép, bảng công, phiếu lương hoặc soạn thảo đơn từ trực tiếp cho Thầy/Cô.",
          timestamp: formatAiTime(),
        },
      ]);
    }
  }, [messages.length]);

  // Auto scroll
  useEffect(() => {
    if (isOpen && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [isOpen, messages, streamingContent, liveTraces, isStreaming]);

  const pathSuggestions = useMemo(
    () => getPathSuggestions(pathname || "/", user?.roles),
    [pathname, user?.roles]
  );

  const latestAssistantIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") return i;
    }
    return -1;
  }, [messages]);

  // Only show when authenticated and not on full /ai-assistant page
  if (pathname === "/ai-assistant") {
    return null;
  }

  const handleSend = async (queryToSend?: string) => {
    const q = (queryToSend ?? inputQuery).trim();
    if (q.length < 2) return;
    if (isStreaming) return;

    setChatError(null);
    const clientTurnId = createAiTurnId();
    const userMsg: AiSessionMessage = {
      id: `${clientTurnId}-user`,
      role: "user",
      content: q,
      timestamp: formatAiTime(),
    };

    const historyPayload = messages
      .filter((m) => !m.excludeFromHistory && m.id !== "welcome-widget" && m.role !== "admin")
      .slice(-10)
      .map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content.slice(0, 2000),
      }));

    setMessages((prev) => [...prev, userMsg]);
    setInputQuery("");
    setIsStreaming(true);
    setAgentStatus("Đang phân tích...");
    setLiveTraces([]);
    setStreamingContent("");

    try {
      const result = await streamAiChat(
        {
          message: q.slice(0, 2000),
          history: historyPayload,
          sessionId: getAiSessionId(userId),
          clientTurnId,
          currentPath: pathname || "/",
        },
        {
          onStatus: (msg) => setAgentStatus(msg),
          onToolStart: (trace) => {
            setLiveTraces((prev) => {
              const exists = prev.some((t) => t.id === trace.id);
              if (exists) {
                return prev.map((t) => (t.id === trace.id ? { ...t, ...trace } : t));
              }
              return [...prev, { ...trace, status: "running" }];
            });
          },
          onToolDone: (trace) => {
            setLiveTraces((prev) => {
              const exists = prev.some((t) => t.id === trace.id);
              if (exists) {
                return prev.map((t) => (t.id === trace.id ? { ...t, ...trace } : t));
              }
              return [...prev, trace];
            });
          },
          onDelta: (chunk) => setStreamingContent((prev) => prev + chunk),
        }
      );

      if (result.kind === "quota" || result.kind === "error") {
        setChatError(result.error);
        return;
      }

      if (result.data.meta?.modelUsed === "human-handoff") {
        setIsEscalated(true);
      }
      const refused = result.data.meta?.modelUsed === "bahau-guardrail";
      const botMsg: AiSessionMessage = {
        id: `${clientTurnId}-assistant`,
        draftTurnId: clientTurnId,
        role: "assistant",
        content: result.data.reply,
        timestamp: formatAiTime(),
        sources: result.data.sources,
        toolTraces: result.data.toolTraces,
        proposedActions: result.data.proposedActions,
        quickFollowUps: result.data.quickFollowUps,
        excludeFromHistory: refused,
      };

      setMessages((prev) => [
        ...prev.filter((message) => message.id !== botMsg.id).map((message) =>
          refused && message.id === userMsg.id ? { ...message, excludeFromHistory: true } : message
        ),
        botMsg,
      ]);
      notifyAiSessionUpdated();
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Lỗi kết nối Trợ lý AI.");
    } finally {
      setIsStreaming(false);
      setAgentStatus("");
      setLiveTraces([]);
      setStreamingContent("");
    }
  };

  return (
    <>
      {/* Floating Action Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label="Mở Trợ lý AI"
        className="fixed bottom-6 right-6 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-brand-600 hover:bg-brand-700 text-white shadow-xl hover:shadow-2xl transition-colors duration-200 cursor-pointer group"
      >
        {isOpen ? (
          <X size={22} className="text-white" />
        ) : (
          <div className="relative">
            <Bot size={26} className="text-amber-300" />
            <span className="absolute -top-1 -right-1 flex h-3 w-3">
              <span className="sr-only">Đang sẵn sàng</span>
              <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500" />
            </span>
          </div>
        )}
      </button>

      {/* Floating Chat Drawer Window */}
      {isOpen && (
        <div className="fixed bottom-24 right-4 sm:right-6 z-50 flex h-[580px] w-[410px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-7rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl transition-opacity duration-200">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-brand-800/20 bg-brand-700 px-4 py-3 text-white">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10">
                <Bot size={18} className="text-amber-300" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-bold truncate">Trợ Lý AI DAU</span>
                  <span className="rounded bg-white/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200">
                    {user?.roleLabel || "DAU"}
                  </span>
                </div>
                <div className="text-[10px] text-blue-200 truncate">
                  Đồng hành tác nghiệp theo thời gian thực
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <Link
                href="/ai-assistant"
                onClick={() => setIsOpen(false)}
                title="Mở toàn màn hình"
                className="flex h-8 items-center gap-1 rounded-lg bg-white/10 px-2 text-[11px] font-bold text-white hover:bg-white/20 transition-colors"
              >
                <Maximize2 size={12} />
                <span className="hidden sm:inline">Toàn màn hình</span>
              </Link>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-white/80 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                aria-label="Đóng"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Messages Scroll Area */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3.5 bg-slate-50/50">
            {messages.map((m, msgIdx) => {
              const isUser = m.role === "user";
              const isAdmin = m.role === "admin";
              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
                >
                  <div className="mb-0.5 px-1 text-[10px] text-slate-400">
                    {isUser ? user?.fullName || "Bạn" : isAdmin ? m.authorName || "Phòng Tổ chức - Hành chính" : "Trợ lý AI DAU"} • {m.timestamp}
                  </div>

                  <div
                    className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      isUser
                        ? "bg-blue-900 text-white rounded-br-none shadow-xs"
                        : "bg-white text-slate-800 rounded-bl-none border border-slate-200/80 shadow-2xs"
                    }`}
                  >
                    {m.toolTraces && m.toolTraces.length > 0 && (
                      <AiToolTrace traces={m.toolTraces} />
                    )}

                    {isUser ? (
                      <div className="whitespace-pre-line">{m.content}</div>
                    ) : (
                      <AiMarkdown content={m.content} />
                    )}

                    {/* Compact policy citation badges */}
                    {!isUser && m.sources && m.sources.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {m.sources.map((src, i) => (
                          <span
                            key={i}
                            title={`${src.title}: ${src.excerpt}`}
                            className="inline-flex items-center rounded bg-blue-50 border border-blue-200 px-1.5 py-0.5 text-[10px] font-bold text-blue-800 cursor-default"
                          >
                            {src.documentNo}
                          </span>
                        ))}
                      </div>
                    )}

                    {m.proposedActions &&
                      m.proposedActions.length > 0 &&
                      m.proposedActions.map((action, aIdx) => (
                        <AiActionCard
                          key={`${m.id}-act-${aIdx}`}
                          action={action}
                          isConfirming={confirmingMsgId === m.id}
                          onConfirmLeaveDraft={(payload) =>
                            submitDraft(m, "LEAVE_DRAFT", payload, aIdx)
                          }
                          onCancelLeaveDraft={() => discardDraft(m, "LEAVE_DRAFT", aIdx)}
                          onConfirmAttendanceAdjustment={(payload) =>
                            submitDraft(m, "ATTENDANCE_ADJUSTMENT_DRAFT", payload, aIdx)
                          }
                          onCancelAttendanceAdjustment={() =>
                            discardDraft(m, "ATTENDANCE_ADJUSTMENT_DRAFT", aIdx)
                          }
                        />
                      ))}
                  </div>

                  {/* Quick follow-up pills — only on latest assistant message */}
                  {!isStreaming &&
                    !isUser &&
                    msgIdx === latestAssistantIndex &&
                    m.quickFollowUps &&
                    m.quickFollowUps.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1 max-w-[90%]">
                        {m.quickFollowUps.map((followUp) => (
                          <button
                            key={followUp}
                            type="button"
                            onClick={() => handleSend(followUp)}
                            disabled={isStreaming}
                            className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50/70 px-2.5 py-0.5 text-[10px] font-semibold text-indigo-900 hover:bg-indigo-100 transition cursor-pointer disabled:opacity-50"
                          >
                            <Lightbulb size={9} className="text-indigo-500" />
                            <span>{followUp}</span>
                          </button>
                        ))}
                      </div>
                    )}
                </div>
              );
            })}

            {/* Live Streaming State */}
            {isStreaming && (
              <div className="flex flex-col items-start">
                <div className="mb-0.5 px-1 text-[10px] text-blue-600 font-semibold flex items-center gap-1">
                  <Loader2 size={10} className="animate-spin" />
                  <span>{agentStatus || "Đang xử lý..."}</span>
                </div>
                <div className="max-w-[90%] rounded-2xl rounded-bl-none border border-slate-200/80 bg-white p-3.5 text-xs leading-relaxed text-slate-800 shadow-2xs">
                  {liveTraces.length > 0 && (
                    <AiToolTrace traces={liveTraces} defaultExpanded />
                  )}
                  {streamingContent ? (
                    <div>
                      <AiMarkdown content={streamingContent} />
                      <span className="inline-block h-3 w-1 ml-1 align-middle bg-blue-700" />
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 italic">
                      <span className="h-2 w-2 rounded-full bg-blue-600" />
                      <span>{agentStatus || "AI đang tổng hợp thông tin..."}</span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Contextual Suggestions based on current route */}
          <div className="border-t border-slate-100 bg-white px-3.5 py-2">
            <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 mb-1">
              <Lightbulb size={11} className="text-amber-500" />
              <span>{pathSuggestions.title}:</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {pathSuggestions.prompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => handleSend(p)}
                  disabled={isStreaming}
                  className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[10px] text-slate-700 hover:border-blue-900 hover:text-blue-900 hover:bg-white transition disabled:opacity-50 cursor-pointer"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          {/* Input Footer */}
          <div className="border-t border-slate-200 p-2.5 bg-white">
            {chatError && (
              <div className="mb-2 flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-800">
                <AlertCircle size={12} className="shrink-0 text-rose-600" />
                <span className="truncate">{chatError}</span>
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                value={inputQuery}
                onChange={(e) => setInputQuery(e.target.value)}
                aria-label="Tin nhắn gửi trợ lý AI"
                placeholder="Hỏi nhanh trợ lý AI..."
                className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-blue-900 focus:outline-none focus:ring-1 focus:ring-blue-900"
              />
              <button
                type="submit"
                aria-label="Gửi tin nhắn"
                disabled={!inputQuery.trim() || isStreaming}
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-900 text-white shadow hover:bg-blue-800 disabled:opacity-50 transition cursor-pointer shrink-0"
              >
                {isStreaming ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Send size={14} />
                )}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
