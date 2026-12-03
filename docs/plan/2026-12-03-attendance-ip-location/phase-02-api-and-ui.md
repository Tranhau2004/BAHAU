# Giai đoạn 2 — API và giao diện cá nhân

Ưu tiên P2, trạng thái pending, dự kiến 2-3 ngày. Phụ thuộc giai đoạn 1.

## Luồng người dùng

1. Cán bộ đăng nhập, mở `/attendance`, thấy giờ vào/ra hôm nay và nút phù hợp với trạng thái.
2. Bấm Vào ca hoặc Tan ca, trình duyệt xin quyền vị trí khi cần. Trong lúc lấy vị trí, giao diện hiển thị tiến trình và cho thử lại khi thất bại.
3. Gửi yêu cầu có khóa idempotency cố định cho cùng lần thao tác. Server lấy nhân sự từ session, IP từ đường truyền tin cậy và giờ chấm từ server.
4. Khi thành công, hiển thị thời gian được ghi nhận, cơ sở, trạng thái và bảng công cập nhật từ response.
5. Khi bị từ chối, nêu lý do cụ thể như mạng ngoài trường, vị trí ngoài phạm vi, độ chính xác yếu, hết thời gian hoặc kỳ công khóa. Hiển thị thử lại hoặc đi đến đơn giải trình hiện có, giữ dữ liệu người dùng đã nhập.

Việc lấy vị trí yêu cầu HTTPS, quyền người dùng và Permissions-Policy cho phép. Chỉ gọi API khi bấm chấm công. Trình duyệt yêu cầu độ chính xác cao nhưng kết quả phụ thuộc thiết bị. [Geolocation](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/getCurrentPosition)

## API đề xuất

| Endpoint | Trách nhiệm |
|---|---|
| `GET /attendance/punch-status` | Trạng thái chấm của chính mình, cấu hình UI tối thiểu, hoạt động tiếp theo |
| `POST /attendance/punch` | Body gồm action IN/OUT, idempotencyKey UUID, latitude, longitude, accuracy, sampledAt. Authentication bắt buộc, permission chấm cá nhân riêng nếu RBAC hiện có hỗ trợ |
| API quản trị site/policy | HR/admin có quyền cấu hình rõ ràng, validate trước lưu, thay đổi tạo phiên bản và audit |

Request không được phép chọn employeeId, giờ chấm hoặc IP. Error contract gồm mã lỗi ổn định, thông báo người dùng, requestId. Frontend dùng mã lỗi để hướng dẫn thao tác.

## Ghi nhận nhất quán

1. Xác thực tài khoản, hồ sơ nhân sự, quyền và validate body. Tận dụng `createRateLimiter` hiện có, áp giới hạn theo tài khoản. Giới hạn IP cần đủ rộng vì nhiều cán bộ cùng dùng IP trường sau NAT. Với nhiều API instance, xác minh giới hạn dùng kho chung hoặc được thực thi tại ingress để có hiệu lực nhất quán.
2. Tra kết quả theo nhân sự đã xác thực và idempotencyKey trước khi áp chính sách hiện tại. Nếu key đã thành công và payload khớp, trả kết quả đã lưu kể cả khi IP, ngày hoặc trạng thái khóa kỳ đã đổi. Nếu dùng lại key với payload khác, trả conflict. Bước này chỉ đọc kết quả của chính nhân sự đó.
3. Với thao tác mới, kiểm tra chính sách phiên bản hiệu lực, IP và vị trí. Chỉ tiến hành ghi sau khi toàn bộ điều kiện đạt.
4. Mở transaction, khóa theo employee/ngày Việt Nam theo cùng thứ tự ở mọi luồng ghi. Kiểm tra lại idempotencyKey sau khi khóa để xử lý request đồng thời, rồi kiểm tra kỳ khóa, phiên bản chính sách và trạng thái hiện tại. Khi phiên bản chính sách thay đổi trong lúc xử lý, đánh giá lại trước khi ghi.
5. IN lặp bằng key mới trả trạng thái đã vào ca, không đổi giờ đầu. OUT trước IN trả lỗi. OUT đầu tiên hợp lệ được giữ, các lần bấm lại trả trạng thái đã ra ca. Điều chỉnh sau đó dùng giải trình.
6. Ghi `AttendanceRecord`, `AttendancePunchEvent` và tổng hợp tháng trong cùng transaction. Lỗi bất kỳ bước nào rollback toàn bộ. Khi request timeout sau commit, retry nhận kết quả cũ.
7. Reuse logic ngày Việt Nam, phân loại giờ, tổng hợp, nghỉ phép/công tác và khóa kỳ của `AttendanceService`. Kiểm tra ảnh hưởng khi đồng thời import/duyệt giải trình/khóa kỳ và áp cùng cơ chế khóa cần thiết.

## Chuyển đổi các đường cũ

- `/checkin` chuyển đến trang chấm cá nhân hoặc dùng cùng component cá nhân.
- `/attendance/face-checkin` và `/face-checkout` phải gọi cùng policy và mutation service nếu tiếp tục hỗ trợ. Giai đoạn chuyển đổi có thể trả mã endpoint ngừng hỗ trợ cùng hướng dẫn nâng phiên bản, tránh giữ đường ghi bỏ qua kiểm tra.
- Production triển khai này tắt mutation kiosk gồm punch/reset/enroll. API key kiosk không được bỏ qua chính sách. `kiosk-status` và dữ liệu descriptor cũng cần tắt hoặc giới hạn chặt cho người quản trị có nhu cầu hợp lệ.
- Đường import và giải trình được xem là thao tác đặc quyền có audit, giữ quy tắc khóa kỳ và kiểm tra quyền theo phạm vi đơn vị. Reset trực tiếp thay bằng điều chỉnh có lịch sử.

## Giao diện HR

- Trong trang quản lý công, thêm cấu hình cơ sở và chính sách với tên, tọa độ, bán kính, IP/CIDR, ngưỡng accuracy và thời gian hiệu lực. Cho xem trước cấu hình đã lưu và lịch sử thay đổi.
- Bảng đối soát hiển thị nguồn, cơ sở, kết quả kiểm tra và yêu cầu giải trình liên quan. Bằng chứng chi tiết chỉ mở khi có quyền.
- Lỗi lấy GPS hoặc mạng ngoài trường không tự tạo ngày vắng. Bảng tháng tiếp tục tính theo quy tắc và dữ liệu đã duyệt hiện có.

## Phạm vi file

- Sửa [attendance.controller.ts](D:/Documents/GitHub/BAHAU/apps/api/src/controllers/attendance.controller.ts), [attendance.routes.ts](D:/Documents/GitHub/BAHAU/apps/api/src/routes/v1/attendance.routes.ts), [attendance.service.ts](D:/Documents/GitHub/BAHAU/apps/api/src/services/attendance.service.ts).
- Sửa [contracts attendance](D:/Documents/GitHub/BAHAU/packages/contracts/src/attendance/index.ts), [attendance page](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/page.tsx), [checkin page](D:/Documents/GitHub/BAHAU/apps/web/src/app/checkin/page.tsx), [manage page](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx).
- Kiểm tra các caller trong [api-client.ts](D:/Documents/GitHub/BAHAU/apps/web/src/services/api-client.ts), quyền trong schema/seed của dự án và các test face/kiosk hiện có trước thay đổi contract.

## Checklist nghiệm thu

- [ ] Điện thoại chỉ chấm cho tài khoản hiện tại, server quyết định giờ và IP.
- [ ] IN/OUT kiểm tra cùng chính sách, request lặp và đồng thời có kết quả nhất quán.
- [ ] Dữ liệu bằng chứng, bản ghi và tổng hợp cùng commit hoặc cùng rollback.
- [ ] Face/kiosk cũ không trở thành đường bỏ qua điều kiện.
- [ ] Lỗi GPS có cách thử lại và giải trình, không tạo công hoặc vắng tự động.
- [ ] HR cấu hình cơ sở và xem bằng chứng theo quyền, có audit thay đổi.
