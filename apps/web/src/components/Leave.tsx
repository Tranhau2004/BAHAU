'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import type { LeaveRequestDetailDto, WorkflowStepStatus } from '@bahau/contracts'
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileCheck,
  FileSpreadsheet,
  Filter,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react'
import { type LeaveRequest } from '../data'
import { Badge, Button, Card, Tabs } from './ui'
import { RecordDialog } from './RecordDialog'
import { useAuth } from '../context/AuthContext'
import { getAuthHeaders } from '../lib/security'

const LEAVE_DIALOG_CLASS = 'fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto overscroll-contain rounded-2xl bg-white p-0 shadow-2xl backdrop:bg-ink/40'
const WORKFLOW_STEP_LABELS: Record<WorkflowStepStatus, string> = {
  WAITING: 'Đang chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Đã từ chối',
  SKIPPED: 'Bỏ qua',
}

const LEAVE_TYPE_LABELS: Record<string, string> = {
  ANNUAL: 'Nghỉ phép năm',
  SICK: 'Nghỉ ốm / điều trị',
  MATERNITY: 'Nghỉ thai sản',
  UNPAID: 'Nghỉ việc riêng không hưởng lương',
  BEREAVEMENT: 'Nghỉ hiếu',
  WEDDING: 'Nghỉ hỷ',
  ACADEMIC: 'Nghỉ nghiên cứu học thuật / thi cử',
}

function getVnDateStr(offsetDays = 0): string {
  const target = new Date(Date.now() + offsetDays * 86_400_000)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(target)
}

function formatVnDateTime(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d)
}

function formatYmd(value?: string | null): string {
  if (!value) return ''
  const day = String(value).slice(0, 10)
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const [y, m, d] = day.split('-')
    return `${d}/${m}/${y}`
  }
  return formatVnDateTime(value)
}

function formatClock(value?: string | null): string {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d)
}

function readPayloadField(source: any, keys: string[]): unknown {
  const nests = [source, source?.payload, source?.record, source?.details, source?.metadata, source?.request]
  for (const nest of nests) {
    if (!nest || typeof nest !== 'object') continue
    for (const key of keys) {
      const value = nest[key]
      if (value !== undefined && value !== null && value !== '') return value
    }
  }
  return undefined
}

function isGenericWorkflowSummary(summary: unknown): boolean {
  return typeof summary === 'string' && /^Hồ sơ\s+\S+\s+từ\s+/.test(summary)
}

async function authFetchJson(url: string, init: RequestInit = {}) {
  const headers = getAuthHeaders({
    ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    ...((init.headers as Record<string, string>) || {}),
  })
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers,
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || json?.success === false) {
    const code = json?.error?.code ? `[${json.error.code}] ` : ''
    const msg = json?.error?.message || `Yêu cầu thất bại (HTTP ${res.status})`
    throw new Error(`${code}${msg}`)
  }
  return json
}

function mapBackendLeaveStatus(status: string): LeaveRequest['status'] {
  switch (status) {
    case 'APPROVED':
      return 'done'
    case 'REJECTED':
    case 'RETURNED':
    case 'CANCELLED':
      return 'rejected'
    case 'PENDING':
    default:
      return 'approving'
  }
}

interface LeaveItem extends LeaveRequest {
  rawStatus?: string
  leaveType?: string
}

interface PendingApprovalItem {
  id: string
  recordId: string
  stepId: string
  module: string
  requesterCode: string
  requesterName: string
  position: string
  unit: string
  type: string
  from: string
  to: string
  days: number
  reason: string
  substitute: string
  submittedAt: string
  status: 'DEAN_PENDING' | 'HR_PENDING' | 'RECTOR_PENDING'
  // Enriched
  leaveType?: string
  destination?: string
  workDate?: string
  requestedCheckIn?: string | null
  requestedCheckOut?: string | null
  hasEvidence?: boolean
}

function PendingFacts({ item }: { item: PendingApprovalItem }) {
  const dateLabel =
    item.module === 'ATTENDANCE_ADJUSTMENT'
      ? 'Ngày công'
      : item.module === 'BUSINESS_TRIP'
      ? 'Thời gian công tác'
      : 'Thời gian nghỉ'
  const from = item.workDate || item.from
  const to = item.module === 'ATTENDANCE_ADJUSTMENT' ? '' : item.to
  const showRange = Boolean(from) && Boolean(to) && to !== from
  const hoursIn = formatClock(item.requestedCheckIn)
  const hoursOut = formatClock(item.requestedCheckOut)

  return (
    <div className="text-xs text-slate-600 space-y-1">
      {(from || to) && (
        <p>
          <strong className="text-slate-800">{dateLabel}:</strong> {from}
          {showRange ? ` → ${to}` : ''}
          {item.days > 0 ? (
            <>
              {' '}(<span className="font-bold text-brand-700">{item.days} ngày</span>)
            </>
          ) : null}
        </p>
      )}
      {item.reason ? (
        <p>
          <strong className="text-slate-800">{item.module === 'BUSINESS_TRIP' ? 'Mục đích:' : 'Lý do:'}</strong> {item.reason}
        </p>
      ) : null}
      {item.destination ? (
        <p>
          <strong className="text-slate-800">Địa điểm:</strong> {item.destination}
        </p>
      ) : null}
      {item.substitute ? (
        <p className="rounded-lg bg-emerald-50/80 border border-emerald-200 px-3 py-1.5 text-emerald-800 font-medium">
          <strong>Người thay thế:</strong> {item.substitute}
        </p>
      ) : null}
      {(hoursIn || hoursOut) && (
        <p>
          <strong className="text-slate-800">Giờ đề xuất:</strong> {hoursIn || '—'} → {hoursOut || '—'}
        </p>
      )}
      {item.hasEvidence ? (
        <p>
          <strong className="text-slate-800">Minh chứng:</strong> Có tệp đính kèm
        </p>
      ) : null}
    </div>
  )
}

export function Leave() {
  const { user } = useAuth()
  const rawRoles = user?.roles ?? []
  // Prefer business roles over technical SysAdmin (SysAdmin is not a leave approver).
  const role = rawRoles.includes('ROLE_RECTOR') ? 'RECTOR'
    : rawRoles.includes('ROLE_HR_OFFICER') ? 'HR_SPECIALIST'
    : rawRoles.includes('ROLE_UNIT_HEAD') ? 'DEAN'
    : rawRoles.includes('ROLE_SYSADMIN') ? 'SYSTEM_ADMIN'
    : 'LECTURER'

  const [modal, setModal] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [copyRequest, setCopyRequest] = useState<LeaveRequestDetailDto | null>(null)
  const [requests, setRequests] = useState<LeaveItem[]>([])
  const [deanPending, setDeanPending] = useState<PendingApprovalItem[]>([])
  const [hrPending, setHrPending] = useState<PendingApprovalItem[]>([])
  const [rectorPending, setRectorPending] = useState<PendingApprovalItem[]>([])

  const [activeTab, setActiveTab] = useState<string>(() => {
    if (role === 'DEAN') return 'dept_approvals'
    if (role === 'HR_SPECIALIST') return 'hr_confirm'
    if (role === 'RECTOR') return 'rector_approvals'
    return 'my_requests'
  })

  const [balance, setBalance] = useState({
    remaining: 0,
    carriedForward: 0,
    used: 0,
    pendingHold: 0,
  })
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionStepId, setActionStepId] = useState<string | null>(null)
  const [successToast, setSuccessToast] = useState<string | null>(null)
  const [errorToast, setErrorToast] = useState<string | null>(null)

  // Keep active tab in sync if user changes role via switcher
  // SysAdmin is technical-only — stay on my_requests, never Rector approval tabs.
  useEffect(() => {
    if (role === 'DEAN' && activeTab === 'my_requests') {
      setActiveTab('dept_approvals')
    } else if (role === 'HR_SPECIALIST' && activeTab === 'my_requests') {
      setActiveTab('hr_confirm')
    } else if (role === 'RECTOR' && activeTab === 'my_requests') {
      setActiveTab('rector_approvals')
    } else if (role === 'LECTURER' || role === 'SYSTEM_ADMIN') {
      setActiveTab('my_requests')
    }
  }, [role])

  const loadData = async () => {
    try {
      setLoading(true)
      setLoadError(null)
      const [balRes, reqRes, pendingRes] = await Promise.allSettled([
        authFetchJson('/api/v1/leave/balance/my'),
        authFetchJson('/api/v1/leave/requests/my'),
        role === 'DEAN' || role === 'HR_SPECIALIST' || role === 'RECTOR'
          ? authFetchJson('/api/v1/workflow/pending')
          : Promise.resolve({ data: [] }),
      ])

      if (balRes.status === 'fulfilled' && balRes.value?.data) {
        const b = balRes.value.data
        setBalance({
          remaining: Number(b.remaining ?? 0),
          carriedForward: Number(b.carriedForward ?? 0),
          used: Number(b.used ?? 0),
          pendingHold: Number(b.pendingHold ?? 0),
        })
      } else {
        setBalance({ remaining: 0, carriedForward: 0, used: 0, pendingHold: 0 })
      }

      if (reqRes.status === 'fulfilled' && Array.isArray(reqRes.value?.data)) {
        const mapped: LeaveItem[] = reqRes.value.data.map((r: any) => ({
          id: r.id,
          requester: r.employeeName || user?.fullName || user?.email || '—',
          position: user?.title || '',
          unit: user?.unitName || '',
          type: LEAVE_TYPE_LABELS[r.leaveType] || r.leaveType || 'Nghỉ phép',
          leaveType: r.leaveType,
          from: formatYmd(r.startDate),
          to: formatYmd(r.endDate),
          days: Number(r.totalDays ?? 0),
          reason: r.reason || '',
          substitute: r.substituteEmployeeName || '',
          substituteOk: Boolean(r.substituteEmployeeName),
          status: mapBackendLeaveStatus(r.status),
          rawStatus: r.status,
        }))
        setRequests(mapped)
      } else {
        setRequests([])
        if (reqRes.status === 'rejected') {
          setLoadError(reqRes.reason?.message || 'Không thể tải danh sách đơn nghỉ phép.')
        }
      }

      if (pendingRes.status === 'fulfilled' && Array.isArray(pendingRes.value?.data)) {
        const mappedPending: PendingApprovalItem[] = pendingRes.value.data
          .filter((t: any) => t.module === 'LEAVE' || t.module === 'BUSINESS_TRIP' || t.module === 'ATTENDANCE_ADJUSTMENT')
          .map((t: any) => {
            const leaveType = String(readPayloadField(t, ['leaveType']) || '')
            const startRaw = readPayloadField(t, ['startDate', 'fromDate', 'from'])
            const endRaw = readPayloadField(t, ['endDate', 'toDate', 'to'])
            const workRaw = readPayloadField(t, ['workDate'])
            const totalRaw = readPayloadField(t, ['totalDays', 'days'])
            const reasonRaw = readPayloadField(t, ['reason', 'purpose'])
            const substituteRaw = readPayloadField(t, ['substituteName', 'substituteEmployeeName', 'substitute'])
            const summary = isGenericWorkflowSummary(t.summary) ? '' : String(t.summary || '')
            const days = totalRaw === undefined ? Number.NaN : Number(totalRaw)
            return {
            id: String(t.recordId || t.stepId).slice(0, 8).toUpperCase(),
            recordId: t.recordId,
            stepId: t.stepId,
            module: t.module,
            requesterCode: String(readPayloadField(t, ['requesterCode', 'employeeCode']) || ''),
            requesterName: String(readPayloadField(t, ['requesterName', 'employeeName', 'fullName']) || ''),
            position: String(readPayloadField(t, ['position', 'title']) || ''),
            unit: String(readPayloadField(t, ['unitName', 'unit']) || ''),
            type: t.module === 'BUSINESS_TRIP'
              ? 'Công tác'
              : t.module === 'ATTENDANCE_ADJUSTMENT'
              ? 'Giải trình công'
              : (LEAVE_TYPE_LABELS[leaveType] || leaveType || 'Nghỉ phép'),
            from: formatYmd(String(startRaw || workRaw || '')) ,
            to: formatYmd(String(endRaw || workRaw || '')),
            days: Number.isFinite(days) ? days : 0,
            reason: String(reasonRaw || summary || ''),
            substitute: substituteRaw ? String(substituteRaw) : '',
            submittedAt: formatVnDateTime(t.createdAt),
            status:
              role === 'HR_SPECIALIST'
                ? 'HR_PENDING'
                : role === 'RECTOR'
                ? 'RECTOR_PENDING'
                : 'DEAN_PENDING',
            leaveType: leaveType || undefined,
            destination: readPayloadField(t, ['destination']) ? String(readPayloadField(t, ['destination'])) : undefined,
            workDate: workRaw ? formatYmd(String(workRaw)) : undefined,
            requestedCheckIn: (readPayloadField(t, ['requestedCheckIn', 'adjustedCheckIn', 'checkIn']) as string | null) ?? null,
            requestedCheckOut: (readPayloadField(t, ['requestedCheckOut', 'adjustedCheckOut', 'checkOut']) as string | null) ?? null,
            hasEvidence: Boolean(readPayloadField(t, ['hasEvidence', 'evidence', 'evidenceFilename'])),
          }})
        if (role === 'DEAN') setDeanPending(mappedPending)
        if (role === 'HR_SPECIALIST') setHrPending(mappedPending)
        if (role === 'RECTOR') setRectorPending(mappedPending)
      }
    } catch (e: any) {
      setLoadError(e?.message || 'Lỗi kết nối máy chủ.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [role])

  const handleCreated = async (newReq: LeaveItem) => {
    await loadData()
    setSuccessToast(
      `Đơn ${newReq.id.slice(0, 8).toUpperCase()} đã được gửi thành công và đang chuyển cấp phê duyệt.`
    )
    setTimeout(() => setSuccessToast(null), 6000)
  }

  const handleCancelMyRequest = async (id: string) => {
    try {
      setErrorToast(null)
      await authFetchJson(`/api/v1/leave/requests/${id}/cancel`, { method: 'POST', body: JSON.stringify({}) })
      await loadData()
      setSuccessToast('Đã hủy đơn xin nghỉ phép và hoàn trả số ngày tạm giữ.')
      setTimeout(() => setSuccessToast(null), 5000)
    } catch (e: any) {
      setErrorToast(e?.message || 'Không thể hủy đơn xin nghỉ phép.')
    }
  }

  const handleWorkflowStepAction = async (
    item: PendingApprovalItem,
    action: 'approve' | 'return' | 'reject',
    successMessage: string
  ) => {
    try {
      setActionStepId(item.stepId)
      setErrorToast(null)
      if (action === 'approve') {
        await authFetchJson(`/api/v1/workflow/steps/${item.stepId}/approve`, {
          method: 'POST',
          body: JSON.stringify({ comment: 'Đồng ý phê duyệt' }),
        })
      } else {
        const promptLabel = action === 'reject' ? 'từ chối' : 'yêu cầu bổ sung'
        const reason = window.prompt(`Nhập lý do ${promptLabel} cho ${item.requesterName} (tối thiểu 3 ký tự):`)
        if (!reason || reason.trim().length < 3) {
          if (reason !== null) {
            setErrorToast(`Vui lòng nhập lý do ${promptLabel} tối thiểu 3 ký tự.`)
          }
          return
        }
        const endpoint = action === 'reject' ? 'reject' : 'return'
        await authFetchJson(`/api/v1/workflow/steps/${item.stepId}/${endpoint}`, {
          method: 'POST',
          body: JSON.stringify({ reason: reason.trim() }),
        })
      }
      setDeanPending((prev) => prev.filter((x) => x.stepId !== item.stepId))
      setHrPending((prev) => prev.filter((x) => x.stepId !== item.stepId))
      setRectorPending((prev) => prev.filter((x) => x.stepId !== item.stepId))
      setSuccessToast(successMessage)
      setTimeout(() => setSuccessToast(null), 5000)
    } catch (e: any) {
      setErrorToast(e?.message || 'Thao tác phê duyệt thất bại.')
    } finally {
      setActionStepId(null)
    }
  }

  const handleDeanApprove = (item: PendingApprovalItem) =>
    handleWorkflowStepAction(
      item,
      'approve',
      `Đã phê duyệt đơn ${item.id} của ${item.requesterName}. Hồ sơ đã chuyển cấp tiếp theo.`
    )

  const handleDeanReturn = (item: PendingApprovalItem) =>
    handleWorkflowStepAction(
      item,
      'return',
      `Đã gửi yêu cầu bổ sung thông tin tới ${item.requesterName} (${item.id}).`
    )

  const handleDeanReject = (item: PendingApprovalItem) =>
    handleWorkflowStepAction(
      item,
      'reject',
      `Đã từ chối đơn ${item.id} của ${item.requesterName}.`
    )

  const handleHrConfirm = (item: PendingApprovalItem) =>
    handleWorkflowStepAction(
      item,
      'approve',
      `Đã xác nhận & ghi nhận vào Sổ cái nghỉ phép cho ${item.requesterName} (${item.id}).`
    )

  const handleHrReturn = (item: PendingApprovalItem) =>
    handleWorkflowStepAction(
      item,
      'return',
      `Đã trả lại hồ sơ và yêu cầu ${item.requesterName} bổ sung (${item.id}).`
    )

  const handleHrReject = (item: PendingApprovalItem) =>
    handleWorkflowStepAction(
      item,
      'reject',
      `Đã từ chối đơn ${item.id} của ${item.requesterName}.`
    )

  const handleRectorApprove = (item: PendingApprovalItem) =>
    handleWorkflowStepAction(
      item,
      'approve',
      `Hiệu trưởng đã phê duyệt hồ sơ của ${item.requesterName} (${item.id}).`
    )

  const handleRectorReturn = (item: PendingApprovalItem) =>
    handleWorkflowStepAction(
      item,
      'return',
      `Đã trả lại hồ sơ và yêu cầu ${item.requesterName} bổ sung (${item.id}).`
    )

  const handleRectorReject = (item: PendingApprovalItem) =>
    handleWorkflowStepAction(
      item,
      'reject',
      `Hiệu trưởng đã từ chối hồ sơ của ${item.requesterName} (${item.id}).`
    )

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Dynamic Header tailored to role */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-line pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="rounded bg-brand-50 px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-brand-700 border border-brand-200">
              {(role === 'LECTURER' || role === 'SYSTEM_ADMIN') && 'Sổ Phép Viên Chức'}
              {role === 'DEAN' && 'Phê Duyệt Cấp Khoa'}
              {role === 'HR_SPECIALIST' && 'Nghiệp Vụ Sổ Phép TCHC'}
              {role === 'RECTOR' && 'Ban Giám Hiệu Phê Duyệt'}
            </span>
            <span className="text-xs text-muted">
              {(role === 'LECTURER' || role === 'SYSTEM_ADMIN') && `${user?.fullName || user?.email || 'Cán bộ giảng viên'}`}
              {role === 'DEAN' && `${user?.fullName || user?.email || 'Trưởng đơn vị'}`}
              {role === 'HR_SPECIALIST' && `${user?.fullName || user?.email || 'Chuyên viên TCHC'}`}
              {role === 'RECTOR' && `${user?.fullName || user?.email || 'Ban Giám Hiệu'}`}
            </span>
          </div>

          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">
            {(role === 'LECTURER' || role === 'SYSTEM_ADMIN') && 'Sổ Phép & Đăng Ký Nghỉ Cá Nhân'}
            {role === 'DEAN' && 'Quản Lý & Phê Duyệt Phép — Khoa Kiến Trúc'}
            {role === 'HR_SPECIALIST' && 'Trung Tâm Quản Lý Sổ Phép & Quyết Toán Nghỉ Toàn Trường'}
            {role === 'RECTOR' && 'Giám Sát Hiện Diện & Phê Duyệt Công Tác Ban Giám Hiệu'}
          </h1>
          <p className="text-xs sm:text-sm text-muted">
            {(role === 'LECTURER' || role === 'SYSTEM_ADMIN') && 'Theo dõi số dư ngày phép, đăng ký nghỉ bù/phép năm và theo dõi luồng duyệt điện tử'}
            {role === 'DEAN' && 'Thẩm định hồ sơ nghỉ phép, lịch dạy thay và cử công tác chuyên môn của CBGV Khoa Kiến trúc'}
            {role === 'HR_SPECIALIST' && 'Quyết toán trừ phép, tính công nghỉ không hưởng lương và lưu vết Sổ cái điện tử (Double-Entry Ledger)'}
            {role === 'RECTOR' && 'Phê duyệt các đoàn công tác nước ngoài, hội thảo quốc tế và đơn xin nghỉ của Trưởng đơn vị'}
          </p>
        </div>

        {/* Role-specific Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Action for Lecturer & Dean personal */}
          <Link href="/trips?new=1" className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-slate-50">
            <Plus size={15} /> Đăng ký công tác
          </Link>
          <Button
            onClick={() => { setCopyRequest(null); setModal(true) }}
          >
            <Plus size={15} /> Tạo đơn xin nghỉ phép
          </Button>
        </div>
      </div>

      {successToast && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-800 shadow-2xs">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
            <span className="text-xs sm:text-sm font-medium">{successToast}</span>
          </div>
          <button type="button" aria-label="Đóng thông báo thành công" onClick={() => setSuccessToast(null)} className="text-emerald-600 hover:text-emerald-900">
            <X size={16} />
          </button>
        </div>
      )}

      {(errorToast || loadError) && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-rose-800 shadow-2xs">
          <div className="flex items-center gap-2.5">
            <AlertCircle size={18} className="text-rose-600 shrink-0" />
            <span className="text-xs sm:text-sm font-medium">{errorToast || loadError}</span>
          </div>
          <button
            type="button"
            aria-label="Đóng thông báo lỗi"
            onClick={() => {
              setErrorToast(null)
              setLoadError(null)
            }}
            className="text-rose-600 hover:text-rose-900"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Role-adaptive Tabs */}
      {role === 'DEAN' && (
        <Tabs
          activeTab={activeTab}
          onChange={setActiveTab}
          tabs={[
            { id: 'dept_approvals', label: 'Chờ Cấp Khoa Phê Duyệt', count: deanPending.length },
            { id: 'my_requests', label: 'Sổ Phép Cá Nhân Trưởng Khoa', count: requests.length },
          ]}
        />
      )}

      {role === 'HR_SPECIALIST' && (
        <Tabs
          activeTab={activeTab}
          onChange={setActiveTab}
          tabs={[
            { id: 'hr_confirm', label: 'Chờ TCHC Xác Nhận & Trừ Phép', count: hrPending.length },
            { id: 'ledger_all', label: 'Sổ cái nghỉ phép toàn trường' },
            { id: 'my_requests', label: 'Đơn Cá Nhân Chuyên Viên', count: requests.length },
          ]}
        />
      )}

      {role === 'RECTOR' && (
        <Tabs
          activeTab={activeTab}
          onChange={setActiveTab}
          tabs={[
            { id: 'rector_approvals', label: 'Đoàn Công Tác & Trưởng Đơn Vị Xin Nghỉ', count: rectorPending.length },
            { id: 'my_requests', label: 'Lịch Công Tác Cá Nhân', count: requests.length },
          ]}
        />
      )}

      {/* VIEW 1: DEAN APPROVALS TAB */}
      {role === 'DEAN' && activeTab === 'dept_approvals' && (
        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <div>
              <h3 className="text-base font-bold text-ink flex items-center gap-2">
                <Users size={18} className="text-brand-600" />
                Hồ Sơ Nghỉ Phép & Công Tác Của CBGV Khoa Kiến Trúc
              </h3>
              <p className="text-xs text-muted mt-0.5">
                Trưởng khoa kiểm tra tính hợp lệ về lịch giảng dạy thay trước khi chuyển Phòng TCHC
              </p>
            </div>
            <Badge tone="ochre">{deanPending.length} hồ sơ chờ duyệt</Badge>
          </div>

          <div className="space-y-4">
            {deanPending.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-line bg-white p-5 shadow-2xs hover:border-brand-300 transition-colors"
              >
                <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                        {item.id}
                      </span>
                      <Badge tone={item.type.includes('Công tác') ? 'info' : 'warning'}>{item.type}</Badge>
                      <span className="text-xs text-muted">{item.submittedAt}</span>
                    </div>

                    <div className="flex items-baseline gap-2">
                      <h4 className="text-base font-bold text-ink">{item.requesterName || '—'}</h4>
                      <span className="text-xs text-muted">
                        {item.requesterCode ? `(${item.requesterCode})` : ''}{item.position ? ` · ${item.position}` : ''}
                      </span>
                    </div>

                    <PendingFacts item={item} />
                  </div>

                  <div className="flex sm:flex-col gap-2 shrink-0">
                    <Button
                      size="sm"
                      className="bg-emerald-600 hover:bg-emerald-700 text-white"
                      disabled={actionStepId !== null}
                      onClick={() => handleDeanApprove(item)}
                    >
                      <Check size={14} /> Duyệt chuyển TCHC
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-amber-600 hover:bg-amber-50 border-amber-200"
                      disabled={actionStepId !== null}
                      onClick={() => handleDeanReturn(item)}
                    >
                      Trả lại (bổ sung)
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-rose-600 hover:bg-rose-50 border-rose-200"
                      disabled={actionStepId !== null}
                      onClick={() => handleDeanReject(item)}
                    >
                      Từ chối
                    </Button>
                    {item.module === 'LEAVE' && <Button size="sm" variant="outline" onClick={() => setDetailId(item.recordId)}>Xem hồ sơ</Button>}
                  </div>
                </div>
              </div>
            ))}

            {deanPending.length === 0 && (
              <div className="py-12 text-center text-sm text-muted">
                <CheckCircle2 size={32} className="mx-auto text-emerald-500 mb-2" />
                Hiện tại không có hồ sơ nào của Khoa Kiến trúc cần phê duyệt.
              </div>
            )}
          </div>
        </Card>
      )}

      {/* VIEW 2: HR CONFIRMATION TAB */}
      {role === 'HR_SPECIALIST' && activeTab === 'hr_confirm' && (
        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <div>
              <h3 className="text-base font-bold text-ink flex items-center gap-2">
                <FileCheck size={18} className="text-brand-600" />
                Hồ Sơ Đã Qua Cấp Khoa — Chờ Phòng TCHC Xác Nhận & Cập Nhật Sổ Lương
              </h3>
              <p className="text-xs text-muted mt-0.5">
                Đối soát minh chứng, chốt số ngày trừ phép năm hoặc ghi nhận nghỉ không lương vào kỳ lương tháng 9/2026
              </p>
            </div>
            <Badge tone="ochre">{hrPending.length} hồ sơ chờ chốt</Badge>
          </div>

          <div className="space-y-4">
            {hrPending.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-line bg-white p-5 shadow-2xs hover:border-brand-300 transition-colors"
              >
                <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                        {item.id}
                      </span>
                      <span className="text-xs font-semibold text-brand-700 bg-brand-50 border border-brand-200 px-2 py-0.5 rounded">
                        {item.unit}
                      </span>
                      <Badge tone="success">Trưởng đơn vị đã ký duyệt</Badge>
                    </div>

                    <div className="flex items-baseline gap-2">
                      <h4 className="text-base font-bold text-ink">{item.requesterName || '—'}</h4>
                      <span className="text-xs text-muted">
                        {item.requesterCode ? `(${item.requesterCode})` : ''}{item.position ? ` · ${item.position}` : ''}
                      </span>
                    </div>

                    <PendingFacts item={item} />
                  </div>

                  <div className="flex sm:flex-col gap-2 shrink-0">
                    <Button
                      size="sm"
                      className="bg-brand-600 hover:bg-brand-700 text-white"
                      disabled={actionStepId !== null}
                      onClick={() => handleHrConfirm(item)}
                    >
                      <CheckCircle2 size={14} /> Chốt Trừ Sổ Phép
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-amber-600 hover:bg-amber-50 border-amber-200"
                      disabled={actionStepId !== null}
                      onClick={() => handleHrReturn(item)}
                    >
                      Trả lại (bổ sung)
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-rose-600 hover:bg-rose-50 border-rose-200"
                      disabled={actionStepId !== null}
                      onClick={() => handleHrReject(item)}
                    >
                      Từ chối
                    </Button>
                    {item.module === 'LEAVE' && <Button size="sm" variant="outline" onClick={() => setDetailId(item.recordId)}>Xem hồ sơ</Button>}
                  </div>
                </div>
              </div>
            ))}

            {hrPending.length === 0 && (
              <div className="py-12 text-center text-sm text-muted">
                <CheckCircle2 size={32} className="mx-auto text-emerald-500 mb-2" />
                Toàn bộ hồ sơ nghỉ phép đã được chốt và đồng bộ vào Bảng lương NĐ 85!
              </div>
            )}
          </div>
        </Card>
      )}

      {role === 'HR_SPECIALIST' && activeTab === 'ledger_all' && <SchoolLeaveLedger />}

      {/* VIEW 4: RECTOR APPROVAL TAB */}
      {role === 'RECTOR' && activeTab === 'rector_approvals' && (
        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <div>
              <h3 className="text-base font-bold text-ink flex items-center gap-2">
                <ShieldCheck size={18} className="text-brand-600" />
                Hồ Sơ Đoàn Ra Nước Ngoài & Đơn Xin Phép Lãnh Đạo Đơn Vị
              </h3>
              <p className="text-xs text-muted mt-0.5">
                Ký số quyết định cử công tác chuyên môn theo quy định quản lý viên chức đại học tự chủ
              </p>
            </div>
            <Badge tone="ochre">{rectorPending.length} hồ sơ chờ ký số</Badge>
          </div>

          <div className="space-y-4">
            {rectorPending.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-line bg-white p-5 shadow-2xs hover:border-brand-300 transition-colors"
              >
                <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                        {item.id}
                      </span>
                      <Badge tone="info">{item.type}</Badge>
                      <span className="text-xs text-muted">{item.submittedAt}</span>
                    </div>

                    <div className="flex items-baseline gap-2">
                      <h4 className="text-base font-bold text-ink">{item.requesterName || '—'}</h4>
                      <span className="text-xs text-muted">
                        {item.requesterCode ? `(${item.requesterCode})` : ''}
                        {item.position ? ` · ${item.position}` : ''}
                        {item.unit ? ` · ${item.unit}` : ''}
                      </span>
                    </div>

                    <PendingFacts item={item} />
                  </div>

                  <div className="flex sm:flex-col gap-2 shrink-0">
                    <Button
                      size="sm"
                      className="bg-brand-600 hover:bg-brand-700 text-white"
                      disabled={actionStepId !== null}
                      onClick={() => handleRectorApprove(item)}
                    >
                      <ShieldCheck size={14} /> Phê duyệt hồ sơ
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-amber-600 hover:bg-amber-50 border-amber-200"
                      disabled={actionStepId !== null}
                      onClick={() => handleRectorReturn(item)}
                    >
                      Trả lại (bổ sung)
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-rose-600 hover:bg-rose-50 border-rose-200"
                      disabled={actionStepId !== null}
                      onClick={() => handleRectorReject(item)}
                    >
                      Từ chối
                    </Button>
                    {item.module === 'LEAVE' && <Button size="sm" variant="outline" onClick={() => setDetailId(item.recordId)}>Xem hồ sơ</Button>}
                  </div>
                </div>
              </div>
            ))}

            {rectorPending.length === 0 && (
              <div className="py-12 text-center text-sm text-muted">
                <CheckCircle2 size={32} className="mx-auto text-emerald-500 mb-2" />
                Hiện không có hồ sơ đoàn công tác nào chờ Hiệu trưởng ký số.
              </div>
            )}
          </div>
        </Card>
      )}

      {/* VIEW 5: PERSONAL LEAVE VIEW (MY_REQUESTS) - FOR LECTURER & ALL PERSONAL USE */}
      {(role === 'LECTURER' || activeTab === 'my_requests') && (
        <div className="space-y-6">
          {/* Metric cards */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Metric
              label="Số dư phép năm"
              value={balance.remaining.toFixed(1)}
              unit="/ 12 ngày"
              progress={balance.remaining / 12}
            />
            <Metric
              label="Phép chuyển năm trước"
              value={balance.carriedForward.toFixed(1)}
              unit="ngày"
              tag={<Badge tone="warning">Hết hạn 31/03</Badge>}
            />
            <Metric label="Đã sử dụng" value={balance.used.toFixed(1)} unit="ngày" />
            <Metric
              label="Đơn đang chờ duyệt"
              value={requests.filter((r) => r.status === 'approving' || r.status === 'submitted').length.toString()}
              unit="đơn"
              tag={
                <Badge tone="ochre">
                  <AlertTriangle size={11} /> Cần theo dõi
                </Badge>
              }
            />
          </div>

          {/* My requests list */}
          <Card className="p-6">
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-ink">Lịch Sử Đơn Từ & Tiến Trình Phê Duyệt</h3>
                <p className="text-xs text-muted">Mở hồ sơ để xem các bước duyệt và phản hồi.</p>
              </div>
              {loading && (
                <span className="flex items-center gap-1.5 text-xs text-muted">
                  <Loader2 size={13} className="animate-spin text-brand-500" /> Đang đồng bộ...
                </span>
              )}
            </div>

            <div className="space-y-5">
              {requests.map((r) => (
                <div key={r.id} className="rounded-xl border border-line p-4 transition-all hover:border-brand-200">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-[13px] font-medium text-slate-500">
                        {r.id.length > 12 ? r.id.substring(0, 8).toUpperCase() : r.id}
                      </span>
                      <Badge tone="info">{r.type}</Badge>
                      <span className="text-[13px] text-muted">
                        {r.from} → {r.to} · {r.days} ngày
                      </span>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => setDetailId(r.id)}>Xem hồ sơ</Button>
                    {(r.rawStatus === 'PENDING' || r.rawStatus === 'APPROVED') && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs text-rose-600 border-rose-200 hover:bg-rose-50"
                        onClick={() => handleCancelMyRequest(r.id)}
                      >
                        {r.rawStatus === 'APPROVED' ? 'Hủy đơn đã duyệt' : 'Hủy đơn'}
                      </Button>
                    )}
                    {r.status === 'done' ? (
                      <Badge tone="success">Hoàn thành</Badge>
                    ) : r.status === 'rejected' ? (
                      <Badge tone="danger">{r.rawStatus === 'RETURNED' ? 'Yêu cầu bổ sung' : r.rawStatus === 'CANCELLED' ? 'Đã hủy' : 'Đã từ chối'}</Badge>
                    ) : (
                      <Badge tone="warning">Đang xử lý</Badge>
                    )}
                  </div>
                </div>
              ))}
              {requests.length === 0 && (
                <div className="py-10 text-center text-[13px] text-muted">
                  Bạn chưa có đơn xin nghỉ phép hay công tác nào.
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* Create Modal */}
      {detailId && <LeaveRequestDetails id={detailId} employeeId={user?.employeeId} onClose={() => setDetailId(null)}
        onCopy={(detail) => { setCopyRequest(detail); setDetailId(null); setModal(true) }} />}
      {modal && (
        <LeaveModal
          employeeId={user?.employeeId}
          copyRequest={copyRequest}
          onClose={() => setModal(false)}
          onSuccess={(newReq) => {
            handleCreated(newReq)
            setModal(false)
          }}
        />
      )}
    </div>
  )
}

function Metric({
  label,
  value,
  unit,
  progress,
  tag,
}: {
  label: string
  value: string
  unit: string
  progress?: number
  tag?: React.ReactNode
}) {
  return (
    <Card className="p-5 transition-shadow duration-150 hover:shadow-[0_4px_6px_-1px_rgba(0,0,0,0.07)]">
      <div className="mb-3 flex items-start justify-between">
        <span className="text-[13px] font-medium text-muted">{label}</span>
        {tag}
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className="text-[32px] font-bold leading-none text-ink">{value}</span>
        <span className="text-[13px] text-muted">{unit}</span>
      </div>
      {progress !== undefined && (
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }} />
        </div>
      )}
    </Card>
  )
}

interface SchoolLedgerEntry {
  id: string
  employeeCode: string
  fullName: string
  action: string
  amount: number
  balanceAfter: number
  createdAt: string
}

const LEDGER_ACTION_LABELS: Record<string, string> = {
  GRANT_ANNUAL: 'Cấp phép năm', CARRY_FORWARD: 'Chuyển phép', HOLD: 'Tạm giữ',
  USE: 'Sử dụng', RESTORE: 'Hoàn lại', REVERSAL: 'Hoàn trả (hủy đơn đã duyệt)', EXPIRE: 'Hết hạn',
}

function saveDownload(data: Blob, name: string) {
  const url = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

function LeaveRequestDetails({ id, employeeId, onClose, onCopy }: {
  id: string; employeeId?: string | null; onClose: () => void; onCopy: (detail: LeaveRequestDetailDto) => void
}) {
  const [detail, setDetail] = useState<LeaveRequestDetailDto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    authFetchJson(`/api/v1/leave/requests/${id}`, { signal: controller.signal })
      .then((json) => { if (!controller.signal.aborted) setDetail(json.data) })
      .catch((err) => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [id])

  const downloadEvidence = async (filename: string) => {
    setDownloading(true)
    setError(null)
    try {
      const res = await fetch(`/api/v1/leave/requests/${id}/evidence`, { credentials: 'include', headers: getAuthHeaders() })
      if (!res.ok) throw new Error('Không thể tải tệp minh chứng. Vui lòng thử lại.')
      saveDownload(await res.blob(), filename)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải tệp minh chứng.')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <RecordDialog labelledBy="leave-details-title" onClose={onClose} className={LEAVE_DIALOG_CLASS}>
      <div className="space-y-4 p-6">
        <div className="flex justify-between gap-3">
          <h3 id="leave-details-title" className="font-bold text-ink">Chi tiết đơn nghỉ phép</h3>
          <Button size="sm" variant="ghost" aria-label="Đóng chi tiết đơn" onClick={onClose}><X size={16} /></Button>
        </div>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        {!detail && !error && <p role="status" className="text-sm text-muted">Đang tải hồ sơ…</p>}
        {detail && (
          <div className="space-y-3 text-sm text-slate-700">
            <p><strong>{detail.employeeName}</strong> · {LEAVE_TYPE_LABELS[detail.leaveType]}</p>
            <p>{detail.startDate} → {detail.endDate} · {detail.totalDays.toLocaleString('vi-VN')} ngày</p>
            <p className="whitespace-pre-wrap break-words">{detail.reason}</p>
            {detail.substituteEmployeeName && <p>Người dạy thay / bàn giao · {detail.substituteEmployeeName}</p>}
            {detail.workflow && detail.workflow.steps.length > 0 && (
              <ol className="space-y-2" aria-label="Tiến trình phê duyệt">
                {detail.workflow.steps.map((step) => (
                  <li key={step.id} className="rounded-lg bg-slate-50 p-3">
                    <p className="font-medium">{step.stepName}</p>
                    <p>{WORKFLOW_STEP_LABELS[step.status]}</p>
                    {step.comment && <p className="whitespace-pre-wrap break-words">{step.comment}</p>}
                  </li>
                ))}
              </ol>
            )}
            {detail.evidenceFilename && (
              <Button size="sm" variant="outline" loading={downloading} onClick={() => downloadEvidence(detail.evidenceFilename!)}>
                <Download size={14} /> Tải minh chứng
              </Button>
            )}
            {detail.status === 'RETURNED' && detail.employeeId === employeeId && (
              <Button size="sm" variant="outline" onClick={() => onCopy(detail)}>Dùng thông tin để tạo đơn mới</Button>
            )}
          </div>
        )}
      </div>
    </RecordDialog>
  )
}

function SchoolLeaveLedger() {
  const currentYear = Number(getVnDateStr().slice(0, 4))
  const [year, setYear] = useState(currentYear)
  const [page, setPage] = useState(1)
  const [data, setData] = useState<{ entries: SchoolLedgerEntry[]; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const limit = 20

  useEffect(() => {
    const controller = new AbortController()
    setError(null)
    setData(null)
    authFetchJson(`/api/v1/leave/ledger?year=${year}&page=${page}&limit=${limit}`, { signal: controller.signal })
      .then((json) => { if (!controller.signal.aborted) setData(json.data) })
      .catch((err) => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [year, page])

  const handleExport = async () => {
    setExporting(true)
    setError(null)
    try {
      const res = await fetch(`/api/v1/leave/ledger/export?year=${year}`, { credentials: 'include', headers: getAuthHeaders() })
      if (!res.ok) throw new Error('Không thể xuất sổ phép. Vui lòng thử lại.')
      saveDownload(await res.blob(), `so-phep-${year}.csv`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xuất sổ phép.')
    } finally {
      setExporting(false)
    }
  }

  return (
    <Card className="space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <h3 className="flex items-center gap-2 font-bold text-ink"><FileSpreadsheet size={18} /> Sổ cái nghỉ phép toàn trường</h3>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" aria-label="Xem năm trước" disabled={year <= 2000} onClick={() => { setYear(year - 1); setPage(1) }}>‹</Button>
          <span>Năm {year}</span>
          <Button size="sm" variant="outline" aria-label="Xem năm sau" disabled={year >= 2100} onClick={() => { setYear(year + 1); setPage(1) }}>›</Button>
          <Button size="sm" variant="outline" loading={exporting} disabled={!data?.total} onClick={handleExport}>
            <Download size={14} /> Xuất CSV
          </Button>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {!error && !data && <p role="status" className="text-sm text-muted">Đang tải biến động sổ phép…</p>}
      {data?.total === 0 && <p className="text-sm text-muted">Chưa có biến động sổ phép trong năm {year}.</p>}
      {data && data.total > 0 && (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-slate-50 text-slate-600">
                <tr>{['Mã CBGV', 'Họ và tên', 'Biến động', 'Số ngày', 'Số dư sau biến động', 'Ngày ghi nhận'].map((label) => (
                  <th key={label} scope="col" className="px-3 py-2.5">{label}</th>
                ))}</tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-3 py-2.5 font-mono">{entry.employeeCode}</td>
                    <td className="px-3 py-2.5">{entry.fullName}</td>
                    <td className="px-3 py-2.5">{LEDGER_ACTION_LABELS[entry.action] || entry.action}</td>
                    <td className="px-3 py-2.5 tabular-nums">{entry.amount.toLocaleString('vi-VN')}</td>
                    <td className="px-3 py-2.5 tabular-nums">{entry.balanceAfter.toLocaleString('vi-VN')}</td>
                    <td className="px-3 py-2.5">{formatVnDateTime(entry.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.total > limit && (
            <div className="flex items-center justify-end gap-2 text-xs">
              <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Trang trước</Button>
              <span>Trang {page}/{Math.ceil(data.total / limit)}</span>
              <Button size="sm" variant="outline" disabled={page * limit >= data.total} onClick={() => setPage(page + 1)}>Trang sau</Button>
            </div>
          )}
        </>
      )}
    </Card>
  )
}

function LeaveModal({
  employeeId,
  copyRequest,
  onClose,
  onSuccess,
}: {
  employeeId?: string | null
  copyRequest: LeaveRequestDetailDto | null
  onClose: () => void
  onSuccess: (req: LeaveItem) => void
}) {
  const [leaveType, setLeaveType] = useState<string>(copyRequest?.leaveType ?? 'ANNUAL')
  const [startDate, setStartDate] = useState(() => copyRequest?.startDate ?? getVnDateStr(0))
  const [endDate, setEndDate] = useState(() => copyRequest?.endDate ?? getVnDateStr(1))
  const [isHalfDay, setIsHalfDay] = useState(copyRequest?.totalDays === 0.5)
  const [reason, setReason] = useState(copyRequest?.reason ?? '')
  const [substitute, setSubstitute] = useState<{ id: string; name: string } | null>(() =>
    copyRequest?.substituteEmployeeId && copyRequest.substituteEmployeeName
      ? { id: copyRequest.substituteEmployeeId, name: copyRequest.substituteEmployeeName } : null,
  )
  const [evidence, setEvidence] = useState<File | null>(null)
  const [substituteSearch, setSubstituteSearch] = useState('')
  const [substituteOptions, setSubstituteOptions] = useState<Array<{ id: string; fullName: string; employeeCode: string }>>([])
  const [substituteError, setSubstituteError] = useState<string | null>(null)
  const [dayCount, setDayCount] = useState<{ query: string; count: number } | null>(null)
  const [dayCountError, setDayCountError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const effectiveEndDate = isHalfDay ? startDate : endDate
  const dayCountQuery = startDate && effectiveEndDate >= startDate
    ? new URLSearchParams({ leaveType, startDate, endDate: effectiveEndDate }).toString()
    : ''
  const calendarDays = dayCount?.query === dayCountQuery ? dayCount.count : null
  const totalDays = calendarDays && isHalfDay ? 0.5 : calendarDays

  useEffect(() => {
    if (!dayCountQuery) return
    const controller = new AbortController()
    setDayCountError(null)
    authFetchJson(`/api/v1/leave/day-count?${dayCountQuery}`, { signal: controller.signal })
      .then((json) => setDayCount({ query: dayCountQuery, count: json.data.days }))
      .catch((err) => { if (!controller.signal.aborted) setDayCountError(err.message) })
    return () => controller.abort()
  }, [dayCountQuery])

  useEffect(() => {
    const controller = new AbortController()
    setSubstituteOptions([])
    setSubstituteError(null)
    const term = substituteSearch.trim()
    if (term.length < 2) return
    const timeout = setTimeout(() => {
      const params = new URLSearchParams({ search: term })
      authFetchJson(`/api/v1/leave/substitutes?${params}`, { signal: controller.signal })
        .then((json) => { if (!controller.signal.aborted) setSubstituteOptions(json.data) })
        .catch((err) => { if (!controller.signal.aborted) setSubstituteError(err.message) })
    }, 250)
    return () => { clearTimeout(timeout); controller.abort() }
  }, [substituteSearch, employeeId])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reason.trim() || reason.trim().length < 5) {
      setError('Vui lòng nhập lý do nghỉ phép (tối thiểu 5 ký tự)')
      return
    }

    if (effectiveEndDate < startDate) {
      setError('Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.')
      return
    }

    if (!totalDays || totalDays > 365) {
      setError(totalDays === null ? 'Chưa xác định được số ngày nghỉ.' : 'Chọn khoảng thời gian có từ 0,5 đến 365 ngày nghỉ.')
      return
    }
    setLoading(true)
    setError(null)

    try {
      const data = JSON.stringify({
        leaveType, startDate, endDate: effectiveEndDate, totalDays, reason: reason.trim(),
        substituteEmployeeId: substitute?.id ?? null,
      })
      let body: string | FormData = data
      if (evidence) {
        body = new FormData()
        body.set('request', data)
        body.set('evidence', evidence)
      }
      const json = await authFetchJson('/api/v1/leave/requests', {
        method: 'POST',
        body,
      })

      const created = json?.data
      const newRequest: LeaveItem = {
        id: created?.id || '',
        requester: created?.employeeName || 'Cá nhân',
        position: 'CBGV',
        unit: 'Đơn vị',
        type: LEAVE_TYPE_LABELS[leaveType] || leaveType,
        from: created?.startDate || startDate,
        to: created?.endDate || effectiveEndDate,
        days: Number(created?.totalDays ?? totalDays),
        reason: created?.reason || reason.trim(),
        substitute: created?.substituteEmployeeName || '—',
        substituteOk: Boolean(created?.substituteEmployeeName),
        status: mapBackendLeaveStatus(created?.status || 'PENDING'),
        rawStatus: created?.status || 'PENDING',
      }

      onSuccess(newRequest)
    } catch (err: any) {
      setError(err?.message || 'Có lỗi khi gửi đơn. Vui lòng thử lại.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <RecordDialog labelledBy="leave-create-title" onClose={() => { if (!loading) onClose() }} className={LEAVE_DIALOG_CLASS}>
      <div>
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h3 id="leave-create-title" className="text-[17px] font-semibold text-ink">
            Tạo đơn xin nghỉ phép
          </h3>
          <button type="button" aria-label="Đóng hộp thoại tạo đơn" onClick={onClose} disabled={loading} className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-ink">
            <X size={18} />
          </button>
        </div>

        {error && (
          <div className="mx-6 mt-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            <AlertCircle size={14} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
          <FormRow label="Loại đơn">
            <select
              value={leaveType}
              onChange={(e) => setLeaveType(e.target.value)}
              className="w-full rounded-lg border border-line bg-white px-3 py-2.5 text-[14px] outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
            >
              {Object.entries(LEAVE_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </FormRow>

          <div className="grid grid-cols-2 gap-4">
            <FormRow label="Từ ngày">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
                className="w-full rounded-lg border border-line px-3 py-2.5 text-[14px] outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
              />
            </FormRow>
            <FormRow label="Đến ngày">
              <input
                type="date"
                value={effectiveEndDate}
                onChange={(e) => setEndDate(e.target.value)}
                disabled={isHalfDay}
                required
                className="w-full rounded-lg border border-line px-3 py-2.5 text-[14px] outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200 disabled:bg-slate-100"
              />
            </FormRow>
          </div>

          <label className="flex items-center gap-2 text-[13px] text-muted">
            <input
              type="checkbox"
              checked={isHalfDay}
              onChange={(e) => setIsHalfDay(e.target.checked)}
              className="h-4 w-4 rounded border-line accent-[#004b87]"
            />
            Nghỉ nửa ngày (0.5 ngày)
          </label>

          <FormRow label="Tìm người dạy thay / bàn giao (không bắt buộc)">
            <input value={substituteSearch} onChange={(e) => setSubstituteSearch(e.target.value)}
              placeholder="Nhập tên hoặc mã nhân sự…" className="w-full rounded-lg border border-line px-3 py-2 text-sm" />
          </FormRow>
          {substituteError && <p role="status" className="text-xs text-rose-700">{substituteError}</p>}
          <FormRow label="Người được chọn">
            <select
              value={substitute?.id || ''}
              onChange={(e) => {
                const employee = substituteOptions.find((item) => item.id === e.target.value)
                setSubstitute(employee ? { id: employee.id, name: `${employee.fullName} (${employee.employeeCode})` } : null)
              }}
              className="w-full rounded-lg border border-line bg-white px-3 py-2.5 text-[14px] outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
            >
              <option value="">Chưa chọn</option>
              {substitute && !substituteOptions.some((item) => item.id === substitute.id) && <option value={substitute.id}>{substitute.name}</option>}
              {substituteOptions.map((item) => <option key={item.id} value={item.id}>{item.fullName} ({item.employeeCode})</option>)}
            </select>
          </FormRow>

          <FormRow label="Lý do">
            <textarea
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Nêu rõ lý do nghỉ phép hoặc mục đích công tác…"
              className="w-full resize-none rounded-lg border border-line px-3 py-2.5 text-[14px] outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
              required
            />
          </FormRow>

          <FormRow label="Minh chứng đính kèm (PDF hoặc JPEG, tối đa 5 MB)">
            <input type="file" accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg" className="block w-full rounded-lg border border-line px-2 py-2 text-xs"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null
                if (file && (file.size === 0 || file.size > 5 * 1024 * 1024)) {
                  setError('Chọn tệp minh chứng hợp lệ có dung lượng tối đa 5 MB.')
                  setEvidence(null)
                  e.target.value = ''
                  return
                }
                setError(null)
                setEvidence(file)
              }} />
          </FormRow>

          <div className="flex items-center justify-between border-t border-line pt-4">
            <span className="text-xs text-muted" role="status">
              {dayCountError || (totalDays !== null
                ? `Tổng số ngày đăng ký: ${totalDays.toLocaleString('vi-VN')} ngày`
                : dayCountQuery ? 'Đang tính số ngày nghỉ…' : 'Chọn khoảng ngày hợp lệ')}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" type="button" onClick={onClose} disabled={loading}>
                Hủy
              </Button>
              <Button type="submit" disabled={loading || !totalDays || totalDays > 365}>
                {loading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" /> Đang gửi...
                  </>
                ) : (
                  <>
                    <CalendarClock size={16} /> Gửi đơn duyệt
                  </>
                )}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </RecordDialog>
  )
}

function FormRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-ink">{label}</span>
      {children}
    </label>
  )
}
