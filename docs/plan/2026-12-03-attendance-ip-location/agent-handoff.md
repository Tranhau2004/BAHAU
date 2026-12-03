# Giao việc đội agent — Chấm công cá nhân bằng IP và vị trí

Ngày lập 03/12/2026. Repository `D:/Documents/GitHub/BAHAU`. Trạng thái sẵn sàng triển khai bằng dữ liệu kiểm thử, cần IT cấu hình thực tế trước pilot. Tài liệu này chốt phạm vi MVP và hợp đồng bàn giao giữa các agent. Khi chi tiết khác với các phase draft cùng thư mục, dùng bản giao việc này.

## 1. Kết quả cần giao

Cán bộ dùng điện thoại, đăng nhập tài khoản cá nhân và chấm Vào ca/Tan ca trên web HTTPS. Máy chủ chỉ ghi nhận thao tác mới khi IP công cộng và vị trí gửi lên cùng đạt chính sách của một cơ sở trường. Tất cả kiểm tra quyết định ghi công chạy trên backend. Dùng Geolocation trình duyệt và phép tính khoảng cách trên server, không cần API key bản đồ.

MVP gồm màn hình cá nhân, cấu hình cơ sở cho HR, ghi bằng chứng, giải trình, khóa kỳ và tích hợp bảng công hiện có. Phạm vi kỹ thuật phải bao gồm các endpoint cũ để tránh đường bỏ qua điều kiện. Thiết kế lịch giảng/ca linh hoạt, passkey và đối sánh khuôn mặt là các hạng mục tiếp theo, cần yêu cầu riêng.

## 2. Quy tắc nghiệp vụ đã chọn cho bản triển khai

- Tài khoản đã đăng nhập phải liên kết hồ sơ nhân sự. Danh tính lấy từ `req.user.employeeId`. Giờ ghi nhận và ngày công lấy từ server theo `Asia/Ho_Chi_Minh`.
- IN và OUT đều yêu cầu IP và vị trí hợp lệ. Mỗi thao tác phải khớp cùng một cơ sở. Có thể IN tại A rồi OUT tại B nếu từng thao tác đạt chính sách cơ sở tương ứng.
- 4G/5G có IP ngoài danh sách trường sẽ bị từ chối trong chính sách này. Hiển thị hướng dẫn kết nối Wi-Fi trường hoặc gửi giải trình.
- GPS bị từ chối, timeout, độ chính xác yếu hoặc nằm ngoài trường sẽ chưa tạo lượt chấm. Người dùng có thể thử lại hoặc gửi giải trình.
- Lỗi xác minh không tự tạo bản ghi ABSENT và không trực tiếp trừ lương. Quy trình tổng hợp công hiện có vẫn xét các lượt còn thiếu và giải trình đã duyệt. UI phân biệt trạng thái đang trong ca và thiếu lượt.
- Giải trình, nghỉ phép/công tác và khóa kỳ tiếp tục dùng workflow hiện có. Thao tác đặc quyền có kiểm tra quyền và audit.
- Một IN gốc và một OUT gốc mỗi ngày. Gửi trùng giữ giờ đầu. Chấm OUT trước IN trả lỗi. Các điều chỉnh sau chấm dùng giải trình.
- Thu vị trí khi người dùng bấm chấm công. Chỉ người có quyền đối soát được xem bằng chứng của người khác.

## 3. Đầu vào vận hành và cấu hình

IT cần cung cấp từng cơ sở với mã/tên, IP công cộng hoặc CIDR IPv4/IPv6, tọa độ trung tâm, bán kính phù hợp khuôn viên và sơ đồ ingress/CDN/Next/Express. Xác nhận nhiều ISP, IP động và VPN có thể đưa người ngoài vào cùng mạng trường.

Các giá trị đề xuất để bắt đầu pilot gồm `maxAccuracyMeters=50`, `maxLocationAgeSeconds=30`, Geolocation `timeout=15000`, `maximumAge=0`, `enableHighAccuracy=true`. Bán kính phải đo theo cơ sở, không tự điền tọa độ hoặc IP trường. Các ngưỡng này là lựa chọn thiết kế ban đầu cần hiệu chỉnh tại hiện trường.

Đánh giá vị trí bằng Haversine với `distanceMeters <= radiusMeters` và kiểm tra accuracy độc lập. Accuracy phải hữu hạn, dương, không vượt ngưỡng. Tọa độ đúng miền địa lý. Không cộng accuracy vào bán kính chấp nhận. Kiểm tra thời gian lấy mẫu do client báo, từ chối quá cũ/quá xa tương lai theo ngưỡng lệch đồng hồ được cấu hình và hiển thị cách xử lý. Thời gian chấm vẫn do server quyết định.

Cần lưu ý client có thể giả tọa độ, accuracy và sampledAt. Các phép kiểm tra này chỉ kiểm tra tính hợp lệ của dữ liệu nhận được. IP cùng GPS giúp tăng độ tin cậy nhưng không chứng minh tuyệt đối người đó đang có mặt. Không hiển thị thông báo đã xác thực sinh trắc học.

Code, migration và test có thể thực hiện bằng fixture. Chỉ bật chấm tự động ở production sau khi cấu hình thực tế đạt kiểm tra. Khi cấu hình thiếu hoặc sai, trả lỗi cấu hình và hướng dẫn giải trình.

## 4. Luồng xử lý thống nhất

1. GET trạng thái cá nhân khi mở trang, hiển thị lượt đã chấm và các hành động khả dụng.
2. Khi bấm nút, sinh idempotencyKey cho thao tác, lấy vị trí mới và POST payload. Giữ nguyên key và payload nếu retry request chưa biết đã commit hay chưa.
3. Backend xác thực tài khoản, kiểm tra quyền và schema. Với key đã thành công, so payload rồi trả receipt đã lưu. Cùng key khác payload trả conflict. Retry chỉ đọc kết quả của chính nhân sự đó, kể cả khi ngày/IP/chính sách đã đổi hoặc kỳ đã khóa.
4. Thao tác mới được kiểm tra IP tin cậy, vị trí, cơ sở và phiên bản chính sách hiệu lực.
5. Mở transaction, khóa nhân sự/ngày và kiểm tra lại key, kỳ khóa, record hiện tại cùng phiên bản chính sách. Áp cơ chế đồng bộ với khóa kỳ, import và duyệt giải trình để tránh race.
6. Ghi event, record và summary trong cùng transaction. Khi lỗi thì rollback toàn bộ. Khi transaction conflict/deadlock, retry có giới hạn.
7. Trả receipt với giờ server, trạng thái và cơ sở. UI lấy dữ liệu server để cập nhật.
8. Bấm lại cùng action sau thành công bằng key mới trả trạng thái đã ghi, không đổi giờ gốc hoặc tạo event chấm công mới. Lưu receipt cho key mới để lần retry sau vẫn đối chiếu payload và replay được. Giải trình dùng luồng riêng.

Khóa theo nhân sự/ngày phải bảo vệ cả lần tạo record đầu tiên. Chọn row lock/advisory lock hoặc cơ chế PostgreSQL tương đương sau khi kiểm tra code hiện có. Unique constraint là lớp bảo vệ bổ sung. Tất cả writer liên quan phải dùng thứ tự khóa thống nhất và giữ kỳ khóa bất biến.

## 5. Hợp đồng API để frontend và backend làm đồng thời

Prefix đầy đủ `/api/v1`.

| Endpoint | Quyền và kết quả |
|---|---|
| GET `/attendance/punch-status` | Đăng nhập + xem công cá nhân. Trả serverTime, workDate, recordId nếu có, checkInTime/checkOutTime, periodLocked, availability và reasonCode |
| POST `/attendance/punch` | Đăng nhập + `attendance:punch_own`. Body strict theo mẫu dưới. Chấm cho nhân sự của session |
| GET `/attendance/sites` | HR có `attendance:manage_policy`. Danh sách cơ sở và phiên bản hiệu lực |
| POST `/attendance/sites` | Cùng quyền, tạo cơ sở và bản cấu hình khởi tạo hợp lệ, audit cùng transaction |
| PUT `/attendance/sites/:siteId/policy` | Cùng quyền, body có expectedVersion. Tạo phiên bản mới và kích hoạt atomically, audit. Stale version trả 409 |
| GET `/attendance/records/:recordId/evidence` | `attendance:view_evidence` cùng phạm vi đơn vị/ALL của người dùng, ghi audit khi truy cập |

Tái sử dụng GET `/attendance/me`, `/attendance/unit`, POST `/attendance/adjustments` và workflow phê duyệt hiện có. Các endpoint mới trả envelope success/data/meta hoặc error theo middleware của dự án.

```json
{
  "action": "IN",
  "idempotencyKey": "uuid",
  "location": {
    "latitude": 16.0,
    "longitude": 108.0,
    "accuracyMeters": 20,
    "sampledAt": "2026-12-03T01:00:00.000Z"
  }
}
```

Tọa độ trên là ví dụ contract. Dùng `action=OUT` để tan ca. Schema strict từ chối employeeId, timestamp chấm công và clientIp do client tự khai.

Response data của POST chốt tối thiểu gồm `receiptId`, `recordId`, `action`, `occurredAt`, `workDate`, `siteId`, `siteName`, `checkInTime`, `checkOutTime`, `status`, `outcome`. `outcome` nhận `RECORDED` hoặc `ALREADY_RECORDED`. Retry cùng key trả receipt và kết quả đã lưu. ALREADY_RECORDED bằng key mới trả thông tin lượt gốc.

| Mã HTTP | Error code đề xuất | UI |
|---|---|---|
| 401 | UNAUTHENTICATED | Yêu cầu đăng nhập |
| 403 | FORBIDDEN, NETWORK_NOT_ALLOWED, LOCATION_OUTSIDE_SITE | Giải thích quyền/mạng/phạm vi, cho tới giải trình nếu phù hợp |
| 409 | PERIOD_LOCKED, NO_CHECKIN_RECORD, IDEMPOTENCY_CONFLICT, POLICY_VERSION_CONFLICT | Tải lại trạng thái hoặc giải trình |
| 422 | Theo mã validation hiện có, LOCATION_TOO_INACCURATE, LOCATION_STALE, LOCATION_TIME_INVALID | Hướng dẫn lấy lại vị trí/kiểm tra giờ điện thoại |
| 429 | RATE_LIMIT_EXCEEDED | Thử lại theo Retry-After |
| 503 | ATTENDANCE_POLICY_UNAVAILABLE, DATABASE_UNAVAILABLE | Chưa ghi nhận, thử lại cùng key khi kết quả chưa rõ |

GET status không được tạo period/record. Lỗi Geolocation do trình duyệt nhận như PERMISSION_DENIED, TIMEOUT và POSITION_UNAVAILABLE xử lý tại UI, không gửi lượt chấm thiếu dữ liệu lên server.

## 6. Dữ liệu và migration

Thêm schema theo hướng additive. Dữ liệu cũ vẫn đọc và tổng hợp được, gắn nhãn nguồn cũ khi thiếu bằng chứng.

- `AttendanceSite` gồm ID, code unique, name, active và con trỏ/version cấu hình hiệu lực.
- `AttendancePolicyVersion` gồm siteId, version unique theo site, tọa độ, radiusMeters, allowlist CIDR, maxAccuracyMeters, maxLocationAgeSeconds, giới hạn lệch đồng hồ, effectiveAt, createdBy/createdAt. Tất cả thông số dùng quyết định phải nằm trong phiên bản bất biến.
- `AttendancePunchRequest` lưu receiptId, employeeId, idempotencyKey, canonicalPayloadHash, eventId và response đủ để replay. Unique employeeId + idempotencyKey. Lưu cả kết quả RECORDED và ALREADY_RECORDED, cùng transaction quyết định kết quả. Payload hash tính từ schema đã chuẩn hóa theo thứ tự cố định, loại idempotencyKey ra khỏi nội dung hash.
- `AttendancePunchEvent` gồm eventId, employeeId, attendanceRecordId, workDate, IN/OUT, occurredAt server, siteId và policyVersionId. Unique recordId + action bảo vệ một lượt gốc/action/ngày. Nhiều receipt có thể tham chiếu cùng event khi bấm lại bằng key khác.
- Bằng chứng vị trí/IP có thể ở bảng liên kết 1-1 với event để xóa chi tiết theo retention mà vẫn giữ receipt, số công và kết quả quyết định. Lưu normalizedClientIp, latitude, longitude, accuracyMeters, sampledAtClient và distanceMeters. Log ứng dụng thông thường không chứa toàn bộ dữ liệu này.
- Khi lượt cùng ngày đã có từ nguồn cũ/import/giải trình, trả ALREADY_RECORDED theo record hiện có. Receipt cho phép eventId null và tham chiếu recordId cùng source gốc. Không suy diễn lại bằng chứng GPS/IP cho lượt lịch sử đó.
- Tái sử dụng `AuditEvent` hiện có cho cấu hình, xem bằng chứng và thao tác đặc quyền. Không đưa lại tọa độ đã xóa vào diffData hoặc telemetry.
- Bổ sung permission `attendance:punch_own`, `attendance:manage_policy`, `attendance:view_evidence`. Cấp punch cho các vai trò nhân sự hiện có quyền xem công cá nhân. Cấp quản lý cấu hình/evidence cho HR hoặc admin theo RBAC và scope thực tế.
- Bổ sung quyền cho DB đã có dữ liệu bằng migration/backfill idempotent theo schema thật, đồng thời cập nhật seed cho môi trường mới. Không yêu cầu chạy lại toàn bộ seed production.
- HR cần chốt retention và quyền truy cập trước phát hành. 90 ngày cho tọa độ/IP chỉ là đề xuất. Cách dọn dữ liệu phải có kiểm thử và giữ receipt/số công.

## 7. IP, proxy và các đường ghi công cũ

Đường hiện tại có Next rewrite `/api/:path*` trong next.config.mjs, rồi Express dùng TRUST_PROXY trong app.ts. Agent backend phải kiểm chứng toàn tuyến với topology thật.

- Xác định ingress đáng tin và chặn origin truy cập từ đường khác. Ingress loại bỏ/ghi đè forwarding header do client tự gửi. Backend chỉ tin đúng proxy quản lý.
- Chỉ dùng IP đã chuẩn hóa qua chain tin cậy. Xử lý IPv4, IPv6, IPv4-mapped IPv6 và CIDR bằng thư viện phù hợp. Không dùng chuỗi tiền tố hoặc tên Wi-Fi.
- Nếu Next rewrite làm mất IP có thẩm quyền, chỉnh ingress cùng origin đưa `/api` đến Express hoặc forwarding được kiểm soát. Test phải đi qua đường mà điện thoại thực sự sử dụng.
- Sau chuyển đổi, `/attendance/face-checkin`, `/face-checkout`, `/kiosk-punch`, `/kiosk-enroll`, `/kiosk-status` trả 410 ENDPOINT_RETIRED với thông báo tương ứng và ngừng cung cấp descriptor. `/checkin` chuyển tới `/attendance`.
- Tắt endpoint cũ áp dụng độc lập feature flag chấm mới. API key, NODE_ENV hoặc gọi trực tiếp controller đều không được tạo đường ghi công không kiểm tra chính sách.
- Import/giải trình tiếp tục là thao tác đặc quyền có audit và giới hạn phạm vi. Reset trực tiếp chuyển sang quy trình điều chỉnh có lịch sử.
- Rate limit chủ yếu theo tài khoản. Hạn mức IP phải xét nhiều cán bộ chung NAT, đồng thời kiểm chứng hiệu lực nếu nhiều API instance.

## 8. Giao diện

Trang `/attendance` hiển thị thông tin nhân sự hiện tại, ngày/giờ server, trạng thái hôm nay, giờ vào/ra, nút Vào ca hoặc Tan ca và liên kết Giải trình. Đang xử lý thì khóa nút. Khi timeout chưa biết kết quả, cho kiểm tra trạng thái/retry cùng key. Khi người dùng chủ động lấy vị trí mới sau lỗi đã xác định, tạo thao tác/key mới.

Thông báo lỗi phải cụ thể và có hành động phù hợp. Ví dụ mạng không hợp lệ hướng dẫn vào Wi-Fi trường, GPS yếu hướng dẫn ra khu vực thoáng hoặc gửi giải trình. Không hiện danh sách chọn người khác để chấm. Không yêu cầu camera trong MVP.

Trang `/attendance/manage` thêm khu vực cấu hình cơ sở/chính sách và lịch sử thay đổi. HR xem trước cấu hình, sửa với expectedVersion, nhận xung đột rõ ràng nếu người khác vừa sửa. Bảng công có nguồn/cơ sở và nút xem bằng chứng theo quyền. Chỉ mở dữ liệu nhạy cảm khi cần đối soát.

## 9. Phân công đội agent

Tất cả agent làm trong cùng repo, giữ chỉnh sửa của các nhóm khác. Chỉ sửa file sở hữu hoặc thống nhất bàn giao trước. Lead chốt contract và schema trước khi backend/frontend tích hợp.

| Agent | File sở hữu | Deliverable | Phụ thuộc |
|---|---|---|---|
| A — Data/contracts | packages/database/prisma/schema.prisma, migrations mới, seed.ts, packages/contracts/src/attendance/index.ts và barrel export liên quan | Migration, RBAC backfill, Zod request/response/error contracts, fixture site thử nghiệm | Chốt mục 5–6 trước |
| B — Backend/network | apps/api/src/services/attendance.service.ts, attendance-policy.service.ts mới, controllers/attendance.controller.ts, routes/v1/attendance.routes.ts, app.ts, middleware IP cần thiết, .env.example, apps/web/next.config.mjs khi cần | Policy, trusted IP, transaction/idempotency, API cá nhân/admin/evidence, retire endpoint cũ | A bàn giao contract/schema |
| C — Frontend | apps/web/src/app/attendance/page.tsx, attendance/manage/page.tsx, checkin/page.tsx, components mới liên quan, services/api-client.ts | UI cá nhân và HR, GPS errors, retry key, chuyển trang kiosk | Contract A, dùng fixture response trong lúc chờ B |
| D — QA/review | tests attendance/kiosk/face hiện có, test policy và concurrency mới, báo cáo xác minh trong thư mục kế hoạch | Test contract/IP/DB/UI, hồi quy payroll và review đường bypass | Có thể viết test cases sau contract, chạy tích hợp sau B/C |
| Lead | Hợp đồng phân công, tích hợp thay đổi, xử lý xung đột, runbook và cấu hình triển khai được cho phép | Bản chạy được, trạng thái checklist, giới hạn còn lại và bàn giao pilot | Tổng hợp A–D |

B chịu trách nhiệm đồng bộ khóa giữa chấm, tổng hợp, import và duyệt điều chỉnh trong cùng attendance.service. D báo lỗi và B sửa logic để tránh hai agent cùng sửa service. A là người duy nhất sửa migrations/contracts. Thay đổi package.json/package-lock nếu cần thư viện IP do lead tích hợp sau khi nhóm yêu cầu.

## 10. Ma trận nghiệm thu tối thiểu

1. Đúng tài khoản + IP + GPS cùng cơ sở ghi thành công IN/OUT, lưu policy version và giờ server.
2. Không đăng nhập, thiếu hồ sơ, khai người khác, chọn giờ/IP trong body bị từ chối theo contract.
3. IP trường + GPS ngoài trường, IP ngoài + GPS trong trường, IP cơ sở A + GPS cơ sở B đều không tạo lượt.
4. IPv4/IPv6/CIDR, header giả/duplicate, origin trực tiếp và request qua Next/ingress thật được kiểm chứng.
5. GPS bị từ chối quyền, timeout, sai miền, quá cũ, lệch giờ và accuracy yếu hiển thị đúng hướng dẫn.
6. Double click, timeout sau commit, retry sau đổi ngày/IP/khóa kỳ không đổi giờ hoặc tạo thêm event. Key đổi payload trả conflict.
7. Hai IN đầu tiên đồng thời, hai OUT và IN/OUT đồng thời không mất dữ liệu. Import, duyệt giải trình và khóa kỳ đồng thời nhất quán.
8. Lỗi lưu event hoặc summary rollback cả transaction. Test bằng PostgreSQL thật và migration trên DB có lịch sử.
9. Kỳ khóa, ngày nghỉ phép/lễ/công tác và dữ liệu cũ vẫn xử lý theo quy tắc hiện hành. Bảng công đưa vào payroll khớp sau giải trình.
10. Endpoint face/kiosk cũ trả 410 ngay cả khi có API key hoặc đã đăng nhập. Các test cũ cập nhật theo hành vi retire đã chọn, không xóa kiểm thử phân quyền/import/giải trình.
11. Người dùng thường và quản lý khác đơn vị không xem được bằng chứng trái quyền. Thay đổi policy có audit và optimistic concurrency.
12. iOS Safari và Android Chrome trên HTTPS, Wi-Fi trường, 4G và các tầng/khu vực khác nhau có báo cáo thực tế.
13. Minh họa rõ GPS giả cùng IP hợp lệ vẫn có thể vượt kiểm tra. Ghi giới hạn vào bàn giao, không kết luận chống gian lận tuyệt đối.

Các lệnh nền cần chạy theo thứ tự phụ thuộc gồm `npm run db:generate`, build contracts, build database, build API và build web. Chạy `node tests/attendance-endpoints.test.mjs`, `node tests/rbac-face-attendance-payroll.test.mjs`, `node tests/kiosk-biometric.test.mjs`, `npm run test:payroll` và các test mới của tính năng. Chạy migration trên DB test riêng và báo rõ test dùng mock/fallback. Fallback pass không thay thế bằng chứng DB thật cho transaction/concurrency.

## 11. Triển khai, đầu ra và ước lượng

- Mốc 1 gồm schema/contracts và topology IP được chốt, dự kiến 1,5–2,5 ngày.
- Mốc 2 gồm API/UI tích hợp và endpoint cũ retire, dự kiến 2–3 ngày.
- Mốc 3 gồm test DB/UI và runbook, dự kiến 1,5–2,5 ngày. Tổng 5–8 ngày phát triển cho người quen dự án, chưa bảo đảm rút ngắn khi tăng số agent.
- Pilot 3–5 ngày làm việc ở một cơ sở với nhóm nhỏ. Đo tỷ lệ thành công, thời gian lấy GPS, lỗi từng khu vực và số giải trình. Đề xuất ít nhất 95% lượt hợp lệ thành công sau tối đa một lần thử lại, cần HR/IT chốt trước pilot.
- Phát hành cần IP/tọa độ/bán kính thật, HTTPS, proxy đã xác minh, người xử lý giải trình và thời hạn lưu bằng chứng. Thiếu đầu vào vận hành vẫn hoàn thành code/test bằng fixture, nhưng báo rõ pilot còn chờ cấu hình.
- Khi sự cố, tạm dừng chấm tự động và dùng giải trình có duyệt. Giữ các lượt đã chấp nhận và các API cũ đã retire. Rollback ứng dụng không được mở lại đường bypass.
- Bàn giao gồm code, migration/backfill, test và kết quả chạy, hướng dẫn cấu hình mạng/cơ sở, hướng dẫn lỗi GPS/IP, báo cáo giới hạn, checklist pilot. Xin phép riêng trước thao tác production/destructive theo quyền đã được giao cho đội.

## 12. Bối cảnh workspace và nguồn

Workspace hiện có sửa PDF phiếu lương ở apps/api/src/services/payslip-pdf.builder.ts và tests/payroll-engine.test.mjs từ công việc trước. Đội phải giữ các thay đổi này, phối hợp khi cập nhật test payroll chung.

Tài liệu kỹ thuật đã đối chiếu gồm [Geolocation getCurrentPosition](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/getCurrentPosition), [Express behind proxies](https://expressjs.com/en/guide/behind-proxies/) và [W3C Geolocation](https://www.w3.org/TR/geolocation/). Chỉ lấy vị trí khi chấm qua HTTPS và có quyền người dùng. Geolocation không bảo đảm tọa độ phản ánh vị trí thực tế.
