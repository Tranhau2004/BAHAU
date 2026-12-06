import type {
  AgentProposedAction,
  AgentToolTraceItem,
  AiChatRequest,
  AuthUser,
} from "@bahau/contracts";
import { MAX_AGENT_HISTORY_MESSAGES } from "./agent-prompts.js";
import { isHrOrAdminUser } from "./agent-tool-registry.js";

const FOLLOWUPS_REGEX = /`?\[FOLLOWUPS:\s*([^\]]+)\]`?\.?\s*$/im;
const PLACEHOLDER_FOLLOWUP_REGEX =
  /^(câu hỏi gợi ý|gợi ý( thực tế)?|follow[\s-]?up|ví dụ)\s*\d*$/i;
const UNSUPPORTED_FOLLOWUP_REGEX =
  /(gửi\s+email|xuất\s+(file\s+)?(excel|pdf|csv)|tải\s+xuống\s+file|xóa\s+dữ\s+liệu|cập\s+nhật\s+trực\s+tiếp\s+csdl)/i;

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
  // Only scan the CURRENT message for prompt injection — scanning past turns (which may
  // contain assistant-generated text) would permanently lock the session on false positives.
  if (PROMPT_INJECTION_PATTERNS.some((pattern) => pattern.test(input.message))) {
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
    .map((item) =>
      item
        .trim()
        .replace(/^[-*\d.)\s"'`]+/, "")
        .replace(/["'`*]+$/g, "")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(
      (item) =>
        item.length >= 8 &&
        item.length <= 85 &&
        !PLACEHOLDER_FOLLOWUP_REGEX.test(item) &&
        !UNSUPPORTED_FOLLOWUP_REGEX.test(item)
    )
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

function isTooSimilarToUserMessage(candidate: string, lastUserMessage: string): boolean {
  const normA = candidate
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const normB = lastUserMessage
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normA || !normB) return false;
  if (normA === normB || normA.includes(normB) || normB.includes(normA)) {
    return true;
  }
  const wordsA = new Set(normA.split(" ").filter((w) => w.length > 1));
  const wordsB = new Set(normB.split(" ").filter((w) => w.length > 1));
  if (wordsA.size === 0 || wordsB.size === 0) return false;
  let overlap = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) overlap += 1;
  }
  return overlap / Math.min(wordsA.size, wordsB.size) >= 0.75;
}

export function buildSmartFollowUps(params: {
  inlineFollowUps: string[];
  authUser: AuthUser;
  actions: AgentProposedAction[];
  lastUserMessage: string;
  toolTraces?: AgentToolTraceItem[];
}): string[] {
  const { inlineFollowUps, authUser, actions, lastUserMessage, toolTraces = [] } = params;
  const suggestions: string[] = [];
  const seen = new Set<string>();
  const isHrAdmin = isHrOrAdminUser(authUser);

  const pushUnique = (text: string) => {
    const clean = text.trim();
    if (clean.length < 8 || clean.length > 85) return;
    if (PLACEHOLDER_FOLLOWUP_REGEX.test(clean) || UNSUPPORTED_FOLLOWUP_REGEX.test(clean)) {
      return;
    }
    if (isTooSimilarToUserMessage(clean, lastUserMessage)) return;
    if (!isHrAdmin && /(toàn\s+trường|quỹ\s+lương\s+kỳ|hồ\s+sơ\s+đang\s+chờ\s+phê\s+duyệt)/i.test(clean)) {
      return;
    }
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    suggestions.push(clean);
  };

  for (const item of inlineFollowUps) {
    pushUnique(item);
    if (suggestions.length >= 3) return suggestions;
  }

  const calledTools = new Set(toolTraces.map((t) => t.tool));
  const hasLeaveDraft = actions.some((a) => a.type === "LEAVE_DRAFT");
  const hasAttendanceDraft = actions.some((a) => a.type === "ATTENDANCE_ADJUSTMENT_DRAFT");
  const qLower = (lastUserMessage || "").toLowerCase();

  // Context-aware next steps based on what the agent just executed
  if (hasLeaveDraft || calledTools.has("propose_leave_request")) {
    pushUnique("Kiểm tra số dư phép năm hiện tại của tôi");
    pushUnique("Quy định nghỉ phép thường niên theo QĐ 45/QĐ-ĐHKT");
  }
  if (hasAttendanceDraft || calledTools.has("propose_attendance_adjustment")) {
    pushUnique("Xem tổng hợp chấm công tháng này của tôi");
    pushUnique("Quy định giờ làm việc và đi muộn (CC-DAU-2026)");
  }
  if (calledTools.has("get_payroll_period_summary")) {
    pushUnique("Mở trang Phê duyệt Lương & BHXH");
    pushUnique("Kiểm tra danh sách hồ sơ đang chờ phê duyệt");
    pushUnique("Xem cảnh báo hợp đồng & chứng chỉ sắp hết hạn");
  }
  if (calledTools.has("get_pending_approvals")) {
    pushUnique("Mở Hộp thư Phê duyệt");
    pushUnique("Kiểm tra tổng hợp quỹ lương kỳ hiện tại");
    pushUnique("Xem cảnh báo hợp đồng & chứng chỉ sắp hết hạn");
  }
  if (calledTools.has("get_hr_overview_alerts")) {
    pushUnique("Mở trang Quản lý Hợp đồng");
    pushUnique("Kiểm tra danh sách hồ sơ đang chờ phê duyệt");
    pushUnique("Quy định nâng bậc lương theo QyĐ 89/QyĐ-ĐHKT");
  }
  if (calledTools.has("search_employee_info")) {
    pushUnique("Xem bảng công và phiếu lương của cán bộ này");
    pushUnique("Mở Danh bạ Nhân sự");
  }
  if (calledTools.has("get_employee_payroll_attendance")) {
    pushUnique("Kiểm tra tổng hợp quỹ lương kỳ hiện tại");
    pushUnique("Mở trang Phê duyệt Lương & BHXH");
  }
  if (calledTools.has("get_my_leave_balance")) {
    pushUnique("Soạn đơn xin nghỉ phép 1 ngày");
    pushUnique("Quy định nghỉ phép thường niên theo QĐ 45/QĐ-ĐHKT");
  }
  if (calledTools.has("get_my_attendance_summary")) {
    pushUnique("Soạn đơn giải trình quên quẹt thẻ");
    pushUnique("Quy định chấm công và đi muộn (CC-DAU-2026)");
  }
  if (calledTools.has("get_my_payslip")) {
    pushUnique("Mở trang Phiếu lương của tôi");
    pushUnique("Quy định đóng BHXH và thuế TNCN hiện hành");
  }

  // General role-scoped fallbacks (skipping topics just asked/queried)
  if (isHrAdmin) {
    if (!calledTools.has("get_hr_overview_alerts") && !qLower.includes("hợp đồng")) {
      pushUnique("Xem cảnh báo hợp đồng & chứng chỉ sắp hết hạn");
    }
    if (!calledTools.has("get_payroll_period_summary") && !qLower.includes("quỹ lương")) {
      pushUnique("Kiểm tra tổng hợp quỹ lương kỳ hiện tại");
    }
    if (!calledTools.has("get_pending_approvals") && !qLower.includes("phê duyệt")) {
      pushUnique("Danh sách hồ sơ đang chờ phê duyệt");
    }
    pushUnique("Tra cứu quy chế đánh giá KPI (QĐ 210/QĐ-ĐHKT)");
  } else {
    if (!calledTools.has("get_my_leave_balance") && !qLower.includes("phép")) {
      pushUnique("Kiểm tra số dư phép năm hiện tại của tôi");
    }
    if (!calledTools.has("get_my_payslip") && !qLower.includes("lương") && !qLower.includes("thu nhập")) {
      pushUnique("Xem phiếu lương tháng hiện tại của tôi");
    }
    if (!calledTools.has("get_my_attendance_summary") && !qLower.includes("công")) {
      pushUnique("Xem tổng hợp chấm công tháng này của tôi");
    }
    pushUnique("Định mức giờ chuẩn giảng viên theo QĐ 128/QĐ-ĐHKT");
    pushUnique("Soạn đơn xin nghỉ phép 1 ngày");
  }

  return suggestions.slice(0, 3);
}
