"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowRight, Award, CalendarCheck, FileSignature, Users, Wallet } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { AuthGuard } from "../../components/AuthGuard";
import { ExecutiveResolutionsModal } from "../../components/ExecutiveResolutionsModal";
import { Button, Card, StatCard } from "../../components/ui";
import { authFetch } from "../../lib/security";
import type {
  DashboardOverviewDto,
  ExecutiveAlertsDto,
  LeaveBalanceDto,
  SalaryIncrementCandidateDto,
  WorkforceStatsDto,
} from "@bahau/contracts";

type LoadState<T> = { data: T | null; error: string | null; loading: boolean };

function useDashboardData<T>(url: string, enabled: boolean): LoadState<T> {
  const [state, setState] = useState<LoadState<T>>({ data: null, error: null, loading: enabled });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setState({ data: null, error: null, loading: true });
    authFetch(url, { signal: controller.signal })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error?.message || json?.message || `HTTP ${res.status}`);
        if (json?.data == null) throw new Error("Máy chủ không trả về dữ liệu.");
        setState({ data: json.data, error: null, loading: false });
      })
      .catch((err) => {
        if (!controller.signal.aborted) setState({ data: null, error: err.message || "Lỗi kết nối", loading: false });
      });
    return () => controller.abort();
  }, [url, enabled]);
  return state;
}

function SourceMessage({ name, state }: { name: string; state: LoadState<unknown> }) {
  if (state.loading) return <p className="text-xs text-muted">Đang tải {name}...</p>;
  if (state.error) return <p role="alert" className="flex items-center gap-2 text-xs text-rose-700"><AlertCircle size={14} />Không thể tải {name}: {state.error}</p>;
  return null;
}

const personalLinks = [
  ["/attendance", "Chấm công"], ["/payroll", "Phiếu lương"], ["/leave", "Nghỉ phép"],
  ["/kpi", "Đánh giá KPI"], ["/training", "Hồ sơ đào tạo"], ["/workload", "Định mức công việc"],
];
const managementLinks = [
  ["/employees", "Hồ sơ nhân sự"], ["/approvals", "Việc chờ duyệt"], ["/contracts", "Hợp đồng"],
  ["/payroll", "Bảng lương"], ["/kpi/manage", "Quản lý KPI"], ["/training/manage", "Quản lý đào tạo"],
];

function Navigation({ links }: { links: string[][] }) {
  return <Card className="p-5"><h3 className="mb-4 text-sm font-bold text-ink">Truy cập nghiệp vụ</h3>
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{links.map(([href, label]) =>
      <Link key={href} href={href} className="flex items-center justify-between rounded-lg border border-line px-4 py-3 text-sm font-medium text-ink hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500">{label}<ArrowRight size={15} /></Link>
    )}</div>
  </Card>;
}

function PersonalDashboard() {
  const leave = useDashboardData<LeaveBalanceDto>("/api/v1/leave/balance/my", true);
  const kpi = useDashboardData<{ evaluation?: { totalFinalScore?: number | null; totalSelfScore?: number | null; ranking?: string | null } } | { totalFinalScore?: number | null; totalSelfScore?: number | null; ranking?: string | null }[]>("/api/v1/kpi/evaluations/my", true);
  const evaluation = Array.isArray(kpi.data) ? kpi.data[0] : kpi.data?.evaluation;
  const score = evaluation?.totalFinalScore ?? evaluation?.totalSelfScore;
  const balance = leave.data;
  return <div className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-2">
      <StatCard title={balance ? `Phép năm ${balance.year} còn lại` : "Số ngày phép còn lại"} value={balance ? `${balance.remaining} ngày` : "Không khả dụng"} icon={<Wallet size={18} />} subvalue={balance ? `Đã nghỉ: ${balance.used} ngày · Đang chờ: ${balance.pendingHold} ngày` : undefined} />
      <StatCard title={evaluation?.totalFinalScore != null ? "Điểm KPI chính thức" : evaluation?.totalSelfScore != null ? "Điểm KPI tự đánh giá" : "Điểm đánh giá KPI"} value={score != null ? `${score} / 100 điểm` : "Không khả dụng"} icon={<Award size={18} />} subvalue={evaluation?.ranking ? `Xếp loại: ${evaluation.ranking}` : undefined} />
    </div>
    <SourceMessage name="số dư phép" state={leave} /><SourceMessage name="đánh giá KPI" state={kpi} />
    <Navigation links={personalLinks} />
  </div>;
}

function ManagementDashboard({ role, rawRoles }: { role: string; rawRoles: string[] }) {
  const canUseExecutiveResolutions = rawRoles.some((r) => r === "ROLE_RECTOR" || r === "ROLE_HR_OFFICER");
  const isRector = rawRoles.includes("ROLE_RECTOR");
  const [showResolutionsModal, setShowResolutionsModal] = useState(false);

  const overview = useDashboardData<DashboardOverviewDto>("/api/v1/dashboard/overview", true);
  const workforce = useDashboardData<WorkforceStatsDto>("/api/v1/dashboard/workforce-stats", true);
  const alerts = useDashboardData<ExecutiveAlertsDto>("/api/v1/dashboard/alerts", true);
  const salaryIncrements = useDashboardData<SalaryIncrementCandidateDto[]>(
    "/api/v1/executive/salary-increments",
    canUseExecutiveResolutions,
  );
  const data = overview.data;
  const links = role === "SYSTEM_ADMIN" ? [...managementLinks, ["/admin/system", "Quản trị hệ thống"]] : managementLinks;
  return <div className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <StatCard title="Hồ sơ nhân sự" value={data ? `${data.totalEmployees}` : "Không khả dụng"} icon={<Users size={18} />} />
      <StatCard title="Nhân sự đang hoạt động" value={data ? `${data.activeEmployees}` : "Không khả dụng"} icon={<Users size={18} />} />
      <StatCard title="Hợp đồng sắp hết hạn" value={data ? `${data.expiringContractsCount}` : "Không khả dụng"} icon={<CalendarCheck size={18} />} />
      <StatCard title="Yêu cầu chờ duyệt" value={data ? `${data.pendingRequestsCount}` : "Không khả dụng"} icon={<Award size={18} />} />
    </div>
    <SourceMessage name="tổng quan nhân sự" state={overview} />
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="p-5"><h3 className="mb-3 text-sm font-bold text-ink">Cơ cấu trình độ</h3>
        <SourceMessage name="cơ cấu nhân sự" state={workforce} />
        {workforce.data && (workforce.data.byDegree.length ? <ul className="space-y-2 text-sm">{workforce.data.byDegree.map(item => <li key={item.key} className="flex justify-between gap-3"><span>{item.label}</span><span>{item.count} ({item.percentage}%)</span></li>)}</ul> : <p className="text-sm text-muted">Chưa có dữ liệu trình độ.</p>)}
      </Card>
      <Card className="p-5"><h3 className="mb-3 text-sm font-bold text-ink">Cảnh báo và phê duyệt</h3>
        <SourceMessage name="cảnh báo" state={alerts} />
        {alerts.data && <ul className="space-y-2 text-sm"><li>Cảnh báo hợp đồng được trả về: {alerts.data.expiringContracts.length}</li><li>Cảnh báo chứng chỉ được trả về: {alerts.data.expiringCertificates.length}</li><li>Cảnh báo chờ duyệt được trả về: {alerts.data.pendingApprovals.length}</li></ul>}
      </Card>
    </div>
    {canUseExecutiveResolutions && (
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-ink">Quyết định nâng bậc lương &amp; Ký số PKI (Nghị định 30)</h3>
            <SourceMessage name="danh sách xét nâng bậc lương" state={salaryIncrements} />
            {salaryIncrements.data && (
              <p className="text-sm text-muted">
                Có <strong className="text-ink">{salaryIncrements.data.length}</strong> hồ sơ đủ điều kiện soạn thảo quyết định, {isRector ? "ký số PKI và xuất PDF." : "trình Hiệu trưởng ký số và xuất PDF."}
              </p>
            )}
          </div>
          <Button type="button" onClick={() => setShowResolutionsModal(true)}>
            <FileSignature size={16} />
            {isRector ? "Thẩm định, Ký số & Xuất PDF" : "Soạn thảo & Xuất PDF Quyết định"}
          </Button>
        </div>
      </Card>
    )}
    {(role === "SYSTEM_ADMIN" || isRector) && (
      <Card className="p-5">
        <h3 className="text-sm font-bold text-ink">Quỹ lương tổng hợp</h3>
        <p className="mt-2 text-sm text-muted">
          Bàn làm việc chưa có số liệu quỹ lương cho kỳ này.
        </p>
        <Link href="/payroll" className="mt-3 inline-flex text-sm font-semibold text-brand-600 hover:underline">
          Mở Tính lương &amp; BHXH
        </Link>
      </Card>
    )}
    <Navigation links={links} />
    {showResolutionsModal && <ExecutiveResolutionsModal onClose={() => setShowResolutionsModal(false)} />}
  </div>;
}

export default function AdaptiveDashboardPage() {
  const { user } = useAuth();
  const role = user?.role || "LECTURER";
  return <AuthGuard moduleName="Bàn làm việc"><div className="space-y-6">
    <header className="border-b border-line pb-5"><h1 className="text-2xl font-bold text-ink">Bàn làm việc{user?.fullName ? ` — ${user.fullName}` : ""}</h1><p className="mt-1 text-sm text-muted">{[user?.roleLabel, user?.unitName].filter(Boolean).join(" · ")}</p></header>
    {role === "LECTURER" ? <PersonalDashboard /> : <ManagementDashboard role={role} rawRoles={user?.roles ?? []} />}
  </div></AuthGuard>;
}
