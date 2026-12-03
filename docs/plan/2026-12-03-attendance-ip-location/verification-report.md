# Báo Cáo Xác Minh (QA Verification Report) — Chấm Công Cá Nhân (IP + Vị Trí)

- **Ngày xác minh:** 03/12/2026
- **Vai trò thực hiện:** Agent D (QA & Verifier)
- **Tài liệu đối chiếu:** [agent-handoff.md](./agent-handoff.md) · [phase-03-verification-and-rollout.md](./phase-03-verification-and-rollout.md)
- **Runbook & Pilot Checklist:** [runbook-and-pilot-checklist.md](./runbook-and-pilot-checklist.md)

---

## 1. Môi Trường Chạy & Khai Báo Minh Bạch PostgreSQL Thật vs Mock/Fallback

- **Node.js:** `v24.16.0` (Windows)
- **PostgreSQL / Docker cục bộ:** **KHÔNG KHẢ DỤNG** trong môi trường máy hiện tại (không cài `docker`, không cài WSL, không có dịch vụ PostgreSQL lắng nghe ở cổng `5432` hoặc `5433`, không có file `.env` trỏ tới DB test thật).
- **Ý nghĩa xác minh (Khai báo bắt buộc theo §10):**
  - Toàn bộ kiểm thử **hợp đồng Zod**, **IP/CIDR/Proxy/Haversine**, **endpoint HTTP live (auth 401, RBAC 403, validation 422, retired 410)**, **bảo mật frontend/RBAC** và **hồi quy payroll** chạy **trực tiếp** trên code biên dịch thật (`apps/api/dist`, `packages/contracts/dist`, `packages/database/dist`, `apps/web`).
  - Riêng kiểm thử giao dịch đồng thời, khóa `FOR SHARE`/`FOR UPDATE`, `pg_advisory_xact_lock`, rollback và retention (`tests/attendance-concurrency-db.test.mjs`) chạy trên **bộ giả lập giao dịch có snapshot/rollback và hàng đợi khóa** (`[DB MODE: SIMULATED TRANSACTIONAL MOCK FALLBACK]`) và kiểm tra cả câu lệnh SQL gốc.
  - **Kết quả giả lập KHÔNG thay thế bằng chứng PostgreSQL thật** cho `prisma migrate deploy` trên DB có lịch sử và kiểm thử đồng thời ở mức engine PostgreSQL. Bắt buộc chạy cổng **Pre-Pilot Real PostgreSQL Gate** trong [runbook-and-pilot-checklist.md](./runbook-and-pilot-checklist.md) trước khi mở pilot.

---

## 2. Kết Quả Biên Dịch Toàn Workspace (Theo Thứ Tự Phụ Thuộc)

| Bước | Lệnh thực thi | Kết quả | Chi tiết |
|---|---|---|---|
| 1 | `npm run db:generate` | **PASS** | Prisma Client v6.19.3 sinh thành công từ `packages/database/prisma/schema.prisma` |
| 2 | `npm run build --workspace=@bahau/contracts` | **PASS** | `tsc` thoát mã `0` (0 lỗi) |
| 3 | `npm run build --workspace=@bahau/database` | **PASS** | `tsc` thoát mã `0` (0 lỗi) |
| 4 | `npm run build --workspace=@bahau/api` | **PASS** | `tsc` thoát mã `0` (0 lỗi) |
| 5 | `npm run build --workspace=@bahau/web` | **PASS** | `next build` biên dịch và sinh đủ 33 route (`/attendance`, `/attendance/manage`, `/checkin`) sạch lỗi |

---

## 3. Kết Quả Thực Thi Bộ Kiểm Thử (7/7 Suites Passed)

| Bộ kiểm thử | Lệnh chạy | Kết quả | Chế độ DB | Phạm vi xác minh chính |
|---|---|---|---|---|
| **Mới 1:** Hợp đồng & Migration | `node tests/attendance-contracts-migration.test.mjs` | **PASS (5/5)** | N/A (Static/Unit) | Strict Zod schema (chặn `employeeId`/`timestamp`/`clientIp`, `NaN`/`Infinity`, tọa độ ngoài miền), `expectedVersion`, 15 mã lỗi §5, fixture RFC 5737/3849 an toàn, SQL migration additive + RBAC backfill idempotent |
| **Mới 2:** Policy, IP & Proxy | `node tests/attendance-policy-ip.test.mjs` | **PASS (7/7)** | N/A (Unit) | IPv4/IPv6/IPv4-mapped IPv6, biên CIDR, `TRUST_PROXY` fail-closed (chặn `true`/`*`), chống giả mạo & trùng `X-Forwarded-For`, Haversine (`distance <= radius` độc lập accuracy), `sampledAt` cũ/tương lai, chặn cross-site IP-A+GPS-B, 4G, canonical hash, minh họa giới hạn AC #13 |
| **Mới 3:** Idempotency, Concurrency & RBAC | `node tests/attendance-concurrency-db.test.mjs` | **PASS (11/11)** | **Simulated Transactional Mock** | Site/Policy CRUD + `409 POLICY_VERSION_CONFLICT` + audit, `GET /punch-status` chỉ đọc, `409 NO_CHECKIN_RECORD`, rollback khi lỗi event/summary, IN tại A → OUT tại B + thứ tự khóa chuẩn & cột camelCase SQL, replay xuyên ngữ cảnh (đổi IP/ngày/policy/flag/khóa kỳ) + `409 IDEMPOTENCY_CONFLICT`, đồng thời 2×IN / 2×OUT / IN+OUT / import+lockPeriod, legacy `eventId=null`, chặn chấm ngày nghỉ phép đã duyệt, RBAC bằng chứng theo đơn vị + `AuditEvent` không chứa tọa độ thô, `purgeExpiredEvidence` giữ biên nhận & công, retired service `410` |
| **Cập nhật 4:** Attendance HTTP E2E | `node tests/attendance-endpoints.test.mjs` | **PASS (9/9)** | Live API + Dev Auth Fallback | `401` trên 11/11 route attendance, validation adjustment/import/lock, công thức phân loại & bảng công tháng, **7/7 endpoint face/kiosk cũ trả `410 ENDPOINT_RETIRED` kể cả kèm `X-Kiosk-Key` và đã đăng nhập**, RBAC HTTP `403` cho employee trên `/sites` & `/evidence`, strict `422` chặn trường giả trên `/punch` |
| **Cập nhật 5:** RBAC & Payroll | `node tests/rbac-face-attendance-payroll.test.mjs` | **PASS (4/4)** | Live Dist / Static | Loại bỏ Demo Switcher, phân tách menu `ROLE_NAV_GROUPS`, phân loại giờ công + `410` cho `faceCheckIn`/`faceCheckOut`/`resetTodayAttendance`, kiểm tra `/checkin` chuyển `/attendance` & cổng quyền `/attendance/manage`, đối soát khấu trừ lương theo ngày công |
| **Cập nhật 6:** Kiosk Retirement | `node tests/kiosk-biometric.test.mjs` | **PASS (7/7)** | Unit / Controller | Giữ nguyên test tiện ích thuần; TC-KIOSK-06 xác minh 6 handler kiosk/face trả `410 ENDPOINT_RETIRED` vô điều kiện ở cả `NODE_ENV=test` & `production`, `ATTENDANCE_PUNCH_ENABLED=true` & `false`, kể cả kèm `X-Kiosk-Key` & `ROLE_SYSADMIN` |
| **Hồi quy 7:** Payroll Engine | `npm run test:payroll` | **PASS (8/8)** | Live API + Fallback | Không có hồi quy; bảo toàn nguyên vẹn chỉnh sửa PDF phiếu lương và `tests/payroll-engine.test.mjs` có sẵn trong workspace |

---

## 4. Lỗi Phát Hiện Trong Review Mã Nguồn & Đã Sửa Xong

Quá trình review mã nguồn đối chiếu giữa `schema.prisma`, `attendance.service.ts`, `attendance-policy.service.ts` và UI đã phát hiện **2 lỗi nghiêm trọng** trước khi chốt, đã chuyển `@backend` xử lý (#13 → #14) và xác minh lại:

1. **[CRITICAL — Đã sửa & xác minh]** `apps/api/src/services/attendance.service.ts` (`getOrCreatePeriod`): Câu SQL khóa `FOR SHARE` / `FOR UPDATE` ban đầu viết tên cột snake_case (`is_locked`, `locked_at`, `locked_by_id`), trong khi `AttendancePeriod` trong `schema.prisma` không có `@map` cho cột nên cột thật trên PostgreSQL là camelCase có dấu ngoặc kép (`"isLocked"`, `"lockedAt"`, `"lockedById"`). Trên PostgreSQL thật lỗi này sẽ làm hỏng toàn bộ giao dịch `punch`, `import`, `lockPeriod` và duyệt giải trình. **Đã sửa sang `"id", "isLocked", "lockedAt", "lockedById", "note" FROM "attendance_periods"`** và thêm assertion tự động chống hồi quy trong `tests/attendance-concurrency-db.test.mjs`.
2. **[HIGH — Đã sửa & xác minh]** `apps/api/src/services/attendance.service.ts` (`punch`): Ban đầu chỉ kiểm tra `existing.status` (`ON_LEAVE`/`HOLIDAY`/`BUSINESS_TRIP`) mà chưa kiểm tra `leaveRequest` / `businessTripRequest` đã duyệt khi chưa có bản ghi `AttendanceRecord` trong ngày. Điều này cho phép gọi thẳng `POST /attendance/punch` tạo bản ghi `PRESENT` đè lên ngày nghỉ phép/công tác (nguy cơ cộng trùng ngày công). **Đã bổ sung kiểm tra `tx.leaveRequest.findFirst` & `tx.businessTripRequest.findFirst` bên trong transaction** (trả `409 RESOURCE_CONFLICT` không ghi đè) và xác minh tại `TC-DB-08`.
3. **[An toàn log & đường bypass — Đạt]** Quét toàn bộ `apps/api/src/` và `apps/web/src/`: không có log ứng dụng (`console.*`), `errorHandler` hay `AuditEvent.diffData` nào ghi tọa độ GPS cá nhân thô; không còn lời gọi `face-checkin`, `face-checkout`, `kiosk-*`, `FaceCheckInModal` hay `getUserMedia` trên giao diện chấm công.

---

## 5. Ma Trận Nghiệm Thu 13 Hạng Mục (`agent-handoff.md` §10)

| # | Tiêu chí nghiệm thu (§10) | Trạng thái | Bằng chứng kiểm thử |
|---|---|---|---|
| 1 | Đúng tài khoản + IP + GPS cùng cơ sở ghi thành công IN/OUT, lưu policy version và giờ server | **PASS** *(Mock DB)* | `TC-DB-05` (IN tại Site A v2 → OUT tại Site B v1, lưu giờ server & `policyVersionId`) |
| 2 | Không đăng nhập, thiếu hồ sơ, khai người khác, chọn giờ/IP trong body bị từ chối theo contract | **PASS (Automated)** | `TC-ATT-01` (401), `TC-ATT-09` (HTTP 422), `TC-CON-01` (strict Zod chặn `employeeId`/`timestamp`/`occurredAt`/`clientIp`) |
| 3 | IP trường + GPS ngoài trường, IP ngoài + GPS trong trường, IP cơ sở A + GPS cơ sở B đều không tạo lượt | **PASS (Automated)** | `TC-POL-03`, `TC-POL-05` (`403 LOCATION_OUTSIDE_SITE`, `403 NETWORK_NOT_ALLOWED`) |
| 4 | IPv4/IPv6/CIDR, header giả/duplicate, origin trực tiếp và request qua Next/ingress thật | **PARTIAL — Unit PASS / Ingress thật chờ Staging** | `TC-POL-01`, `TC-POL-02` PASS (IPv4/IPv6/mapped, `TRUST_PROXY` fail-closed, direct origin spoof, multi-hop Next+Ingress, duplicate XFF). **Cần xác minh trên Ingress HTTPS thật trước pilot.** |
| 5 | GPS bị từ chối quyền, timeout, sai miền, quá cũ, lệch giờ và accuracy yếu hiển thị đúng hướng dẫn | **PASS (Unit + Code Review)** | `TC-CON-01`, `TC-POL-03`, `TC-POL-04`; kiểm tra `useAttendancePunch.ts` (`enableHighAccuracy: true`, `timeout: 15000`, `maximumAge: 0`, chỉ gọi khi bấm nút) & `attendance-errors.ts` |
| 6 | Double click, timeout sau commit, retry sau đổi ngày/IP/khóa kỳ không đổi giờ hoặc tạo thêm event; key đổi payload trả conflict | **PASS** *(Mock DB + UI Review)* | `TC-DB-05`, `TC-DB-06` (`replayed: true`, `ALREADY_RECORDED`, `409 IDEMPOTENCY_CONFLICT`); `useAttendancePunch.ts` giữ nguyên `idempotencyKey` + `location` khi `unknown_outcome` |
| 7 | Hai IN đầu tiên đồng thời, hai OUT và IN/OUT đồng thời không mất dữ liệu; Import, duyệt giải trình và khóa kỳ đồng thời nhất quán | **PASS (Simulated Mock) — Real PG Pending** | `TC-DB-07`, `TC-DB-11` PASS; `workflow.service.ts` dùng cùng khóa Level 1 (`FOR SHARE`) → Level 2 (`pg_advisory_xact_lock`). **Cần chạy lại trên PostgreSQL thật trước pilot.** |
| 8 | Lỗi lưu event hoặc summary rollback cả transaction; test bằng PostgreSQL thật và migration trên DB có lịch sử | **PARTIAL — Rollback Mock & Static SQL PASS / Real PG Pending** | `TC-DB-04` (rollback hoàn toàn khi lỗi event/summary), `TC-CON-05` (migration additive + RBAC backfill). **Cần chạy `prisma migrate deploy` & test trên PostgreSQL thật.** |
| 9 | Kỳ khóa, ngày nghỉ phép/lễ/công tác và dữ liệu cũ vẫn xử lý theo quy tắc hiện hành; bảng công vào payroll khớp | **PASS** *(Mock DB + Live Payroll)* | `TC-DB-06` (`409 PERIOD_LOCKED`), `TC-DB-08` (legacy `eventId=null` & chặn chấm ngày nghỉ phép đã duyệt), `TC-PAY-01..08` (`npm run test:payroll` 8/8 PASS) |
| 10 | Endpoint face/kiosk cũ trả 410 ngay cả khi có API key hoặc đã đăng nhập; cập nhật test cũ không xóa test RBAC/import/giải trình | **PASS (Automated)** | `TC-ATT-08` (7/7 HTTP 410 kèm `X-Kiosk-Key`), `TC-ATT-09` (HTTP 410 đã đăng nhập), `TC-KIOSK-06` (6 handler × test/prod × flag on/off), `TC-DB-10`, `TC-RBAC-01..02` |
| 11 | Người dùng thường và quản lý khác đơn vị không xem được bằng chứng trái quyền; thay đổi policy có audit & optimistic concurrency | **PASS (Automated + Mock DB)** | `TC-ATT-09` (HTTP 403), `TC-DB-01` (`409 POLICY_VERSION_CONFLICT` + `AuditEvent`), `TC-DB-09` (unit scope 403/200 + `AuditEvent` không chứa tọa độ thô + `purgeExpiredEvidence`) |
| 12 | iOS Safari và Android Chrome trên HTTPS, Wi-Fi trường, 4G và các tầng/khu vực khác nhau có báo cáo thực tế | **PENDING FIELD TEST** | Chưa thực hiện trong môi trường dev không có mạng trường/điện thoại thật. Xem mục 6.2 của [runbook-and-pilot-checklist.md](./runbook-and-pilot-checklist.md). |
| 13 | Minh họa rõ GPS giả cùng IP hợp lệ vẫn có thể vượt kiểm tra; ghi giới hạn vào bàn giao | **PASS (Verified & Documented)** | `TC-POL-07` chứng minh trực tiếp GPS giả + IP trường hợp lệ vượt qua kiểm tra; đã công bố giới hạn minh bạch tại Mục 3 của [runbook-and-pilot-checklist.md](./runbook-and-pilot-checklist.md) và bên dưới. |

---

## 6. Giới Hạn Kỹ Thuật & Điều Kiện Chờ Trước Khi Mở Pilot Production

1. **Giới hạn chống giả mạo GPS (AC #13):** Máy chủ không thể chứng thực mật mã nguồn gốc tọa độ trình duyệt gửi lên. Một yêu cầu mang tọa độ GPS giả nằm trong bán kính cơ sở kết hợp với IP công cộng hợp lệ của trường (ví dụ qua VPN trường hoặc proxy nội bộ) **vẫn vượt qua kiểm tra** (`TC-POL-07`). Hệ thống tuyệt đối không tuyên bố chống chấm hộ tuyệt đối hay xác thực sinh trắc học.
2. **Chưa có PostgreSQL thật trong môi trường phát triển hiện tại:** Trước pilot, bắt buộc chạy `prisma migrate deploy` trên bản sao DB staging có dữ liệu lịch sử và chạy lại `node tests/attendance-concurrency-db.test.mjs` với PostgreSQL thật.
3. **Đầu vào vận hành IT/HR còn chờ:** IP/CIDR IPv4+IPv6 thật của từng cơ sở (gồm tất cả ISP), tọa độ/bán kính khảo sát thực địa, xác minh `TRUST_PROXY` trên Ingress HTTPS thật, quyết định chính thức thời hạn lưu bằng chứng (đề xuất 90 ngày), và kiểm thử thực địa trên iOS Safari / Android Chrome (AC #12).
4. **Giới hạn tần suất nhiều API instance:** Nếu triển khai >= 2 instance API, cần áp giới hạn tốc độ ở tầng Ingress hoặc chuyển store rate-limit sang Redis dùng chung.
