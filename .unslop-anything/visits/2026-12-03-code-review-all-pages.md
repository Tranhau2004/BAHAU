# Rà soát từng trang từ mã nguồn — giao agent sửa

Ngày 03/12/2026. Mục tiêu là xác minh source từng route của BAHAU và tạo đầu việc sửa. Phạm vi 32 route, component import trực tiếp và các component dùng chung liên quan. Đây là review tĩnh, không dùng MCP hay mở trình duyệt trong lượt này.

Detector unslop quét 72 file, 366 tín hiệu, 0 unreadable, 0 skipped. Tín hiệu thẩm mỹ không tự động là lỗi. Ngoài detector đã đối chiếu luồng state, API và form trong mã. Dữ liệu và source đang có thay đổi chưa commit, agent sửa cần kiểm tra lại trước khi chỉnh.

## Phát hiện ưu tiên và thứ tự giao việc

1. **P0 — Dữ liệu giả có thể bị hiểu là thật** trên dashboard, quản lý KPI, quản lý đào tạo và cây đơn vị. Sửa nguồn dữ liệu và trạng thái lỗi trước. Không tự tạo số thay thế khi API thất bại.
2. **P1 — Form và nút biểu tượng thiếu tên, focus**. Kiểm tra 54 nút icon X được liệt kê theo trang/component và tên ngữ cảnh của chúng. Danh sách vị trí phân theo từng trang bên dưới. Thêm nhãn gắn chuẩn, tên phù hợp ngữ cảnh và focus-visible.
3. **P1 — Điểm/phiếu bầu bị gán mặc định sai** tại quản lý KPI. Lưu đúng giá trị 0 và bắt người dùng xác nhận giá trị khi dữ liệu vắng.
4. **P2 — Giới hạn kỳ năm và nội dung kiosk/demo**. Xử lý sau khi thống nhất nguồn kỳ và cập nhật tính năng attendance đang được triển khai.

## Cách đọc bằng chứng

Danh sách form dưới đây được rà bằng AST TypeScript. Phần tử được liệt kê là input/select/textarea không có `id`, `title`, `aria-label`, `aria-labelledby`, không nằm trong label trực tiếp và không có props spread. Đã kiểm tra loại FormRow của Leave vì component này bọc children trong label, loại 5 báo nhầm. Label đứng cạnh cần liên kết htmlFor/id. Với các form lặp, tạo id ổn định và tên bao gồm ngữ cảnh bản ghi. Kiểm tra accessibility tree khi đội chạy test trước khi kết luận hoàn tất.

## Kết quả từng trang

### /admin/system

**Nút biểu tượng thiếu nhãn trong JSX** — [app/admin/system/page.tsx:433](D:/Documents/GitHub/BAHAU/apps/web/src/app/admin/system/page.tsx:433), [app/admin/system/page.tsx:1321](D:/Documents/GitHub/BAHAU/apps/web/src/app/admin/system/page.tsx:1321), [app/admin/system/page.tsx:1405](D:/Documents/GitHub/BAHAU/apps/web/src/app/admin/system/page.tsx:1405), [app/admin/system/page.tsx:1484](D:/Documents/GitHub/BAHAU/apps/web/src/app/admin/system/page.tsx:1484). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

Chưa tìm thấy lỗi source xác nhận riêng trong phạm vi đã rà.

**app/admin/system/page.tsx** — 3 trường thiếu liên kết nhãn trong source: [1495](D:/Documents/GitHub/BAHAU/apps/web/src/app/admin/system/page.tsx:1495), [1536](D:/Documents/GitHub/BAHAU/apps/web/src/app/admin/system/page.tsx:1536), [1551](D:/Documents/GitHub/BAHAU/apps/web/src/app/admin/system/page.tsx:1551).

**components/admin/AdminAiControlPanel.tsx** — 13 trường thiếu liên kết nhãn trong source: [686](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:686), [712](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:712), [740](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:740), [760](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:760), [773](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:773), [793](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:793), [826](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:826), [854](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:854), [874](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:874), [889](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:889), [904](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:904), [919](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:919), [1316](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:1316).

### /ai-assistant

Chưa tìm thấy lỗi source xác nhận riêng trong phạm vi đã rà.

**app/ai-assistant/page.tsx** — 1 trường thiếu liên kết nhãn trong source: [1039](D:/Documents/GitHub/BAHAU/apps/web/src/app/ai-assistant/page.tsx:1039).

### /approvals

**Nút biểu tượng thiếu nhãn trong JSX** — [components/Approvals.tsx:188](D:/Documents/GitHub/BAHAU/apps/web/src/components/Approvals.tsx:188). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

[Approvals.tsx:366](D:/Documents/GitHub/BAHAU/apps/web/src/components/Approvals.tsx:366) nhãn lý do từ chối/bổ sung đứng cạnh textarea chưa liên kết. Luồng tải lỗi riêng tại [dòng 203](D:/Documents/GitHub/BAHAU/apps/web/src/components/Approvals.tsx:203) cần được giữ.

**components/Approvals.tsx** — 1 trường thiếu liên kết nhãn trong source: [366](D:/Documents/GitHub/BAHAU/apps/web/src/components/Approvals.tsx:366).

### /attendance/manage

**Nút biểu tượng thiếu nhãn trong JSX** — [app/attendance/manage/page.tsx:835](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx:835), [components/attendance/SitePolicyManager.tsx:434](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:434), [components/attendance/SitePolicyManager.tsx:720](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:720), [components/attendance/EvidenceViewerModal.tsx:108](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/EvidenceViewerModal.tsx:108). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

[page.tsx:558](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx:558) lọc và [dòng 696](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx:696) tra cứu thiếu tên. [SitePolicyManager.tsx:775](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:775) các label cấu hình đứng cạnh input; thêm liên kết. Cần phối hợp nhóm tính năng trước sửa.

**app/attendance/manage/page.tsx** — 5 trường thiếu liên kết nhãn trong source: [558](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx:558), [565](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx:565), [696](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx:696), [879](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx:879), [937](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx:937).

**components/attendance/SitePolicyManager.tsx** — 10 trường thiếu liên kết nhãn trong source: [775](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:775), [788](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:788), [817](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:817), [831](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:831), [845](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:845), [861](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:861), [876](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:876), [891](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:891), [908](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:908), [927](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:927).

### /attendance

**Nút biểu tượng thiếu nhãn trong JSX** — [app/attendance/page.tsx:738](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/page.tsx:738). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

Form giải trình [page.tsx:764](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/page.tsx:764) gồm ngày, giờ vào/ra và lý do có label chưa liên kết. Phối hợp nhóm đang sửa attendance.

**app/attendance/page.tsx** — 4 trường thiếu liên kết nhãn trong source: [764](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/page.tsx:764), [778](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/page.tsx:778), [789](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/page.tsx:789), [803](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/page.tsx:803).

### /checkin

Trang checkin đang trong quá trình thay thế kiosk. Đối chiếu link và nội dung từ trang đăng nhập sau khi nhóm chấm công hợp nhất.

Không có trường bị bắt bởi quy tắc AST trong file route và component import trực tiếp. Kết quả này không chứng minh toàn bộ trang đạt.

### /contracts

**Nút biểu tượng thiếu nhãn trong JSX** — [components/Contracts.tsx:594](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:594), [components/Contracts.tsx:830](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:830), [components/Contracts.tsx:921](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:921), [components/Contracts.tsx:1023](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1023). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

[Contracts.tsx:678](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:678) tìm kiếm, bộ lọc và form ký/tái ký thiếu liên kết nhãn. [dòng 205](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:205) có nhánh báo lỗi tải, giữ phân biệt lỗi và danh sách rỗng.

**components/Contracts.tsx** — 16 trường thiếu liên kết nhãn trong source: [678](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:678), [688](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:688), [703](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:703), [935](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:935), [946](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:946), [959](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:959), [973](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:973), [983](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:983), [994](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:994), [1037](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1037), [1053](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1053), [1065](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1065), [1079](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1079), [1093](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1093), [1103](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1103), [1114](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1114).

### /dashboard

**Critical:** [dashboard/page.tsx:251](D:/Documents/GitHub/BAHAU/apps/web/src/app/dashboard/page.tsx:251) gán cứng giờ chuẩn, công; [dòng 268](D:/Documents/GitHub/BAHAU/apps/web/src/app/dashboard/page.tsx:268) thay số dư phép thiếu bằng 10.5/12; [dòng 1037](D:/Documents/GitHub/BAHAU/apps/web/src/app/dashboard/page.tsx:1037) dùng 428/86/268 khi chưa có overview; [dòng 1103](D:/Documents/GitHub/BAHAU/apps/web/src/app/dashboard/page.tsx:1103) và [dòng 1148](D:/Documents/GitHub/BAHAU/apps/web/src/app/dashboard/page.tsx:1148) gán cứng quỹ lương và tỷ lệ SV/GV. Lỗi API không được biến thành dữ liệu thực. Lấy số liệu có nguồn hoặc hiển thị không khả dụng, hiển thị lỗi từng nguồn. [dòng 891](D:/Documents/GitHub/BAHAU/apps/web/src/app/dashboard/page.tsx:891) khai báo danh sách quyết định cố định và [dòng 1045](D:/Documents/GitHub/BAHAU/apps/web/src/app/dashboard/page.tsx:1045) tính số chưa ký từ state trong bộ nhớ, cần thay bằng nguồn nghiệp vụ có thật.

Không có trường bị bắt bởi quy tắc AST trong file route và component import trực tiếp. Kết quả này không chứng minh toàn bộ trang đạt.

### /employees/[id]

**Nút biểu tượng thiếu nhãn trong JSX** — [app/employees/[id]/page.tsx:587](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:587). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

Form biến động tại [page.tsx:607](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:607) có 7 trường label đứng cạnh nhưng chưa liên kết id. Gắn nhãn và phân biệt tên các ngày.

**app/employees/[id]/page.tsx** — 7 trường thiếu liên kết nhãn trong source: [610](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:610), [626](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:626), [638](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:638), [647](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:647), [661](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:661), [677](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:677), [695](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:695).

### /employees

**Nút biểu tượng thiếu nhãn trong JSX** — [components/Employees.tsx:324](D:/Documents/GitHub/BAHAU/apps/web/src/components/Employees.tsx:324). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

[Employees.tsx:148](D:/Documents/GitHub/BAHAU/apps/web/src/components/Employees.tsx:148) tìm kiếm và hai bộ lọc thiếu nhãn; [dòng 85](D:/Documents/GitHub/BAHAU/apps/web/src/components/Employees.tsx:85) đã có thông báo lỗi tải. Không xóa trạng thái lỗi đang có.

**components/Employees.tsx** — 3 trường thiếu liên kết nhãn trong source: [148](D:/Documents/GitHub/BAHAU/apps/web/src/components/Employees.tsx:148), [155](D:/Documents/GitHub/BAHAU/apps/web/src/components/Employees.tsx:155), [166](D:/Documents/GitHub/BAHAU/apps/web/src/components/Employees.tsx:166).

### /kpi/manage

**Nút biểu tượng thiếu nhãn trong JSX** — [app/kpi/manage/page.tsx:928](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:928), [app/kpi/manage/page.tsx:1047](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:1047). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

**Critical:** [page.tsx:247](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:247) khởi tạo kỳ và đánh giá bằng DEMO; [dòng 282](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:282), [dòng 322](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:322) báo lỗi nhưng giữ dữ liệu demo, [dòng 349](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:349) tiếp tục tính thống kê và [dòng 791](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:791) hiển thị danh sách. Khởi tạo rỗng với loading/error, vô hiệu thao tác khi dữ liệu chưa tải. [dòng 879](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:879) dùng `votesYes || 7` nên 0 trở thành 7, đổi xử lý để giữ 0; [dòng 893](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:893) tự mặc định 90 khi không có điểm, yêu cầu nhập xác nhận thay vì tự gán điểm. Các trường form/filter thiếu liên kết nhãn ở danh sách dưới.

**app/kpi/manage/page.tsx** — 12 trường thiếu liên kết nhãn trong source: [688](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:688), [703](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:703), [718](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:718), [733](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:733), [747](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:747), [958](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:958), [976](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:976), [987](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:987), [1005](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:1005), [1058](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:1058), [1075](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:1075), [1089](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:1089).

### /kpi

[page.tsx:731](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/page.tsx:731) input điểm lặp theo tiêu chí thiếu tên riêng; [dòng 751](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/page.tsx:751) và [dòng 763](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/page.tsx:763) có label kề bên chưa gắn.

**app/kpi/page.tsx** — 4 trường thiếu liên kết nhãn trong source: [493](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/page.tsx:493), [731](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/page.tsx:731), [751](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/page.tsx:751), [763](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/page.tsx:763).

### /leave

**Nút biểu tượng thiếu nhãn trong JSX** — [components/Leave.tsx:426](D:/Documents/GitHub/BAHAU/apps/web/src/components/Leave.tsx:426), [components/Leave.tsx:438](D:/Documents/GitHub/BAHAU/apps/web/src/components/Leave.tsx:438), [components/Leave.tsx:1073](D:/Documents/GitHub/BAHAU/apps/web/src/components/Leave.tsx:1073). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

[Leave.tsx:1189](D:/Documents/GitHub/BAHAU/apps/web/src/components/Leave.tsx:1189) FormRow bọc con trong label. Năm cảnh báo của AST ở form này là báo nhầm, không tạo nhãn lồng nhau. Rà modal và xử lý lỗi riêng.

Không có trường bị bắt bởi quy tắc AST trong file route và component import trực tiếp. Kết quả này không chứng minh toàn bộ trang đạt.

### /login

[Login.tsx:209](D:/Documents/GitHub/BAHAU/apps/web/src/components/Login.tsx:209) vẫn ghi mở máy kiosk trong khi trang checkin đang chuyển đổi; đối chiếu kết quả luồng mới với nhóm chấm công. Field đăng nhập dùng label bao quanh, giữ nguyên.

Không có trường bị bắt bởi quy tắc AST trong file route và component import trực tiếp. Kết quả này không chứng minh toàn bộ trang đạt.

### /

[Landing.tsx:373](D:/Documents/GitHub/BAHAU/apps/web/src/components/Landing.tsx:373) giới thiệu chế độ demo trong khi [Login.tsx:46](D:/Documents/GitHub/BAHAU/apps/web/src/components/Login.tsx:46) chỉ hiện tài khoản seed ở chế độ development. Xác minh sản phẩm có demo production trước khi sửa lời giới thiệu.

Không có trường bị bắt bởi quy tắc AST trong file route và component import trực tiếp. Kết quả này không chứng minh toàn bộ trang đạt.

### /payroll

**Nút biểu tượng thiếu nhãn trong JSX** — [app/payroll/page.tsx:395](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:395), [app/payroll/page.tsx:768](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:768), [app/payroll/page.tsx:780](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:780), [components/PayslipModal.tsx:206](D:/Documents/GitHub/BAHAU/apps/web/src/components/PayslipModal.tsx:206). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

[page.tsx:344](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:344) và [dòng 684](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:684) có 4 select tháng/năm thiếu tên và bỏ focus. [dòng 361](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:361) và [dòng 701](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:701) chỉ cho năm 2025/2026, cần cho chọn kỳ hợp lệ thay vì giới hạn cứng. Tìm kiếm tại dòng 858 thiếu nhãn.

**app/payroll/page.tsx** — 5 trường thiếu liên kết nhãn trong source: [344](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:344), [356](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:356), [684](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:684), [696](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:696), [858](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:858).

### /postgraduate/councils

**Nút biểu tượng thiếu nhãn trong JSX** — [app/postgraduate/councils/page.tsx:890](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:890), [app/postgraduate/councils/page.tsx:962](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:962), [app/postgraduate/councils/page.tsx:1038](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:1038). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

[page.tsx:911](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:911) các ô tên/mã thành viên hội đồng thiếu tên riêng; form ký số và chấm điểm còn các label chưa liên kết. Giữ ngữ cảnh vai trò từng thành viên.

**app/postgraduate/councils/page.tsx** — 16 trường thiếu liên kết nhãn trong source: [541](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:541), [896](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:896), [911](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:911), [912](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:912), [918](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:918), [919](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:919), [925](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:925), [926](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:926), [932](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:932), [933](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:933), [939](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:939), [940](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:940), [978](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:978), [1012](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:1012), [1050](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:1050), [1055](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:1055).

### /postgraduate

**Nút biểu tượng thiếu nhãn trong JSX** — [app/postgraduate/page.tsx:694](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:694). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

[page.tsx:495](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:495) tìm kiếm, bộ lọc và form khai hồ sơ có 18 trường cần bổ sung tên truy cập theo danh sách dưới. Phân biệt người hướng dẫn 1 và 2.

**app/postgraduate/page.tsx** — 18 trường thiếu liên kết nhãn trong source: [495](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:495), [506](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:506), [516](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:516), [527](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:527), [706](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:706), [718](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:718), [732](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:732), [744](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:744), [757](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:757), [770](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:770), [788](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:788), [795](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:795), [802](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:802), [810](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:810), [821](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:821), [828](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:828), [835](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:835), [843](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:843).

### /profile

[Profile.tsx:90](D:/Documents/GitHub/BAHAU/apps/web/src/components/Profile.tsx:90) tách loading và lỗi tải, không có trường form ưu tiên từ AST trong file import trực tiếp. Chưa đủ bằng chứng kết luận toàn trang đạt.

Không có trường bị bắt bởi quy tắc AST trong file route và component import trực tiếp. Kết quả này không chứng minh toàn bộ trang đạt.

### /rd

**Nút biểu tượng thiếu nhãn trong JSX** — [app/rd/page.tsx:761](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:761). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

[page.tsx:544](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:544) tìm kiếm và bộ lọc thiếu nhãn; form dự án và các dòng thành viên có 20 trường cần nối nhãn theo danh sách dưới.

**app/rd/page.tsx** — 20 trường thiếu liên kết nhãn trong source: [544](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:544), [555](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:555), [566](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:566), [578](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:578), [774](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:774), [787](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:787), [800](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:800), [818](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:818), [833](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:833), [850](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:850), [859](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:859), [868](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:868), [889](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:889), [896](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:896), [903](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:903), [912](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:912), [926](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:926), [933](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:933), [940](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:940), [950](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:950).

### /rd/royalty

**Nút biểu tượng thiếu nhãn trong JSX** — [app/rd/royalty/page.tsx:907](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:907), [app/rd/royalty/page.tsx:989](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:989), [app/rd/royalty/page.tsx:1067](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:1067). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

[page.tsx:552](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:552) chọn công trình, form chấm và phân bổ có 7 trường thiếu liên kết tên; đặt tên mỗi ô theo thành viên.

**app/rd/royalty/page.tsx** — 7 trường thiếu liên kết nhãn trong source: [552](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:552), [917](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:917), [942](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:942), [952](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:952), [1007](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:1007), [1081](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:1081), [1091](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:1091).

### /recruitment/audition

**Nút biểu tượng thiếu nhãn trong JSX** — [app/recruitment/audition/page.tsx:706](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:706), [app/recruitment/audition/page.tsx:842](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:842), [app/recruitment/audition/page.tsx:976](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:976). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

Form chấm điểm vòng 1, vòng 2 và ký quyết định từ [page.tsx:719](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:719) có 13 trường label chưa liên kết. Cần nhãn riêng cho từng thang điểm.

**app/recruitment/audition/page.tsx** — 13 trường thiếu liên kết nhãn trong source: [719](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:719), [733](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:733), [748](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:748), [761](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:761), [801](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:801), [855](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:855), [869](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:869), [884](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:884), [897](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:897), [937](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:937), [997](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:997), [1008](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:1008), [1021](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:1021).

### /recruitment

**Nút biểu tượng thiếu nhãn trong JSX** — [app/recruitment/page.tsx:641](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:641). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

Form đăng ký ứng viên tại [page.tsx:652](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:652) có 8 trường label chưa gắn với input. SAMPLE_CANDIDATES có khai báo nhưng state tại [dòng 249](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:249) khởi tạo rỗng, không kết luận dữ liệu mẫu đang hiển thị chỉ vì khai báo.

**app/recruitment/page.tsx** — 8 trường thiếu liên kết nhãn trong source: [652](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:652), [664](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:664), [674](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:674), [687](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:687), [698](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:698), [709](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:709), [722](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:722), [735](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:735).

### /rewards

**Nút biểu tượng thiếu nhãn trong JSX** — [app/rewards/page.tsx:657](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:657), [app/rewards/page.tsx:1296](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1296), [app/rewards/page.tsx:1489](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1489), [app/rewards/page.tsx:1702](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1702). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

[page.tsx:578](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:578) hai select kỳ thiếu nhãn và focus; form thưởng/tăng ca gồm 22 trường cần gắn tên. [dòng 595](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:595) giới hạn năm 2025/2026, cần hỗ trợ kỳ hợp lệ.

**app/rewards/page.tsx** — 22 trường thiếu liên kết nhãn trong source: [578](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:578), [590](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:590), [863](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:863), [875](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:875), [888](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:888), [898](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:898), [916](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:916), [1310](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1310), [1329](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1329), [1352](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1352), [1367](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1367), [1379](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1379), [1405](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1405), [1420](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1420), [1503](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1503), [1520](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1520), [1539](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1539), [1556](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1556), [1573](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1573), [1590](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1590), [1665](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1665), [1713](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1713).

### /tenure/council

**Nút biểu tượng thiếu nhãn trong JSX** — [app/tenure/council/page.tsx:660](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:660), [app/tenure/council/page.tsx:781](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:781). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

Biểu quyết/ký quyết định từ [page.tsx:673](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:673) gồm 6 trường label chưa gắn.

**app/tenure/council/page.tsx** — 6 trường thiếu liên kết nhãn trong source: [673](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:673), [686](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:686), [742](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:742), [801](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:801), [812](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:812), [826](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:826).

### /tenure

**Nút biểu tượng thiếu nhãn trong JSX** — [app/tenure/page.tsx:927](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:927). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

[page.tsx:788](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:788) tìm kiếm và [dòng 801](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:801) lọc chức danh thiếu nhãn, select bỏ outline. Form công trình còn 5 trường label chưa gắn.

**app/tenure/page.tsx** — 7 trường thiếu liên kết nhãn trong source: [788](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:788), [801](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:801), [940](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:940), [958](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:958), [970](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:970), [979](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:979), [995](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:995).

### /training/manage

**Nút biểu tượng thiếu nhãn trong JSX** — [app/training/manage/page.tsx:485](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:485), [app/training/manage/page.tsx:873](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:873). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

**Critical:** [page.tsx:143](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:143) khởi tạo chứng chỉ bằng DEMO_ALL_CERTIFICATES. [dòng 182](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:182) nếu API lỗi chỉ báo message, không xóa mẫu, trong khi [dòng 219](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:219) dùng chúng tính thống kê và có thao tác thẩm định. Khởi tạo rỗng, có loading/error và không cho thao tác dữ liệu chưa tải. [dòng 194](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:194) chỉ xử lý courseRes.ok, lỗi HTTP của khóa học không có message riêng.

**app/training/manage/page.tsx** — 16 trường thiếu liên kết nhãn trong source: [538](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:538), [552](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:552), [566](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:566), [579](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:579), [625](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:625), [633](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:633), [645](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:645), [653](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:653), [662](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:662), [668](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:668), [686](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:686), [697](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:697), [705](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:705), [716](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:716), [759](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:759), [955](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:955).

### /training

**Nút biểu tượng thiếu nhãn trong JSX** — [app/training/page.tsx:459](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:459), [app/training/page.tsx:708](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:708). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

[page.tsx:539](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:539) lọc và form chứng chỉ có 9 trường thiếu liên kết. DEMO_CERTIFICATES/COURSES khai báo nhưng state [dòng 175](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:175) khởi tạo rỗng; không đánh đồng khai báo mẫu với dữ liệu đang hiển thị.

**app/training/page.tsx** — 9 trường thiếu liên kết nhãn trong source: [539](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:539), [721](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:721), [739](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:739), [754](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:754), [767](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:767), [783](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:783), [795](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:795), [808](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:808), [821](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:821).

### /trips

**Nút biểu tượng thiếu nhãn trong JSX** — [app/trips/page.tsx:371](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:371), [app/trips/page.tsx:528](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:528). Nút chỉ chứa icon X và không có aria-label, aria-labelledby hoặc title tại chỗ. Thêm tên đúng ngữ cảnh đóng modal hoặc đóng thông báo, kiểm tra keyboard và focus.

Form đăng ký từ [page.tsx:398](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:398) có 7 label chưa liên kết. Kiểm tra các trường ngày và kinh phí với nhãn riêng.

**app/trips/page.tsx** — 7 trường thiếu liên kết nhãn trong source: [398](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:398), [413](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:413), [425](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:425), [440](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:440), [453](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:453), [469](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:469), [485](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:485).

### /units

**Critical:** [OrgTree.tsx:47](D:/Documents/GitHub/BAHAU/apps/web/src/components/OrgTree.tsx:47) API lỗi xóa tree, [dòng 69](D:/Documents/GitHub/BAHAU/apps/web/src/components/OrgTree.tsx:69) vẫn hiển thị 0 đơn vị đang hoạt động. Chỉ hiển thị số khi có dữ liệu thành công, giữ thông báo lỗi.

Không có trường bị bắt bởi quy tắc AST trong file route và component import trực tiếp. Kết quả này không chứng minh toàn bộ trang đạt.

### /verify/[id]

[page.tsx:64](D:/Documents/GitHub/BAHAU/apps/web/src/app/verify/[id]/page.tsx:64) có trạng thái lỗi xác thực; review tĩnh chưa chứng minh thêm lỗi giao diện. Kiểm tra thực tế với ID hợp lệ và hết hạn khi có dữ liệu.

Không có trường bị bắt bởi quy tắc AST trong file route và component import trực tiếp. Kết quả này không chứng minh toàn bộ trang đạt.

### /workload

[WorkloadView.tsx:176](D:/Documents/GitHub/BAHAU/apps/web/src/components/WorkloadView.tsx:176) chọn năm và 3 trường tính giờ thiếu liên kết nhãn. [dòng 181](D:/Documents/GitHub/BAHAU/apps/web/src/components/WorkloadView.tsx:181) ghi 2025–2026 là hiện tại và chỉ có 2 năm, cần lấy kỳ từ nguồn nghiệp vụ thay vì gắn cứng.

**components/WorkloadView.tsx** — 4 trường thiếu liên kết nhãn trong source: [176](D:/Documents/GitHub/BAHAU/apps/web/src/components/WorkloadView.tsx:176), [359](D:/Documents/GitHub/BAHAU/apps/web/src/components/WorkloadView.tsx:359), [375](D:/Documents/GitHub/BAHAU/apps/web/src/components/WorkloadView.tsx:375), [386](D:/Documents/GitHub/BAHAU/apps/web/src/components/WorkloadView.tsx:386).

## Component dùng chung

[FloatingAiWidget.tsx:585](D:/Documents/GitHub/BAHAU/apps/web/src/components/ai/FloatingAiWidget.tsx:585) thiếu nhãn input chat, ảnh hưởng nhiều trang. [ui.tsx:49](D:/Documents/GitHub/BAHAU/apps/web/src/components/ui.tsx:49) dùng trạng thái active làm mặc định với status lạ; nên hiển thị trạng thái chưa xác định thay vì khẳng định đang công tác, sau khi kiểm tra caller. [globals.css:34](D:/Documents/GitHub/BAHAU/apps/web/src/app/globals.css:34) đặt scrollbar trong suốt, có thể gây khó nhận biết vùng cuộn khi không hover; cần xác minh thực tế trước khi đổi.



Nút đóng chỉ có icon X, không khai báo tên ngay tại JSX, gồm [components/attendance/EvidenceViewerModal.tsx:108](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/EvidenceViewerModal.tsx:108), [components/attendance/SitePolicyManager.tsx:434](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:434), [components/attendance/SitePolicyManager.tsx:720](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:720), [components/ExecutiveResolutionsModal.tsx:208](D:/Documents/GitHub/BAHAU/apps/web/src/components/ExecutiveResolutionsModal.tsx:208), [components/FaceCheckInModal.tsx:546](D:/Documents/GitHub/BAHAU/apps/web/src/components/FaceCheckInModal.tsx:546), [components/kiosk/KioskEnrollModal.tsx:317](D:/Documents/GitHub/BAHAU/apps/web/src/components/kiosk/KioskEnrollModal.tsx:317), [components/PayslipModal.tsx:206](D:/Documents/GitHub/BAHAU/apps/web/src/components/PayslipModal.tsx:206), [components/Shell.tsx:263](D:/Documents/GitHub/BAHAU/apps/web/src/components/Shell.tsx:263). Đối chiếu component đang được dùng trước khi sửa.

## Phân công

- Agent A — dashboard, KPI, đào tạo; ưu tiên xử lý nguồn dữ liệu và giá trị biểu quyết, sau đó nhãn.
- Agent B — payroll, rewards, contracts, employees, tenure; sửa form/focus/kỳ năm và kiểm thử.
- Agent C — attendance, trips, leave, approvals, units; phối hợp tác giả attendance trước khi sửa file đang thay đổi.
- Agent D — RD, postgraduate, recruitment, AI, admin; xử lý nhãn theo từng dòng, test modal và thông tin hiển thị.
- Lead — tích hợp shared components, profile, workload, login, landing, checkin, verify; kiểm tra 32 route và hợp nhất test.

## Nghiệm thu

- Test API lỗi, API rỗng, lần tải đầu, retry và dữ liệu thật; không hiện số mẫu dưới dạng thật và không cho thao tác trên dữ liệu demo.
- Kiểm tra từng form qua accessibility tree, keyboard, focus-visible, tên trường và các trường lặp; Enter/Space/Escape, thứ tự focus và trả focus ở modal.
- Chạy build và test liên quan. Lặp lại detector và giải thích từng cảnh báo còn lại, không sửa máy móc các gradient/icon.
- Có 32 route trong báo cáo; file route không có finding không đồng nghĩa toàn trang đạt.

## Chưa kiểm tra

Lượt này chỉ rà code theo yêu cầu, không dùng MCP, không mở app. Không kết luận về giao diện thực, chiều rộng, độ tương phản, 200% zoom, dark mode, screen reader, focus thực tế hay hiệu năng. Không chấm điểm hình thức vì không quan sát giao diện. Cần kiểm thử đầy đủ khi agent sửa; các phát hiện là dựa vào source, cần kiểm tra lại trạng thái file đang thay đổi.
