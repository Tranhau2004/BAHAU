'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  ArrowRight,
  Award,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  DollarSign,
  Filter,
  Loader2,
  Plus,
  RefreshCw,
  Search,

  Trash2,
  Trophy,
  X,
  XCircle,
} from 'lucide-react'
import { AuthGuard } from '../../components/AuthGuard'
import { Avatar, Badge, Button, Card } from '../../components/ui'
import { useAuth } from '../../context/AuthContext'
import apiClient from '../../services/api-client'

type RewardCategory =
  | 'ACHIEVEMENT'
  | 'SALES_TARGET'
  | 'INNOVATION'
  | 'SPOT_BONUS'
  | 'ANNUAL_EXCELLENCE'

type RewardStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID'
type OvertimeDayType = 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY'
type OvertimeStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID'

interface RewardRecord {
  id: string
  employeeId: string
  employeeCode: string
  employeeName: string
  departmentName: string
  positionName?: string
  title: string
  category: RewardCategory
  amount: number
  month: number
  year: number
  awardDate: string
  achievementMetric?: string | null
  reason: string
  decisionNumber?: string | null
  status: RewardStatus
  approvedByName?: string | null
  approvedAt?: string | null
  rejectionReason?: string | null
  createdAt: string
}

interface OvertimeRecord {
  id: string
  employeeId: string
  employeeCode: string
  employeeName: string
  departmentName: string
  positionName?: string
  workDate: string
  startTime: string
  endTime: string
  hours: number
  dayType: OvertimeDayType
  multiplier: number
  hourlyRate: number
  totalAmount: number
  taxExemptAmount: number
  taxableAmount: number
  month: number
  year: number
  reason: string
  status: OvertimeStatus
  approvedByName?: string | null
  approvedAt?: string | null
  rejectionReason?: string | null
  createdAt: string
}

interface SummaryData {
  month: number
  year: number
  totalApprovedRewardsAmount: number
  totalApprovedRewardsCount: number
  pendingRewardsCount: number
  totalApprovedOvertimeAmount: number
  totalApprovedOvertimeHours: number
  totalOvertimeTaxExemptAmount: number
  pendingOvertimeCount: number
  myMonthlyOvertimeHours: number
  monthlyOvertimeLimitHours: number
  myApprovedRewardsAmount: number
  myApprovedOvertimeAmount: number
  recognitionWall: RewardRecord[]
  departmentBreakdown: Array<{
    departmentName: string
    rewardAmount: number
    overtimeAmount: number
    overtimeHours: number
    recipientCount: number
  }>
}

interface OvertimeEstimate {
  salaryCoefficient: number
  hourlyRate: number
  multiplier: number
  hours: number
  totalAmount: number
  taxExemptAmount: number
  taxableAmount: number
  monthlyUsedHours: number
  monthlyLimitHours: number
  remainingHours: number
}

interface EmployeeOption {
  id: string
  employeeCode: string
  fullName: string
  unitName?: string
}

const CATEGORY_META: Record<
  RewardCategory,
  { label: string; tone: 'brand' | 'success' | 'info' | 'ochre' | 'warning' }
> = {
  ACHIEVEMENT: { label: 'Đạt thành tích', tone: 'ochre' },
  SALES_TARGET: { label: 'Đạt chỉ tiêu / Doanh số', tone: 'success' },
  INNOVATION: { label: 'Sáng kiến cải tiến', tone: 'info' },
  SPOT_BONUS: { label: 'Thưởng đột xuất', tone: 'brand' },
  ANNUAL_EXCELLENCE: { label: 'Thi đua xuất sắc', tone: 'warning' },
}

const DAY_TYPE_META: Record<
  OvertimeDayType,
  { label: string; rateLabel: string; tone: 'info' | 'warning' | 'danger' }
> = {
  WEEKDAY: { label: 'Ngày thường', rateLabel: '150%', tone: 'info' },
  WEEKEND: { label: 'Cuối tuần (T7/CN)', rateLabel: '200%', tone: 'warning' },
  HOLIDAY: { label: 'Ngày Lễ / Tết', rateLabel: '300%', tone: 'danger' },
}

const STATUS_META: Record<
  string,
  { label: string; tone: 'warning' | 'success' | 'danger' | 'info' }
> = {
  PENDING: { label: 'Chờ duyệt', tone: 'warning' },
  APPROVED: { label: 'Đã duyệt · Vào lương', tone: 'success' },
  REJECTED: { label: 'Từ chối', tone: 'danger' },
  PAID: { label: 'Đã chi trả', tone: 'info' },
}

const AMOUNT_PRESETS = [500_000, 1_000_000, 2_000_000, 3_000_000, 5_000_000]

function formatVnd(amount: number): string {
  return `${Math.round(amount || 0).toLocaleString('vi-VN')} đ`
}

function calcHoursBetween(start: string, end: string): number {
  const [sh, sm] = start.split(':').map(Number)
  const [eh, em] = end.split(':').map(Number)
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return 2
  const diffMin = eh * 60 + em - (sh * 60 + sm)
  if (diffMin <= 0) return 0.5
  return Math.min(12, Math.max(0.5, Math.round((diffMin / 60) * 2) / 2))
}

function currentVnMonthYear(): { month: number; year: number } {
  const vn = new Date(Date.now() + 7 * 60 * 60 * 1000)
  return { month: vn.getUTCMonth() + 1, year: vn.getUTCFullYear() }
}

function detectDayTypeFromDate(ymd: string): OvertimeDayType {
  const dt = new Date(`${ymd}T00:00:00Z`)
  if (Number.isNaN(dt.getTime())) return 'WEEKDAY'
  const m = dt.getUTCMonth() + 1
  const d = dt.getUTCDate()
  // Các ngày lễ lớn cố định Việt Nam
  if (
    (m === 1 && d === 1) ||
    (m === 4 && d === 30) ||
    (m === 5 && d === 1) ||
    (m === 9 && (d === 2 || d === 3))
  ) {
    return 'HOLIDAY'
  }
  const dow = dt.getUTCDay()
  if (dow === 0 || dow === 6) return 'WEEKEND'
  return 'WEEKDAY'
}

export default function RewardsOvertimePage() {
  const { user } = useAuth()
  const role = user?.role || 'LECTURER'
  const isAdmin = role === 'SYSTEM_ADMIN' || role === 'RECTOR'
  const isHrOrAdmin = role === 'HR_SPECIALIST' || isAdmin

  const [activeTab, setActiveTab] = useState<'rewards' | 'overtime'>('rewards')
  const initialPeriod = currentVnMonthYear()
  const [month, setMonth] = useState(initialPeriod.month)
  const [year, setYear] = useState(initialPeriod.year)

  // Filters
  const [rewardCategoryFilter, setRewardCategoryFilter] = useState('ALL')
  const [rewardStatusFilter, setRewardStatusFilter] = useState('ALL')
  const [otDayTypeFilter, setOtDayTypeFilter] = useState('ALL')
  const [otStatusFilter, setOtStatusFilter] = useState('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [displaySearch, setDisplaySearch] = useState('')
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Data
  const [summary, setSummary] = useState<SummaryData | null>(null)
  const [rewards, setRewards] = useState<RewardRecord[]>([])
  const [overtimes, setOvertimes] = useState<OvertimeRecord[]>([])
  const [employees, setEmployees] = useState<EmployeeOption[]>([])

  // UI state
  const [loading, setLoading] = useState(true)
  const [actionId, setActionId] = useState<string | null>(null)
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Create Reward Modal
  const [showRewardModal, setShowRewardModal] = useState(false)
  const [rewardForm, setRewardForm] = useState({
    employeeId: '',
    title: '',
    category: 'ACHIEVEMENT' as RewardCategory,
    amount: '2000000',
    awardDate: '2026-09-24',
    achievementMetric: '',
    reason: '',
    autoApprove: false,
  })
  const [submittingReward, setSubmittingReward] = useState(false)

  // Create Overtime Modal
  const [showOtModal, setShowOtModal] = useState(false)
  const [otForm, setOtForm] = useState({
    employeeId: '',
    workDate: '2026-09-26',
    startTime: '08:00',
    endTime: '12:00',
    hours: '4',
    dayType: 'WEEKEND' as OvertimeDayType,
    reason: '',
  })
  const [otEstimate, setOtEstimate] = useState<OvertimeEstimate | null>(null)
  const [estimatingOt, setEstimatingOt] = useState(false)
  const [submittingOt, setSubmittingOt] = useState(false)

  // Reject Modal
  const [rejectTarget, setRejectTarget] = useState<{
    kind: 'reward' | 'overtime'
    id: string
    label: string
  } | null>(null)
  const [rejectReason, setRejectReason] = useState('')

  const showMessage = (type: 'success' | 'error', text: string) => {
    setToast({ type, text })
    setTimeout(() => setToast(null), 6000)
  }

  const loadEmployees = useCallback(async () => {
    if (!isHrOrAdmin) return
    try {
      const rawList = await apiClient.employees.getAll()
      const mapped: EmployeeOption[] = (Array.isArray(rawList) ? rawList : []).map((e: any) => ({
        id: e.id || e.employeeId || e.employeeCode || e.code,
        employeeCode: e.employeeCode || e.code || '',
        fullName: e.fullName || e.name || 'Cán bộ DAU',
        unitName: e.primaryUnitName || e.unitName || e.unit || '',
      }))
      setEmployees(mapped)
      if (mapped.length > 0) {
        setRewardForm((prev) => (prev.employeeId ? prev : { ...prev, employeeId: mapped[0].id }))
        setOtForm((prev) =>
          prev.employeeId ? prev : { ...prev, employeeId: user?.employeeId || mapped[0].id }
        )
      }
    } catch {
      // Ignore if employee directory fails
    }
  }, [isHrOrAdmin, user?.employeeId])

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const [sumRes, rwdRes, otRes] = await Promise.all([
        apiClient.rewards.getSummary(month, year),
        apiClient.rewards.list({
          month,
          year,
          category: rewardCategoryFilter,
          status: rewardStatusFilter,
          search: searchQuery,
          scope: isHrOrAdmin ? 'all' : 'own',
        }),
        apiClient.overtime.list({
          month,
          year,
          dayType: otDayTypeFilter,
          status: otStatusFilter,
          search: searchQuery,
          scope: isHrOrAdmin ? 'all' : 'own',
        }),
      ])

      if (sumRes.ok && sumRes.data) setSummary(sumRes.data)
      if (rwdRes.ok && Array.isArray(rwdRes.data)) setRewards(rwdRes.data)
      if (otRes.ok && Array.isArray(otRes.data)) setOvertimes(otRes.data)
    } catch (e: any) {
      showMessage('error', e?.message || 'Không thể tải dữ liệu Thưởng & Tăng ca.')
    } finally {
      setLoading(false)
    }
  }, [
    month,
    year,
    rewardCategoryFilter,
    rewardStatusFilter,
    otDayTypeFilter,
    otStatusFilter,
    searchQuery,
    isHrOrAdmin,
  ])

  useEffect(() => {
    loadAll()
  }, [loadAll])

  useEffect(() => {
    loadEmployees()
  }, [loadEmployees])

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
    }
  }, [])

  // Live OT estimate when modal is open
  useEffect(() => {
    if (!showOtModal) return
    const hoursNum = Number(otForm.hours)
    if (!Number.isFinite(hoursNum) || hoursNum < 0.5 || hoursNum > 12) {
      setOtEstimate(null)
      return
    }
    let cancelled = false
    setEstimatingOt(true)
    const timer = setTimeout(async () => {
      try {
        const res = await apiClient.overtime.estimate({
          employeeId: isHrOrAdmin && otForm.employeeId ? otForm.employeeId : undefined,
          hours: hoursNum,
          dayType: otForm.dayType,
          month,
          year,
        })
        if (!cancelled && res.ok && res.data) {
          setOtEstimate(res.data)
        }
      } catch {
        if (!cancelled) setOtEstimate(null)
      } finally {
        if (!cancelled) setEstimatingOt(false)
      }
    }, 200)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [showOtModal, otForm.employeeId, otForm.hours, otForm.dayType, isHrOrAdmin, month, year])

  const handleCreateReward = async (e: React.FormEvent) => {
    e.preventDefault()
    const amountNum = Number(rewardForm.amount)
    if (!rewardForm.employeeId) {
      showMessage('error', 'Vui lòng chọn nhân sự nhận thưởng.')
      return
    }
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      showMessage('error', 'Vui lòng nhập mức tiền thưởng hợp lệ (> 0).')
      return
    }
    setSubmittingReward(true)
    try {
      const res = await apiClient.rewards.create({
        employeeId: rewardForm.employeeId,
        title: rewardForm.title,
        category: rewardForm.category,
        amount: amountNum,
        month,
        year,
        awardDate: rewardForm.awardDate,
        achievementMetric: rewardForm.achievementMetric || undefined,
        reason: rewardForm.reason,
        autoApprove: isAdmin ? rewardForm.autoApprove : false,
      })
      if (!res.ok) {
        throw new Error(res.error || 'Không thể tạo đề xuất khen thưởng.')
      }
      setShowRewardModal(false)
      setRewardForm((prev) => ({
        ...prev,
        title: '',
        achievementMetric: '',
        reason: '',
        autoApprove: false,
      }))
      showMessage(
        'success',
        isAdmin && rewardForm.autoApprove
          ? 'Đã tạo và phê duyệt thưởng thành tích! Khoản thưởng đã tự động đồng bộ vào kỳ lương.'
          : 'Đã tạo đề xuất phần thưởng thành tích (trạng thái Chờ duyệt).'
      )
      await loadAll()
    } catch (err: any) {
      showMessage('error', err?.message || 'Lỗi khi tạo đề xuất phần thưởng.')
    } finally {
      setSubmittingReward(false)
    }
  }

  const handleCreateOvertime = async (e: React.FormEvent) => {
    e.preventDefault()
    const hoursNum = Number(otForm.hours)
    if (!Number.isFinite(hoursNum) || hoursNum < 0.5 || hoursNum > 12) {
      showMessage('error', 'Số giờ tăng ca mỗi phiếu phải từ 0.5 đến 12 giờ.')
      return
    }
    setSubmittingOt(true)
    try {
      const res = await apiClient.overtime.create({
        employeeId: isHrOrAdmin && otForm.employeeId ? otForm.employeeId : undefined,
        workDate: otForm.workDate,
        startTime: otForm.startTime,
        endTime: otForm.endTime,
        hours: hoursNum,
        dayType: otForm.dayType,
        reason: otForm.reason,
      })
      if (!res.ok) {
        throw new Error(res.error || 'Không thể gửi đơn đăng ký tăng ca.')
      }
      setShowOtModal(false)
      setOtForm((prev) => ({ ...prev, reason: '' }))
      setActiveTab('overtime')
      showMessage(
        'success',
        `Đã gửi đơn đăng ký tăng ca ${hoursNum} giờ (${DAY_TYPE_META[otForm.dayType].rateLabel}) thành công!`
      )
      await loadAll()
    } catch (err: any) {
      showMessage('error', err?.message || 'Lỗi khi đăng ký tăng ca.')
    } finally {
      setSubmittingOt(false)
    }
  }

  const handleApproveReward = async (item: RewardRecord) => {
    setActionId(item.id)
    try {
      const res = await apiClient.rewards.approve(item.id)
      if (!res.ok) throw new Error(res.error || 'Không thể phê duyệt phiếu thưởng.')
      showMessage(
        'success',
        `Đã phê duyệt thưởng ${formatVnd(item.amount)} cho ${item.employeeName} và đồng bộ vào bảng lương tháng ${item.month}/${item.year}!`
      )
      await loadAll()
    } catch (err: any) {
      showMessage('error', err?.message || 'Lỗi phê duyệt phần thưởng.')
    } finally {
      setActionId(null)
    }
  }

  const handleApproveOvertime = async (item: OvertimeRecord) => {
    setActionId(item.id)
    try {
      const res = await apiClient.overtime.approve(item.id)
      if (!res.ok) throw new Error(res.error || 'Không thể phê duyệt đơn tăng ca.')
      showMessage(
        'success',
        `Đã duyệt tăng ca ${item.hours}h (${formatVnd(item.totalAmount)}) cho ${item.employeeName} và tự động cộng vào kỳ lương tháng ${item.month}/${item.year}!`
      )
      await loadAll()
    } catch (err: any) {
      showMessage('error', err?.message || 'Lỗi phê duyệt đơn tăng ca.')
    } finally {
      setActionId(null)
    }
  }

  const handleConfirmReject = async () => {
    if (!rejectTarget) return
    if (rejectReason.trim().length < 3) {
      showMessage('error', 'Vui lòng nhập lý do từ chối tối thiểu 3 ký tự.')
      return
    }
    setActionId(rejectTarget.id)
    try {
      const res =
        rejectTarget.kind === 'reward'
          ? await apiClient.rewards.reject(rejectTarget.id, rejectReason.trim())
          : await apiClient.overtime.reject(rejectTarget.id, rejectReason.trim())
      if (!res.ok) throw new Error(res.error || 'Không thể từ chối phiếu.')
      setRejectTarget(null)
      setRejectReason('')
      showMessage('success', `Đã từ chối ${rejectTarget.label} và gửi phản hồi cho nhân sự.`)
      await loadAll()
    } catch (err: any) {
      showMessage('error', err?.message || 'Lỗi khi từ chối phiếu.')
    } finally {
      setActionId(null)
    }
  }

  const handleDelete = async (kind: 'reward' | 'overtime', id: string) => {
    setActionId(id)
    try {
      const res =
        kind === 'reward'
          ? await apiClient.rewards.remove(id)
          : await apiClient.overtime.remove(id)
      if (!res.ok) throw new Error(res.error || 'Không thể xóa phiếu.')
      showMessage('success', 'Đã hủy/xóa phiếu thành công.')
      await loadAll()
    } catch (err: any) {
      showMessage('error', err?.message || 'Không thể xóa phiếu.')
    } finally {
      setActionId(null)
    }
  }

  const otQuotaPercent = useMemo(() => {
    if (!summary) return 0
    return Math.min(
      100,
      Math.round((summary.myMonthlyOvertimeHours / (summary.monthlyOvertimeLimitHours || 40)) * 100)
    )
  }, [summary])

  const totalPendingCount =
    (summary?.pendingRewardsCount || 0) + (summary?.pendingOvertimeCount || 0)

  useEffect(() => {
    if (!showRewardModal && !showOtModal && !rejectTarget) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (rejectTarget) setRejectTarget(null)
      else if (showOtModal) setShowOtModal(false)
      else if (showRewardModal) setShowRewardModal(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [showRewardModal, showOtModal, rejectTarget])

  return (
    <AuthGuard moduleName="Phần Thưởng Thành Tích & Tiền Công Tăng Ca">
      <div className="space-y-6 p-4 sm:p-6 max-w-7xl mx-auto">
        {/* ===================================================================
            HEADER & PERIOD CONTROLS
        =================================================================== */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-line pb-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted mb-1">
              <span>
                {isAdmin
                  ? 'Ban Giám hiệu & Phê duyệt'
                  : isHrOrAdmin
                    ? 'Phòng TCHC & Tiền lương'
                    : 'Không gian Cá nhân'}
              </span>
              <ChevronRight size={12} />
              <span>Chế độ Đãi ngộ & Làm thêm giờ</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-ink flex items-center gap-2.5">
              <Trophy className="text-amber-500" size={26} />
              Phần Thưởng Thành Tích & Tiền Công Tăng Ca (OT)
            </h1>
            <p className="text-xs sm:text-sm text-muted mt-1">
              Ghi nhận khen thưởng đạt thành tích / chỉ tiêu và tính tiền công tăng ca chuẩn BLLĐ 2019 (150% / 200% / 300%), tự động cộng vào Bảng lương tháng.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 rounded-xl border border-line bg-white px-3 py-1.5 shadow-xs text-xs">
              <Calendar size={14} className="text-slate-400" />
              <span className="text-slate-500 font-medium">Kỳ:</span>
              <select
                aria-label="Tháng kỳ lương"
                value={month}
                onChange={(e) => setMonth(Number(e.target.value))}
                className="bg-transparent font-bold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => (
                  <option key={m} value={m}>
                    Tháng {m}
                  </option>
                ))}
              </select>
              <span>/</span>
              <select
                aria-label="Năm kỳ lương"
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="bg-transparent font-bold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
              >
                {Array.from({ length: 101 }, (_, i) => 2100 - i).map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>

            <Button variant="outline" size="sm" onClick={loadAll} disabled={loading}>
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              Làm mới
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setOtForm((prev) => ({
                  ...prev,
                  workDate: `${year}-${String(month).padStart(2, '0')}-26`,
                  dayType: detectDayTypeFromDate(`${year}-${String(month).padStart(2, '0')}-26`),
                }))
                setShowOtModal(true)
              }}
            >
              <Clock size={14} className="text-brand-600" />
              Đăng ký Tăng ca (OT)
            </Button>

            {isHrOrAdmin && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setRewardForm((prev) => ({
                    ...prev,
                    awardDate: `${year}-${String(month).padStart(2, '0')}-24`,
                  }))
                  setShowRewardModal(true)
                }}
              >
                <Plus size={14} />
                Đề xuất Thưởng
              </Button>
            )}
          </div>
        </div>

        {/* TOAST MESSAGE */}
        {toast && (
          <div
            className={`rounded-xl border p-4 text-xs font-medium flex items-center justify-between shadow-xs ${
              toast.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            <div className="flex items-center gap-2">
              {toast.type === 'success' ? (
                <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle size={16} className="text-rose-600 shrink-0" />
              )}
              <span>{toast.text}</span>
            </div>
            <button aria-label="Đóng thông báo" onClick={() => setToast(null)} className="p-0.5 hover:opacity-70">
              <X size={14} />
            </button>
          </div>
        )}

        {/* ===================================================================
            4 KPI SUMMARY CARDS
        =================================================================== */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="p-4 border-l-4 border-l-amber-500 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                {isHrOrAdmin ? 'Tổng Quỹ Thưởng Đã Duyệt' : 'Phần Thưởng Của Tôi'}
              </span>
              <Trophy size={16} className="text-amber-500" />
            </div>
            <div className="text-xl font-black text-ink mt-1.5 font-mono">
              {formatVnd(
                isHrOrAdmin
                  ? summary?.totalApprovedRewardsAmount || 0
                  : summary?.myApprovedRewardsAmount || 0
              )}
            </div>
            <p className="text-[11px] text-amber-700 mt-1">
              {summary?.totalApprovedRewardsCount || 0} lượt khen thưởng kỳ T{month}/{year}
            </p>
          </Card>

          <Card className="p-4 border-l-4 border-l-emerald-600 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                {isHrOrAdmin ? 'Tổng Tiền Công Tăng Ca' : 'Tiền Tăng Ca Của Tôi'}
              </span>
              <DollarSign size={16} className="text-emerald-600" />
            </div>
            <div className="text-xl font-black text-emerald-700 mt-1.5 font-mono">
              {formatVnd(
                isHrOrAdmin
                  ? summary?.totalApprovedOvertimeAmount || 0
                  : summary?.myApprovedOvertimeAmount || 0
              )}
            </div>
            <p className="text-[11px] text-muted mt-1">
              {summary?.totalApprovedOvertimeHours || 0} giờ OT · Miễn thuế:{' '}
              <strong className="text-emerald-700">
                {formatVnd(summary?.totalOvertimeTaxExemptAmount || 0)}
              </strong>
            </p>
          </Card>

          <Card className="p-4 border-l-4 border-l-brand-600 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Phiếu Chờ Phê Duyệt
              </span>
              <Award size={16} className="text-brand-600" />
            </div>
            <div className="text-xl font-black text-brand-700 mt-1.5 font-mono">
              {totalPendingCount} phiếu
            </div>
            <p className="text-[11px] text-muted mt-1">
              {summary?.pendingRewardsCount || 0} thưởng · {summary?.pendingOvertimeCount || 0} tăng ca
            </p>
          </Card>

          <Card className="p-4 border-l-4 border-l-blue-600 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Hạn Mức OT Cá Nhân (BLLĐ)
              </span>
              <Clock size={16} className="text-blue-600" />
            </div>
            <div className="flex items-baseline justify-between mt-1.5">
              <span className="text-xl font-black text-ink font-mono">
                {summary?.myMonthlyOvertimeHours || 0} / {summary?.monthlyOvertimeLimitHours || 40}h
              </span>
              <span className="text-[11px] font-semibold text-blue-700">{otQuotaPercent}%</span>
            </div>
            <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  otQuotaPercent >= 85 ? 'bg-rose-500' : 'bg-blue-600'
                }`}
                style={{ width: `${otQuotaPercent}%` }}
              />
            </div>
          </Card>
        </div>

        {/* ===================================================================
            RECOGNITION WALL (BẢNG VINH DANH THÀNH TÍCH THÁNG)
        =================================================================== */}
        {summary && summary.recognitionWall.length > 0 && (
          <Card className="p-5 bg-gradient-to-br from-amber-50/60 via-white to-brand-50/40 border-amber-200/70">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                  <Award size={18} />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-ink">
                    Bảng Vinh Danh Đạt Thành Tích · Tháng {month}/{year}
                  </h2>
                  <p className="text-[11px] text-muted">
                    Các cá nhân xuất sắc đã được phê duyệt khen thưởng và cộng trực tiếp vào kỳ lương
                  </p>
                </div>
              </div>
              <Link
                href="/payroll"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 hover:text-brand-800"
              >
                Xem trên Bảng lương <ArrowRight size={13} />
              </Link>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {summary.recognitionWall.slice(0, 3).map((rec) => {
                const cat = CATEGORY_META[rec.category] || CATEGORY_META.ACHIEVEMENT
                return (
                  <div
                    key={rec.id}
                    className="rounded-xl border border-amber-200/80 bg-white p-3.5 shadow-2xs flex flex-col justify-between gap-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar name={rec.employeeName} size={34} />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-ink truncate">
                            {rec.employeeName}
                          </div>
                          <div className="text-[11px] text-muted truncate">
                            {rec.departmentName} · {rec.employeeCode}
                          </div>
                        </div>
                      </div>
                      <Badge tone={cat.tone}>{cat.label}</Badge>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-800 line-clamp-2">
                        {rec.title}
                      </p>
                      {rec.achievementMetric && (
                        <p className="text-[11px] text-emerald-700 font-medium mt-1">
                          Thành tích: {rec.achievementMetric}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                      <span className="font-mono text-[10px] text-slate-400">
                        {rec.decisionNumber || rec.awardDate}
                      </span>
                      <span className="font-mono text-sm font-black text-amber-700">
                        +{formatVnd(rec.amount)}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          </Card>
        )}

        {/* ===================================================================
            TAB NAVIGATION & SEARCH BAR
        =================================================================== */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-line shadow-xs">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveTab('rewards')}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'rewards'
                  ? 'bg-brand-600 text-white shadow-xs'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Trophy size={14} />
              Phần thưởng & Thành tích
              {(summary?.pendingRewardsCount || 0) > 0 && (
                <span className="rounded-full bg-amber-400 text-amber-950 px-1.5 py-0.2 text-[10px] font-mono">
                  {summary?.pendingRewardsCount}
                </span>
              )}
            </button>
            <button
              onClick={() => setActiveTab('overtime')}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'overtime'
                  ? 'bg-brand-600 text-white shadow-xs'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Clock size={14} />
              Tiền công Tăng ca (OT)
              {(summary?.pendingOvertimeCount || 0) > 0 && (
                <span className="rounded-full bg-amber-400 text-amber-950 px-1.5 py-0.2 text-[10px] font-mono">
                  {summary?.pendingOvertimeCount}
                </span>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'rewards' ? (
              <>
                <select aria-label="Lọc hạng mục thưởng"
                  value={rewardCategoryFilter}
                  onChange={(e) => setRewardCategoryFilter(e.target.value)}
                  className="rounded-xl border border-line bg-slate-50 px-3 py-1.5 text-xs font-medium text-ink focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                >
                  <option value="ALL">Tất cả hạng mục</option>
                  {Object.entries(CATEGORY_META).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
                <select aria-label="Lọc trạng thái khen thưởng"
                  value={rewardStatusFilter}
                  onChange={(e) => setRewardStatusFilter(e.target.value)}
                  className="rounded-xl border border-line bg-slate-50 px-3 py-1.5 text-xs font-medium text-ink focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                >
                  <option value="ALL">Tất cả trạng thái</option>
                  <option value="PENDING">Chờ duyệt</option>
                  <option value="APPROVED">Đã duyệt</option>
                  <option value="REJECTED">Từ chối</option>
                </select>
              </>
            ) : (
              <>
                <select aria-label="Lọc loại ngày tăng ca"
                  value={otDayTypeFilter}
                  onChange={(e) => setOtDayTypeFilter(e.target.value)}
                  className="rounded-xl border border-line bg-slate-50 px-3 py-1.5 text-xs font-medium text-ink focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                >
                  <option value="ALL">Tất cả loại ngày</option>
                  <option value="WEEKDAY">Ngày thường (150%)</option>
                  <option value="WEEKEND">Cuối tuần (200%)</option>
                  <option value="HOLIDAY">Ngày Lễ/Tết (300%)</option>
                </select>
                <select aria-label="Lọc trạng thái tăng ca"
                  value={otStatusFilter}
                  onChange={(e) => setOtStatusFilter(e.target.value)}
                  className="rounded-xl border border-line bg-slate-50 px-3 py-1.5 text-xs font-medium text-ink focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                >
                  <option value="ALL">Tất cả trạng thái</option>
                  <option value="PENDING">Chờ duyệt</option>
                  <option value="APPROVED">Đã duyệt</option>
                  <option value="REJECTED">Từ chối</option>
                </select>
              </>
            )}

            <div className="relative">
              <Search
                size={13}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input aria-label="Tìm theo tên, mã cán bộ hoặc nội dung"
                type="text"
                placeholder="Tìm tên, mã CBGV, nội dung..."
                value={displaySearch}
                onChange={(e) => {
                  const v = e.target.value
                  setDisplaySearch(v)
                  if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
                  searchDebounceRef.current = setTimeout(() => setSearchQuery(v), 300)
                }}
                className="w-52 rounded-xl border border-line pl-8 pr-3 py-1.5 text-xs focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
              />
            </div>
          </div>
        </div>

        {/* ===================================================================
            TAB 1: REWARDS TABLE
        =================================================================== */}
        {activeTab === 'rewards' && (
          <div className="rounded-2xl border border-line bg-white shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-line text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-3.5">Nhân sự</th>
                    <th className="px-4 py-3.5">Hạng mục & Thành tích</th>
                    <th className="px-4 py-3.5">Nội dung khen thưởng</th>
                    <th className="px-4 py-3.5 text-right">Mức thưởng</th>
                    <th className="px-4 py-3.5">Trạng thái</th>
                    <th className="px-4 py-3.5 text-center">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-slate-700">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-muted">
                        <Loader2 size={24} className="mx-auto animate-spin text-brand-600 mb-2" />
                        Đang tải danh sách phần thưởng...
                      </td>
                    </tr>
                  ) : rewards.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-muted">
                        Chưa có bản ghi khen thưởng nào trong kỳ tháng {month}/{year}.
                      </td>
                    </tr>
                  ) : (
                    rewards.map((item) => {
                      const cat = CATEGORY_META[item.category] || CATEGORY_META.ACHIEVEMENT
                      const st = STATUS_META[item.status] || STATUS_META.PENDING
                      const busy = actionId === item.id
                      return (
                        <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="px-4 py-3.5">
                            <div className="font-bold text-ink">{item.employeeName}</div>
                            <div className="font-mono text-[10px] text-muted">
                              {item.employeeCode} · {item.departmentName}
                            </div>
                          </td>
                          <td className="px-4 py-3.5">
                            <Badge tone={cat.tone}>{cat.label}</Badge>
                            {item.achievementMetric && (
                              <div className="mt-1 text-[11px] font-medium text-emerald-700">
                                {item.achievementMetric}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3.5 max-w-sm">
                            <div className="font-semibold text-ink">{item.title}</div>
                            <div className="text-[11px] text-muted mt-0.5 line-clamp-2">
                              {item.reason}
                            </div>
                            {item.decisionNumber && (
                              <div className="font-mono text-[10px] text-brand-700 mt-0.5">
                                Số QĐ: {item.decisionNumber} · Ngày {item.awardDate}
                              </div>
                            )}
                            {item.rejectionReason && (
                              <div className="text-[11px] text-rose-600 mt-0.5">
                                Lý do từ chối: {item.rejectionReason}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono font-black text-amber-700 text-sm whitespace-nowrap">
                            +{formatVnd(item.amount)}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <Badge tone={st.tone}>{st.label}</Badge>
                          </td>
                          <td className="px-4 py-3.5 text-center whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1.5">
                              {isAdmin && item.status === 'PENDING' && item.employeeId !== user?.employeeId && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="success"
                                    disabled={busy}
                                    onClick={() => handleApproveReward(item)}
                                  >
                                    {busy ? (
                                      <Loader2 size={12} className="animate-spin" />
                                    ) : (
                                      <CheckCircle2 size={12} />
                                    )}
                                    Duyệt
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="danger-outline"
                                    disabled={busy}
                                    onClick={() => {
                                      setRejectTarget({
                                        kind: 'reward',
                                        id: item.id,
                                        label: `đề xuất thưởng của ${item.employeeName}`,
                                      })
                                      setRejectReason('')
                                    }}
                                  >
                                    <XCircle size={12} />
                                    Từ chối
                                  </Button>
                                </>
                              )}
                              {isHrOrAdmin &&
                                (item.status === 'PENDING' || item.status === 'REJECTED') && (
                                  <button
                                    disabled={busy}
                                    onClick={() => handleDelete('reward', item.id)}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                    title="Xóa đề xuất"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                )}
                              {item.status === 'APPROVED' && (
                                <span className="text-[11px] text-emerald-700 font-medium">
                                  Đã cộng lương
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB 2: OVERTIME TABLE
        =================================================================== */}
        {activeTab === 'overtime' && (
          <div className="space-y-4">
            {/* BLLĐ 2019 Policy Info Bar */}
            <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-blue-900 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium">
                <Filter size={14} className="text-blue-600 shrink-0" />
                <span>
                  Công thức chuẩn <strong>Điều 98 & 107 BLLĐ 2019</strong>: Ngày thường{' '}
                  <strong>150%</strong> · Cuối tuần <strong>200%</strong> · Lễ/Tết{' '}
                  <strong>300%</strong> · Trần tối đa <strong>40 giờ/tháng</strong>.
                </span>
              </div>
              <span className="text-[11px] font-semibold text-emerald-700 bg-white/80 rounded-lg px-2.5 py-1 border border-emerald-200">
                Miễn thuế TNCN phần chênh lệch &gt;100% (TT 111/2013/TT-BTC)
              </span>
            </div>

            <div className="rounded-2xl border border-line bg-white shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-line text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3.5">Nhân sự</th>
                      <th className="px-4 py-3.5">Ngày & Khung giờ</th>
                      <th className="px-4 py-3.5">Loại ngày & Hệ số</th>
                      <th className="px-4 py-3.5">Nội dung công việc</th>
                      <th className="px-4 py-3.5 text-right">Tiền công OT</th>
                      <th className="px-4 py-3.5">Trạng thái</th>
                      <th className="px-4 py-3.5 text-center">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line text-slate-700">
                    {loading ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-muted">
                          <Loader2 size={24} className="mx-auto animate-spin text-brand-600 mb-2" />
                          Đang tải danh sách đơn tăng ca...
                        </td>
                      </tr>
                    ) : overtimes.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-muted">
                          Chưa có đơn tăng ca nào trong kỳ tháng {month}/{year}.
                        </td>
                      </tr>
                    ) : (
                      overtimes.map((item) => {
                        const dt = DAY_TYPE_META[item.dayType] || DAY_TYPE_META.WEEKDAY
                        const st = STATUS_META[item.status] || STATUS_META.PENDING
                        const busy = actionId === item.id
                        const ownIds = [user?.employeeId, user?.employeeCode, user?.id].filter(
                          (value): value is string => Boolean(value)
                        )
                        const isSelf = ownIds.some(
                          (id) => id === item.employeeId || id === item.employeeCode
                        )
                        const canApproveOt =
                          isHrOrAdmin && item.status === 'PENDING' && !isSelf
                        const canCancelOt =
                          item.status === 'PENDING' && (isSelf || isHrOrAdmin)

                        return (
                          <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                            <td className="px-4 py-3.5">
                              <div className="font-bold text-ink">{item.employeeName}</div>
                              <div className="font-mono text-[10px] text-muted">
                                {item.employeeCode} · {item.departmentName}
                              </div>
                            </td>
                            <td className="px-4 py-3.5 whitespace-nowrap">
                              <div className="font-bold text-ink">{item.workDate}</div>
                              <div className="font-mono text-[11px] text-muted">
                                {item.startTime} – {item.endTime} ·{' '}
                                <strong className="text-brand-700">{item.hours} giờ</strong>
                              </div>
                            </td>
                            <td className="px-4 py-3.5 whitespace-nowrap">
                              <Badge tone={dt.tone}>
                                {dt.label} ({dt.rateLabel})
                              </Badge>
                              <div className="font-mono text-[10px] text-muted mt-1">
                                Đơn giá: {formatVnd(item.hourlyRate)}/h
                              </div>
                            </td>
                            <td className="px-4 py-3.5 max-w-xs">
                              <div className="text-slate-800 line-clamp-2">{item.reason}</div>
                              {item.rejectionReason && (
                                <div className="text-[11px] text-rose-600 mt-0.5">
                                  Từ chối: {item.rejectionReason}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3.5 text-right whitespace-nowrap">
                              <div className="font-mono font-black text-emerald-700 text-sm">
                                +{formatVnd(item.totalAmount)}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500">
                                Miễn thuế: {formatVnd(item.taxExemptAmount)}
                              </div>
                            </td>
                            <td className="px-4 py-3.5 whitespace-nowrap">
                              <Badge tone={st.tone}>{st.label}</Badge>
                            </td>
                            <td className="px-4 py-3.5 text-center whitespace-nowrap">
                              <div className="flex items-center justify-center gap-1.5">
                                {canApproveOt && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="success"
                                      disabled={busy}
                                      onClick={() => handleApproveOvertime(item)}
                                    >
                                      {busy ? (
                                        <Loader2 size={12} className="animate-spin" />
                                      ) : (
                                        <CheckCircle2 size={12} />
                                      )}
                                      Duyệt
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="danger-outline"
                                      disabled={busy}
                                      onClick={() => {
                                        setRejectTarget({
                                          kind: 'overtime',
                                          id: item.id,
                                          label: `đơn tăng ca ngày ${item.workDate} của ${item.employeeName}`,
                                        })
                                        setRejectReason('')
                                      }}
                                    >
                                      <XCircle size={12} />
                                      Từ chối
                                    </Button>
                                  </>
                                )}
                                {canCancelOt && (
                                  <button
                                    disabled={busy}
                                    onClick={() => handleDelete('overtime', item.id)}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                    title="Hủy đơn tăng ca"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                )}
                                {item.status === 'APPROVED' && (
                                  <span className="text-[11px] text-emerald-700 font-medium">
                                    Đã cộng lương
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ===================================================================
            DEPARTMENT BREAKDOWN FOR HR & ADMIN
        =================================================================== */}
        {isHrOrAdmin && summary && summary.departmentBreakdown.length > 0 && (
          <Card className="p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                <Building2 size={16} className="text-brand-600" />
                Phân bổ Quỹ Thưởng & Tăng ca theo Đơn vị (Tháng {month}/{year})
              </h3>
              <Badge tone="brand">{summary.departmentBreakdown.length} đơn vị</Badge>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {summary.departmentBreakdown.map((dept) => (
                <div
                  key={dept.departmentName}
                  className="rounded-xl border border-line bg-slate-50/70 p-3.5 flex flex-col gap-1.5 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <strong className="text-ink">{dept.departmentName}</strong>
                    <span className="text-[11px] text-muted">{dept.recipientCount} nhân sự</span>
                  </div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-600">Thưởng thành tích:</span>
                    <span className="font-mono font-bold text-amber-700">
                      {formatVnd(dept.rewardAmount)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-600">Tiền công OT ({dept.overtimeHours}h):</span>
                    <span className="font-mono font-bold text-emerald-700">
                      {formatVnd(dept.overtimeAmount)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* ===================================================================
            MODAL 1: TẠO ĐỀ XUẤT THƯỞNG THÀNH TÍCH
        =================================================================== */}
        {showRewardModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
            onClick={() => setShowRewardModal(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Tạo đề xuất phần thưởng và thành tích"
              className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-line px-6 py-4 bg-slate-50">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                    <Trophy size={18} />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-ink">
                      Tạo Đề Xuất Phần Thưởng & Thành Tích
                    </h3>
                    <p className="text-[11px] text-muted">
                      Kỳ lương áp dụng: Tháng {month}/{year}
                    </p>
                  </div>
                </div>
                <button
                  aria-label="Đóng biểu mẫu đề xuất thưởng"
                  onClick={() => setShowRewardModal(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleCreateReward} className="p-6 space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="reward-employee" className="block font-semibold text-ink mb-1">
                      Nhân sự nhận thưởng *
                    </label>
                    <select id="reward-employee"
                      required
                      value={rewardForm.employeeId}
                      onChange={(e) =>
                        setRewardForm({ ...rewardForm, employeeId: e.target.value })
                      }
                      className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                    >
                      <option value="">-- Chọn cán bộ / giảng viên --</option>
                      {employees.map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.fullName} ({emp.employeeCode})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="reward-category" className="block font-semibold text-ink mb-1">Hạng mục thưởng *</label>
                    <select id="reward-category"
                      value={rewardForm.category}
                      onChange={(e) =>
                        setRewardForm({
                          ...rewardForm,
                          category: e.target.value as RewardCategory,
                        })
                      }
                      className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                    >
                      {Object.entries(CATEGORY_META).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="reward-title" className="block font-semibold text-ink mb-1">
                    Tiêu đề khen thưởng *
                  </label>
                  <input id="reward-title"
                    required
                    type="text"
                    placeholder="VD: Thưởng vượt 120% chỉ tiêu tuyển sinh đợt 1 / Giải thưởng NCKH..."
                    value={rewardForm.title}
                    onChange={(e) => setRewardForm({ ...rewardForm, title: e.target.value })}
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="reward-amount" className="block font-semibold text-ink mb-1">
                      Mức tiền thưởng (VNĐ) *
                    </label>
                    <input id="reward-amount"
                      required
                      type="number"
                      min={10000}
                      step={50000}
                      value={rewardForm.amount}
                      onChange={(e) => setRewardForm({ ...rewardForm, amount: e.target.value })}
                      className="w-full rounded-xl border border-line px-3 py-2 font-mono font-bold text-amber-800 focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="reward-date" className="block font-semibold text-ink mb-1">Ngày ghi nhận</label>
                    <input id="reward-date"
                      type="date"
                      value={rewardForm.awardDate}
                      onChange={(e) => setRewardForm({ ...rewardForm, awardDate: e.target.value })}
                      className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {AMOUNT_PRESETS.map((val) => (
                    <button
                      type="button"
                      key={val}
                      onClick={() => setRewardForm({ ...rewardForm, amount: String(val) })}
                      className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-mono font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                    >
                      {(val / 1_000_000).toLocaleString('vi-VN')} tr
                    </button>
                  ))}
                </div>

                <div>
                  <label htmlFor="reward-achievement" className="block font-semibold text-ink mb-1">
                    Chỉ số / Thành tích đạt được
                  </label>
                  <input id="reward-achievement"
                    type="text"
                    placeholder="VD: Đạt 125% chỉ tiêu doanh số, Giải Nhất cấp Quốc gia..."
                    value={rewardForm.achievementMetric}
                    onChange={(e) =>
                      setRewardForm({ ...rewardForm, achievementMetric: e.target.value })
                    }
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                  />
                </div>

                <div>
                  <label htmlFor="reward-reason" className="block font-semibold text-ink mb-1">
                    Lý do / Minh chứng chi tiết *
                  </label>
                  <textarea id="reward-reason"
                    required
                    rows={3}
                    placeholder="Mô tả rõ cơ sở đề xuất khen thưởng, minh chứng kết quả đạt được..."
                    value={rewardForm.reason}
                    onChange={(e) => setRewardForm({ ...rewardForm, reason: e.target.value })}
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                  />
                </div>

                {isAdmin && (
                  <label className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rewardForm.autoApprove}
                      onChange={(e) =>
                        setRewardForm({ ...rewardForm, autoApprove: e.target.checked })
                      }
                      className="rounded border-emerald-300"
                    />
                    <span className="font-semibold text-emerald-900">
                      Phê duyệt ngay lập tức & tự động cộng vào Bảng lương tháng {month}/{year}
                    </span>
                  </label>
                )}

                <div className="flex justify-end gap-2 pt-3 border-t border-line">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowRewardModal(false)}
                  >
                    Hủy
                  </Button>
                  <Button type="submit" variant="primary" loading={submittingReward}>
                    Lưu đề xuất thưởng
                  </Button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ===================================================================
            MODAL 2: ĐĂNG KÝ TĂNG CA (OT) + TẠM TÍNH REALTIME
        =================================================================== */}
        {showOtModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
            onClick={() => setShowOtModal(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Đăng ký làm thêm giờ và tiền công tăng ca"
              className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-line px-6 py-4 bg-slate-50">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-100 text-brand-700">
                    <Clock size={18} />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-ink">
                      Đăng Ký Làm Thêm Giờ / Tiền Công Tăng Ca (OT)
                    </h3>
                    <p className="text-[11px] text-muted">
                      Tự động tính hệ số 150% / 200% / 300% theo Điều 98 Bộ luật Lao động 2019
                    </p>
                  </div>
                </div>
                <button
                  aria-label="Đóng biểu mẫu tăng ca"
                  onClick={() => setShowOtModal(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleCreateOvertime} className="p-6 space-y-4 text-xs">
                {isHrOrAdmin && employees.length > 0 && (
                  <div>
                    <label htmlFor="overtime-employee" className="block font-semibold text-ink mb-1">
                      Nhân sự thực hiện tăng ca
                    </label>
                    <select id="overtime-employee"
                      value={otForm.employeeId}
                      onChange={(e) => setOtForm({ ...otForm, employeeId: e.target.value })}
                      className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                    >
                      {employees.map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.fullName} ({emp.employeeCode})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="overtime-date" className="block font-semibold text-ink mb-1">Ngày tăng ca *</label>
                    <input id="overtime-date"
                      required
                      type="date"
                      value={otForm.workDate}
                      onChange={(e) => {
                        const val = e.target.value
                        setOtForm({
                          ...otForm,
                          workDate: val,
                          dayType: detectDayTypeFromDate(val),
                        })
                      }}
                      className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="overtime-day-type" className="block font-semibold text-ink mb-1">
                      Loại ngày & Hệ số *
                    </label>
                    <select id="overtime-day-type"
                      value={otForm.dayType}
                      onChange={(e) =>
                        setOtForm({ ...otForm, dayType: e.target.value as OvertimeDayType })
                      }
                      className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                    >
                      <option value="WEEKDAY">Ngày thường (150%)</option>
                      <option value="WEEKEND">Ngày nghỉ hàng tuần T7/CN (200%)</option>
                      <option value="HOLIDAY">Ngày Lễ / Tết (300%)</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="overtime-start" className="block font-semibold text-ink mb-1">Từ giờ *</label>
                    <input id="overtime-start"
                      required
                      type="time"
                      value={otForm.startTime}
                      onChange={(e) => {
                        const nextStart = e.target.value
                        setOtForm({
                          ...otForm,
                          startTime: nextStart,
                          hours: String(calcHoursBetween(nextStart, otForm.endTime)),
                        })
                      }}
                      className="w-full rounded-xl border border-line px-3 py-2 font-mono focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="overtime-end" className="block font-semibold text-ink mb-1">Đến giờ *</label>
                    <input id="overtime-end"
                      required
                      type="time"
                      value={otForm.endTime}
                      onChange={(e) => {
                        const nextEnd = e.target.value
                        setOtForm({
                          ...otForm,
                          endTime: nextEnd,
                          hours: String(calcHoursBetween(otForm.startTime, nextEnd)),
                        })
                      }}
                      className="w-full rounded-xl border border-line px-3 py-2 font-mono focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="overtime-hours" className="block font-semibold text-ink mb-1">Tổng số giờ *</label>
                    <input id="overtime-hours"
                      required
                      type="number"
                      min={0.5}
                      max={12}
                      step={0.5}
                      value={otForm.hours}
                      onChange={(e) => setOtForm({ ...otForm, hours: e.target.value })}
                      className="w-full rounded-xl border border-line px-3 py-2 font-mono font-bold text-brand-700 focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                    />
                  </div>
                </div>

                {/* Live Realtime OT Estimate Box */}
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-emerald-900 flex items-center gap-1.5">
                      <DollarSign size={14} /> Dự toán Tiền công Tăng ca (Realtime)
                    </span>
                    {estimatingOt && (
                      <Loader2 size={13} className="animate-spin text-emerald-700" />
                    )}
                  </div>
                  {otEstimate ? (
                    <>
                      <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-700">
                        <div>
                          Đơn giá giờ cơ bản (HS {otEstimate.salaryCoefficient}):{' '}
                          <strong className="font-mono">{formatVnd(otEstimate.hourlyRate)}/h</strong>
                        </div>
                        <div>
                          Hệ số áp dụng:{' '}
                          <strong className="font-mono text-brand-700">
                            {Math.round(otEstimate.multiplier * 100)}% ({otEstimate.hours}h)
                          </strong>
                        </div>
                        <div>
                          Phần miễn thuế TNCN:{' '}
                          <strong className="font-mono text-emerald-700">
                            {formatVnd(otEstimate.taxExemptAmount)}
                          </strong>
                        </div>
                        <div>
                          Hạn mức tháng còn lại:{' '}
                          <strong
                            className={`font-mono ${
                              otEstimate.remainingHours < otEstimate.hours
                                ? 'text-rose-600'
                                : 'text-blue-700'
                            }`}
                          >
                            {otEstimate.remainingHours} / {otEstimate.monthlyLimitHours} giờ
                          </strong>
                        </div>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-emerald-200">
                        <span className="font-semibold text-emerald-900">
                          Tổng tiền công tăng ca ước tính:
                        </span>
                        <span className="font-mono text-lg font-black text-emerald-700">
                          +{formatVnd(otEstimate.totalAmount)}
                        </span>
                      </div>
                    </>
                  ) : (
                    <p className="text-[11px] text-emerald-800">
                      Nhập số giờ từ 0.5 – 12 giờ để xem dự toán tiền công tăng ca tự động.
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="overtime-reason" className="block font-semibold text-ink mb-1">
                    Nội dung công việc tăng ca *
                  </label>
                  <textarea id="overtime-reason"
                    required
                    rows={3}
                    placeholder="VD: Chấm đồ án Studio cuối tuần, hỗ trợ tổ chức hội thảo / chốt sổ lương..."
                    value={otForm.reason}
                    onChange={(e) => setOtForm({ ...otForm, reason: e.target.value })}
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-line">
                  <Button type="button" variant="outline" onClick={() => setShowOtModal(false)}>
                    Hủy
                  </Button>
                  <Button type="submit" variant="primary" loading={submittingOt}>
                    Gửi đơn tăng ca
                  </Button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ===================================================================
            MODAL 3: NHẬP LÝ DO TỪ CHỐI
        =================================================================== */}
        {rejectTarget && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
            onClick={() => setRejectTarget(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Xác nhận từ chối"
              className="w-full max-w-md rounded-2xl bg-white shadow-2xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-line px-5 py-3.5 bg-rose-50">
                <h3 className="text-sm font-bold text-rose-900">Xác nhận Từ chối</h3>
                <button
                  aria-label="Đóng hộp thoại từ chối"
                  onClick={() => setRejectTarget(null)}
                  className="p-1 rounded-lg text-rose-500 hover:bg-rose-100"
                >
                  <X size={16} />
                </button>
              </div>
              <div className="p-5 space-y-3 text-xs">
                <p className="text-slate-600">
                  Nhập lý do từ chối cho <strong>{rejectTarget.label}</strong>:
                </p>
                <textarea aria-label="Lý do từ chối"
                  rows={3}
                  autoFocus
                  placeholder="Nhập lý do từ chối cụ thể (tối thiểu 3 ký tự)..."
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-rose-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                />
                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="outline" size="sm" onClick={() => setRejectTarget(null)}>
                    Đóng
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    loading={actionId === rejectTarget.id}
                    onClick={handleConfirmReject}
                  >
                    Xác nhận Từ chối
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </AuthGuard>
  )
}
