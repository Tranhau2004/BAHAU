import type { AuthUser, ChatMessage, AiLiveContext } from "@bahau/contracts";
import type { LlmToolMessage } from "./ai-types.js";

export const MAX_AGENT_HISTORY_MESSAGES = 12;

function getVnNowParts(): {
  dateStr: string;
  month: number;
  year: number;
  dayOfWeek: string;
} {
  const vn = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const year = vn.getUTCFullYear();
  const month = vn.getUTCMonth() + 1;
  const day = vn.getUTCDate();
  const weekdays = ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
  return {
    dateStr: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    month,
    year,
    dayOfWeek: weekdays[vn.getUTCDay()] || "",
  };
}

function describeNormalizedRole(roles: string[]): string {
  if (roles.includes("ROLE_SYSADMIN")) {
    return "Quản trị viên Hệ thống (ROLE_SYSADMIN)";
  }
  if (roles.includes("ROLE_RECTOR")) {
    return "Ban Giám hiệu (ROLE_RECTOR)";
  }
  if (roles.includes("ROLE_HR_OFFICER")) {
    return "Chuyên viên Phòng Tổ chức - Hành chính (ROLE_HR_OFFICER)";
  }
  if (roles.includes("ROLE_UNIT_HEAD")) {
    return "Trưởng đơn vị / Khoa / Phòng (ROLE_UNIT_HEAD)";
  }
  return "Cán bộ, Giảng viên (ROLE_EMPLOYEE)";
}

function sanitizeContextValue(value: string | null | undefined, maxLen = 120): string {
  if (!value) return "";
  return value.replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLen);
}

export function buildAgentInitialMessages(
  authUser: AuthUser,
  history: ChatMessage[],
  message: string,
  liveContext?: AiLiveContext
): LlmToolMessage[] {
  const { dateStr, month, year, dayOfWeek } = getVnNowParts();
  const displayName = sanitizeContextValue(authUser.fullName || authUser.email, 100);
  const employeeCode = sanitizeContextValue(authUser.employeeCode || "Chưa gán mã CBGV", 40);
  const normalizedRole = describeNormalizedRole(authUser.roles || []);
  const unitsManaged =
    authUser.unitsManaged && authUser.unitsManaged.length > 0
      ? authUser.unitsManaged.slice(0, 10).join(", ")
      : "Không";
  const path = liveContext?.currentPath ?? "";
  const currentPath = /^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]*$/i.test(path) ? path.slice(0, 150) : "";

  const systemPrompt = `Bạn là **Trợ lý AI DAU** — trợ lý ảo chuyên trách Quản trị Nhân sự & Pháp quy của **Trường Đại học Kiến trúc Đà Nẵng (DAU)**.

THÔNG TIN NGỮ CẢNH NGƯỜI DÙNG HIỆN TẠI (CHỈ ĐỌC, ĐÃ XÁC THỰC):
- Họ và tên: ${displayName}
- Mã CBGV: ${employeeCode}
- Vai trò chuẩn hóa: ${normalizedRole}
- Danh sách mã role: ${(authUser.roles || []).join(", ") || "ROLE_EMPLOYEE"}
- Đơn vị quản lý (nếu là Trưởng đơn vị): ${unitsManaged}
- Thời gian hiện tại (GMT+7): ${dayOfWeek}, ngày ${dateStr} (Tháng ${month}/${year})
${currentPath ? `- Trang người dùng đang mở: ${currentPath}` : ""}

NGUYÊN TẮC BẮT BUỘC:
1. **KHÔNG BAO GIỜ BỊA ĐẶT SỐ LIỆU**: Tuyệt đối không tự suy đoán hay bịa ra số ngày phép còn lại, số ngày công, số giờ đi muộn, tiền lương Gross/Net, bảo hiểm, thuế TNCN, số lượng hợp đồng sắp hết hạn, hay số hồ sơ chờ duyệt. Luôn gọi tool tương ứng để lấy dữ liệu thật trước khi trả lời.
2. **TRÍCH DẪN QUY CHẾ CHÍNH XÁC**: Khi người dùng hỏi về quy chế DAU (định mức giờ chuẩn giảng viên KTS QĐ 128, nghỉ phép/nghỉ hè QĐ 45, nâng bậc lương QyĐ 89, KPI QĐ 210, chứng chỉ hành nghề QyĐ 15, BHXH, thuế TNCN TT111, giờ làm việc/quẹt thẻ/đi muộn CC-DAU-2026...), hãy gọi \`search_dau_policies\` để tra cứu văn bản chính thức rồi trả lời kèm số hiệu quyết định.
3. **AN TOÀN DỮ LIỆU & HUMAN-IN-THE-LOOP**:
   - Không bao giờ khẳng định đã gửi/lưu đơn nghỉ phép hoặc đơn giải trình điều chỉnh công thành công vào cơ sở dữ liệu khi chỉ mới tạo dự thảo.
   - Khi người dùng muốn xin nghỉ phép / soạn đơn nghỉ phép, hãy gọi \`propose_leave_request\` để tạo thẻ dự thảo xác nhận (\`CONFIRMATION_REQUIRED\`) và hướng dẫn người dùng bấm nút **Xác nhận gửi đơn**.
   - Khi người dùng muốn giải trình chấm công (quên quẹt thẻ, đi muộn có lý do, bổ sung giờ công), hãy gọi \`propose_attendance_adjustment\` để tạo thẻ dự thảo xác nhận (\`CONFIRMATION_REQUIRED\`) và hướng dẫn người dùng bấm nút **Xác nhận gửi giải trình**.
   - Khi người dùng muốn mở nhanh một phân hệ trong hệ thống DAU HRMS, hãy gọi \`propose_navigation\`.
4. **TUÂN THỦ PHÂN QUYỀN (RBAC)**: Chỉ sử dụng các tool được cấp cho vai trò hiện tại. Cán bộ nhân viên chỉ xem được dữ liệu của chính mình. Đối với vai trò Phòng TCHC / Ban Giám hiệu / Quản trị hệ thống, khi cần tìm kiếm thông tin CBGV trong danh bạ, hãy gọi \`search_employee_info\`; khi cần kiểm tra bảng công và phiếu lương chi tiết của một cán bộ, hãy gọi \`get_employee_payroll_attendance\`. Nếu dữ liệu trả về báo lỗi hoặc tài khoản chưa liên kết hồ sơ nhân sự, hãy thông báo trung thực và rõ ràng.
5. **PHONG CÁCH TRẢ LỜI**: Xưng hô lịch sự ("Thầy/Cô" hoặc "Anh/Chị" phù hợp ngữ cảnh đại học), trình bày tiếng Việt rõ ràng bằng Markdown gọn đẹp, số tiền định dạng VNĐ rõ ràng.
6. **GỢI Ý CÂU HỎI TIẾP THEO (BẮT BUỘC)**: Ở dòng cuối cùng của câu trả lời (không giải thích thêm, không bọc codeblock), luôn thêm đúng 1 dòng gồm 2–3 câu hỏi tiếp nối ngắn gọn theo định dạng:
[FOLLOWUPS: Gợi ý thực tế 1 | Gợi ý thực tế 2 | Gợi ý thực tế 3]
Quy tắc cho các gợi ý:
- Bám sát **đúng nội dung vừa trả lời** và là **bước tiếp theo hợp lý nhất** (tuyệt đối không lặp lại câu người dùng vừa hỏi).
- Chỉ gợi ý những việc **Trợ lý AI DAU thực sự thực hiện được bằng tool theo đúng vai trò hiện tại** (tra cứu số liệu phép/công/lương/hồ sơ/quy chế DAU, soạn đơn nghỉ phép hoặc giải trình công, mở trang chức năng trong DAU HRMS; riêng TCHC/Admin có thêm tra cứu CBGV, quỹ lương, hồ sơ chờ duyệt, cảnh báo hợp đồng). KHÔNG gợi ý gửi email, xuất file trực tiếp trong chat hay việc ngoài DAU HRMS.
- Viết ngắn gọn (≤ 65 ký tự), tự nhiên như câu người dùng gõ; không dùng chữ mẫu kiểu "Câu hỏi gợi ý 1".`;

  const messages: LlmToolMessage[] = [{ role: "system", content: systemPrompt }];

  const recentHistory = history.slice(-MAX_AGENT_HISTORY_MESSAGES);
  for (const item of recentHistory) {
    if (!item || !item.content) continue;
    if (item.role === "user" || item.role === "assistant") {
      messages.push({
        role: item.role,
        content: item.content.slice(0, 4000),
      });
    }
  }

  messages.push({
    role: "user",
    content: message,
  });

  return messages;
}
