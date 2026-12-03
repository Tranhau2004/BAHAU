# Giai đoạn 1 — Chính sách và dữ liệu

Ưu tiên P2, trạng thái pending, dự kiến 1,5-2,5 ngày. Hoàn thành trước giai đoạn 2.

## Kiến trúc và ranh giới tin cậy

Đường xử lý cần xác minh là điện thoại → reverse proxy/CDN nếu có → Next rewrite `/api/:path*` → Express. [Next config](D:/Documents/GitHub/BAHAU/apps/web/next.config.mjs) · [Express app](D:/Documents/GitHub/BAHAU/apps/api/src/app.ts)

1. Ghi lại mọi hop thực tế ở production, nơi kết thúc TLS và nơi ghi đè header IP.
2. Chỉ cho ingress/proxy được phép truy cập API origin. Ingress phải loại bỏ/ghi đè header định danh IP do client gửi. Express chỉ tin đúng địa chỉ/subnet proxy được quản lý.
3. Xác minh Next rewrite giữ được chuỗi IP chuẩn. Nếu đường rewrite hiện tại làm mất IP có thẩm quyền, cấu hình ingress chuyển `/api` đến Express trực tiếp qua cùng origin, hoặc bổ sung forwarding có kiểm soát tại proxy. Quyết định dựa trên kiểm thử topology thật.
4. Chuẩn hóa IPv4, IPv6 và IPv4-mapped IPv6 bằng thư viện IP/CIDR đã được đánh giá. Kiểm tra allowlist trên IP công cộng có thẩm quyền. Không dùng tên Wi-Fi, IP LAN do điện thoại khai hoặc phép so khớp chuỗi tiền tố.
5. Khi bật chính sách mà thiếu cơ sở, IP tin cậy hoặc cấu hình hợp lệ, trả lỗi cấu hình và hướng dẫn giải trình. Chế độ production áp dụng đầy đủ điều kiện dù có API key kiosk.

`trust proxy` cần khớp topology. Bật tin mọi proxy hoặc chọn số hop sai có thể khiến client điều khiển IP được ứng dụng sử dụng. [Tài liệu Express](https://expressjs.com/en/guide/behind-proxies/)

## Mô hình dữ liệu đề xuất

Migration bổ sung, giữ khả năng đọc lịch sử hiện có. Tên model dưới đây là tên dự kiến.

| Model | Trường và mục đích |
|---|---|
| `AttendanceSite` | Mã, tên cơ sở, tọa độ trung tâm, bán kính mét, trạng thái hoạt động |
| `AttendancePolicyVersion` | Site, phiên bản, danh sách CIDR, maxAccuracyMeters, maxLocationAgeSeconds, enabled, người tạo và thời gian hiệu lực |
| `AttendancePunchEvent` | ID, employeeId, workDate theo Asia/Ho_Chi_Minh, IN/OUT, thời gian server, idempotencyKey, hash payload, attendanceRecordId, siteId, policyVersionId, IP chuẩn hóa, latitude/longitude/accuracy, thời gian lấy mẫu do client báo, khoảng cách, kết quả kiểm tra |
| Audit cấu hình và thao tác đặc quyền | Tận dụng audit hiện có, lưu người thực hiện, thay đổi trước/sau, lý do và thời gian |

- Phiên bản đã được dùng cho chấm công giữ nguyên để đối soát. Cập nhật cấu hình tạo phiên bản mới.
- Unique `(employeeId, idempotencyKey)` cho event thành công. Khóa ngày/nhân sự hoặc cơ chế tương đương bảo vệ cả lúc chưa có `AttendanceRecord`.
- Sự kiện đã ghi được giữ bất biến. Khi cần điều chỉnh, liên kết yêu cầu đã duyệt và lưu tác động mới. Các bản ghi lịch sử chưa có bằng chứng phải hiển thị rõ nguồn cũ.
- Dữ liệu vị trí thô chỉ cho người có quyền đối soát xem. Nhân viên xem thông tin chấm của mình. Log lỗi và telemetry không chứa tọa độ đầy đủ.
- Lưu log lần từ chối với mã lý do và dữ liệu tối thiểu cần điều tra. Có giới hạn tần suất và thời hạn lưu riêng.
- Việc xóa tọa độ/IP theo thời hạn lưu cần để lại số liệu tổng hợp và dấu vết quyết định. Chốt thiết kế xóa hoặc tách bảng dữ liệu nhạy cảm trước khi đánh dấu schema hoàn tất.

## Quy tắc đánh giá

- Tọa độ phải hữu hạn, latitude trong `[-90,90]`, longitude trong `[-180,180]`, accuracy dương và không vượt ngưỡng.
- Đề xuất pilot max accuracy 50 m, max tuổi mẫu 30 giây, client timeout 15 giây, `maximumAge=0`, `enableHighAccuracy=true`. Các con số cần khảo sát trên thiết bị thật.
- Timestamp vị trí do client báo chỉ giúp phát hiện mẫu cũ thông thường. Kiểm tra thời gian tương lai và sai lệch đồng hồ có thông báo phù hợp. Server không thể chứng thực nguồn GPS hoặc độ mới thực bằng trường này.
- Tính khoảng cách Haversine. IP được phép và vị trí phải thỏa cùng site. Yêu cầu `distance <= radius` và `accuracy <= maxAccuracy` riêng biệt.
- Trường nhiều cơ sở cho phép IN và OUT tại cơ sở khác nhau nếu mỗi lần đều đạt chính sách của cơ sở tương ứng, đồng thời hiển thị nơi chấm trong lịch sử.
- Tài khoản và giờ chấm lấy từ phiên xác thực và máy chủ. Challenge dùng một lần có thể hỗ trợ chống phát lại request nếu được bổ sung sau khảo sát, nhưng vẫn cần idempotency và không chứng minh GPS thật.

## Phạm vi file

- Sửa [schema.prisma](D:/Documents/GitHub/BAHAU/packages/database/prisma/schema.prisma), tạo migration trong [prisma/migrations](D:/Documents/GitHub/BAHAU/packages/database/prisma/migrations).
- Sửa [contracts attendance](D:/Documents/GitHub/BAHAU/packages/contracts/src/attendance/index.ts).
- Sửa [app.ts](D:/Documents/GitHub/BAHAU/apps/api/src/app.ts) và [next.config.mjs](D:/Documents/GitHub/BAHAU/apps/web/next.config.mjs) theo topology đã xác minh.
- Tạo [attendance-policy.service.ts](D:/Documents/GitHub/BAHAU/apps/api/src/services/attendance-policy.service.ts) để quản lý cấu hình, IP và đánh giá site dùng chung.
- Bổ sung biến cấu hình triển khai cần thiết vào [.env.example](D:/Documents/GitHub/BAHAU/.env.example).

## Checklist nghiệm thu

- [ ] Có sơ đồ topology và test chứng minh IP qua frontend đến API là IP client có thẩm quyền.
- [ ] IPv4/IPv6/CIDR, proxy spoofing, IP không rõ, cấu hình rỗng đều có kết quả xác định.
- [ ] Migration chạy trên DB có dữ liệu chấm cũ, rollback ứng dụng vẫn đọc được dữ liệu.
- [ ] Chính sách có phiên bản và audit, thiếu cấu hình không tạo công.
- [ ] Quyết định retention và quyền xem bằng chứng đã được ghi nhận trước phát hành.
