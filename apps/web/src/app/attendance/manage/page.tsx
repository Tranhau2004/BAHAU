'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  Building2,
  Camera,
  CheckCircle2,
  Eye,
  Lock,
  Search,
  Settings2,
  Table2,
  Unlock,
  Upload,
  X,
} from 'lucide-react'
import { AuthGuard } from '../../../components/AuthGuard'
import { useAuth } from '../../../context/AuthContext'
import apiClient from '../../../services/api-client'
import { SitePolicyManager } from '../../../components/attendance/SitePolicyManager'
import { EvidenceViewerModal } from '../../../components/attendance/EvidenceViewerModal'
import type { AttendanceRecordDto } from '../../../components/attendance/types'

interface MonthlySummaryItem {
  id: string
  employeeId: string
  employeeCode: string
  fullName: string
  unitName: string
  periodId: string
  standardDays: number
  actualWorkingDays: number
  paidLeaveDays: number
  unpaidLeaveDays: number
  businessTripDays: number
  lateCount: number
  earlyLeaveCount: number
  totalPayableDays: number
  isFinalized: boolean
}

interface PeriodInfo {
  id: string
  month: number
  year: number
  standardWorkingDays: number
  isLocked: boolean
  lockedAt?: string | null
  note?: string | null
}

function getVnMonthYear(): { month: number; year: number } {
  const vnStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date())
  const [y, m] = vnStr.split('-').map(Number)
  return { month: m, year: y }
}

function incompleteDayLabel(
  checkIn?: string | null,
  checkOut?: string | null
): string {
  const hasIn = Boolean(checkIn)
  const hasOut = Boolean(checkOut)
  if (hasIn && !hasOut) return 'Thiếu giờ ra (0 công)'
  if (!hasIn && hasOut) return 'Thiếu giờ vào (0 công)'
  return 'Ngày chưa hoàn tất (0 công)'
}

function getVnDateStr(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function formatVnTime(iso?: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatRecordSource(rec: AttendanceRecordDto): {
  siteLabel: string
  sourceBadge: string
} {
  const sites = Array.from(
    new Set([rec.checkInSiteName, rec.checkOutSiteName, rec.siteName].filter(Boolean))
  ) as string[]
  if (sites.length > 0) {
    return {
      siteLabel: sites.join(' → '),
      sourceBadge: 'IP + GPS',
    }
  }
  const src = (rec.deviceSource || '').trim()
  if (rec.isLegacySource) {
    return { siteLabel: src || 'Bản ghi lịch sử', sourceBadge: 'Nguồn cũ' }
  }
  if (!src) {
    return { siteLabel: '—', sourceBadge: 'Hệ thống' }
  }
  if (/FACE|KIOSK|BIOMETRIC|GATE/i.test(src)) {
    return { siteLabel: src, sourceBadge: 'Nguồn cũ' }
  }
  return { siteLabel: src, sourceBadge: src }
}

export default function AttendanceManagePage() {
  const { can } = useAuth()
  const canViewTimesheet = can('attendance:view_unit')
  const canImport = can('attendance:import_raw')
  const canLock = can('attendance:lock_period')
  const canManagePolicy = can('attendance:manage_policy')
  const canViewEvidence = can('attendance:view_evidence')

  const [selectedTab, setActiveTab] = useState<'timesheet' | 'sites'>('timesheet')
  const activeTab = !canViewTimesheet && canManagePolicy ? 'sites' : selectedTab

  const [selectedPeriod, setSelectedPeriod] = useState(getVnMonthYear)
  const { month, year } = selectedPeriod
  const requestVersion = useRef(0)
  const [period, setPeriod] = useState<PeriodInfo | null>(null)
  const [items, setItems] = useState<MonthlySummaryItem[]>([])
  const [dailyRecords, setDailyRecords] = useState<AttendanceRecordDto[]>([])
  const [searchTerm, setSearchTerm] = useState('')
  const [selectedUnit, setSelectedUnit] = useState('ALL')
  const [dateFilter, setDateFilter] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  // Evidence on-demand modal state (never auto-fetched)
  const [evidenceTarget, setEvidenceTarget] = useState<{
    recordId: string
    label: string
  } | null>(null)
  const [manualRecordIdInput, setManualRecordIdInput] = useState('')

  // Modals
  const [showImportModal, setShowImportModal] = useState(false)
  const [importJson, setImportJson] = useState('')
  const [importStatus, setImportStatus] = useState<string | null>(null)
  const [importSubmitting, setImportSubmitting] = useState(false)

  const [showLockModal, setShowLockModal] = useState(false)
  const [lockNote, setLockNote] = useState(
    'Đã hoàn tất đối soát số liệu công tháng. Chuyển phòng Kế hoạch - Tài chính lập phiếu lương.'
  )
  const [lockError, setLockError] = useState<string | null>(null)
  const [lockSubmitting, setLockSubmitting] = useState(false)

  const fetchManageAttendance = useCallback(async () => {
    if (!canViewTimesheet) return
    const version = ++requestVersion.current
    setIsLoading(true)
    setErrorMsg(null)
    const res = await apiClient.attendance.getUnitAttendance({ month, year })
    if (version !== requestVersion.current) return
    setIsLoading(false)

    if (!res.ok || !res.data) {
      setPeriod(null)
      setItems([])
      setDailyRecords([])
      setErrorMsg(res.error || `Không thể tải bảng công đơn vị (HTTP ${res.status}).`)
      return
    }
    setPeriod(res.data.period ?? null)
    setItems(Array.isArray(res.data.items) ? res.data.items : [])
    setDailyRecords(Array.isArray(res.data.records) ? res.data.records : [])
  }, [canViewTimesheet, month, year])

  useEffect(() => {
    void fetchManageAttendance()
    return () => { requestVersion.current += 1 }
  }, [fetchManageAttendance])

  const movePeriod = (months: number) => {
    if (lockSubmitting || importSubmitting) return
    requestVersion.current += 1
    const next = new Date(Date.UTC(year, month - 1 + months, 1))
    const target = { month: next.getUTCMonth() + 1, year: next.getUTCFullYear() }
    setSelectedPeriod(target)
    setPeriod(null)
    setItems([])
    setDailyRecords([])
    setIsLoading(true)
    setErrorMsg(null)
    setShowLockModal(false)
    setShowImportModal(false)
  }

  const canUseSelectedPeriod = canViewTimesheet && !isLoading && period?.month === month && period?.year === year

  const handleToggleLock = async () => {
    if (!canLock || !canUseSelectedPeriod || !period || lockSubmitting || importSubmitting) return
    setLockSubmitting(true)
    setLockError(null)
    const nextLockedState = !period.isLocked
    const res = await apiClient.attendance.lockPeriod({
      month,
      year,
      isLocked: nextLockedState,
      note: lockNote,
    })
    setLockSubmitting(false)

    if (!res.ok) {
      setLockError(
        res.error || `Không thể cập nhật trạng thái khóa kỳ công (HTTP ${res.status}).`
      )
      return
    }
    if (res.data) setPeriod(res.data)
    setShowLockModal(false)
    fetchManageAttendance()
  }

  const handleFillSampleImport = () => {
    const mm = String(month).padStart(2, '0')
    const sample = [
      {
        employeeCode: 'DAU240001',
        workDate: `${year}-${mm}-09`,
        checkInTime: `${year}-${mm}-09T07:50:00+07:00`,
        checkOutTime: `${year}-${mm}-09T17:10:00+07:00`,
        deviceSource: 'HR_IMPORT',
      },
      {
        employeeCode: 'DAU240001',
        workDate: `${year}-${mm}-10`,
        checkInTime: `${year}-${mm}-10T08:00:00+07:00`,
        checkOutTime: `${year}-${mm}-10T17:05:00+07:00`,
        deviceSource: 'HR_IMPORT',
      },
    ]
    setImportJson(JSON.stringify(sample, null, 2))
  }

  const handleImportSubmit = async () => {
    if (!canImport || !canUseSelectedPeriod || period?.isLocked || importSubmitting || lockSubmitting) return
    setImportSubmitting(true)
    setImportStatus(null)
    try {
      const parsedRecords = JSON.parse(importJson)
      const res = await apiClient.attendance.importRecords({
        month,
        year,
        records: parsedRecords,
      })
      if (res.ok) {
        setImportStatus(
          `SUCCESS: Import thành công ${res.data?.importedCount ?? 0} bản ghi chấm công (đã ghi AuditEvent)!`
        )
        fetchManageAttendance()
      } else {
        setImportStatus(
          `ERROR: ${res.error || `Không thể import dữ liệu (HTTP ${res.status})`}`
        )
      }
    } catch (e: unknown) {
      setImportStatus(
        `ERROR: Lỗi cú pháp JSON hoặc kết nối: ${e instanceof Error ? e.message : 'Không xác định'}`
      )
    } finally {
      setImportSubmitting(false)
    }
  }

  const unitNames = useMemo(
    () => Array.from(new Set(items.map((it) => it.unitName).filter(Boolean))),
    [items]
  )

  const filteredItems = useMemo(
    () =>
      items.filter((item) => {
        const q = searchTerm.trim().toLowerCase()
        const matchSearch =
          !q ||
          item.fullName.toLowerCase().includes(q) ||
          item.employeeCode.toLowerCase().includes(q)
        const matchUnit = selectedUnit === 'ALL' || item.unitName === selectedUnit
        return matchSearch && matchUnit
      }),
    [items, searchTerm, selectedUnit]
  )

  const filteredDailyRecords = useMemo(
    () =>
      dailyRecords.filter((rec) => {
        const q = searchTerm.trim().toLowerCase()
        const matchSearch =
          !q ||
          (rec.fullName || '').toLowerCase().includes(q) ||
          (rec.employeeCode || '').toLowerCase().includes(q) ||
          (rec.siteName || '').toLowerCase().includes(q) ||
          (rec.deviceSource || '').toLowerCase().includes(q)
        const matchUnit = selectedUnit === 'ALL' || rec.unitName === selectedUnit
        const matchDate = !dateFilter || rec.workDate === dateFilter
        return matchSearch && matchUnit && matchDate
      }),
    [dailyRecords, searchTerm, selectedUnit, dateFilter]
  )

  const todayVn = getVnDateStr()
  const totalStaff = filteredItems.length
  const totalPayable = filteredItems.reduce((acc, it) => acc + it.totalPayableDays, 0)
  const totalLate = filteredItems.reduce((acc, it) => acc + it.lateCount, 0)

  const renderDailyStatusBadge = (rec: AttendanceRecordDto) => {
    const hasIn = Boolean(rec.checkInTime)
    const hasOut = Boolean(rec.checkOutTime)
    const inShiftToday = rec.workDate === todayVn && hasIn && !hasOut
    const dayComplete = hasIn && hasOut
    const excused =
      rec.status === 'ON_LEAVE' ||
      rec.status === 'BUSINESS_TRIP' ||
      rec.status === 'HOLIDAY' ||
      rec.status === 'WEEKEND'

    if (inShiftToday) {
      return (
        <span className="inline-flex items-center rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 ring-1 ring-inset ring-blue-600/20">
          Đang trong ca
        </span>
      )
    }
    // Single punch is 0 payable days (isSinglePunch), including when status is still PRESENT.
    if (!excused && !dayComplete && !(rec.status === 'ABSENT' && !hasIn && !hasOut)) {
      return (
        <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-600/20">
          {incompleteDayLabel(rec.checkInTime, rec.checkOutTime)}
        </span>
      )
    }
    switch (rec.status) {
      case 'PRESENT':
        return (
          <span className="inline-flex items-center rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
            Đúng giờ
          </span>
        )
      case 'LATE':
        return (
          <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-600/20">
            Đi muộn
          </span>
        )
      case 'EARLY_LEAVE':
        return (
          <span className="inline-flex items-center rounded-md bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-800 ring-1 ring-inset ring-orange-600/20">
            Về sớm
          </span>
        )
      case 'ON_LEAVE':
        return (
          <span className="inline-flex items-center rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 ring-1 ring-inset ring-blue-700/20">
            Nghỉ phép
          </span>
        )
      case 'BUSINESS_TRIP':
        return (
          <span className="inline-flex items-center rounded-md bg-purple-50 px-2 py-0.5 text-[11px] font-semibold text-purple-700 ring-1 ring-inset ring-purple-700/20">
            Công tác
          </span>
        )
      default:
        return (
          <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
            {rec.status}
          </span>
        )
    }
  }

  return (
    <AuthGuard
      requiredPermissions={['attendance:view_unit', 'attendance:manage_policy']}
      moduleName="Quản lý & Khóa Kỳ Chấm Công"
    >
      <div className="space-y-8">
        {/* Navigation and Title */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/attendance"
                className="text-sm font-semibold text-blue-900 hover:underline"
              >
                ← Bảng công cá nhân
              </Link>
              <span className="text-slate-300">/</span>
              <h1 className="text-2xl font-black tracking-tight text-slate-900 sm:text-3xl">
                Quản Trị Bảng Công &amp; Cơ Sở
              </h1>
            </div>
            <p className="mt-1 text-sm text-slate-500">
              Dành cho Trưởng đơn vị &amp; Phòng Tổ chức - Hành chính: Đối soát công, xem bằng
              chứng theo quyền, cấu hình IP/vị trí cơ sở và khóa sổ kỳ công.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {activeTab === 'timesheet' && (
              <>
                <div className="flex items-center rounded-lg border border-slate-300 bg-white p-1 shadow-sm">
                  <button
                    type="button"
                    onClick={() => movePeriod(-1)}
                    disabled={lockSubmitting || importSubmitting}
                    aria-label="Tháng trước"
                    className="rounded px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                  >
                    ◀
                  </button>
                  <span className="px-3 text-xs font-bold text-slate-800">
                    Tháng {month}/{year}
                  </span>
                  <button
                    type="button"
                    onClick={() => movePeriod(1)}
                    disabled={lockSubmitting || importSubmitting}
                    aria-label="Tháng sau"
                    className="rounded px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                  >
                    ▶
                  </button>
                </div>

                {canImport && (
                  <button
                    type="button"
                    onClick={() => {
                      setImportStatus(null)
                      setShowImportModal(true)
                    }}
                    disabled={!canUseSelectedPeriod || period?.isLocked || lockSubmitting || importSubmitting}
                    className={`rounded-lg px-3.5 py-2 text-sm font-semibold shadow transition ${
                      period?.isLocked
                        ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                        : 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <Upload size={14} className="inline mr-1.5" />
                    <span>Import Chấm Công (Lớp 1)</span>
                  </button>
                )}

                {canLock && (
                  <button
                    type="button"
                    onClick={() => {
                      setLockError(null)
                      setShowLockModal(true)
                    }}
                    disabled={!canUseSelectedPeriod || lockSubmitting || importSubmitting}
                    className={`rounded-lg px-4 py-2 text-sm font-semibold shadow transition inline-flex items-center gap-1.5 ${
                      period?.isLocked
                        ? 'bg-amber-600 text-white hover:bg-amber-700'
                        : 'bg-rose-700 text-white hover:bg-rose-800'
                    }`}
                  >
                    {!canUseSelectedPeriod ? (
                      <span>{isLoading ? 'Đang tải kỳ công…' : 'Chưa có trạng thái kỳ công'}</span>
                    ) : period?.isLocked ? (
                      <>
                        <Unlock size={15} />
                        <span>Mở Khóa Kỳ Công</span>
                      </>
                    ) : (
                      <>
                        <Lock size={15} />
                        <span>Chốt &amp; Khóa Kỳ Công (Lớp 3)</span>
                      </>
                    )}
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Section Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
          {canViewTimesheet && (
            <button
              type="button"
              onClick={() => setActiveTab('timesheet')}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs sm:text-sm font-bold transition ${
                activeTab === 'timesheet'
                  ? 'bg-blue-900 text-white shadow-sm'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Table2 size={15} />
              <span>Bảng Công &amp; Đối Soát Nguồn</span>
            </button>
          )}

          {canManagePolicy && (
            <button
              type="button"
              onClick={() => setActiveTab('sites')}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs sm:text-sm font-bold transition ${
                activeTab === 'sites'
                  ? 'bg-blue-900 text-white shadow-sm'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Settings2 size={15} />
              <span>Cấu Hình Cơ Sở &amp; Chính Sách IP/GPS</span>
            </button>
          )}
        </div>

        {/* Tab 2: HR Site & Policy Configuration (strictly gated by attendance:manage_policy) */}
        {activeTab === 'sites' && canManagePolicy ? (
          <SitePolicyManager canManagePolicy={canManagePolicy} />
        ) : (
          <>
            {errorMsg && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs sm:text-sm text-rose-800 flex items-center gap-2">
                <AlertTriangle size={16} className="shrink-0 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Lock Notice */}
            {period?.isLocked && (
              <div className="rounded-xl border border-rose-200 bg-rose-50/80 p-4 text-rose-900 flex items-center justify-between">
                <div className="flex items-center space-x-3">
                  <Lock size={20} className="text-rose-700 shrink-0" />
                  <div>
                    <p className="text-sm font-bold">
                      KỲ CÔNG THÁNG {month}/{year} ĐANG Ở TRẠNG THÁI KHÓA SỔ (IMMUTABLE)
                    </p>
                    <p className="text-xs text-rose-700 mt-0.5">
                      {period.note ||
                        'Toàn bộ số liệu công đã được đóng băng. Mọi thao tác ghi nhận hoặc nộp giải trình mới bị từ chối.'}
                    </p>
                  </div>
                </div>
                <span className="text-xs font-bold rounded bg-rose-200/80 px-3 py-1 text-rose-950">
                  LOCKED
                </span>
              </div>
            )}

            {/* Aggregate KPI */}
            {canUseSelectedPeriod && <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <span className="text-xs font-medium text-slate-500">Tổng số CBGV theo dõi</span>
                <div className="mt-2 flex items-baseline gap-1">
                  <span className="text-2xl font-black text-slate-900">{totalStaff}</span>
                  <span className="text-xs text-slate-500">nhân sự</span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <span className="text-xs font-medium text-slate-500">
                  Tổng ngày công tính lương
                </span>
                <div className="mt-2 flex items-baseline gap-1">
                  <span className="text-2xl font-black text-blue-900">
                    {totalPayable.toFixed(1)}
                  </span>
                  <span className="text-xs text-slate-500">ngày công</span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <span className="text-xs font-medium text-slate-500">Tổng số lượt đi muộn</span>
                <div className="mt-2 flex items-baseline gap-1">
                  <span className="text-2xl font-black text-amber-600">{totalLate}</span>
                  <span className="text-xs text-slate-500">lượt vi phạm</span>
                </div>
              </div>
            </div>}

            {/* Filters */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex flex-1 flex-wrap items-center gap-3">
                <input
                  type="text"
                  aria-label="Tìm nhân sự theo mã, họ tên hoặc cơ sở"
                  placeholder="Tìm theo Mã CBGV, Họ tên hoặc Cơ sở..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full max-w-sm rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                />
                <select
                  aria-label="Lọc theo đơn vị"
                  value={selectedUnit}
                  onChange={(e) => setSelectedUnit(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                >
                  <option value="ALL">-- Tất cả đơn vị --</option>
                  {unitNames.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  aria-label="Lọc ngày đối soát chi tiết"
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                />
                {dateFilter && (
                  <button
                    type="button"
                    onClick={() => setDateFilter('')}
                    className="text-xs text-blue-800 hover:underline"
                  >
                    Xóa lọc ngày
                  </button>
                )}
              </div>

              <div className="text-xs text-slate-500">
                Hiển thị <strong>{filteredItems.length}</strong> / {items.length} nhân sự
              </div>
            </div>

            {/* Layer 3: Monthly Summary Table */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="border-b border-slate-200 bg-slate-50/70 px-6 py-3 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">
                  Bảng Tổng Hợp Công Tháng {month}/{year} (Lớp 3)
                </h2>
                <span className="text-xs text-slate-500">
                  {isLoading ? 'Đang tải...' : `${filteredItems.length} nhân sự`}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-600">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-6 py-3.5">Mã CBGV</th>
                      <th className="px-6 py-3.5">Họ và tên</th>
                      <th className="px-6 py-3.5">Đơn vị công tác</th>
                      <th className="px-4 py-3.5 text-center">Định mức</th>
                      <th className="px-4 py-3.5 text-center text-emerald-700">Thực làm</th>
                      <th className="px-4 py-3.5 text-center text-blue-700">Nghỉ phép</th>
                      <th className="px-4 py-3.5 text-center text-purple-700">Công tác</th>
                      <th className="px-4 py-3.5 text-center text-amber-700">Đi muộn</th>
                      <th className="px-6 py-3.5 text-center text-blue-900 font-bold">
                        Tổng công lương
                      </th>
                      <th className="px-6 py-3.5 text-center">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredItems.map((row) => (
                      <tr key={row.employeeId || row.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-6 py-3.5 font-mono font-semibold text-slate-900">
                          {row.employeeCode}
                        </td>
                        <td className="px-6 py-3.5 font-bold text-slate-900">{row.fullName}</td>
                        <td className="px-6 py-3.5 text-slate-600">{row.unitName}</td>
                        <td className="px-4 py-3.5 text-center">{row.standardDays}</td>
                        <td className="px-4 py-3.5 text-center font-bold text-emerald-600">
                          {row.actualWorkingDays}
                        </td>
                        <td className="px-4 py-3.5 text-center font-medium text-blue-600">
                          {row.paidLeaveDays}
                        </td>
                        <td className="px-4 py-3.5 text-center font-medium text-purple-600">
                          {row.businessTripDays}
                        </td>
                        <td className="px-4 py-3.5 text-center font-semibold text-amber-600">
                          {row.lateCount}
                        </td>
                        <td className="px-6 py-3.5 text-center font-black text-blue-950 text-sm">
                          {row.totalPayableDays}
                        </td>
                        <td className="px-6 py-3.5 text-center">
                          {period?.isLocked || row.isFinalized ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-600/20">
                              <CheckCircle2 size={12} />
                              <span>Đã chốt sổ</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-inset ring-slate-600/20">
                              Tạm tính
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Daily Reconciliation Table: Source / Site + On-Demand Evidence Viewer (gated by attendance:view_evidence) */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="border-b border-slate-200 bg-slate-50/70 px-6 py-3.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Bảng Đối Soát Lượt Chấm Công — Nguồn &amp; Cơ Sở (Lớp 1)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Ảnh khuôn mặt vào/ra, tọa độ GPS và IP không hiển thị mặc định trên bảng. Chỉ người có quyền{' '}
                    <code className="font-mono">attendance:view_evidence</code> mới mở xem chi tiết
                    theo yêu cầu (có ghi AuditEvent).
                  </p>
                </div>

                {canViewEvidence && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      const id = manualRecordIdInput.trim()
                      if (id) {
                        setEvidenceTarget({ recordId: id, label: `Record ID: ${id}` })
                      }
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      value={manualRecordIdInput}
                      onChange={(e) => setManualRecordIdInput(e.target.value)}
                      aria-label="Tra cứu bằng chứng theo mã bản ghi"
                      placeholder="Tra cứu bằng chứng theo Record ID..."
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-800 focus:border-blue-500 focus:outline-none w-56"
                    />
                    <button
                      type="submit"
                      disabled={!manualRecordIdInput.trim()}
                      className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-50"
                    >
                      <Search size={12} />
                      <span>Xem</span>
                    </button>
                  </form>
                )}
              </div>

              {filteredDailyRecords.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  {isLoading
                    ? 'Đang tải nhật ký chấm công đơn vị...'
                    : 'Không có bản ghi chấm công chi tiết khớp bộ lọc trong tháng này.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-600">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-5 py-3">Nhân sự</th>
                        <th className="px-4 py-3">Ngày công</th>
                        <th className="px-4 py-3">Vào / Ra</th>
                        <th className="px-4 py-3">Trạng thái</th>
                        <th className="px-4 py-3">Nguồn &amp; Cơ sở</th>
                        <th className="px-4 py-3">Giải trình</th>
                        {canViewEvidence && (
                          <th className="px-5 py-3 text-right">Bằng chứng đối soát</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredDailyRecords.map((rec) => {
                        const src = formatRecordSource(rec)
                        return (
                          <tr key={rec.id} className="hover:bg-slate-50/80 transition-colors">
                            <td className="px-5 py-3">
                              <div className="font-bold text-slate-900">
                                {rec.fullName || rec.employeeId}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                <span className="font-mono">{rec.employeeCode || '—'}</span>
                                {rec.unitName ? ` · ${rec.unitName}` : ''}
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                              {rec.workDate}
                            </td>
                            <td className="px-4 py-3 font-mono text-slate-800 whitespace-nowrap">
                              {formatVnTime(rec.checkInTime)} — {formatVnTime(rec.checkOutTime)}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              {renderDailyStatusBadge(rec)}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                    src.sourceBadge === 'IP + GPS'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {src.sourceBadge}
                                </span>
                                {rec.hasPhoto && (
                                  <span
                                    title="Có ảnh khuôn mặt"
                                    className="inline-flex items-center rounded-full bg-violet-100 px-1.5 py-0.5 text-violet-700"
                                  >
                                    <Camera size={11} />
                                  </span>
                                )}
                                <span className="inline-flex items-center gap-1 text-[11px] text-slate-700 font-medium">
                                  {src.sourceBadge === 'IP + GPS' && (
                                    <Building2 size={11} className="text-blue-700" />
                                  )}
                                  {src.siteLabel}
                                </span>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-[11px]">
                              {rec.adjustmentRequestId ? (
                                <span className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">
                                  Có giải trình
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            {canViewEvidence && (
                              <td className="px-5 py-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEvidenceTarget({
                                      recordId: rec.id,
                                      label: `${rec.fullName || rec.employeeCode || rec.employeeId} · ${rec.workDate}`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-900 hover:bg-blue-100 transition"
                                >
                                  <Eye size={12} />
                                  <span>
                                    {rec.hasPhoto
                                      ? 'Xem ảnh & bằng chứng'
                                      : rec.hasEvidence
                                        ? 'Xem bằng chứng'
                                        : 'Kiểm tra nguồn'}
                                  </span>
                                </button>
                              </td>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        {/* On-Demand Evidence Viewer Modal (gated by attendance:view_evidence) */}
        {canViewEvidence && (
          <EvidenceViewerModal
            recordId={evidenceTarget?.recordId ?? null}
            recordLabel={evidenceTarget?.label}
            onClose={() => setEvidenceTarget(null)}
          />
        )}

        {/* Import Modal */}
        {canImport && showImportModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
            <div className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="text-base font-bold text-slate-900">
                  Nạp Dữ Liệu Chấm Công Hàng Loạt (Lớp 1 — Có Audit)
                </h3>
                <button
                  type="button"
                  aria-label="Đóng hộp thoại nạp dữ liệu chấm công hàng loạt" onClick={() => setShowImportModal(false)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <X size={18} />
                </button>
              </div>

              <p className="text-xs text-slate-500">
                Thao tác đặc quyền dành cho Phòng TCHC để nạp dữ liệu công bổ sung có ghi nhật ký
                kiểm toán. Hệ thống tự động phân loại đúng giờ, đi muộn, về sớm và đối soát nghỉ phép.
              </p>

              {importStatus && (
                <div
                  className={`p-3 rounded-lg text-xs font-medium flex items-center gap-2 ${
                    importStatus.startsWith('SUCCESS:')
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border border-rose-200'
                  }`}
                >
                  {importStatus.startsWith('SUCCESS:') ? (
                    <CheckCircle2 size={15} />
                  ) : (
                    <AlertTriangle size={15} />
                  )}
                  <span>{importStatus.replace(/^(SUCCESS:|ERROR:)\s*/, '')}</span>
                </div>
              )}

              <div className="flex justify-between items-center">
                <span className="text-xs font-semibold text-slate-700">
                  Dữ liệu đầu vào (JSON array):
                </span>
                <button
                  type="button"
                  onClick={handleFillSampleImport}
                  className="text-xs text-blue-900 font-bold hover:underline"
                >
                  + Điền dữ liệu mẫu
                </button>
              </div>

              <textarea
                rows={8}
                aria-label="Dữ liệu đầu vào JSON"
                value={importJson}
                onChange={(e) => setImportJson(e.target.value)}
                placeholder='[ { "employeeCode": "DAU240001", "workDate": "2026-09-09", "checkInTime": "2026-09-09T07:55:00+07:00", "checkOutTime": "2026-09-09T17:05:00+07:00" } ]'
                className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
              />

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-100 text-xs">
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  onClick={handleImportSubmit}
                  disabled={importSubmitting || !canUseSelectedPeriod || importStatus?.startsWith('SUCCESS:')}
                  className="rounded-lg bg-blue-900 px-4 py-2 font-semibold text-white hover:bg-blue-800 transition"
                >
                  Tiến Hành Nạp Dữ Liệu
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Lock Confirmation Modal */}
        {canLock && showLockModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4">
              <h3 className="text-base font-bold text-slate-900">
                {period?.isLocked
                  ? 'Xác nhận Mở Khóa Kỳ Công'
                  : 'Xác nhận Khóa & Chốt Kỳ Công (Lớp 3)'}
              </h3>

              <p className="text-xs text-slate-600 leading-relaxed">
                {period?.isLocked
                  ? 'Mở khóa kỳ công sẽ cho phép CBGV tiếp tục nộp giải trình và chấm công bổ sung.'
                  : 'Khi kỳ công được KHÓA SỔ, toàn bộ dữ liệu bảng công Tháng ' +
                    month +
                    '/' +
                    year +
                    ' sẽ trở thành BẤT BIẾN (immutable). Mọi thao tác chấm công, giải trình và import dữ liệu mới trong kỳ này sẽ bị chặn hoàn toàn.'}
              </p>

              {lockError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {lockError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ghi chú khóa sổ / chốt công:
                </label>
                <textarea
                  rows={3}
                  aria-label="Ghi chú khóa sổ hoặc chốt công"
                  value={lockNote}
                  onChange={(e) => setLockNote(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2 text-xs">
                <button
                  type="button"
                  onClick={() => setShowLockModal(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Hủy bỏ
                </button>
                <button
                  type="button"
                  disabled={lockSubmitting || !canUseSelectedPeriod}
                  onClick={handleToggleLock}
                  className={`rounded-lg px-4 py-2 font-semibold text-white transition disabled:opacity-50 ${
                    period?.isLocked
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-rose-700 hover:bg-rose-800'
                  }`}
                >
                  {lockSubmitting
                    ? 'Đang xử lý...'
                    : period?.isLocked
                      ? 'Thực Hiện Mở Khóa'
                      : 'Xác Nhận Khóa Bất Biến'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AuthGuard>
  )
}
