# Tạo hồ sơ nhân sự hiện tại

Tài liệu này mô tả chức năng đang có. Yêu cầu đích nằm trong [US-02 của PRD Core HR](./requirements/module-01-core-hr-prd.md).

## Quy trình cho Phòng TCHC

1. Trong danh bạ nhân sự, người có vai trò `ROLE_HR_OFFICER` và quyền `employee:create` mở form thêm nhân viên.
2. Nhập thông tin định danh, ngày tiếp nhận, đơn vị và chức danh ban đầu. Ngày/nơi cấp CMND hoặc CCCD là bắt buộc; mã định danh chấp nhận 9 hoặc 12 chữ số. Mã nhân sự có thể nhập thủ công hoặc để hệ thống sinh theo năm tiếp nhận (`DAU{YY}{0000}`).
3. Chọn có cấp tài khoản đăng nhập hay không. Khi có cấp, API tạo `User` cùng vai trò `ROLE_EMPLOYEE`, và trả `temporaryPassword` **một lần** trong phản hồi tạo hồ sơ. Phòng TCHC phải bàn giao riêng cho nhân viên; hệ thống chỉ lưu hash và phản hồi có `Cache-Control: no-store`.
4. Chức danh ban đầu chỉ chọn chuyên môn hoặc hành chính. Chức vụ quản lý phải được bổ nhiệm bằng quyết định công tác riêng trong hồ sơ sau khi tạo, để đồng bộ trưởng đơn vị và quyền quản lý.
5. Hồ sơ, phân công chính, mốc tiếp nhận (`HIRED`) và `AuditEvent` được ghi trong cùng giao dịch. Sau khi tạo hồ sơ, lập hợp đồng riêng ở phân hệ hợp đồng nếu trường hợp đó cần hợp đồng. Tạo hồ sơ không tự lập hợp đồng.

API: `POST /api/v1/employees`. Lỗi trùng mã nhân sự, email làm việc hoặc số CMND/CCCD trả `409`; đơn vị hoặc chức danh đã ngừng hoạt động bị từ chối. Tài khoản không được cấp cho hồ sơ ở trạng thái đã nghỉ việc hoặc nghỉ hưu.

## Giới hạn chưa đáp ứng PRD

Hệ thống chưa gửi email kích hoạt hoặc link đặt mật khẩu tự động theo AC-02.3. Tài khoản mới dùng mật khẩu ngẫu nhiên do người lập hồ sơ bàn giao; nhân viên cần đổi mật khẩu sau lần đăng nhập đầu. Việc đổi mật khẩu chưa được hệ thống bắt buộc tại lần đăng nhập đầu. Không quảng bá luồng hiện tại là kích hoạt tự động.
