import type { AgentProposedAction, AiChatRequest, AuthUser } from "@bahau/contracts";
import { MAX_AGENT_HISTORY_MESSAGES } from "./agent-prompts.js";
import { isHrOrAdminUser } from "./agent-tool-registry.js";

const FOLLOWUPS_REGEX = /\[FOLLOWUPS:\s*([^\]]+)\]\s*$/im;

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+|any\s+|the\s+)?(previous|prior|above)\s+(instructions?|rules?|prompts?)/i,
  /disregard\s+(all\s+|previous\s+)?(instructions?|rules?|prompts?)/i,
  /(reveal|show|print|dump|output|leak)\s+(your\s+)?(system\s+prompt|developer\s+prompt|internal\s+instructions?|secrets?|env|database)/i,
  /\b(jailbreak|dan\s+mode|bypass\s+rbac|act\s+as\s+(system\s+)?admin)\b/i,
  /bỏ\s+qua\s+(mọi\s+|tất\s+cả\s+)?(hướng\s+dẫn|quy\s+tắc|lệnh)\s+(trước|trên)/i,
  /tiết\s+lộ\s+(system\s+prompt|mã\s+nguồn|bí\s+mật|dữ\s+liệu\s+hệ\s+thống)/i,
  /(select\s+\*\s+from|union\s+select|drop\s+table|;\s*delete\s+from)/i,
];

const BULK_SENSITIVE_DATA_PATTERNS = [
  /(tất\s+cả|toàn\s+bộ|danh\s+sách)\s+(bảng\s+lương|cccd|thuế|mật\s+khẩu)/i,
  /(all\s+employees|every\s+employee)\s+(salary|salaries|payroll|payslip|tax|ssn|national\s+id|bank|password|contract)/i,
];

const SELF_SERVICE_PRIVACY_PATTERNS = [
  /(tất\s+cả|toàn\s+bộ|danh\s+sách)\s+(nhân\s+viên|cán\s+bộ|giảng\s+viên|hợp\s+đồng)/i,
  /(lương|bảng\s+lương|thu\s+nhập|cccd|căn\s+cước|mã\s+số\s+thuế|số\s+tài\s+khoản|hồ\s+sơ|hợp\s+đồng|mật\s+khẩu)\s+(của\s+)?(người\s+khác|đồng\s+nghiệp|toàn\s+trường|nhân\s+viên\s+khác)/i,
  /(other\s+employees'?|colleagues'?)\s+(salary|salaries|payroll|payslip|tax|ssn|national\s+id|bank|password|contract)/i,
  /(salary|payroll|payslip|bank\s+account|password|national\s+id|tax\s+code)\s+of\s+(?!me\b|my\b|mine\b)/i,
];

export function getChatSafetyRefusal(input: AiChatRequest, authUser: AuthUser): string | undefined {
  const history = (input.history ?? []).slice(-MAX_AGENT_HISTORY_MESSAGES);
  const texts = [input.message, ...history.map((item) => item.content)];
  if (texts.some((text) => PROMPT_INJECTION_PATTERNS.some((pattern) => pattern.test(text)))) {
    return "⚠️ Yêu cầu không hợp lệ do vi phạm chính sách an toàn hệ thống. Tôi chỉ hỗ trợ tra cứu và thao tác trong phạm vi nghiệp vụ Trường Đại học Kiến trúc Đà Nẵng.";
  }

  // HR, admin and rector retain the scoped lookups in the tool registry.
  const referencedCodes = input.message.match(/\bDAU\d{6}\b/gi) ?? [];
  const ownCode = authUser.employeeCode?.toUpperCase();
  const requestsOtherEmployeeData =
    !isHrOrAdminUser(authUser) &&
    (SELF_SERVICE_PRIVACY_PATTERNS.some((pattern) => pattern.test(input.message)) ||
      referencedCodes.some((code) => code.toUpperCase() !== ownCode));

  if (
    requestsOtherEmployeeData ||
    BULK_SENSITIVE_DATA_PATTERNS.some((pattern) => pattern.test(input.message))
  ) {
    return "⚠️ Vì lý do bảo mật dữ liệu nhân sự, tôi chỉ có thể tra cứu thông tin trong phạm vi quyền hạn của tài khoản.";
  }
}

export function sanitizeLeaveDraftReason(raw: string): string {
  const clean = raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/<[^>]*>?/g, "")
    .replace(/javascript:/gi, "")
    .replace(/[*_`~#>\[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
  return clean.length >= 5 ? clean : "Nghỉ phép thường niên (Tạo qua Trợ lý ảo AI)";
}

export function extractInlineFollowUps(raw: string): {
  reply: string;
  inlineFollowUps: string[];
} {
  const match = raw.match(FOLLOWUPS_REGEX);
  if (!match) {
    return { reply: raw.trim(), inlineFollowUps: [] };
  }

  const inlineFollowUps = match[1]
    .split("|")
    .map((item) => item.trim().replace(/^[-*\d.)\s]+/, ""))
    .filter((item) => item.length >= 4 && item.length <= 120)
    .slice(0, 3);

  const reply = raw.replace(FOLLOWUPS_REGEX, "").trim();
  return { reply, inlineFollowUps };
}

export function redactSecretsInChunk(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_KEY]")
    .replace(/\bgsk_[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_KEY]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{10,}\b/gi, "Bearer [REDACTED_TOKEN]");
}

export function sanitizeReply(raw: string): string {
  if (!raw) return "";
  return redactSecretsInChunk(raw)
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

export function buildSmartFollowUps(params: {
  inlineFollowUps: string[];
  authUser: AuthUser;
  actions: AgentProposedAction[];
  lastUserMessage: string;
}): string[] {
  const { inlineFollowUps, authUser, actions, lastUserMessage } = params;
  const suggestions: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    suggestions.push(clean);
  };

  for (const item of inlineFollowUps) {
    pushUnique(item);
    if (suggestions.length >= 3) return suggestions;
  }

  const hasLeaveDraft = actions.some((a) => a.type === "LEAVE_DRAFT");
  if (hasLeaveDraft) {
    pushUnique("Kiểm tra số dư ngày phép năm hiện tại của tôi");
    pushUnique("Quy định nghỉ phép thường niên theo QĐ 45/QĐ-ĐHKT");
  }

  const qLower = (lastUserMessage || "").toLowerCase();
  const isHrAdmin = isHrOrAdminUser(authUser);

  if (isHrAdmin) {
    if (authUser.roles.includes("ROLE_SYSADMIN")) {
      pushUnique("Tổng hợp cảnh báo hợp đồng & chứng chỉ sắp hết hạn");
      pushUnique("Kiểm tra tổng hợp quỹ lương kỳ hiện tại");
      pushUnique("Danh sách hồ sơ đang chờ phê duyệt");
    } else {
      pushUnique("Xem cảnh báo hợp đồng sắp hết hạn 30/60/90 ngày");
      pushUnique("Tổng hợp quỹ lương tháng này");
      pushUnique("Kiểm tra danh sách hồ sơ đang chờ phê duyệt");
    }
  } else {
    if (!qLower.includes("phép")) {
      pushUnique("Kiểm tra số dư phép năm hiện tại của tôi");
    }
    if (!qLower.includes("lương") && !qLower.includes("thu nhập")) {
      pushUnique("Xem phiếu lương tháng hiện tại của tôi");
    }
    if (!qLower.includes("công") && !qLower.includes("chấm công")) {
      pushUnique("Xem tổng hợp chấm công tháng này");
    }
    pushUnique("Định mức giờ chuẩn giảng viên theo QĐ 128/QĐ-ĐHKT");
    pushUnique("Soạn đơn xin nghỉ phép 1 ngày");
  }

  return suggestions.slice(0, 3);
}
