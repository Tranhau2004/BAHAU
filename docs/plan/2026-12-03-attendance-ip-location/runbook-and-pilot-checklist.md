# Runbook Vận Hành, Xử Lý Sự Cố & Checklist Pilot — Chấm Công Cá Nhân (IP + Vị Trí)

- **Ngày lập:** 03/12/2026
- **Tài liệu nguồn:** [agent-handoff.md](./agent-handoff.md) · [phase-03-verification-and-rollout.md](./phase-03-verification-and-rollout.md)
- **Phạm vi áp dụng:** Hệ thống BAHAU HRMS (`apps/api`, `apps/web`, `packages/database`, `packages/contracts`)

---

## 1. Hướng Dẫn Cấu Hình Mạng, Proxy & Cơ Sở (IT + HR)

### 1.1 Kiến trúc đường truyền tin cậy (Topology)

Tuyến xử lý thực tế phải được IT xác minh trước pilot:

- **Phương án A (Khuyến nghị cho production):**
  `Điện thoại (HTTPS)` → `Reverse Proxy / Ingress (Nginx/Caddy/ALB)` → định tuyến `/api/*` trực tiếp tới Express API và phần còn lại tới Next.js Web (cùng origin HTTPS).
  - Tại Ingress: **ghi đè** `X-Forwarded-For` bằng IP socket thật của client (`proxy_set_header X-Forwarded-For $remote_addr;`), **loại bỏ** mọi header `X-Forwarded-For` trùng lặp do client tự gửi.
  - Firewall chặn truy cập trực tiếp từ internet vào cổng Express API (`API_PORT=4000`), chỉ cho phép Ingress/loopback kết nối.
  - Cấu hình `TRUST_PROXY="<ingress-ip-or-cidr>"` (ví dụ `TRUST_PROXY="10.0.0.10/32"`).
- **Phương án B (Dùng Next.js rewrite `/api/:path*` hiện có trong `apps/web/next.config.mjs`):**
  `Điện thoại (HTTPS)` → `Ingress (ghi đè XFF = $remote_addr)` → `Next.js` (chuyển tiếp qua `127.0.0.1` / loopback) → `Express API`.
  - Cấu hình `TRUST_PROXY="loopback,<ingress-ip-or-cidr>"` (ví dụ `TRUST_PROXY="loopback,10.0.0.10/32"`).
  - Backend duyệt chuỗi `X-Forwarded-For` **từ phải sang trái**, bỏ qua các hop thuộc `TRUST_PROXY` và lấy IP không tin cậy ngoài cùng bên phải làm IP client có thẩm quyền.

> **QUY TẮC BẮT BUỘC VỀ `TRUST_PROXY`:**
> - **TUYỆT ĐỐI KHÔNG** đặt `TRUST_PROXY="true"` hoặc `TRUST_PROXY="*"` (ứng dụng sẽ từ chối theo cơ chế fail-closed: trả `503 ATTENDANCE_POLICY_UNAVAILABLE` cho punch và hạ Express `trust proxy` về `false`).
> - Không tin tên Wi-Fi (SSID), không tin IP LAN do thiết bị tự khai, không dùng so khớp chuỗi tiền tố.
> - Bắt buộc phục vụ trên **HTTPS** và header `Permissions-Policy` không chặn `geolocation=(self)`.

### 1.2 Biến môi trường vận hành (`.env`)

| Biến môi trường | Giá trị mẫu / Mặc định | Ghi chú vận hành |
|---|---|---|
| `TRUST_PROXY` | `loopback,<ingress-cidr>` | Mặc định dev `loopback`; production bắt buộc khai đúng IP/CIDR Ingress |
| `ATTENDANCE_PUNCH_ENABLED` | `true` / `false` | Cờ tạm dừng chấm công tự động khi sự cố (**không** mở lại API cũ 410) |
| `ATTENDANCE_PUNCH_RATE_LIMIT_PER_USER_PER_MIN` | `20` | Giới hạn theo tài khoản (`employeeId`/`userId`) |
| `ATTENDANCE_PUNCH_RATE_LIMIT_PER_IP_PER_MIN` | `600` | Hạn mức NAT rộng cho nhiều cán bộ chung IP công cộng Wi-Fi trường |
| `ATTENDANCE_EVIDENCE_RETENTION_DAYS` | `90` (đề xuất) | Cần HR phê duyệt chính thức trước phát hành |

> **Lưu ý triển khai nhiều API instance:** Bộ giới hạn tần suất hiện tại trong `rate-limit.middleware.ts` lưu trên bộ nhớ tiến trình. Nếu chạy >= 2 API instance sau Load Balancer, IT cần bật giới hạn tương đương tại Ingress hoặc chuyển sang kho chung (Redis) trước mở rộng toàn trường.

### 1.3 Đầu vào bắt buộc IT & HR cần chốt trước Pilot

1. **Danh mục cơ sở (`AttendanceSite`):** Mã cơ sở (`DAU_CS1`, ...), tên hiển thị, trạng thái hoạt động.
2. **Dải IP công cộng (CIDR IPv4 & IPv6):** Liệt kê **tất cả** đường truyền ISP tại từng cơ sở (tránh thiếu đường backup ISP hoặc dải IPv6). Xác nhận rõ chính sách **VPN trường** (cảnh báo: nếu VPN cấp cùng IP công cộng với Wi-Fi trường, người ngoài khuôn viên kết nối VPN sẽ vượt qua bước kiểm tra IP).
3. **Tọa độ trung tâm & Bán kính (`latitude`, `longitude`, `radiusMeters`):** Khảo sát thực địa bằng thiết bị thật tại từng cơ sở. **Không** bật dữ liệu mẫu (`TEST_SITE_A`, `TEST_SITE_B` dùng dải RFC 5737/3849) trên production.
4. **Ngưỡng khởi điểm Pilot (cấu hình trên từng `AttendancePolicyVersion`):**
   - `maxAccuracyMeters = 50` (m) — kiểm tra độc lập, **không** cộng vào `radiusMeters`.
   - `maxLocationAgeSeconds = 30` (giây).
   - `maxClockSkewSeconds = 60` (giây).
   - Trình duyệt gọi `getCurrentPosition` với `enableHighAccuracy: true`, `timeout: 15000`, `maximumAge: 0`.
5. **Phân quyền & Đầu mối xử lý:** Xác nhận tài khoản giữ `attendance:manage_policy` (Phòng TCHC/CNTT), `attendance:view_evidence` (Phòng TCHC/Trưởng đơn vị theo phạm vi), và đầu mối duyệt đơn giải trình.

---

## 2. Sổ Tay Xử Lý Lỗi GPS, IP & Chấm Công (Hỗ Trợ Cán Bộ / IT / HR)

> **Nguyên tắc nghiệp vụ:** Mọi lỗi xác minh IP/GPS **không tạo lượt chấm, không tự tạo bản ghi `ABSENT` và không trực tiếp trừ lương**. Cán bộ luôn có thể thử lại hoặc gửi **Đơn giải trình giờ công** theo quy trình hiện có.

### 2.1 Lỗi Geolocation trên trình duyệt (chưa gửi lên máy chủ)

| Mã lỗi UI | Nguyên nhân | Cách xử lý |
|---|---|---|
| `INSECURE_CONTEXT` | Truy cập qua HTTP thường thay vì HTTPS | Mở lại bằng URL `https://` chính thức của nhà trường |
| `GEOLOCATION_UNSUPPORTED` | Trình duyệt cũ / WebView không hỗ trợ GPS | Chuyển sang Safari (iOS) hoặc Chrome (Android) bản mới |
| `PERMISSION_DENIED` | Người dùng từ chối quyền vị trí hoặc hệ điều hành chặn | **iOS Safari:** Cài đặt → Quyền riêng tư & Bảo mật → Dịch vụ định vị → Trang web Safari → *Khi dùng ứng dụng* + bật **Vị trí chính xác**.<br>**Android Chrome:** Biểu tượng khóa cạnh URL → Quyền → Vị trí → *Cho phép* |
| `TIMEOUT` | Quá 15 giây chưa nhận được tọa độ (tầng hầm/khu che chắn) | Di chuyển gần cửa sổ/hành lang thoáng, bật Wi-Fi + GPS rồi bấm thử lại; hoặc gửi đơn giải trình |
| `POSITION_UNAVAILABLE` | Cảm biến GPS lỗi hoặc tắt Location Services | Bật Dịch vụ định vị, tắt chế độ máy bay/VPN, thử lại hoặc gửi giải trình |

### 2.2 Mã lỗi từ Backend API (`/api/v1/attendance/punch` & quản trị)

| HTTP | Mã lỗi | Nguyên nhân | Hành động khắc phục |
|---|---|---|---|
| `401` | `UNAUTHENTICATED` | Chưa đăng nhập / hết phiên | Đăng nhập lại tài khoản công tác |
| `403` | `FORBIDDEN` / `EMPLOYEE_PROFILE_REQUIRED` | Thiếu quyền `attendance:punch_own` hoặc tài khoản chưa gắn hồ sơ nhân sự | HR/CNTT kiểm tra `role_permissions` và liên kết `Employee.userId` |
| `403` | `NETWORK_NOT_ALLOWED` | Đang dùng 4G/5G, Wi-Fi ngoài trường, IP trường mới đổi chưa cập nhật CIDR, hoặc gửi header `X-Forwarded-For` trùng lặp | Cán bộ chuyển sang Wi-Fi trường & tắt 4G/VPN. Nếu nhiều người bị cùng lúc → IT kiểm tra IP công cộng mới / cấu hình `TRUST_PROXY` và cập nhật phiên bản policy mới |
| `403` | `LOCATION_OUTSIDE_SITE` | Tọa độ ngoài `radiusMeters` của cơ sở khớp IP (kể cả khi IP cơ sở A nhưng đứng tại cơ sở B) | Xác nhận đúng Wi-Fi cơ sở đang đứng; di chuyển ra nơi thoáng; nếu bán kính cấu hình quá hẹp trong pilot → HR/IT điều chỉnh tạo policy version mới |
| `422` | `LOCATION_TOO_INACCURATE` | Sai số `accuracyMeters > maxAccuracyMeters` (mặc định 50m) | Bật **Precise Location / High Accuracy**; di chuyển gần cửa sổ; hoặc gửi giải trình |
| `422` | `LOCATION_STALE` | Mẫu GPS cũ hơn `maxLocationAgeSeconds` (30s) | Bấm thử lại để trình duyệt lấy mẫu mới (`maximumAge: 0`) |
| `422` | `LOCATION_TIME_INVALID` | Đồng hồ điện thoại nhanh hơn giờ máy chủ vượt `maxClockSkewSeconds` (60s) | Bật **Đặt ngày giờ tự động (Automatic Date & Time)** theo múi giờ GMT+7 |
| `409` | `NO_CHECKIN_RECORD` | Bấm Tan ca (`OUT`) khi hôm nay chưa có lượt Vào ca (`IN`) | Bấm "Kiểm tra trạng thái"; nếu quên chấm sáng → gửi đơn giải trình |
| `409` | `PERIOD_LOCKED` | Kỳ công tháng đã khóa bất biến | Không chấm thêm được; liên hệ Phòng TCHC nếu có nghiệp vụ đặc biệt |
| `409` | `IDEMPOTENCY_CONFLICT` | Dùng lại `idempotencyKey` cũ với payload khác | Bấm "Kiểm tra trạng thái" và thực hiện thao tác mới |
| `409` | `POLICY_VERSION_CONFLICT` | HR khác vừa cập nhật cấu hình cơ sở (`expectedVersion` cũ) | Bấm **"Tải phiên bản mới nhất"** trên `/attendance/manage`, rà soát và lưu lại |
| `429` | `RATE_LIMIT_EXCEEDED` | Gửi quá nhiều request liên tiếp | Chờ hết thời gian đếm ngược theo header `Retry-After` |
| `503` | `ATTENDANCE_POLICY_UNAVAILABLE` | Chưa có cơ sở hoạt động, `TRUST_PROXY` sai, hoặc cờ `ATTENDANCE_PUNCH_ENABLED=false` | CNTT/HR kiểm tra cấu hình; cán bộ dùng đơn giải trình |
| `503` / Timeout | `DATABASE_UNAVAILABLE` / `REQUEST_TIMEOUT` | Chưa rõ máy chủ đã commit hay chưa | Dùng **"Kiểm tra trạng thái máy chủ"** hoặc **"Thử gửi lại (cùng mã thao tác)"** để replay an toàn không tạo trùng |
| `410` | `ENDPOINT_RETIRED` | Gọi API face/kiosk cũ (`/face-checkin`, `/kiosk-*`) | Đã ngừng vĩnh viễn; dùng `/attendance` và `POST /api/v1/attendance/punch` |

---

## 3. Giới Hạn Bảo Mật Đã Xác Nhận (Công Bố Minh Bạch — Mục Nghiệm Thu #13)

- **Giới hạn chống giả mạo GPS:** IP công cộng trường kết hợp Geolocation trình duyệt giúp **tăng mức độ tin cậy** nhưng **không chứng minh tuyệt đối** sự có mặt vật lý. Một thiết bị có quyền truy cập mạng hợp lệ của trường (ví dụ qua VPN trường hoặc proxy nội bộ) kết hợp công cụ giả lập GPS trên trình duyệt/hệ điều hành **vẫn có thể vượt qua kiểm tra** (đã minh họa thực tế tại `TC-POL-07` trong `tests/attendance-policy-ip.test.mjs`).
- **Chia sẻ tài khoản:** Cơ chế hiện tại chưa gắn passkey/WebAuthn hay sinh trắc học thiết bị. Không hiển thị hay truyền thông rằng hệ thống đã "xác thực sinh trắc học" hoặc "chống chấm hộ tuyệt đối".
- **Biện pháp giảm thiểu vận hành:** Tách dải IP VPN ra khỏi allowlist chấm công nếu có thể; sử dụng nhật ký đối soát (`GET /attendance/records/:recordId/evidence` có `AuditEvent`), theo dõi bất thường trong pilot, và xem xét passkey/WebAuthn ở giai đoạn tiếp theo nếu nhà trường yêu cầu mức đảm bảo cao hơn.

---

## 4. Chính Sách Quyền Riêng Tư, Lưu Trữ (Retention) & Dọn Dẹp Bằng Chứng

1. **Thu thập tối thiểu:** Trình duyệt chỉ yêu cầu tọa độ khi người dùng chủ động bấm **Vào ca** hoặc **Tan ca** (không thu khi mở trang, không theo dõi nền).
2. **Phạm vi truy cập & Kiểm toán:**
   - Nhân viên chỉ xem được thông tin giờ công/cơ sở của chính mình.
   - Tọa độ GPS và IP chi tiết chỉ mở theo yêu cầu qua `GET /api/v1/attendance/records/:recordId/evidence` cho tài khoản có `attendance:view_evidence` và đúng phạm vi đơn vị (`ROLE_UNIT_HEAD` chỉ xem đơn vị quản lý và đơn vị con; `ROLE_HR_OFFICER`/`ROLE_RECTOR`/`ROLE_SYSADMIN` phạm vi toàn trường).
   - Mọi lượt xem bằng chứng đều ghi `AuditEvent` (`ATTENDANCE_EVIDENCE_VIEWED`) mà **không** lưu tọa độ thô vào `diffData` hay log ứng dụng.
3. **Dọn dẹp định kỳ (Retention):**
   - Thời hạn đề xuất ban đầu là **90 ngày** (HR cần ban hành quyết định chính thức trước khi mở toàn trường).
   - Bảng `attendance_punch_evidence` tách 1-1 với `attendance_punch_events`: khi chạy hàm `AttendancePolicyService.purgeExpiredEvidence(retentionDays)` (qua cron/worker bảo trì), chỉ các dòng tọa độ/IP quá hạn bị xóa; **giữ nguyên 100%** biên nhận (`attendance_punch_requests`), sự kiện chấm (`attendance_punch_events`), bản ghi công (`attendance_records`) và bảng công tháng (`monthly_timesheet_summaries`).

---

## 5. Quy Trình Tạm Dừng Sự Cố & Quay Lui (Rollback)

### 5.1 Tạm dừng chấm công tự động khi xảy ra sự cố (IP ISP đổi đột ngột / lỗi định vị diện rộng)

1. Nếu lỗi cục bộ tại 1 cơ sở: HR vào `/attendance/manage` → tab cấu hình cơ sở → tắt `isActive` cho cơ sở đó (kèm ghi chú lý do, hệ thống ghi `AuditEvent`).
2. Nếu lỗi toàn hệ thống: CNTT đặt `ATTENDANCE_PUNCH_ENABLED="false"` và reload API.
   - `GET /attendance/punch-status` sẽ trả `reasonCode: "FEATURE_DISABLED"` và hiển thị hướng dẫn nộp **Đơn giải trình giờ công**.
   - Các request retry bằng `idempotencyKey` đã commit trước đó vẫn replay bình thường để tránh mất biên nhận.
3. Chỉ bật lại `ATTENDANCE_PUNCH_ENABLED="true"` sau khi xác minh cấu hình mạng/cơ sở đạt kiểm tra.

### 5.2 Quy tắc quay lui (Rollback) bắt buộc

- **KHÔNG** chạy `DROP TABLE` hay gỡ bỏ migration bổ sung (`20261203090000_attendance_ip_location_policy`).
- **KHÔNG** xóa các lượt chấm đã được chấp nhận hoặc tính lại số công các kỳ đã khóa chỉ do rollback ứng dụng.
- **TUYỆT ĐỐI KHÔNG MỞ LẠI ĐƯỜNG BYPASS:** Dù tắt `ATTENDANCE_PUNCH_ENABLED` hay rollback tính năng mới, toàn bộ 7 endpoint cũ (`/attendance/face-checkin`, `/face-checkout`, `/kiosk-status`, `/kiosk-punch`, `/kiosk-enroll`, `/kiosk-reset`, `/kiosk-descriptors`) **bắt buộc tiếp tục trả `410 ENDPOINT_RETIRED`**. Mọi bổ sung công trong lúc tạm dừng phải đi qua đơn giải trình có phê duyệt và audit.

---

## 6. Checklist Triển Khai & Tiêu Chí Pilot (3–5 Ngày Làm Việc)

### 6.1 Cổng kỹ thuật bắt buộc trước khi bật Pilot (Pre-Pilot Gates)

- [ ] **PostgreSQL thật — Migration & Backfill:** Chạy `prisma migrate deploy` trên bản sao DB staging có dữ liệu `attendance_records` lịch sử; xác nhận dữ liệu cũ đọc/tổng hợp bình thường và 3 quyền `attendance:punch_own`, `attendance:manage_policy`, `attendance:view_evidence` được backfill idempotent (chạy lại migration/SQL không lỗi).
- [ ] **PostgreSQL thật — Kiểm thử đồng thời & Rollback:** Chạy `node tests/attendance-concurrency-db.test.mjs` trỏ tới PostgreSQL test thật (xác nhận banner `[DB MODE: REAL POSTGRESQL REACHABLE]`) để kiểm chứng khóa `FOR SHARE` / `FOR UPDATE`, `pg_advisory_xact_lock`, rollback nguyên tử và race import/adjustment/lockPeriod ở mức DB thật.
- [ ] **Xác minh Topology mạng thực tế:** Kiểm tra request từ điện thoại thật qua `HTTPS Ingress → Next/API` nhận đúng IP công cộng trường; kiểm tra gọi thẳng origin API bị firewall chặn; kiểm tra gửi giả `X-Forwarded-For` và gửi trùng 2 header `X-Forwarded-For` bị từ chối.
- [ ] **Cấu hình cơ sở thực tế:** Tắt/xóa fixture `TEST_SITE_*`, nhập IP/CIDR IPv4+IPv6 và tọa độ/bán kính khảo sát thật của cơ sở pilot qua `/attendance/manage` (kiểm tra có `AuditEvent`).
- [ ] **Chốt quy định vận hành:** HR phê duyệt thời hạn lưu bằng chứng (đề xuất 90 ngày), danh sách đầu mối duyệt giải trình và ngưỡng thành công pilot.

### 6.2 Kiểm thử thiết bị thật tại hiện trường (Chấp nhận #12)

Thực hiện trên **iOS Safari** và **Android Chrome** qua HTTPS thực tế và ghi bảng kết quả:

- [ ] **Wi-Fi trường (tất cả ISP + IPv6 nếu có):** Chấm Vào ca & Tan ca tại tầng trệt, tầng cao, khu giảng đường và sân trường — ghi nhận thời gian lấy GPS (giây), sai số `accuracyMeters` (m) và `distanceMeters` (m).
- [ ] **4G/5G (tắt Wi-Fi trường):** Xác nhận bị từ chối `403 NETWORK_NOT_ALLOWED`, hiển thị đúng hướng dẫn chuyển Wi-Fi / gửi giải trình, không tạo bản ghi công.
- [ ] **Từ chối quyền GPS / Tắt Location Services:** Xác nhận xử lý tại UI không gửi POST, hiển thị hướng dẫn bật quyền iOS/Android và nút gửi giải trình (giữ nguyên nội dung đã nhập).
- [ ] **Bấm đúp / Mất mạng giữa chừng:** Xác nhận nút khóa khi đang gửi; khi timeout hiển thị khung "Kiểm tra trạng thái" / "Thử gửi lại (cùng mã thao tác)" và không nhân bản giờ công.

### 6.3 Tiêu chí hoàn thành Pilot (3–5 ngày làm việc) để mở rộng toàn trường

- [ ] Nhóm pilot gồm cả nhân viên hành chính và giảng viên tại các khu vực/tầng đại diện.
- [ ] **Tỷ lệ thành công (đề xuất, HR/IT chốt):** `>= 95%` lượt chấm hợp lệ tại trường thành công sau tối đa 1 lần thử lại.
- [ ] **Toàn vẹn dữ liệu:** `0` lỗi trùng lượt, mất giờ gốc, sai lệch tổng hợp công hoặc lỗi khóa kỳ.
- [ ] **Không có đường bypass:** `100%` endpoint face/kiosk cũ trả `410 ENDPOINT_RETIRED` cả khi có API key hay đã đăng nhập.
- [ ] **Đối soát lương:** HR xác nhận bảng công sau giải trình và chốt kỳ khớp 100% với tính lương (`PayrollService`).
- [ ] Đã hiệu chỉnh `radiusMeters` / `maxAccuracyMeters` (nếu cần) bằng phiên bản policy mới có `effectiveAt` và `AuditEvent`.
