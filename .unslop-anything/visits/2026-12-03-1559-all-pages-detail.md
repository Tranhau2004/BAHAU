# Các vị trí cần kiểm tra theo từng route

Ngày 03/12/2026. Phân tích tự động source 32 route và component import trực tiếp. Các vị trí sau là ứng viên cần xác minh bằng DOM, chưa là lỗi đã xác nhận. Báo cáo lỗi được đối chiếu thủ công nằm trong [báo cáo chính](D:/Documents/GitHub/BAHAU/.unslop-anything/visits/2026-12-03-1559-all-pages.md).

Cách đọc: AST liệt kê input/select/textarea nếu chưa tìm thấy aria-label, aria-labelledby, label bao quanh hoặc htmlFor trùng id chuỗi trong cùng file. Có thể có label động, props spread hoặc id liên kết từ component khác. Xem bối cảnh và accessibility tree trước khi sửa. Các cảnh báo clickable-div thường là overlay, không tự động chuyển thành button.

## Danh mục

### /admin/system

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/admin/system/page.tsx)

**app/admin/system/page.tsx**

- [Dòng 1495](D:/Documents/GitHub/BAHAU/apps/web/src/app/admin/system/page.tsx:1495) — `select` cần kiểm tra nhãn, `<select value={enqueueType} onChange={(e) => { const val = e.target.value; setEnqueueType(val); if (val =`
- [Dòng 1536](D:/Documents/GitHub/BAHAU/apps/web/src/app/admin/system/page.tsx:1536) — `select` cần kiểm tra nhãn, `<select value={enqueuePriority} onChange={(e) => setEnqueuePriority(e.target.value as "HIGH" / "NORMAL" /`
- [Dòng 1551](D:/Documents/GitHub/BAHAU/apps/web/src/app/admin/system/page.tsx:1551) — `textarea` cần kiểm tra nhãn, `<textarea rows={6} value={enqueuePayload} onChange={(e) => setEnqueuePayload(e.target.value)} className="`
- [Dòng 1555](D:/Documents/GitHub/BAHAU/apps/web/src/app/admin/system/page.tsx:1555) — detector `focus-removed`, cần kiểm tra ngữ cảnh.

**components/admin/AdminAiControlPanel.tsx**

- [Dòng 686](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:686) — `input` cần kiểm tra nhãn, `<input type="url" value={codexBaseUrl} onChange={(e) => setCodexBaseUrl(e.target.value)} placeholder="htt`
- [Dòng 712](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:712) — `input` cần kiểm tra nhãn, `<input type={showCodexKey ? "text" : "password"} value={codexApiKey} onChange={(e) => setCodexApiKey(e.ta`
- [Dòng 740](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:740) — `select` cần kiểm tra nhãn, `<select value={ CODEX_MODEL_PRESETS.includes(codexPrimaryModel) ? codexPrimaryModel : "__custom__" } onCh`
- [Dòng 760](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:760) — `input` cần kiểm tra nhãn, `<input type="text" value={codexPrimaryModel} onChange={(e) => setCodexPrimaryModel(e.target.value)} place`
- [Dòng 773](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:773) — `select` cần kiểm tra nhãn, `<select value={ CODEX_MODEL_PRESETS.includes(codexFallbackModel) ? codexFallbackModel : "__custom__" } on`
- [Dòng 793](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:793) — `input` cần kiểm tra nhãn, `<input type="text" value={codexFallbackModel} onChange={(e) => setCodexFallbackModel(e.target.value)} pla`
- [Dòng 826](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:826) — `input` cần kiểm tra nhãn, `<input type={showGroqKey ? "text" : "password"} value={groqApiKey} onChange={(e) => setGroqApiKey(e.targe`
- [Dòng 854](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:854) — `select` cần kiểm tra nhãn, `<select value={ GROQ_MODEL_PRESETS.includes(groqPrimaryModel) ? groqPrimaryModel : "__custom__" } onChang`
- [Dòng 874](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:874) — `input` cần kiểm tra nhãn, `<input type="text" value={groqPrimaryModel} onChange={(e) => setGroqPrimaryModel(e.target.value)} placeho`
- [Dòng 889](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:889) — `input` cần kiểm tra nhãn, `<input type="number" step="0.1" min="0" max="2" value={temperature} onChange={(e) => setTemperature(e.tar`
- [Dòng 904](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:904) — `input` cần kiểm tra nhãn, `<input type="number" step="1000" min="3000" max="180000" value={timeoutMs} onChange={(e) => setTimeoutMs(`
- [Dòng 919](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:919) — `input` cần kiểm tra nhãn, `<input type="number" min="0" max="100000" value={defaultUserDailyLimit} onChange={(e) => setDefaultUserDa`
- [Dòng 1316](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:1316) — `input` cần kiểm tra nhãn, `<input type="text" value={replyInput} onChange={(e) => setReplyInput(e.target.value)} placeholder="Nhập p`
- [Dòng 1126](D:/Documents/GitHub/BAHAU/apps/web/src/components/admin/AdminAiControlPanel.tsx:1126) — detector `clickable-div`, cần kiểm tra ngữ cảnh.


### /ai-assistant

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/ai-assistant/page.tsx)

**app/ai-assistant/page.tsx**

- [Dòng 1039](D:/Documents/GitHub/BAHAU/apps/web/src/app/ai-assistant/page.tsx:1039) — `input` cần kiểm tra nhãn, `<input type="text" value={inputQuery} onChange={(e) => setInputQuery(e.target.value)} placeholder="Đặt câ`


### /approvals

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/approvals/page.tsx)

**components/Approvals.tsx**

- [Dòng 366](D:/Documents/GitHub/BAHAU/apps/web/src/components/Approvals.tsx:366) — `textarea` cần kiểm tra nhãn, `<textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={ isReject ? 'N`
- [Dòng 345](D:/Documents/GitHub/BAHAU/apps/web/src/components/Approvals.tsx:345) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 346](D:/Documents/GitHub/BAHAU/apps/web/src/components/Approvals.tsx:346) — detector `clickable-div`, cần kiểm tra ngữ cảnh.


### /attendance/manage

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx)

**app/attendance/manage/page.tsx**

- [Dòng 558](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx:558) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Tìm theo Mã CBGV, Họ tên hoặc Cơ sở..." value={searchTerm} onChange={(e) `
- [Dòng 565](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx:565) — `select` cần kiểm tra nhãn, `<select value={selectedUnit} onChange={(e) => setSelectedUnit(e.target.value)} className="rounded-lg bord`
- [Dòng 696](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx:696) — `input` cần kiểm tra nhãn, `<input type="text" value={manualRecordIdInput} onChange={(e) => setManualRecordIdInput(e.target.value)} p`
- [Dòng 879](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx:879) — `textarea` cần kiểm tra nhãn, `<textarea rows={8} value={importJson} onChange={(e) => setImportJson(e.target.value)} placeholder='[ { "e`
- [Dòng 937](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/manage/page.tsx:937) — `textarea` cần kiểm tra nhãn, `<textarea rows={3} value={lockNote} onChange={(e) => setLockNote(e.target.value)} className="w-full round`

**components/attendance/SitePolicyManager.tsx**

- [Dòng 775](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:775) — `input` cần kiểm tra nhãn, `<input type="text" value={form.code} disabled={modalMode === 'edit'} onChange={(e) => setForm((f) => ({ .`
- [Dòng 788](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:788) — `input` cần kiểm tra nhãn, `<input type="text" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} p`
- [Dòng 817](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:817) — `input` cần kiểm tra nhãn, `<input type="number" step="any" value={form.latitude} onChange={(e) => setForm((f) => ({ ...f, latitude: `
- [Dòng 831](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:831) — `input` cần kiểm tra nhãn, `<input type="number" step="any" value={form.longitude} onChange={(e) => setForm((f) => ({ ...f, longitude`
- [Dòng 845](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:845) — `input` cần kiểm tra nhãn, `<input type="number" min={10} max={50000} value={form.radiusMeters} onChange={(e) => setForm((f) => ({ ..`
- [Dòng 861](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:861) — `textarea` cần kiểm tra nhãn, `<textarea rows={3} value={form.allowedCidrsText} onChange={(e) => setForm((f) => ({ ...f, allowedCidrsTex`
- [Dòng 876](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:876) — `input` cần kiểm tra nhãn, `<input type="number" min={5} max={500} value={form.maxAccuracyMeters} onChange={(e) => setForm((f) => ({ `
- [Dòng 891](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:891) — `input` cần kiểm tra nhãn, `<input type="number" min={5} max={300} value={form.maxLocationAgeSeconds} onChange={(e) => setForm((f) =>`
- [Dòng 908](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:908) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={300} value={form.maxClockSkewSeconds} onChange={(e) => setForm((f) => (`
- [Dòng 927](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:927) — `input` cần kiểm tra nhãn, `<input type="text" maxLength={500} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.tar`
- [Dòng 478](D:/Documents/GitHub/BAHAU/apps/web/src/components/attendance/SitePolicyManager.tsx:478) — detector `clickable-div`, cần kiểm tra ngữ cảnh.


### /attendance

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/page.tsx)

**app/attendance/page.tsx**

- [Dòng 764](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/page.tsx:764) — `input` cần kiểm tra nhãn, `<input type="date" value={formWorkDate} onChange={(e) => setFormWorkDate(e.target.value)} className="w-fu`
- [Dòng 778](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/page.tsx:778) — `input` cần kiểm tra nhãn, `<input type="time" value={formCheckIn} onChange={(e) => setFormCheckIn(e.target.value)} className="w-full`
- [Dòng 789](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/page.tsx:789) — `input` cần kiểm tra nhãn, `<input type="time" value={formCheckOut} onChange={(e) => setFormCheckOut(e.target.value)} className="w-fu`
- [Dòng 803](D:/Documents/GitHub/BAHAU/apps/web/src/app/attendance/page.tsx:803) — `textarea` cần kiểm tra nhãn, `<textarea rows={3} value={formReason} onChange={(e) => setFormReason(e.target.value)} placeholder="Mô tả `


### /checkin

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/checkin/page.tsx)

Không có ứng viên trong nhóm kiểm tra ở route và component import trực tiếp. Vẫn cần kiểm tra luồng người dùng, trạng thái và component lồng sâu.


### /contracts

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/contracts/page.tsx)

**components/Contracts.tsx**

- [Dòng 678](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:678) — `input` cần kiểm tra nhãn, `<input value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Tìm theo họ tên,`
- [Dòng 688](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:688) — `select` cần kiểm tra nhãn, `<select value={expiringBucket} onChange={(e) => setExpiringBucket(e.target.value as 'ALL' / '30' / '60' /`
- [Dòng 703](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:703) — `select` cần kiểm tra nhãn, `<select value={selectedUnit} onChange={(e) => setSelectedUnit(e.target.value)} className="rounded-lg bord`
- [Dòng 935](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:935) — `input` cần kiểm tra nhãn, `<input required minLength={3} value={renewForm.contractNumber} onChange={(e) => setRenewForm({ ...renewFo`
- [Dòng 946](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:946) — `select` cần kiểm tra nhãn, `<select value={renewForm.contractType} onChange={(e) => setRenewForm({ ...renewForm, contractType: e.targ`
- [Dòng 959](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:959) — `input` cần kiểm tra nhãn, `<input type="number" step="0.01" min="0.1" required value={renewForm.salaryCoefficient} onChange={(e) => `
- [Dòng 973](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:973) — `input` cần kiểm tra nhãn, `<input type="date" required value={renewForm.signedDate} onChange={(e) => setRenewForm({ ...renewForm, si`
- [Dòng 983](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:983) — `input` cần kiểm tra nhãn, `<input type="date" required value={renewForm.effectiveDate} onChange={(e) => setRenewForm({ ...renewForm,`
- [Dòng 994](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:994) — `input` cần kiểm tra nhãn, `<input type="date" required value={renewForm.expiryDate} onChange={(e) => setRenewForm({ ...renewForm, ex`
- [Dòng 1037](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1037) — `select` cần kiểm tra nhãn, `<select required value={createForm.employeeId} onChange={(e) => setCreateForm({ ...createForm, employeeId`
- [Dòng 1053](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1053) — `input` cần kiểm tra nhãn, `<input required minLength={3} placeholder="VD: HĐLĐ-DAU/2026-101" value={createForm.contractNumber} onCha`
- [Dòng 1065](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1065) — `select` cần kiểm tra nhãn, `<select value={createForm.contractType} onChange={(e) => setCreateForm({ ...createForm, contractType: e.t`
- [Dòng 1079](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1079) — `input` cần kiểm tra nhãn, `<input type="number" step="0.01" min="0.1" required value={createForm.salaryCoefficient} onChange={(e) =>`
- [Dòng 1093](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1093) — `input` cần kiểm tra nhãn, `<input type="date" required value={createForm.signedDate} onChange={(e) => setCreateForm({ ...createForm,`
- [Dòng 1103](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1103) — `input` cần kiểm tra nhãn, `<input type="date" required value={createForm.effectiveDate} onChange={(e) => setCreateForm({ ...createFo`
- [Dòng 1114](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1114) — `input` cần kiểm tra nhãn, `<input type="date" required value={createForm.expiryDate} onChange={(e) => setCreateForm({ ...createForm,`
- [Dòng 815](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:815) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 816](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:816) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 912](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:912) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 913](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:913) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 1019](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1019) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 1020](D:/Documents/GitHub/BAHAU/apps/web/src/components/Contracts.tsx:1020) — detector `clickable-div`, cần kiểm tra ngữ cảnh.


### /dashboard

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/dashboard/page.tsx)

Không có ứng viên trong nhóm kiểm tra ở route và component import trực tiếp. Vẫn cần kiểm tra luồng người dùng, trạng thái và component lồng sâu.


### /employees/[id]

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx)

**app/employees/[id]/page.tsx**

- [Dòng 610](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:610) — `select` cần kiểm tra nhãn, `<select value={eventForm.eventType} onChange={(e) => setEventForm({ ...eventForm, eventType: e.target.val`
- [Dòng 626](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:626) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Ví dụ: QD-BGH/2026-088" value={eventForm.decisionNumber} onChange={(e) =>`
- [Dòng 638](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:638) — `input` cần kiểm tra nhãn, `<input type="date" value={eventForm.decisionDate} onChange={(e) => setEventForm({ ...eventForm, decisionD`
- [Dòng 647](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:647) — `input` cần kiểm tra nhãn, `<input type="date" required value={eventForm.effectiveDate} onChange={(e) => setEventForm({ ...eventForm,`
- [Dòng 661](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:661) — `select` cần kiểm tra nhãn, `<select value={eventForm.toUnitId} onChange={(e) => setEventForm({ ...eventForm, toUnitId: e.target.value`
- [Dòng 677](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:677) — `select` cần kiểm tra nhãn, `<select value={eventForm.toPositionId} onChange={(e) => setEventForm({ ...eventForm, toPositionId: e.targ`
- [Dòng 695](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/[id]/page.tsx:695) — `textarea` cần kiểm tra nhãn, `<textarea rows={2} placeholder="Ghi chú nội dung quyết định..." value={eventForm.note} onChange={(e) => s`


### /employees

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/employees/page.tsx)

**components/Employees.tsx**

- [Dòng 148](D:/Documents/GitHub/BAHAU/apps/web/src/components/Employees.tsx:148) — `input` cần kiểm tra nhãn, `<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm theo tên, mã CBGV hoặc email…" c`
- [Dòng 155](D:/Documents/GitHub/BAHAU/apps/web/src/components/Employees.tsx:155) — `select` cần kiểm tra nhãn, `<select value={unit} onChange={(e) => setUnit(e.target.value)} className="rounded-lg border border-line b`
- [Dòng 166](D:/Documents/GitHub/BAHAU/apps/web/src/components/Employees.tsx:166) — `select` cần kiểm tra nhãn, `<select value={degree} onChange={(e) => setDegree(e.target.value as 'ALL' / ApiEmployee['academicDegree']`
- [Dòng 317](D:/Documents/GitHub/BAHAU/apps/web/src/components/Employees.tsx:317) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 318](D:/Documents/GitHub/BAHAU/apps/web/src/components/Employees.tsx:318) — detector `clickable-div`, cần kiểm tra ngữ cảnh.


### /kpi/manage

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx)

**app/kpi/manage/page.tsx**

- [Dòng 688](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:688) — `select` cần kiểm tra nhãn, `<select value={selectedPeriodId} onChange={(e) => setSelectedPeriodId(e.target.value)} className="text-xs`
- [Dòng 703](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:703) — `select` cần kiểm tra nhãn, `<select value={filterUnit} onChange={(e) => setFilterUnit(e.target.value)} className="text-xs border bord`
- [Dòng 718](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:718) — `select` cần kiểm tra nhãn, `<select value={filterRanking} onChange={(e) => setFilterRanking(e.target.value)} className="text-xs borde`
- [Dòng 733](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:733) — `select` cần kiểm tra nhãn, `<select value={filterHonor} onChange={(e) => setFilterHonor(e.target.value)} className="text-xs border bo`
- [Dòng 747](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:747) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Tên giảng viên hoặc mã DAU..." value={searchTerm} onChange={(e) => setSea`
- [Dòng 958](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:958) — `select` cần kiểm tra nhãn, `<select value={councilProposedHonor} onChange={(e) => setCouncilProposedHonor(e.target.value)} className=`
- [Dòng 976](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:976) — `input` cần kiểm tra nhãn, `<input type="number" min="0" max={councilVoteTotal} value={councilVoteYes} onChange={(e) => setCouncilVot`
- [Dòng 987](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:987) — `input` cần kiểm tra nhãn, `<input type="number" min="1" value={councilVoteTotal} onChange={(e) => setCouncilVoteTotal(parseInt(e.tar`
- [Dòng 1005](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:1005) — `textarea` cần kiểm tra nhãn, `<textarea rows={3} value={councilInitiativeSummary} onChange={(e) => setCouncilInitiativeSummary(e.target`
- [Dòng 1058](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:1058) — `input` cần kiểm tra nhãn, `<input type="number" min="0" max="100" step="0.5" value={finalScoreInput} onChange={(e) => { const sc = p`
- [Dòng 1075](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:1075) — `select` cần kiểm tra nhãn, `<select value={finalRankingInput} onChange={(e) => setFinalRankingInput(e.target.value as any)} className`
- [Dòng 1089](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/manage/page.tsx:1089) — `textarea` cần kiểm tra nhãn, `<textarea rows={3} value={councilCommentInput} onChange={(e) => setCouncilCommentInput(e.target.value)} p`


### /kpi

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/page.tsx)

**app/kpi/page.tsx**

- [Dòng 493](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/page.tsx:493) — `select` cần kiểm tra nhãn, `<select value={selectedPeriodId} onChange={(e) => setSelectedPeriodId(e.target.value)} className="text-sm`
- [Dòng 731](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/page.tsx:731) — `input` cần kiểm tra nhãn, `<input type="number" min="0" max={it.maxScore} step="0.5" disabled={isLocked} value={it.selfScore ?? ""} `
- [Dòng 751](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/page.tsx:751) — `input` cần kiểm tra nhãn, `<input type="text" disabled={isLocked} value={it.selfNote ?? ""} onChange={(e) => handleNoteChange(it.cri`
- [Dòng 763](D:/Documents/GitHub/BAHAU/apps/web/src/app/kpi/page.tsx:763) — `input` cần kiểm tra nhãn, `<input type="text" disabled={isLocked} value={it.evidenceUrl ?? ""} onChange={(e) => handleEvidenceChange`


### /leave

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/leave/page.tsx)

**components/Leave.tsx**

- [Dòng 1087](D:/Documents/GitHub/BAHAU/apps/web/src/components/Leave.tsx:1087) — `select` cần kiểm tra nhãn, `<select value={leaveType} onChange={(e) => setLeaveType(e.target.value)} className="w-full rounded-lg bor`
- [Dòng 1101](D:/Documents/GitHub/BAHAU/apps/web/src/components/Leave.tsx:1101) — `input` cần kiểm tra nhãn, `<input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required className="w`
- [Dòng 1110](D:/Documents/GitHub/BAHAU/apps/web/src/components/Leave.tsx:1110) — `input` cần kiểm tra nhãn, `<input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} disabled={isHalfDay} requ`
- [Dòng 1132](D:/Documents/GitHub/BAHAU/apps/web/src/components/Leave.tsx:1132) — `select` cần kiểm tra nhãn, `<select value={substitute} onChange={(e) => setSubstitute(e.target.value)} className="w-full rounded-lg b`
- [Dòng 1144](D:/Documents/GitHub/BAHAU/apps/web/src/components/Leave.tsx:1144) — `textarea` cần kiểm tra nhãn, `<textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Nêu rõ lý do n`
- [Dòng 1064](D:/Documents/GitHub/BAHAU/apps/web/src/components/Leave.tsx:1064) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 1065](D:/Documents/GitHub/BAHAU/apps/web/src/components/Leave.tsx:1065) — detector `clickable-div`, cần kiểm tra ngữ cảnh.


### /login

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/login/page.tsx)

Không có ứng viên trong nhóm kiểm tra ở route và component import trực tiếp. Vẫn cần kiểm tra luồng người dùng, trạng thái và component lồng sâu.


### /

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/page.tsx)

Không có ứng viên trong nhóm kiểm tra ở route và component import trực tiếp. Vẫn cần kiểm tra luồng người dùng, trạng thái và component lồng sâu.


### /payroll

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx)

**app/payroll/page.tsx**

- [Dòng 344](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:344) — `select` cần kiểm tra nhãn, `<select value={month} onChange={(e) => setMonth(Number(e.target.value))} className="bg-transparent font-b`
- [Dòng 356](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:356) — `select` cần kiểm tra nhãn, `<select value={year} onChange={(e) => setYear(Number(e.target.value))} className="bg-transparent font-bol`
- [Dòng 684](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:684) — `select` cần kiểm tra nhãn, `<select value={month} onChange={(e) => setMonth(Number(e.target.value))} className="bg-transparent font-b`
- [Dòng 696](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:696) — `select` cần kiểm tra nhãn, `<select value={year} onChange={(e) => setYear(Number(e.target.value))} className="bg-transparent font-bol`
- [Dòng 858](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:858) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Tìm tên, mã CBGV..." value={searchQuery} onChange={(e) => setSearchQuery(`
- [Dòng 347](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:347) — detector `focus-removed`, cần kiểm tra ngữ cảnh.
- [Dòng 359](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:359) — detector `focus-removed`, cần kiểm tra ngữ cảnh.
- [Dòng 687](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:687) — detector `focus-removed`, cần kiểm tra ngữ cảnh.
- [Dòng 699](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:699) — detector `focus-removed`, cần kiểm tra ngữ cảnh.
- [Dòng 1041](D:/Documents/GitHub/BAHAU/apps/web/src/app/payroll/page.tsx:1041) — detector `invented-stat`, cần kiểm tra ngữ cảnh.

**components/PayslipModal.tsx**

- [Dòng 186](D:/Documents/GitHub/BAHAU/apps/web/src/components/PayslipModal.tsx:186) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 187](D:/Documents/GitHub/BAHAU/apps/web/src/components/PayslipModal.tsx:187) — detector `clickable-div`, cần kiểm tra ngữ cảnh.


### /postgraduate/councils

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx)

**app/postgraduate/councils/page.tsx**

- [Dòng 541](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:541) — `select` cần kiểm tra nhãn, `<select value={selectedStudentId} onChange={(e) => setSelectedStudentId(e.target.value)} className="px-3 `
- [Dòng 896](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:896) — `input` cần kiểm tra nhãn, `<input type="date" required value={defenseDate} onChange={(e) => setDefenseDate(e.target.value)} classNam`
- [Dòng 911](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:911) — `input` cần kiểm tra nhãn, `<input type="text" value={c1Name} onChange={(e) => setC1Name(e.target.value)} className="flex-1 px-2 py-1`
- [Dòng 912](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:912) — `input` cần kiểm tra nhãn, `<input type="text" value={c1Code} onChange={(e) => setC1Code(e.target.value)} className="w-20 px-2 py-1 b`
- [Dòng 918](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:918) — `input` cần kiểm tra nhãn, `<input type="text" value={c2Name} onChange={(e) => setC2Name(e.target.value)} className="flex-1 px-2 py-1`
- [Dòng 919](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:919) — `input` cần kiểm tra nhãn, `<input type="text" value={c2Code} onChange={(e) => setC2Code(e.target.value)} className="w-20 px-2 py-1 b`
- [Dòng 925](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:925) — `input` cần kiểm tra nhãn, `<input type="text" value={c3Name} onChange={(e) => setC3Name(e.target.value)} className="flex-1 px-2 py-1`
- [Dòng 926](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:926) — `input` cần kiểm tra nhãn, `<input type="text" value={c3Code} onChange={(e) => setC3Code(e.target.value)} className="w-20 px-2 py-1 b`
- [Dòng 932](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:932) — `input` cần kiểm tra nhãn, `<input type="text" value={c4Name} onChange={(e) => setC4Name(e.target.value)} className="flex-1 px-2 py-1`
- [Dòng 933](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:933) — `input` cần kiểm tra nhãn, `<input type="text" value={c4Code} onChange={(e) => setC4Code(e.target.value)} className="w-20 px-2 py-1 b`
- [Dòng 939](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:939) — `input` cần kiểm tra nhãn, `<input type="text" value={c5Name} onChange={(e) => setC5Name(e.target.value)} className="flex-1 px-2 py-1`
- [Dòng 940](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:940) — `input` cần kiểm tra nhãn, `<input type="text" value={c5Code} onChange={(e) => setC5Code(e.target.value)} className="w-20 px-2 py-1 b`
- [Dòng 978](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:978) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={100} value={current.score} onChange={(e) => setScores({ ...scores, [m.e`
- [Dòng 1012](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:1012) — `textarea` cần kiểm tra nhãn, `<textarea rows={2} value={councilNotes} onChange={(e) => setCouncilNotes(e.target.value)} className="w-fu`
- [Dòng 1050](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:1050) — `input` cần kiểm tra nhãn, `<input type="text" value={signerName} onChange={(e) => setSignerName(e.target.value)} className="w-full p`
- [Dòng 1055](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/councils/page.tsx:1055) — `input` cần kiểm tra nhãn, `<input type="text" value={resolutionNumber} onChange={(e) => setResolutionNumber(e.target.value)} classNa`


### /postgraduate

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx)

**app/postgraduate/page.tsx**

- [Dòng 495](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:495) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Tìm tên học viên, mã số, đề tài, CBHD..." value={searchQuery} onChange={(`
- [Dòng 506](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:506) — `select` cần kiểm tra nhãn, `<select value={selectedDegree} onChange={(e) => setSelectedDegree(e.target.value)} className="px-3 py-2 t`
- [Dòng 516](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:516) — `select` cần kiểm tra nhãn, `<select value={selectedSpec} onChange={(e) => setSelectedSpec(e.target.value)} className="px-3 py-2 text-`
- [Dòng 527](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:527) — `select` cần kiểm tra nhãn, `<select value={selectedStatus} onChange={(e) => setSelectedStatus(e.target.value)} className="px-3 py-2 t`
- [Dòng 706](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:706) — `input` cần kiểm tra nhãn, `<input type="text" required placeholder="VD: NCS2025-KT02" value={formCode} onChange={(e) => setFormCode(`
- [Dòng 718](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:718) — `input` cần kiểm tra nhãn, `<input type="text" required placeholder="VD: ThS.KTS. Hoàng Minh Trí" value={formName} onChange={(e) => s`
- [Dòng 732](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:732) — `select` cần kiểm tra nhãn, `<select value={formDegree} onChange={(e) => setFormDegree(e.target.value as PostgradDegreeLevel)} classNa`
- [Dòng 744](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:744) — `select` cần kiểm tra nhãn, `<select value={formSpec} onChange={(e) => setFormSpec(e.target.value as PostgradSpecialization)} classNam`
- [Dòng 757](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:757) — `input` cần kiểm tra nhãn, `<input type="number" value={formCohort} onChange={(e) => setFormCohort(Number(e.target.value))} className`
- [Dòng 770](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:770) — `input` cần kiểm tra nhãn, `<input type="text" required placeholder="VD: Cấu trúc cảnh quan sinh thái đô thị..." value={formThesisTit`
- [Dòng 788](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:788) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Tên CBHD 1" value={formSup1Name} onChange={(e) => setFormSup1Name(e.targe`
- [Dòng 795](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:795) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Mã CBGV" value={formSup1Code} onChange={(e) => setFormSup1Code(e.target.v`
- [Dòng 802](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:802) — `select` cần kiểm tra nhãn, `<select value={formSup1Role} onChange={(e) => setFormSup1Role(e.target.value as SupervisionRole)} classNa`
- [Dòng 810](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:810) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Học hàm / học vị" value={formSup1Title} onChange={(e) => setFormSup1Title`
- [Dòng 821](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:821) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Tên CBHD 2 (nếu có)" value={formSup2Name} onChange={(e) => setFormSup2Nam`
- [Dòng 828](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:828) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Mã CBGV" value={formSup2Code} onChange={(e) => setFormSup2Code(e.target.v`
- [Dòng 835](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:835) — `select` cần kiểm tra nhãn, `<select value={formSup2Role} onChange={(e) => setFormSup2Role(e.target.value as SupervisionRole)} classNa`
- [Dòng 843](D:/Documents/GitHub/BAHAU/apps/web/src/app/postgraduate/page.tsx:843) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Học hàm / học vị" value={formSup2Title} onChange={(e) => setFormSup2Title`


### /profile

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/profile/page.tsx)

Không có ứng viên trong nhóm kiểm tra ở route và component import trực tiếp. Vẫn cần kiểm tra luồng người dùng, trạng thái và component lồng sâu.


### /rd

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx)

**app/rd/page.tsx**

- [Dòng 544](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:544) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Tìm tên đề tài, mã số, chủ nhiệm / chủ trì..." value={searchQuery} onChan`
- [Dòng 555](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:555) — `select` cần kiểm tra nhãn, `<select value={selectedType} onChange={(e) => setSelectedType(e.target.value)} className="px-3 py-2 text-`
- [Dòng 566](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:566) — `select` cần kiểm tra nhãn, `<select value={selectedLevel} onChange={(e) => setSelectedLevel(e.target.value)} className="px-3 py-2 tex`
- [Dòng 578](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:578) — `select` cần kiểm tra nhãn, `<select value={selectedStatus} onChange={(e) => setSelectedStatus(e.target.value)} className="px-3 py-2 t`
- [Dòng 774](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:774) — `input` cần kiểm tra nhãn, `<input type="text" required placeholder="VD: Tư vấn thiết kế cảnh quan Quảng trường trung tâm..." value={`
- [Dòng 787](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:787) — `select` cần kiểm tra nhãn, `<select value={formType} onChange={(e) => setFormType(e.target.value as RdProjectType)} className="w-full`
- [Dòng 800](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:800) — `select` cần kiểm tra nhãn, `<select value={formLevel} onChange={(e) => setFormLevel(e.target.value as RdProjectLevel)} className="w-f`
- [Dòng 818](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:818) — `input` cần kiểm tra nhãn, `<input type="number" required min={1000000} step={1000000} value={formContractValue} onChange={(e) => set`
- [Dòng 833](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:833) — `input` cần kiểm tra nhãn, `<input type="number" min={10} max={50} value={formFeePercentage} onChange={(e) => setFormFeePercentage(Nu`
- [Dòng 850](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:850) — `input` cần kiểm tra nhãn, `<input type="date" value={formStartDate} onChange={(e) => setFormStartDate(e.target.value)} className="w-`
- [Dòng 859](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:859) — `input` cần kiểm tra nhãn, `<input type="date" value={formEndDate} onChange={(e) => setFormEndDate(e.target.value)} className="w-full`
- [Dòng 868](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:868) — `select` cần kiểm tra nhãn, `<select value={formDepartment} onChange={(e) => setFormDepartment(e.target.value)} className="w-full px-3`
- [Dòng 889](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:889) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Tên Chủ trì / Chủ nhiệm" value={formLeadName} onChange={(e) => setFormLea`
- [Dòng 896](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:896) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Mã CBGV" value={formLeadCode} onChange={(e) => setFormLeadCode(e.target.v`
- [Dòng 903](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:903) — `select` cần kiểm tra nhãn, `<select value={formLeadRole} onChange={(e) => setFormLeadRole(e.target.value as RdTeamMemberRole)} classN`
- [Dòng 912](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:912) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={100} value={formLeadPct} onChange={(e) => setFormLeadPct(Number(e.targe`
- [Dòng 926](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:926) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Tên Thành viên 2" value={formMember2Name} onChange={(e) => setFormMember2`
- [Dòng 933](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:933) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Mã CBGV" value={formMember2Code} onChange={(e) => setFormMember2Code(e.ta`
- [Dòng 940](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:940) — `select` cần kiểm tra nhãn, `<select value={formMember2Role} onChange={(e) => setFormMember2Role(e.target.value as RdTeamMemberRole)} `
- [Dòng 950](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/page.tsx:950) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={100} value={formMember2Pct} onChange={(e) => setFormMember2Pct(Number(e`


### /rd/royalty

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx)

**app/rd/royalty/page.tsx**

- [Dòng 552](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:552) — `select` cần kiểm tra nhãn, `<select value={selectedProjectId} onChange={(e) => setSelectedProjectId(e.target.value)} className="px-3 `
- [Dòng 917](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:917) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={100} step={0.5} required value={reviewScore} onChange={(e) => { const v`
- [Dòng 942](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:942) — `input` cần kiểm tra nhãn, `<input type="text" value={reviewPresident} onChange={(e) => setReviewPresident(e.target.value)} className`
- [Dòng 952](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:952) — `textarea` cần kiểm tra nhãn, `<textarea rows={3} value={reviewNotes} onChange={(e) => setReviewNotes(e.target.value)} className="w-full`
- [Dòng 1007](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:1007) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={100} value={allocPercentages[m.employeeId] ?? m.royaltyPercentage} onCh`
- [Dòng 1081](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:1081) — `input` cần kiểm tra nhãn, `<input type="text" value={signerName} onChange={(e) => setSignerName(e.target.value)} className="w-full p`
- [Dòng 1091](D:/Documents/GitHub/BAHAU/apps/web/src/app/rd/royalty/page.tsx:1091) — `input` cần kiểm tra nhãn, `<input type="text" value={resolutionNumber} onChange={(e) => setResolutionNumber(e.target.value)} classNa`


### /recruitment/audition

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx)

**app/recruitment/audition/page.tsx**

- [Dòng 719](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:719) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={25} value={r1Academic} onChange={(e) => setR1Academic(Number(e.target.v`
- [Dòng 733](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:733) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={40} value={r1Projects} onChange={(e) => setR1Projects(Number(e.target.v`
- [Dòng 748](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:748) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={20} value={r1Papers} onChange={(e) => setR1Papers(Number(e.target.value`
- [Dòng 761](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:761) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={15} value={r1Language} onChange={(e) => setR1Language(Number(e.target.v`
- [Dòng 801](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:801) — `textarea` cần kiểm tra nhãn, `<textarea rows={2} value={r1Notes} onChange={(e) => setR1Notes(e.target.value)} className="w-full p-2 rou`
- [Dòng 855](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:855) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={30} value={r2Pedagogy} onChange={(e) => setR2Pedagogy(Number(e.target.v`
- [Dòng 869](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:869) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={30} value={r2Studio} onChange={(e) => setR2Studio(Number(e.target.value`
- [Dòng 884](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:884) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={20} value={r2Sketch} onChange={(e) => setR2Sketch(Number(e.target.value`
- [Dòng 897](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:897) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={20} value={r2Defense} onChange={(e) => setR2Defense(Number(e.target.val`
- [Dòng 937](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:937) — `textarea` cần kiểm tra nhãn, `<textarea rows={2} value={r2Notes} onChange={(e) => setR2Notes(e.target.value)} className="w-full p-2 rou`
- [Dòng 997](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:997) — `input` cần kiểm tra nhãn, `<input type="text" value={resolutionNum} onChange={(e) => setResolutionNum(e.target.value)} className="w-`
- [Dòng 1008](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:1008) — `input` cần kiểm tra nhãn, `<input type="text" value={appointedCode} onChange={(e) => setAppointedCode(e.target.value)} className="w-`
- [Dòng 1021](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/audition/page.tsx:1021) — `input` cần kiểm tra nhãn, `<input type="text" value={signerName} onChange={(e) => setSignerName(e.target.value)} className="w-full p`


### /recruitment

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx)

**app/recruitment/page.tsx**

- [Dòng 652](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:652) — `input` cần kiểm tra nhãn, `<input type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ví dụ: ThS`
- [Dòng 664](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:664) — `input` cần kiểm tra nhãn, `<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="email@example.c`
- [Dòng 674](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:674) — `input` cần kiểm tra nhãn, `<input type="text" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0905..." classNa`
- [Dòng 687](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:687) — `select` cần kiểm tra nhãn, `<select value={degree} onChange={(e) => setDegree(e.target.value as RecruitmentDegree)} className="w-full`
- [Dòng 698](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:698) — `input` cần kiểm tra nhãn, `<input type="number" value={birthYear} onChange={(e) => setBirthYear(Number(e.target.value))} className="`
- [Dòng 709](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:709) — `input` cần kiểm tra nhãn, `<input type="text" value={graduatedSchool} onChange={(e) => setGraduatedSchool(e.target.value)} placehold`
- [Dòng 722](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:722) — `input` cần kiểm tra nhãn, `<input type="text" value={portfolioUrl} onChange={(e) => setPortfolioUrl(e.target.value)} placeholder="ht`
- [Dòng 735](D:/Documents/GitHub/BAHAU/apps/web/src/app/recruitment/page.tsx:735) — `textarea` cần kiểm tra nhãn, `<textarea rows={2} value={portfolioSummary} onChange={(e) => setPortfolioSummary(e.target.value)} placeho`


### /rewards

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx)

**app/rewards/page.tsx**

- [Dòng 578](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:578) — `select` cần kiểm tra nhãn, `<select value={month} onChange={(e) => setMonth(Number(e.target.value))} className="bg-transparent font-b`
- [Dòng 590](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:590) — `select` cần kiểm tra nhãn, `<select value={year} onChange={(e) => setYear(Number(e.target.value))} className="bg-transparent font-bol`
- [Dòng 863](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:863) — `select` cần kiểm tra nhãn, `<select value={rewardCategoryFilter} onChange={(e) => setRewardCategoryFilter(e.target.value)} className=`
- [Dòng 875](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:875) — `select` cần kiểm tra nhãn, `<select value={rewardStatusFilter} onChange={(e) => setRewardStatusFilter(e.target.value)} className="rou`
- [Dòng 888](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:888) — `select` cần kiểm tra nhãn, `<select value={otDayTypeFilter} onChange={(e) => setOtDayTypeFilter(e.target.value)} className="rounded-x`
- [Dòng 898](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:898) — `select` cần kiểm tra nhãn, `<select value={otStatusFilter} onChange={(e) => setOtStatusFilter(e.target.value)} className="rounded-xl `
- [Dòng 916](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:916) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Tìm tên, mã CBGV, nội dung..." value={searchQuery} onChange={(e) => setSe`
- [Dòng 1310](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1310) — `select` cần kiểm tra nhãn, `<select required value={rewardForm.employeeId} onChange={(e) => setRewardForm({ ...rewardForm, employeeId`
- [Dòng 1329](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1329) — `select` cần kiểm tra nhãn, `<select value={rewardForm.category} onChange={(e) => setRewardForm({ ...rewardForm, category: e.target.va`
- [Dòng 1352](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1352) — `input` cần kiểm tra nhãn, `<input required type="text" placeholder="VD: Thưởng vượt 120% chỉ tiêu tuyển sinh đợt 1 / Giải thưởng NCK`
- [Dòng 1367](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1367) — `input` cần kiểm tra nhãn, `<input required type="number" min={10000} step={50000} value={rewardForm.amount} onChange={(e) => setRewa`
- [Dòng 1379](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1379) — `input` cần kiểm tra nhãn, `<input type="date" value={rewardForm.awardDate} onChange={(e) => setRewardForm({ ...rewardForm, awardDate`
- [Dòng 1405](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1405) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="VD: Đạt 125% chỉ tiêu doanh số, Giải Nhất cấp Quốc gia..." value={rewardF`
- [Dòng 1420](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1420) — `textarea` cần kiểm tra nhãn, `<textarea required rows={3} placeholder="Mô tả rõ cơ sở đề xuất khen thưởng, minh chứng kết quả đạt được.`
- [Dòng 1503](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1503) — `select` cần kiểm tra nhãn, `<select value={otForm.employeeId} onChange={(e) => setOtForm({ ...otForm, employeeId: e.target.value })} `
- [Dòng 1520](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1520) — `input` cần kiểm tra nhãn, `<input required type="date" value={otForm.workDate} onChange={(e) => { const val = e.target.value setOtFo`
- [Dòng 1539](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1539) — `select` cần kiểm tra nhãn, `<select value={otForm.dayType} onChange={(e) => setOtForm({ ...otForm, dayType: e.target.value as Overtim`
- [Dòng 1556](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1556) — `input` cần kiểm tra nhãn, `<input required type="time" value={otForm.startTime} onChange={(e) => { const nextStart = e.target.value `
- [Dòng 1573](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1573) — `input` cần kiểm tra nhãn, `<input required type="time" value={otForm.endTime} onChange={(e) => { const nextEnd = e.target.value setO`
- [Dòng 1590](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1590) — `input` cần kiểm tra nhãn, `<input required type="number" min={0.5} max={12} step={0.5} value={otForm.hours} onChange={(e) => setOtFo`
- [Dòng 1665](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1665) — `textarea` cần kiểm tra nhãn, `<textarea required rows={3} placeholder="VD: Chấm đồ án Studio cuối tuần, hỗ trợ tổ chức hội thảo / chốt `
- [Dòng 1713](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1713) — `textarea` cần kiểm tra nhãn, `<textarea rows={3} autoFocus placeholder="Nhập lý do từ chối cụ thể (tối thiểu 3 ký tự)..." value={reject`
- [Dòng 581](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:581) — detector `focus-removed`, cần kiểm tra ngữ cảnh.
- [Dòng 593](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:593) — detector `focus-removed`, cần kiểm tra ngữ cảnh.
- [Dòng 1274](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1274) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 1278](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1278) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 1467](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1467) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 1471](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1471) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 1692](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1692) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 1696](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1696) — detector `clickable-div`, cần kiểm tra ngữ cảnh.
- [Dòng 1075](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1075) — detector `invented-stat`, cần kiểm tra ngữ cảnh.
- [Dòng 1076](D:/Documents/GitHub/BAHAU/apps/web/src/app/rewards/page.tsx:1076) — detector `invented-stat`, cần kiểm tra ngữ cảnh.


### /tenure/council

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx)

**app/tenure/council/page.tsx**

- [Dòng 673](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:673) — `input` cần kiểm tra nhãn, `<input type="number" min={1} value={totalVoters} onChange={(e) => setTotalVoters(Number(e.target.value))}`
- [Dòng 686](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:686) — `input` cần kiểm tra nhãn, `<input type="number" min={0} max={totalVoters} value={votesYes} onChange={(e) => setVotesYes(Number(e.tar`
- [Dòng 742](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:742) — `textarea` cần kiểm tra nhãn, `<textarea rows={2} value={councilNotes} onChange={(e) => setCouncilNotes(e.target.value)} className="w-fu`
- [Dòng 801](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:801) — `input` cần kiểm tra nhãn, `<input type="text" value={resolutionNum} onChange={(e) => setResolutionNum(e.target.value)} className="w-`
- [Dòng 812](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:812) — `input` cần kiểm tra nhãn, `<input type="number" step={0.01} value={newSalaryCoeff} onChange={(e) => setNewSalaryCoeff(Number(e.targe`
- [Dòng 826](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/council/page.tsx:826) — `input` cần kiểm tra nhãn, `<input type="text" value={signerName} onChange={(e) => setSignerName(e.target.value)} className="w-full p`


### /tenure

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx)

**app/tenure/page.tsx**

- [Dòng 788](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:788) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Tìm ứng viên, mã số, khoa..." value={searchTerm} onChange={(e) => setSear`
- [Dòng 801](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:801) — `select` cần kiểm tra nhãn, `<select value={filterRank} onChange={(e) => setFilterRank(e.target.value)} className="text-xs px-2.5 py-1`
- [Dòng 940](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:940) — `select` cần kiểm tra nhãn, `<select value={workType} onChange={(e) => setWorkType(e.target.value as ScientificWorkType)} className="w`
- [Dòng 958](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:958) — `input` cần kiểm tra nhãn, `<input type="text" value={workTitle} onChange={(e) => setWorkTitle(e.target.value)} placeholder="Ví dụ: Q`
- [Dòng 970](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:970) — `input` cần kiểm tra nhãn, `<input type="number" value={workYear} onChange={(e) => setWorkYear(Number(e.target.value))} className="w-`
- [Dòng 979](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:979) — `select` cần kiểm tra nhãn, `<select value={workRole} onChange={(e) => setWorkRole(e.target.value as any)} className="w-full p-2 round`
- [Dòng 995](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:995) — `input` cần kiểm tra nhãn, `<input type="text" value={workEvidence} onChange={(e) => setWorkEvidence(e.target.value)} placeholder="ht`
- [Dòng 804](D:/Documents/GitHub/BAHAU/apps/web/src/app/tenure/page.tsx:804) — detector `focus-removed`, cần kiểm tra ngữ cảnh.


### /training/manage

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx)

**app/training/manage/page.tsx**

- [Dòng 538](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:538) — `select` cần kiểm tra nhãn, `<select value={filterUnit} onChange={(e) => setFilterUnit(e.target.value)} className="text-sm border bord`
- [Dòng 552](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:552) — `select` cần kiểm tra nhãn, `<select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="text-sm border `
- [Dòng 566](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:566) — `select` cần kiểm tra nhãn, `<select value={filterExpiry} onChange={(e) => setFilterExpiry(e.target.value)} className="text-sm border `
- [Dòng 579](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:579) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Tìm theo tên cán bộ, số hiệu..." value={searchTerm} onChange={(e) => setS`
- [Dòng 625](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:625) — `input` cần kiểm tra nhãn, `<input type="text" required placeholder="Mã khóa (VD: BD-BIM-2026)" value={courseCode} onChange={(e) => s`
- [Dòng 633](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:633) — `select` cần kiểm tra nhãn, `<select value={courseCategory} onChange={(e) => setCourseCategory(e.target.value as TrainingCourseAdminIt`
- [Dòng 645](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:645) — `input` cần kiểm tra nhãn, `<input type="text" required placeholder="Tên khóa đào tạo / bồi dưỡng" value={courseName} onChange={(e) =`
- [Dòng 653](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:653) — `input` cần kiểm tra nhãn, `<input type="text" required placeholder="Đơn vị tổ chức" value={courseProvider} onChange={(e) => setCours`
- [Dòng 662](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:662) — `input` cần kiểm tra nhãn, `<input type="date" value={courseStartDate} onChange={(e) => setCourseStartDate(e.target.value)} className`
- [Dòng 668](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:668) — `input` cần kiểm tra nhãn, `<input type="date" value={courseEndDate} onChange={(e) => setCourseEndDate(e.target.value)} className="bo`
- [Dòng 686](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:686) — `select` cần kiểm tra nhãn, `<select value={participantCourseId} onChange={(e) => setParticipantCourseId(e.target.value)} className="w`
- [Dòng 697](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:697) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Employee ID (UUID)" value={participantEmployeeId} onChange={(e) => setPar`
- [Dòng 705](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:705) — `select` cần kiểm tra nhãn, `<select value={participantStatus} onChange={(e) => setParticipantStatus(e.target.value as any)} className`
- [Dòng 716](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:716) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Xếp loại / Điểm (VD: Xuất sắc)" value={participantGrade} onChange={(e) =>`
- [Dòng 759](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:759) — `select` cần kiểm tra nhãn, `<select value={course.status} onChange={(e) => handleUpdateCourseStatus(course.id, e.target.value as Trai`
- [Dòng 955](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/manage/page.tsx:955) — `textarea` cần kiểm tra nhãn, `<textarea rows={3} required placeholder="Nhập lý do chi tiết (ví dụ: Bản scan mờ, chưa mang văn bằng gốc `


### /training

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx)

**app/training/page.tsx**

- [Dòng 539](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:539) — `select` cần kiểm tra nhãn, `<select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="text-sm border bord`
- [Dòng 721](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:721) — `select` cần kiểm tra nhãn, `<select value={formType} onChange={(e) => setFormType(e.target.value)} className="w-full text-sm border b`
- [Dòng 739](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:739) — `input` cần kiểm tra nhãn, `<input type="text" required placeholder="Ví dụ: Chứng chỉ Hành nghề Thiết kế Kiến trúc Công trình" value=`
- [Dòng 754](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:754) — `input` cần kiểm tra nhãn, `<input type="text" required placeholder="Ví dụ: KTS-2025-012" value={formNumber} onChange={(e) => setForm`
- [Dòng 767](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:767) — `input` cần kiểm tra nhãn, `<input type="text" required placeholder="Ví dụ: Sở Xây dựng TP. Đà Nẵng" value={formIssuer} onChange={(e)`
- [Dòng 783](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:783) — `input` cần kiểm tra nhãn, `<input type="date" required value={formIssuedDate} onChange={(e) => setFormIssuedDate(e.target.value)} cl`
- [Dòng 795](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:795) — `input` cần kiểm tra nhãn, `<input type="date" value={formExpiryDate} onChange={(e) => setFormExpiryDate(e.target.value)} className="`
- [Dòng 808](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:808) — `input` cần kiểm tra nhãn, `<input type="text" placeholder="Ví dụ: Hạng I, 7.5 IELTS, Xuất sắc..." value={formScore} onChange={(e) =>`
- [Dòng 821](D:/Documents/GitHub/BAHAU/apps/web/src/app/training/page.tsx:821) — `input` cần kiểm tra nhãn, `<input type="url" placeholder="https://dau.edu.vn/uploads/chung-chi-kts.pdf" value={formFileUrl} onChange`


### /trips

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx)

**app/trips/page.tsx**

- [Dòng 398](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:398) — `input` cần kiểm tra nhãn, `<input type="text" required placeholder="Ví dụ: TP. Hà Nội, Trường ĐH Xây dựng Miền Trung..." value={form`
- [Dòng 413](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:413) — `input` cần kiểm tra nhãn, `<input type="date" required value={formData.startDate} onChange={(e) => setFormData({ ...formData, startD`
- [Dòng 425](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:425) — `input` cần kiểm tra nhãn, `<input type="date" required value={formData.endDate} onChange={(e) => setFormData({ ...formData, endDate:`
- [Dòng 440](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:440) — `input` cần kiểm tra nhãn, `<input type="number" min="1" required value={formData.totalDays} onChange={(e) => setFormData({ ...formDa`
- [Dòng 453](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:453) — `input` cần kiểm tra nhãn, `<input type="number" min="0" step="100000" placeholder="Ví dụ: 5000000" value={formData.budgetEstimate} o`
- [Dòng 469](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:469) — `select` cần kiểm tra nhãn, `<select value={formData.fundingSource} onChange={(e) => setFormData({ ...formData, fundingSource: e.targe`
- [Dòng 485](D:/Documents/GitHub/BAHAU/apps/web/src/app/trips/page.tsx:485) — `textarea` cần kiểm tra nhãn, `<textarea required rows={3} value={formData.purpose} onChange={(e) => setFormData({ ...formData, purpose:`


### /units

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/units/page.tsx)

Không có ứng viên trong nhóm kiểm tra ở route và component import trực tiếp. Vẫn cần kiểm tra luồng người dùng, trạng thái và component lồng sâu.


### /verify/[id]

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/verify/[id]/page.tsx)

Không có ứng viên trong nhóm kiểm tra ở route và component import trực tiếp. Vẫn cần kiểm tra luồng người dùng, trạng thái và component lồng sâu.


### /workload

[Mã route](D:/Documents/GitHub/BAHAU/apps/web/src/app/workload/page.tsx)

**components/WorkloadView.tsx**

- [Dòng 176](D:/Documents/GitHub/BAHAU/apps/web/src/components/WorkloadView.tsx:176) — `select` cần kiểm tra nhãn, `<select value={academicYear} onChange={(e) => setAcademicYear(e.target.value)} className="rounded-lg bord`
- [Dòng 359](D:/Documents/GitHub/BAHAU/apps/web/src/components/WorkloadView.tsx:359) — `select` cần kiểm tra nhãn, `<select value={calcType} onChange={(e) => setCalcType(e.target.value)} className="w-full rounded-lg borde`
- [Dòng 375](D:/Documents/GitHub/BAHAU/apps/web/src/components/WorkloadView.tsx:375) — `input` cần kiểm tra nhãn, `<input type="number" value={calcStudents} onChange={(e) => setCalcStudents(Number(e.target.value))} min={`
- [Dòng 386](D:/Documents/GitHub/BAHAU/apps/web/src/components/WorkloadView.tsx:386) — `input` cần kiểm tra nhãn, `<input type="number" value={calcRaw} onChange={(e) => setCalcRaw(Number(e.target.value))} min={1} classNa`

## Component dùng chung

[Shell](D:/Documents/GitHub/BAHAU/apps/web/src/components/Shell.tsx), [FloatingAiWidget](D:/Documents/GitHub/BAHAU/apps/web/src/components/ai/FloatingAiWidget.tsx), [NotificationDropdown](D:/Documents/GitHub/BAHAU/apps/web/src/components/NotificationDropdown.tsx), [ui](D:/Documents/GitHub/BAHAU/apps/web/src/components/ui.tsx), AuthGuard và modal cần kiểm tra ở mọi route áp dụng.

## Giới hạn

Không coi danh sách này là số lỗi đã xác nhận. Cần kiểm thử trình duyệt, keyboard, accessibility tree, role, dữ liệu, responsive, dark mode và zoom theo báo cáo chính. Chưa đo hiệu năng.
