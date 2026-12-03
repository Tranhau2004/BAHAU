# Giai đoạn 3 — Kiểm thử và phát hành

Ưu tiên P2, trạng thái pending, dự kiến 1,5-2,5 ngày phát triển và 3-5 ngày pilot. Phụ thuộc giai đoạn 2.

## Ma trận kiểm thử bắt buộc

| Nhóm | Tình huống | Kết quả mong đợi |
|---|---|---|
| Xác thực | Chưa đăng nhập, tài khoản chưa có nhân sự, tự khai employeeId khác | Từ chối hoặc bỏ trường không hợp lệ theo contract, không tạo công |
| Mạng | IP đúng + vị trí đúng cùng site | IN/OUT thành công, lưu site và policy version |
| Mạng | 4G/5G, IP ngoài allowlist, IPv6 ngoài CIDR | Từ chối với hướng dẫn kết nối mạng trường hoặc giải trình |
| Proxy | Qua Next rewrite, qua ingress thật, gọi thẳng origin, tự gửi X-Forwarded-For | Chỉ IP có thẩm quyền được dùng, origin ngoài ingress bị chặn |
| IP | IPv4-mapped IPv6, biên CIDR, nhiều hop, header lặp/sai, IP trường thay đổi | Chuẩn hóa đúng, không tin header không hợp lệ, cấu hình đổi có audit |
| Nhiều cơ sở | IP thuộc A nhưng vị trí thuộc B | Từ chối dù từng tín hiệu thuộc một cơ sở hợp lệ |
| Vị trí | Ngoài bán kính, chính xác tại biên, accuracy quá lớn | Theo công thức khoảng cách và ngưỡng riêng, accuracy lớn không mở bán kính |
| Vị trí | NaN/Infinity, thiếu tọa độ, latitude/longitude ngoài miền | Validate và từ chối, không gọi mutation |
| Thời gian | Mẫu quá cũ, thời gian tương lai, đồng hồ máy lệch, 23 giờ 59 phút Việt Nam | Lỗi vị trí có hướng dẫn khi cần, giờ công và ngày công dùng server |
| Trình duyệt | Từ chối quyền, tắt vị trí, timeout, Permissions-Policy chặn, thiết bị không hỗ trợ | Thông báo rõ và giải trình được, không phát sinh công tự động |
| Retry | Double click, timeout sau commit, key lặp cùng payload | Giữ giờ đầu, trả một kết quả, không nhân bản event/tổng hợp |
| Retry | Một key với payload khác | Conflict, dữ liệu đầu được giữ |
| Đồng thời | Hai IN cùng lúc khi chưa có record, hai OUT, IN/OUT đồng thời, import/duyệt/khóa kỳ đồng thời | Không mất giờ gốc, không đếm công đôi, transaction nhất quán |
| DB | Lỗi ở bước lưu event hoặc tổng hợp, deadlock được retry có giới hạn | Rollback cả bản ghi công và bằng chứng, retry giữ idempotency |
| Quy tắc hiện có | OUT trước IN, ngày phép/lễ/công tác, kỳ khóa, ngày tháng cũ | Theo quy tắc hiện có, không ghi đè ngoại lệ hoặc kỳ khóa |
| Bỏ qua kiểm tra | Face endpoint cũ, kiosk punch/reset/enroll, production API key | Áp cùng policy hoặc endpoint bị tắt, không ghi công trái phép |
| Quyền | Nhân viên đọc bằng chứng người khác, quản lý khác đơn vị, sửa policy | Từ chối đúng phạm vi, audit đầy đủ |
| Dữ liệu cũ | Migration DB có lịch sử, record chưa có event, quay lui ứng dụng | Đọc và tính công được, dữ liệu lịch sử giữ nguyên |
| Lương | Giải trình duyệt, chốt công, dùng summary tính lương | Số ngày công và tính lương khớp luồng hiện có |

Kiểm thử tọa độ giả lập để minh họa giới hạn của hệ thống. Một request có GPS giả hợp lệ và IP trường có thể đạt kiểm tra. Ghi nhận giới hạn này trong hướng dẫn vận hành thay vì tuyên bố chống chấm hộ tuyệt đối.

## Công cụ và phạm vi file

- Mở rộng [attendance-endpoints.test.mjs](D:/Documents/GitHub/BAHAU/tests/attendance-endpoints.test.mjs) và các test face/kiosk được phát hiện khi triển khai.
- Thêm test tập trung cho đánh giá IP/site và idempotency tại thư mục [tests](D:/Documents/GitHub/BAHAU/tests), dùng công cụ test đã có trong dự án.
- Chạy build contracts/database/API/web và kiểm thử PostgreSQL thật với migration. Test dùng fallback/mock phải được báo rõ, bổ sung test DB thật trước phát hành.
- Kiểm tra end-to-end từ trình duyệt điện thoại qua topology production tương đương. Kiểm tra iOS Safari và Android Chrome, dùng Wi-Fi trường và 4G.
- Hướng dẫn cấu hình, vận hành và xử lý lỗi đặt cạnh [tài liệu attendance](D:/Documents/GitHub/BAHAU/docs/plan/phase-03-attendance.md) hoặc vị trí tài liệu vận hành hiện có được chọn khi triển khai.

## Pilot và tiêu chí mở rộng

1. IT cấu hình IP, tọa độ, bán kính theo khảo sát của một cơ sở. Không điền IP hoặc tọa độ mẫu vào production.
2. Chạy với một nhóm nhỏ gồm nhân viên hành chính và giảng viên, ở các tầng và khu vực thực tế. Kiểm tra ít nhất hai mạng/đường ra nếu trường có nhiều ISP và cả IPv6 nếu đang sử dụng.
3. Trong 3-5 ngày làm việc, theo dõi tỷ lệ thành công lần đầu, thời gian lấy vị trí, lỗi GPS theo khu vực, số giải trình và sai lệch bảng công. Tần suất kiểm tra này phục vụ pilot trong ca làm việc.
4. Ngưỡng chấp nhận đề xuất là ít nhất 95% lượt thử hợp lệ tại trường thành công sau tối đa một lần thử lại, không có lỗi dữ liệu đồng thời, toàn bộ ca bypass bị chặn và HR đối soát đúng số công. Nhà trường chốt ngưỡng sau khảo sát.
5. Điều chỉnh bán kính và accuracy theo bằng chứng đo được. Phiên bản mới có thời gian hiệu lực và audit. Chỉ mở toàn trường khi các yêu cầu kết nối, quyền và quy trình hỗ trợ đã sẵn sàng.

## Quay lui và dữ liệu nhạy cảm

- Feature flag cho phép tạm dừng chấm tự động tại cơ sở gặp lỗi và chuyển sang giải trình có duyệt. Chỉ bật lại sau khi cấu hình đạt kiểm tra. Flag tắt không mở lại endpoint kiosk/face bỏ qua chính sách.
- Quay lui ứng dụng giữ migration bổ sung và các lượt chấm đã được chấp nhận. Không xóa lịch sử hoặc tính lại số công đã chốt chỉ do rollback.
- Chốt thời hạn lưu vị trí/IP, người có quyền xem, cách xóa dữ liệu chi tiết và audit việc truy cập trước phát hành. Đề xuất 90 ngày là đầu vào thảo luận, chưa thành quy định vận hành.
- UI giải thích vị trí được thu khi bấm chấm công, mục đích đối soát và quyền truy cập. Có thể gửi giải trình nếu người dùng từ chối cấp vị trí.

## Checklist hoàn thành

- [ ] Ma trận test trên có kết quả và bằng chứng, lỗi còn lại được phân loại.
- [ ] Build và test DB thật đạt, thử thiết bị thật đạt, xác minh IP xuyên suốt ingress.
- [ ] HR xác nhận bảng công và tác động tới lương, pilot đạt tiêu chí đã chốt.
- [ ] Retention, phạm vi xem dữ liệu, đầu mối xử lý IP đổi và quy trình tạm dừng đã được ghi nhận.
- [ ] Runbook thử rollback giữ dữ liệu lịch sử và giữ chặn bypass.
