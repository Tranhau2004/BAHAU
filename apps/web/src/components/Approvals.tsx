'use client'

import { useEffect, useState } from 'react'
import { CalendarDays, CheckCircle2, Info, Loader2, RotateCcw, ShieldAlert, UserCheck, X } from 'lucide-react'
import { Avatar, Badge, Button, Card } from './ui'
import { authFetch, getAuthHeaders as getSecurityAuthHeaders } from '../lib/security'

interface PendingWorkflowTask {
  stepId: string
  instanceId: string
  module: string
  recordId: string
  requesterName: string
  requesterCode: string
  stepName: string
  stepIndex: number
  summary: string
  createdAt: string
  // Enriched metadata
  startDate?: string
  endDate?: string
  totalDays?: number
  leaveType?: string
  reason?: string
  substituteName?: string | null
  destination?: string
  workDate?: string
  requestedCheckIn?: string | null
  requestedCheckOut?: string | null
  hasEvidence?: boolean
}

const MODULE_LABELS: Record<string, string> = {
  LEAVE: 'Nghỉ phép',
  BUSINESS_TRIP: 'Công tác',
  ATTENDANCE_ADJUST: 'Giải trình công',
  ATTENDANCE_ADJUSTMENT: 'Giải trình công',
  TRAINING: 'Đào tạo & Bồi dưỡng',
  CONTRACT: 'Hợp đồng',
  SALARY_INCREMENT: 'Nâng bậc lương',
}

function formatVnDateTime(iso: string): string {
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

function isGenericSummary(summary: string | undefined, module: string, name: string): boolean {
  if (!summary) return true
  if (summary === `Hồ sơ ${module} từ ${name}`) return true
  return /^Hồ sơ\s+\S+\s+từ\s+/.test(summary)
}

function normalizeTask(raw: any): PendingWorkflowTask {
  const reasonRaw = readPayloadField(raw, ['reason', 'purpose'])
  const summary = typeof raw?.summary === 'string' ? raw.summary : ''
  const requesterName = String(readPayloadField(raw, ['requesterName', 'employeeName', 'fullName']) || raw?.requesterName || '')
  const moduleName = String(raw?.module || '')
  const usableSummary = isGenericSummary(summary, moduleName, requesterName) ? '' : summary
  const evidenceFlag = readPayloadField(raw, ['hasEvidence', 'evidenceFilename', 'evidence'])
  return {
    stepId: String(raw.stepId),
    instanceId: String(raw.instanceId),
    module: moduleName,
    recordId: String(raw.recordId),
    requesterName,
    requesterCode: String(readPayloadField(raw, ['requesterCode', 'employeeCode']) || ''),
    stepName: String(raw.stepName || ''),
    stepIndex: Number(raw.stepIndex ?? 0),
    summary: usableSummary || summary,
    createdAt: String(raw.createdAt || ''),
    startDate: formatYmd(String(readPayloadField(raw, ['startDate', 'fromDate', 'from']) || '')) || undefined,
    endDate: formatYmd(String(readPayloadField(raw, ['endDate', 'toDate', 'to']) || '')) || undefined,
    totalDays: (() => {
      const rawDays = readPayloadField(raw, ['totalDays', 'days'])
      if (rawDays === undefined) return undefined
      const n = Number(rawDays)
      return Number.isFinite(n) ? n : undefined
    })(),
    leaveType: readPayloadField(raw, ['leaveType']) ? String(readPayloadField(raw, ['leaveType'])) : undefined,
    reason: reasonRaw ? String(reasonRaw) : usableSummary || undefined,
    substituteName: readPayloadField(raw, ['substituteName', 'substituteEmployeeName', 'substitute'])
      ? String(readPayloadField(raw, ['substituteName', 'substituteEmployeeName', 'substitute']))
      : null,
    destination: readPayloadField(raw, ['destination']) ? String(readPayloadField(raw, ['destination'])) : undefined,
    workDate: formatYmd(String(readPayloadField(raw, ['workDate']) || '')) || undefined,
    requestedCheckIn: (readPayloadField(raw, ['requestedCheckIn', 'adjustedCheckIn']) as string | null) ?? null,
    requestedCheckOut: (readPayloadField(raw, ['requestedCheckOut', 'adjustedCheckOut']) as string | null) ?? null,
    hasEvidence: evidenceFlag === true || (typeof evidenceFlag === 'string' && evidenceFlag.length > 0) || (typeof evidenceFlag === 'object' && evidenceFlag !== null),
  }
}

export function Approvals() {
  const [queue, setQueue] = useState<PendingWorkflowTask[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionId, setActionId] = useState<string | null>(null)
  const [dialogTarget, setDialogTarget] = useState<{ task: PendingWorkflowTask; mode: 'reject' | 'return' } | null>(null)
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'danger' | 'warning' } | null>(null)

  const loadPending = async () => {
    try {
      setLoading(true)
      setLoadError(null)
      const res = await authFetch('/api/v1/workflow/pending', {
        method: 'GET',
        headers: getSecurityAuthHeaders(true),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error?.message || `Không thể tải danh sách chờ duyệt (HTTP ${res.status}).`)
      }
      setQueue(Array.isArray(json?.data) ? json.data.map(normalizeTask) : [])
    } catch (e: any) {
      setQueue([])
      setLoadError(e?.message || 'Lỗi kết nối khi tải danh sách phê duyệt.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadPending()
  }, [])

  const handleApprove = async (task: PendingWorkflowTask) => {
    if (actionId) return
    try {
      setActionId(task.stepId)
      const res = await authFetch(`/api/v1/workflow/steps/${encodeURIComponent(task.stepId)}/approve`, {
        method: 'POST',
        headers: getSecurityAuthHeaders(true),
        body: JSON.stringify({ comment: 'Đồng ý phê duyệt' }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || json?.success === false) {
        const errCode = json?.error?.code ? `[${json.error.code}] ` : ''
        throw new Error(`${errCode}${json?.error?.message || `Không thể phê duyệt (HTTP ${res.status}).`}`)
      }
      setQueue((q) => q.filter((item) => item.stepId !== task.stepId))
      setToast({
        tone: 'success',
        message: `Đã phê duyệt thành công hồ sơ của ${task.requesterName}.`,
      })
      setTimeout(() => setToast(null), 5000)
    } catch (e: any) {
      setToast({
        tone: 'danger',
        message: e?.message || 'Có lỗi khi phê duyệt đơn.',
      })
    } finally {
      setActionId(null)
    }
  }

  const handleActionWithReason = async (task: PendingWorkflowTask, mode: 'reject' | 'return', reason: string) => {
    if (actionId) return
    const trimmed = reason.trim()
    if (trimmed.length < 3) {
      setToast({ tone: 'danger', message: 'Vui lòng nhập lý do tối thiểu 3 ký tự.' })
      return
    }
    try {
      setActionId(task.stepId)
      const encodedStepId = encodeURIComponent(task.stepId)
      const endpoint =
        mode === 'reject'
          ? `/api/v1/workflow/steps/${encodedStepId}/reject`
          : `/api/v1/workflow/steps/${encodedStepId}/return`
      const res = await authFetch(endpoint, {
        method: 'POST',
        headers: getSecurityAuthHeaders(true),
        body: JSON.stringify({ reason: trimmed }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || json?.success === false) {
        const errCode = json?.error?.code ? `[${json.error.code}] ` : ''
        throw new Error(
          `${errCode}${json?.error?.message || `Thao tác thất bại (HTTP ${res.status}).`}`
        )
      }
      setQueue((q) => q.filter((item) => item.stepId !== task.stepId))
      setDialogTarget(null)
      setToast({
        tone: mode === 'reject' ? 'danger' : 'warning',
        message:
          mode === 'reject'
            ? `Đã từ chối đơn của ${task.requesterName} kèm lý do phản hồi cho cán bộ.`
            : `Đã yêu cầu ${task.requesterName} bổ sung / chỉnh sửa thông tin hồ sơ.`,
      })
      setTimeout(() => setToast(null), 5000)
    } catch (e: any) {
      setToast({
        tone: 'danger',
        message: e?.message || (mode === 'reject' ? 'Có lỗi khi từ chối đơn.' : 'Có lỗi khi yêu cầu bổ sung.'),
      })
    } finally {
      setActionId(null)
    }
  }

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-bold leading-tight text-ink">Hộp thư phê duyệt</h1>
          <p className="mt-1 text-[14px] text-muted">Đơn từ của cán bộ trong đơn vị đang chờ bạn xử lý.</p>
        </div>
        <div className="flex items-center gap-2">
          {loading && <Loader2 size={15} className="animate-spin text-brand-500" />}
          <Badge tone="warning">
            <ShieldAlert size={12} /> {queue.length} bước cần xử lý
          </Badge>
        </div>
      </div>

      {toast && (
        <div
          className={`mb-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[13px] font-medium ${
            toast.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : toast.tone === 'warning'
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.tone === 'success' ? (
              <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            ) : toast.tone === 'warning' ? (
              <RotateCcw size={16} className="text-amber-600 shrink-0" />
            ) : (
              <X size={16} className="text-rose-600 shrink-0" />
            )}
            <span>{toast.message}</span>
          </div>
          <button aria-label="Đóng thông báo" onClick={() => setToast(null)} className="hover:opacity-75">
            <X size={15} />
          </button>
        </div>
      )}

      {/* Anti-self-approval banner */}
      <div className="mb-6 flex items-start gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3">
        <Info size={18} className="mt-0.5 shrink-0 text-[#1E40AF]" />
        <p className="text-[13px] leading-relaxed text-[#1E40AF]">
          <strong className="font-semibold">Quy tắc chống tự phê duyệt:</strong> Đơn của chính bạn sẽ tự động
          chuyển tiếp lên cấp thẩm quyền cao hơn phê duyệt và không hiển thị trong hàng đợi này.
        </p>
      </div>

      {loadError ? (
        <Card className="flex flex-col items-center gap-3 py-12 text-center border-rose-200 bg-rose-50/40">
          <ShieldAlert size={30} className="text-rose-600" />
          <p className="text-[15px] font-semibold text-rose-900">Không thể tải hộp thư phê duyệt</p>
          <p className="text-[13px] text-rose-700 max-w-md">{loadError}</p>
          <Button variant="outline" onClick={loadPending}>
            Thử tải lại
          </Button>
        </Card>
      ) : loading ? (
        <Card className="flex flex-col items-center gap-2 py-16 text-center">
          <Loader2 size={28} className="animate-spin text-brand-500" />
          <p className="text-[14px] text-muted">Đang tải danh sách đơn chờ duyệt...</p>
        </Card>
      ) : queue.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 py-16 text-center">
          <CheckCircle2 size={32} className="text-[#059669]" />
          <p className="text-[15px] font-semibold text-ink">Đã xử lý xong tất cả đơn từ</p>
          <p className="text-[13px] text-muted">Không còn đơn nào chờ phê duyệt trong đơn vị.</p>
        </Card>
      ) : (
        <div className="space-y-4">
          {queue.map((r) => (
            <Card key={r.stepId} className="p-5 transition-shadow duration-150 hover:shadow-[0_4px_6px_-1px_rgba(0,0,0,0.07)]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <Avatar name={r.requesterName} size={44} />
                  <div>
                    <div className="text-[15px] font-semibold text-ink">{r.requesterName}</div>
                    <div className="text-[13px] text-muted">
                      Mã CBGV: {r.requesterCode || '—'} · Bước {r.stepIndex + 1}: {r.stepName}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[12px] text-slate-500">{r.recordId.slice(0, 8)}</span>
                  <Badge tone="warning">Chờ bạn phê duyệt</Badge>
                </div>
              </div>

              <div className="my-4 grid gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-2">
                <Field
                  icon={<CalendarDays size={15} />}
                  label="Phân hệ & Ngày gửi"
                  value={MODULE_LABELS[r.module] || r.module}
                  sub={r.createdAt ? formatVnDateTime(r.createdAt) : undefined}
                />
                <Field
                  icon={<CalendarDays size={15} />}
                  label={r.module === 'ATTENDANCE_ADJUSTMENT' ? 'Ngày cần giải trình' : 'Thời gian'}
                  value={
                    r.workDate
                      ? r.workDate
                      : r.startDate
                      ? `${r.startDate}${r.endDate && r.endDate !== r.startDate ? ` → ${r.endDate}` : ''}`
                      : 'Chưa có ngày trên hồ sơ'
                  }
                  sub={r.totalDays !== undefined ? `${r.totalDays} ngày` : r.destination ? `Địa điểm: ${r.destination}` : undefined}
                />
                <Field
                  icon={<Info size={15} />}
                  label={r.module === 'BUSINESS_TRIP' ? 'Mục đích công tác' : 'Lý do'}
                  value={
                    r.reason
                      ? r.reason.length > 140
                        ? r.reason.slice(0, 140) + '…'
                        : r.reason
                      : 'Không có lý do trên hồ sơ'
                  }
                  sub={r.substituteName ? `Người thay: ${r.substituteName}` : undefined}
                />
                {r.module === 'ATTENDANCE_ADJUSTMENT' ? (
                  <Field
                    icon={<UserCheck size={15} />}
                    label="Giờ đề xuất"
                    value={`${formatClock(r.requestedCheckIn) || '—'} → ${formatClock(r.requestedCheckOut) || '—'}`}
                    sub={r.hasEvidence ? 'Có minh chứng đính kèm' : 'Không có minh chứng'}
                  />
                ) : (
                  <Field
                    icon={<UserCheck size={15} />}
                    label="Minh chứng"
                    value={r.hasEvidence ? 'Có tệp đính kèm' : 'Không có minh chứng'}
                    sub={r.destination ? `Địa điểm: ${r.destination}` : undefined}
                  />
                )}
              </div>

              <div className="flex flex-wrap gap-2 border-t border-line pt-4">
                <Button
                  variant="success"
                  disabled={actionId === r.stepId}
                  onClick={() => handleApprove(r)}
                >
                  {actionId === r.stepId ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                  Phê duyệt
                </Button>
                <Button
                  variant="danger-outline"
                  disabled={actionId === r.stepId}
                  onClick={() => setDialogTarget({ task: r, mode: 'reject' })}
                >
                  <X size={16} /> Từ chối
                </Button>
                <Button
                  variant="warning-outline"
                  disabled={actionId === r.stepId}
                  onClick={() => setDialogTarget({ task: r, mode: 'return' })}
                >
                  <RotateCcw size={15} /> Yêu cầu bổ sung
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {dialogTarget && (
        <ActionReasonDialog
          task={dialogTarget.task}
          mode={dialogTarget.mode}
          isSubmitting={actionId === dialogTarget.task.stepId}
          onClose={() => setDialogTarget(null)}
          onConfirm={(reason) => handleActionWithReason(dialogTarget.task, dialogTarget.mode, reason)}
        />
      )}
    </div>
  )
}

function Field({
  icon,
  label,
  value,
  sub,
  subTone,
}: {
  icon: React.ReactNode
  label: string
  value: string
  sub?: string
  subTone?: 'ok' | 'warn'
}) {
  return (
    <div>
      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-400">
        {icon} {label}
      </div>
      <div className="text-[13px] font-medium text-ink">{value}</div>
      {sub && (
        <div className={`text-[12px] ${subTone === 'ok' ? 'text-[#059669]' : subTone === 'warn' ? 'text-[#D97706]' : 'text-muted'}`}>
          {sub}
        </div>
      )}
    </div>
  )
}

function ActionReasonDialog({
  task,
  mode,
  isSubmitting,
  onClose,
  onConfirm,
}: {
  task: PendingWorkflowTask
  mode: 'reject' | 'return'
  isSubmitting?: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
}) {
  const [reason, setReason] = useState('')
  const isReject = mode === 'reject'
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4" onClick={() => { if (!isSubmitting) onClose() }}>
      <div className="w-full max-w-md rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2.5 border-b border-line px-6 py-4">
          <div
            className={`flex h-9 w-9 items-center justify-center rounded-lg ${
              isReject ? 'bg-[#FEF2F2] text-[#DC2626]' : 'bg-amber-50 text-amber-700'
            }`}
          >
            {isReject ? <X size={18} /> : <RotateCcw size={18} />}
          </div>
          <div>
            <h3 className="text-[16px] font-semibold text-ink">
              {isReject ? `Từ chối đơn #${task.recordId.slice(0, 8)}` : `Yêu cầu bổ sung hồ sơ #${task.recordId.slice(0, 8)}`}
            </h3>
            <p className="text-[12px] text-muted">Của {task.requesterName}</p>
          </div>
        </div>
        <div className="px-6 py-5">
          <label htmlFor="approval-action-reason" className="mb-1.5 block text-[13px] font-medium text-ink">
            {isReject ? 'Lý do từ chối (tối thiểu 3 ký tự)' : 'Nội dung cần bổ sung / chỉnh sửa (tối thiểu 3 ký tự)'}
          </label>
          <textarea
            id="approval-action-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              isReject
                ? 'Nêu rõ lý do từ chối để cán bộ nắm thông tin…'
                : 'Nêu rõ thông tin hoặc minh chứng cần cán bộ bổ sung…'
            }
            className={`w-full resize-none rounded-lg border border-line px-3 py-2.5 text-[14px] outline-none placeholder:text-slate-400 focus:ring-2 ${
              isReject ? 'focus:border-[#DC2626] focus:ring-[#FECACA]' : 'focus:border-amber-500 focus:ring-amber-200'
            }`}
          />
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-6 py-4">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
            Hủy
          </Button>
          <Button
            variant="success"
            className={isReject ? '!bg-[#DC2626] hover:!bg-[#B91C1C]' : '!bg-amber-600 hover:!bg-amber-700'}
            disabled={reason.trim().length < 3 || isSubmitting}
            onClick={() => onConfirm(reason)}
          >
            {isSubmitting ? <Loader2 size={16} className="animate-spin" /> : null}
            {isReject ? 'Xác nhận từ chối' : 'Gửi yêu cầu bổ sung'}
          </Button>
        </div>
      </div>
    </div>
  )
}
