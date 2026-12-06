'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Camera,
  CheckCircle2,
  Clock,
  FileEdit,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Wifi,
} from 'lucide-react'
import { PunchCameraModal } from './PunchCameraModal'
import type { AuthUser } from '../../context/AuthContext'
import type {
  AttendancePunchAction,
  AttendancePunchResponseDto,
  AttendancePunchStatusDto,
} from './types'
import type { AttendanceErrorGuide } from './attendance-errors'
import type {
  NormalizedPunchAvailability,
  PendingPunchAttempt,
  PunchPhase,
} from '../../hooks/useAttendancePunch'

function formatVnClock(ms: number): string {
  return new Date(ms).toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function formatVnDate(workDate?: string, fallbackMs?: number): string {
  if (workDate && /^\d{4}-\d{2}-\d{2}$/.test(workDate)) {
    const [y, m, d] = workDate.split('-').map(Number)
    const dateObj = new Date(Date.UTC(y, m - 1, d))
    const weekday = [
      'Chủ Nhật',
      'Thứ Hai',
      'Thứ Ba',
      'Thứ Tư',
      'Thứ Năm',
      'Thứ Sáu',
      'Thứ Bảy',
    ][dateObj.getUTCDay()]
    return `${weekday}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
  }
  return new Date(fallbackMs ?? Date.now()).toLocaleDateString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

function formatVnTimeShort(iso?: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function resolveStatusBannerReason(reasonCode?: string | null, reasonMessage?: string | null): string | null {
  if (reasonMessage && reasonMessage.trim()) return reasonMessage.trim()
  switch ((reasonCode || '').toUpperCase()) {
    case 'READY_CHECK_IN':
    case 'READY_CHECK_OUT':
      return null
    case 'PERIOD_LOCKED':
      return 'Kỳ chấm công tháng này đã bị khóa sổ nên không thể thực hiện chấm công mới.'
    case 'ATTENDANCE_POLICY_UNAVAILABLE':
      return 'Chưa có cấu hình cơ sở (IP/GPS) hiệu lực. Vui lòng liên hệ Phòng TCHC/CNTT hoặc gửi đơn giải trình.'
    case 'FEATURE_DISABLED':
      return 'Chức năng chấm công tự động đang tạm dừng. Vui lòng gửi đơn giải trình giờ công theo hướng dẫn của Phòng TCHC.'
    case 'EMPLOYEE_PROFILE_MISSING':
    case 'NO_EMPLOYEE_PROFILE':
      return 'Tài khoản chưa liên kết hồ sơ nhân sự nên không thể chấm công.'
    case 'NO_PERMISSION':
    case 'FORBIDDEN':
      return 'Tài khoản chưa được cấp quyền chấm công cá nhân (attendance:punch_own).'
    case 'ON_LEAVE':
      return 'Hôm nay bạn đang có đơn nghỉ phép đã được phê duyệt.'
    case 'BUSINESS_TRIP':
      return 'Hôm nay bạn đang có lệnh đi công tác đã được phê duyệt.'
    case 'HOLIDAY':
      return 'Hôm nay là ngày nghỉ Lễ theo lịch nhà trường.'
    case 'COMPLETED_TODAY':
    case 'ALREADY_COMPLETED':
      return 'Bạn đã hoàn tất cả lượt Vào ca và Tan ca trong ngày hôm nay.'
    default:
      return null
  }
}

export interface PersonalPunchCardProps {
  user: AuthUser | null
  canPunchOwn: boolean
  punchStatus: AttendancePunchStatusDto | null
  statusLoading: boolean
  statusError: AttendanceErrorGuide | null
  availability: NormalizedPunchAvailability
  phase: PunchPhase
  isBusy: boolean
  activeAction: AttendancePunchAction | null
  errorGuide: AttendanceErrorGuide | null
  lastReceipt: AttendancePunchResponseDto | null
  pendingAttempt: PendingPunchAttempt | null
  statusResolvedNote: string | null
  retryCountdown: number
  serverNowMs: number
  onRefreshStatus: () => void
  onPunch: (action: AttendancePunchAction, photoDataUrl?: string) => void
  onRetryPreserved: () => void
  onVerifyPending: () => void
  onDiscardPending: () => void
  onOpenAdjustment: (workDate?: string) => void
}

export function PersonalPunchCard({
  user,
  canPunchOwn,
  punchStatus,
  statusLoading,
  statusError,
  availability,
  phase,
  isBusy,
  activeAction,
  errorGuide,
  lastReceipt,
  pendingAttempt,
  statusResolvedNote,
  retryCountdown,
  serverNowMs,
  onRefreshStatus,
  onPunch,
  onRetryPreserved,
  onVerifyPending,
  onDiscardPending,
  onOpenAdjustment,
}: PersonalPunchCardProps) {
  const [cameraAction, setCameraAction] = useState<AttendancePunchAction | null>(null)

  const employeeName = punchStatus?.employee?.fullName || user?.fullName || 'Cán bộ DAU'
  const employeeCode = punchStatus?.employee?.employeeCode || user?.employeeCode || user?.code || '—'
  const employeeUnit = user?.unitName || user?.title || 'Trường ĐH Kiến trúc Đà Nẵng'

  const hasCheckedIn = Boolean(punchStatus?.checkInTime)
  const hasCheckedOut = Boolean(punchStatus?.checkOutTime)
  const isPeriodLocked = Boolean(punchStatus?.periodLocked)
  const serverReasonText = resolveStatusBannerReason(punchStatus?.reasonCode, punchStatus?.reasonMessage)

  const punchBlockedByPermission = !canPunchOwn || !user?.employeeId
  const canClickCheckIn =
    !isBusy &&
    !statusLoading &&
    !isPeriodLocked &&
    !punchBlockedByPermission &&
    retryCountdown <= 0 &&
    availability.canCheckIn
  const canClickCheckOut =
    !isBusy &&
    !statusLoading &&
    !isPeriodLocked &&
    !punchBlockedByPermission &&
    retryCountdown <= 0 &&
    availability.canCheckOut

  const cardTone = !hasCheckedIn
    ? 'border-emerald-200 bg-emerald-50/40'
    : !hasCheckedOut
      ? 'border-blue-200 bg-blue-50/40'
      : 'border-slate-200 bg-slate-50/70'

  return (
    <section
      aria-label="Chấm công cá nhân theo IP và vị trí"
      className={`rounded-2xl border p-5 sm:p-6 shadow-sm space-y-5 ${cardTone}`}
    >
      {/* Top Row: Current Employee Identity (read-only from session) + Server Date/Time */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-3.5">
          <div
            className={`flex h-12 w-12 items-center justify-center rounded-2xl text-white shadow-sm shrink-0 ${
              !hasCheckedIn
                ? 'bg-emerald-600'
                : !hasCheckedOut
                  ? 'bg-blue-600'
                  : 'bg-slate-700'
            }`}
          >
            {!hasCheckedIn ? (
              <LogIn size={22} />
            ) : !hasCheckedOut ? (
              <Clock size={22} />
            ) : (
              <CheckCircle2 size={22} />
            )}
          </div>

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                {!hasCheckedIn
                  ? 'Chưa Vào Ca Làm Việc Hôm Nay'
                  : !hasCheckedOut
                    ? 'Đang Trong Ca Làm Việc'
                    : 'Đã Hoàn Thành Ca Làm Việc Hôm Nay'}
              </h2>
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold border ${
                  isPeriodLocked
                    ? 'bg-rose-100 text-rose-800 border-rose-200'
                    : !hasCheckedIn
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                      : !hasCheckedOut
                        ? 'bg-blue-100 text-blue-800 border-blue-200'
                        : 'bg-slate-100 text-slate-700 border-slate-300'
                }`}
              >
                {isPeriodLocked
                  ? 'KỲ CÔNG ĐÃ KHÓA'
                  : !hasCheckedIn
                    ? 'CHỜ VÀO CA'
                    : !hasCheckedOut
                      ? 'ĐANG TRONG CA'
                      : 'ĐÃ HOÀN TẤT CA'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
              <span className="font-semibold text-slate-900">{employeeName}</span>
              <span className="text-slate-300">•</span>
              <span className="font-mono text-slate-700">{employeeCode}</span>
              <span className="text-slate-300">•</span>
              <span className="inline-flex items-center gap-1">
                <Building2 size={12} className="text-slate-400" />
                {employeeUnit}
              </span>
            </div>
          </div>
        </div>

        {/* Authoritative Server Date/Time */}
        <div className="flex items-center justify-between sm:justify-end gap-3 rounded-xl border border-slate-200/80 bg-white/90 px-4 py-2.5 shadow-2xs">
          <div className="text-left sm:text-right">
            <div className="text-[11px] font-medium text-slate-500 flex items-center sm:justify-end gap-1">
              <Clock size={12} className="text-blue-700" />
              <span>Giờ máy chủ (GMT+7)</span>
            </div>
            <div className="font-mono text-lg font-extrabold tracking-tight text-slate-900">
              {formatVnClock(serverNowMs)}
            </div>
            <div className="text-[11px] text-slate-500">
              {formatVnDate(punchStatus?.workDate, serverNowMs)}
            </div>
          </div>
          <button
            type="button"
            onClick={onRefreshStatus}
            disabled={statusLoading || isBusy}
            title="Kiểm tra lại trạng thái chấm công từ máy chủ"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition disabled:opacity-50"
          >
            <RefreshCw size={15} className={statusLoading ? 'animate-spin text-blue-600' : ''} />
          </button>
        </div>
      </div>

      {/* Today's Check-in / Check-out Summary Grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200/80 bg-white/90 p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Giờ Vào ca (Check-in)
          </div>
          <div className="mt-1 font-mono text-xl font-extrabold text-slate-900">
            {formatVnTimeShort(punchStatus?.checkInTime)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {punchStatus?.checkInSiteName ||
              (hasCheckedIn ? 'Đã ghi nhận theo giờ máy chủ' : 'Quy chuẩn vào trước 08:00')}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/80 bg-white/90 p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Giờ Tan ca (Check-out)
          </div>
          <div className="mt-1 font-mono text-xl font-extrabold text-slate-900">
            {formatVnTimeShort(punchStatus?.checkOutTime)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {punchStatus?.checkOutSiteName ||
              (hasCheckedIn && !hasCheckedOut
                ? 'Đang trong ca — chưa chấm tan ca'
                : 'Quy chuẩn ra sau 17:00')}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/80 bg-white/90 p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Điều kiện xác minh
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-700">
            <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-blue-800 border border-blue-200">
              <Wifi size={12} /> Wi-Fi cơ sở
            </span>
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-emerald-800 border border-emerald-200">
              <MapPin size={12} /> GPS trong khuôn viên
            </span>
            <span className="inline-flex items-center gap-1 rounded-md bg-violet-50 px-2 py-0.5 text-violet-800 border border-violet-200">
              <Camera size={12} /> Ảnh khuôn mặt
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500">
            Chấm công cho chính tài khoản đang đăng nhập
          </div>
        </div>
      </div>

      {/* Action Buttons Row */}
      <div className="flex flex-wrap items-center gap-3">
        {!hasCheckedIn && (
          <button
            type="button"
            onClick={() => setCameraAction('IN')}
            disabled={!canClickCheckIn}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 active:bg-emerald-800 transition disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed"
          >
            {isBusy && activeAction === 'IN' ? (
              <>
                <Loader2 size={17} className="animate-spin" />
                <span>
                  {phase === 'locating'
                    ? 'Đang lấy vị trí GPS...'
                    : 'Đang xác minh IP & vị trí...'}
                </span>
              </>
            ) : (
              <>
                <LogIn size={17} />
                <span>
                  {retryCountdown > 0 ? `Vào ca (chờ ${retryCountdown}s)` : 'Vào ca (Check-in)'}
                </span>
              </>
            )}
          </button>
        )}

        {hasCheckedIn && !hasCheckedOut && (
          <button
            type="button"
            onClick={() => setCameraAction('OUT')}
            disabled={!canClickCheckOut}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-blue-800 active:bg-blue-900 transition disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed"
          >
            {isBusy && activeAction === 'OUT' ? (
              <>
                <Loader2 size={17} className="animate-spin" />
                <span>
                  {phase === 'locating'
                    ? 'Đang lấy vị trí GPS...'
                    : 'Đang xác minh IP & vị trí...'}
                </span>
              </>
            ) : (
              <>
                <LogOut size={17} />
                <span>
                  {retryCountdown > 0 ? `Tan ca (chờ ${retryCountdown}s)` : 'Tan ca (Check-out)'}
                </span>
              </>
            )}
          </button>
        )}

        {hasCheckedIn && hasCheckedOut && (
          <span className="inline-flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-100/80 px-4 py-2.5 text-xs font-bold text-emerald-900">
            <CheckCircle2 size={16} className="text-emerald-700" />
            <span>Đã ghi nhận đủ Vào ca &amp; Tan ca hôm nay</span>
          </span>
        )}

        <button
          type="button"
          onClick={() => onOpenAdjustment(punchStatus?.workDate)}
          disabled={isPeriodLocked}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <FileEdit size={15} />
          <span>Giải trình giờ công</span>
        </button>

        <button
          type="button"
          onClick={onRefreshStatus}
          disabled={statusLoading || isBusy}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition disabled:opacity-50"
        >
          <RefreshCw size={14} className={statusLoading ? 'animate-spin text-blue-600' : ''} />
          <span>Kiểm tra trạng thái</span>
        </button>
      </div>

      {/* Permission / Profile / Policy Status Notice */}
      {punchBlockedByPermission && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 flex items-start gap-2.5">
          <Lock size={16} className="text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Chưa thể chấm công tự động trên tài khoản này</p>
            <p className="mt-0.5 text-amber-800">
              {!user?.employeeId
                ? 'Tài khoản hiện tại chưa được liên kết hồ sơ nhân sự.'
                : 'Tài khoản chưa được cấp quyền chấm công cá nhân (attendance:punch_own).'}
            </p>
          </div>
        </div>
      )}

      {!punchBlockedByPermission && serverReasonText && !hasCheckedOut && !errorGuide && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 flex items-start gap-2.5">
          <AlertTriangle size={16} className="text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">{serverReasonText}</p>
          </div>
        </div>
      )}

      {/* Status Fetch Error */}
      {statusError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-900 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">{statusError.title}</p>
              <p className="mt-0.5 text-rose-800">{statusError.description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRefreshStatus}
            className="shrink-0 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Status Resolved Confirmation after Unknown Outcome Check */}
      {statusResolvedNote && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-3.5 text-xs text-blue-900 flex items-start gap-2.5">
          <CheckCircle2 size={16} className="text-blue-700 shrink-0 mt-0.5" />
          <span>{statusResolvedNote}</span>
        </div>
      )}

      {/* Last Receipt Confirmation */}
      {phase === 'success' && lastReceipt && (
        <div
          role="status"
          className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-xs text-emerald-950 space-y-1.5"
        >
          <div className="flex items-center gap-2 font-bold text-emerald-900">
            <CheckCircle2 size={17} className="text-emerald-600 shrink-0" />
            <span>
              {lastReceipt.outcome === 'ALREADY_RECORDED'
                ? lastReceipt.action === 'IN'
                  ? 'Lượt Vào ca hôm nay đã được ghi nhận trước đó (giữ nguyên giờ gốc)'
                  : 'Lượt Tan ca hôm nay đã được ghi nhận trước đó (giữ nguyên giờ gốc)'
                : lastReceipt.action === 'IN'
                  ? 'Ghi nhận Vào ca thành công'
                  : 'Ghi nhận Tan ca thành công'}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-[11px] text-emerald-900">
            <div>
              Giờ máy chủ:{' '}
              <strong className="font-mono">{formatVnTimeShort(lastReceipt.occurredAt)}</strong>
            </div>
            <div>
              Cơ sở xác minh: <strong>{lastReceipt.siteName || 'Cơ sở DAU'}</strong>
            </div>
            <div>
              Mã biên nhận:{' '}
              <strong className="font-mono">{lastReceipt.receiptId.slice(0, 8)}…</strong>
            </div>
          </div>
        </div>
      )}

      {/* Unknown-Outcome Recovery Panel (preserves exact idempotencyKey + payload) */}
      {pendingAttempt && errorGuide && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={18} className="text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold text-sm text-amber-950">{errorGuide.title}</p>
              <p className="text-amber-900 leading-relaxed">{errorGuide.description}</p>
              <p className="text-[11px] text-amber-800 font-mono">
                Mã thao tác đang giữ nguyên: {pendingAttempt.idempotencyKey.slice(0, 13)}… (
                {pendingAttempt.action === 'IN' ? 'Vào ca' : 'Tan ca'})
              </p>
            </div>
          </div>

          <ul className="list-disc pl-6 space-y-1 text-amber-900">
            {errorGuide.steps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ul>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onVerifyPending}
              disabled={isBusy || statusLoading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-amber-300 px-3 py-1.5 font-semibold text-amber-950 hover:bg-amber-100 transition disabled:opacity-50"
            >
              <RefreshCw size={13} className={statusLoading ? 'animate-spin' : ''} />
              <span>Kiểm tra trạng thái máy chủ</span>
            </button>

            <button
              type="button"
              onClick={onRetryPreserved}
              disabled={isBusy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3.5 py-1.5 font-semibold text-white hover:bg-amber-800 transition disabled:opacity-50"
            >
              <RotateCcw size={13} />
              <span>Thử gửi lại (cùng mã thao tác)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const action = pendingAttempt.action
                onDiscardPending()
                setCameraAction(action)
              }}
              disabled={isBusy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 transition disabled:opacity-50"
            >
              <MapPin size={13} />
              <span>Lấy vị trí mới</span>
            </button>

            {errorGuide.showAdjustmentLink && !isPeriodLocked && (
              <button
                type="button"
                onClick={() => onOpenAdjustment(punchStatus?.workDate)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 font-semibold text-blue-900 hover:bg-blue-100 transition"
              >
                <FileEdit size={13} />
                <span>Gửi đơn Giải trình</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Deterministic Error Panel (Geolocation or 4xx API rejection) */}
      {!pendingAttempt && errorGuide && (
        <div
          role="alert"
          className={`rounded-xl border p-4 text-xs space-y-3 ${
            errorGuide.tone === 'danger'
              ? 'border-rose-200 bg-rose-50 text-rose-950'
              : errorGuide.tone === 'warning'
                ? 'border-amber-200 bg-amber-50 text-amber-950'
                : 'border-blue-200 bg-blue-50 text-blue-950'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle
              size={18}
              className={`shrink-0 mt-0.5 ${
                errorGuide.tone === 'danger'
                  ? 'text-rose-600'
                  : errorGuide.tone === 'warning'
                    ? 'text-amber-700'
                    : 'text-blue-700'
              }`}
            />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-bold text-sm">{errorGuide.title}</p>
                <span className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-[10px]">
                  {errorGuide.code}
                </span>
              </div>
              <p className="leading-relaxed opacity-90">{errorGuide.description}</p>
            </div>
          </div>

          {errorGuide.steps.length > 0 && (
            <ul className="list-disc pl-6 space-y-1 opacity-90">
              {errorGuide.steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {errorGuide.showLoginLink && (
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 px-3.5 py-1.5 font-semibold text-white hover:bg-blue-800 transition"
              >
                <span>Đăng nhập lại</span>
              </Link>
            )}

            {errorGuide.canRetryFreshLocation && availability.nextAction && !isPeriodLocked && (
              <button
                type="button"
                onClick={() => setCameraAction(availability.nextAction!)}
                disabled={isBusy || retryCountdown > 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 font-semibold text-white hover:bg-slate-800 transition disabled:opacity-50"
              >
                <RotateCcw size={13} />
                <span>
                  {retryCountdown > 0
                    ? `Thử lại sau ${retryCountdown}s`
                    : 'Thử lại với vị trí mới'}
                </span>
              </button>
            )}

            {errorGuide.showAdjustmentLink && !isPeriodLocked && (
              <button
                type="button"
                onClick={() => onOpenAdjustment(punchStatus?.workDate)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 px-3.5 py-1.5 font-semibold text-white hover:bg-blue-800 transition"
              >
                <FileEdit size={13} />
                <span>Gửi đơn Giải trình công</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Privacy Notice (§2 & §8 — no background tracking, camera only on punch) */}
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/90 px-3.5 py-2.5 text-[11px] text-slate-600 flex items-start gap-2 leading-relaxed">
        <ShieldCheck size={15} className="text-emerald-600 shrink-0 mt-0.5" />
        <span>
          <strong>Thông báo quyền riêng tư:</strong> Trình duyệt chỉ lấy vị trí GPS và ảnh khuôn mặt khi bạn bấm nút{' '}
          <strong>Vào ca</strong> hoặc <strong>Tan ca</strong> để xác minh khuôn viên cơ sở cùng địa
          chỉ IP mạng trường. Ảnh chỉ được chụp một lần tại thời điểm chấm công, không lưu tại thiết bị và không
          sử dụng nhận diện sinh trắc học tự động. Hệ thống không theo dõi vị trí hoặc camera nền.
          Lỗi xác minh không tự tạo ngày vắng và không trực tiếp trừ lương.
        </span>
      </div>

      {/* Camera Modal — only mounts when cameraAction is set */}
      <PunchCameraModal
        action={cameraAction}
        employeeName={employeeName}
        employeeCode={employeeCode}
        isSubmitting={isBusy}
        onConfirm={(photoDataUrl) => {
          const action = cameraAction!
          setCameraAction(null)
          onPunch(action, photoDataUrl)
        }}
        onClose={() => setCameraAction(null)}
      />
    </section>
  )
}
