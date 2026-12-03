---
title: "Chấm công cá nhân bằng IP mạng trường và vị trí"
description: "Ghi nhận vào ca, tan ca từ tài khoản cá nhân khi IP và vị trí cùng thuộc một cơ sở của trường."
status: pending
priority: P2
effort: 5-8 ngày phát triển, thêm 3-5 ngày pilot
branch: main
tags: [feature, frontend, backend, database, auth]
created: 2026-12-03
---

# Chấm công bằng IP và vị trí

Bản giao việc để đội agent triển khai nằm tại [agent-handoff.md](D:/Documents/GitHub/BAHAU/docs/plan/2026-12-03-attendance-ip-location/agent-handoff.md). Dùng hợp đồng và phân công trong bản giao việc khi bắt đầu thực hiện.

## Mục tiêu và phương án đề xuất

Cán bộ mở web HTTPS trên điện thoại, đăng nhập, bấm Vào ca hoặc Tan ca. Server kiểm tra IP công cộng và tọa độ cùng thuộc một cơ sở được cấu hình, rồi ghi giờ máy chủ. Geolocation của trình duyệt dùng quyền vị trí của người dùng và hoạt động qua HTTPS. Việc lấy tọa độ và tính khoảng cách trên server có thể thực hiện bằng API trình duyệt và phép tính địa lý, không cần dịch vụ bản đồ hay API key. [Tài liệu Geolocation](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/getCurrentPosition)

IP và tọa độ là hai tín hiệu hỗ trợ xác nhận có mặt. Tọa độ do trình duyệt gửi vẫn có thể bị giả lập, tài khoản vẫn có thể bị chia sẻ. Đặc tả Geolocation cũng nêu API không bảo đảm trả về vị trí thực tế của thiết bị. Mức chống gian lận của phương án này cần được đánh giá trong pilot. [Đặc tả W3C](https://www.w3.org/TR/geolocation/)

## Quy tắc của MVP

- Bắt buộc đăng nhập bằng tài khoản đã liên kết hồ sơ nhân sự. Cả vào ca và tan ca áp dụng IP AND vị trí, cùng một cơ sở trong mỗi lần chấm.
- IP lấy từ đường truyền đã xác minh qua proxy tin cậy. API bỏ qua danh tính, giờ chấm và IP do body client tự khai.
- 4G/5G nằm ngoài IP trường bị từ chối trong chế độ nghiêm ngặt. GPS yếu, bị từ chối quyền, hoặc làm việc ngoài trường dẫn đến thử lại hoặc giải trình theo luồng hiện có.
- Đề xuất thử nghiệm độ chính xác tối đa 50 m, mẫu vị trí tối đa 30 giây. Bán kính từng cơ sở và các ngưỡng cuối cùng cần khảo sát thực tế.
- Khi tính khoảng cách, dùng `distance <= radius` và kiểm tra accuracy riêng. Tăng accuracy không được mở rộng phạm vi được chấp nhận.
- Chỉ thu vị trí khi người dùng chủ động chấm công. Lịch sử truy cập vị trí và IP thuộc phạm vi nhân sự có quyền đối soát.
- Tận dụng bảng công, giải trình, nghỉ phép, công tác và khóa kỳ đang có. Phát triển lịch làm việc theo nhóm giảng viên/hành chính thành hạng mục tiếp theo vì hiện engine đang dùng mốc 08 giờ và 17 giờ.

## Các giai đoạn

| Giai đoạn | Nội dung | Phụ thuộc | Dự kiến | Trạng thái |
|---|---|---|---|---|
| 1 | Cơ sở, chính sách, IP tin cậy, dữ liệu bằng chứng | Sơ đồ triển khai và đầu vào IT | 1,5-2,5 ngày | pending |
| 2 | API chấm cá nhân, giao diện và giải trình | Giai đoạn 1 | 2-3 ngày | pending |
| 3 | Kiểm thử bảo mật, dữ liệu, pilot và phát hành | Giai đoạn 2 | 1,5-2,5 ngày | pending |

Chi tiết ở [giai đoạn 1](D:/Documents/GitHub/BAHAU/docs/plan/2026-12-03-attendance-ip-location/phase-01-policy-and-data.md), [giai đoạn 2](D:/Documents/GitHub/BAHAU/docs/plan/2026-12-03-attendance-ip-location/phase-02-api-and-ui.md) và [giai đoạn 3](D:/Documents/GitHub/BAHAU/docs/plan/2026-12-03-attendance-ip-location/phase-03-verification-and-rollout.md). Ước lượng cho một lập trình viên quen dự án, bổ sung 3-5 ngày làm việc pilot để đo GPS và mạng tại trường.

## Điểm tích hợp đã xác minh

- `/api/:path*` đi qua Next rewrites trong [next.config.mjs](D:/Documents/GitHub/BAHAU/apps/web/next.config.mjs). Express nhận cấu hình `TRUST_PROXY`, mặc định `loopback`, tại [app.ts](D:/Documents/GitHub/BAHAU/apps/api/src/app.ts). Cần kiểm chứng IP xuyên suốt đường này trước khi dùng làm điều kiện chấm.
- Controller cá nhân đang lấy nhân sự từ phiên đăng nhập và giờ máy chủ. Service có transaction, tổng hợp tháng, khóa kỳ, bản ghi duy nhất theo nhân sự/ngày. [Controller](D:/Documents/GitHub/BAHAU/apps/api/src/controllers/attendance.controller.ts) · [Service](D:/Documents/GitHub/BAHAU/apps/api/src/services/attendance.service.ts)
- Kiosk hiện cho phép tài khoản đăng nhập hoặc API key truy cập. Các đường cũ phải được xử lý trong cùng đợt triển khai để tránh bỏ qua kiểm tra IP/vị trí. [Routes](D:/Documents/GitHub/BAHAU/apps/api/src/routes/v1/attendance.routes.ts)

## Điều kiện hoàn thành

Chấm công trực tiếp và qua proxy đều kiểm tra đúng IP, vị trí và tài khoản. Retry và request đồng thời tạo kết quả nhất quán. Bằng chứng và bảng công lưu cùng transaction. Không có đường chấm cũ bỏ qua chính sách. Test PostgreSQL thật, kiểm thử điện thoại và pilot đạt các tiêu chí của giai đoạn 3.

## Đầu vào cần xác nhận trước pilot

1. IT cung cấp IP công cộng/CIDR IPv4 và IPv6 của từng cơ sở, khả năng IP đổi, VPN và sơ đồ proxy thực tế.
2. Nhà trường cung cấp tọa độ, ranh giới dự kiến, các điểm cần đo GPS, tài khoản quản lý cấu hình và duyệt giải trình.
3. HR xác nhận quy tắc xử lý người dùng 4G, ca ngoài giờ, lịch giảng viên và thời hạn lưu dữ liệu vị trí/IP. Đề xuất ban đầu lưu tọa độ chi tiết 90 ngày, cần quyết định trước phát hành.

## Giới hạn kế hoạch

Kế hoạch này mới ở trạng thái thiết kế. Cấu hình bán kính và ngưỡng GPS là đề xuất thử nghiệm. Triển khai cần dữ liệu thật của trường để vận hành kiểm tra có mặt.
