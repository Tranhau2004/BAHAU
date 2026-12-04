'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  Eye,
  History,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Save,
  Shield,
  Wifi,
  X,
} from 'lucide-react'
import apiClient from '../../services/api-client'
import { SiteLocationMapPicker } from './SiteLocationMapPicker'
import type {
  AttendanceCurrentNetworkDto,
  AttendancePolicyVersionDto,
  AttendanceSiteDto,
  CreateAttendanceSiteInput,
  UpdateAttendanceSitePolicyInput,
} from './types'

function getActivePolicy(site: AttendanceSiteDto): AttendancePolicyVersionDto | null {
  if (site.activePolicy) return site.activePolicy
  const history = getVersionHistory(site)
  if (site.activePolicyVersionId) {
    const matched = history.find((v) => v.id === site.activePolicyVersionId)
    if (matched) return matched
  }
  return history[0] || null
}

function getVersionHistory(site: AttendanceSiteDto): AttendancePolicyVersionDto[] {
  const raw = site.policyHistory ?? []
  const list = Array.isArray(raw) ? [...raw] : []
  const active = site.activePolicy ?? null
  if (active && !list.some((v) => v.id === active.id || v.version === active.version)) {
    list.push(active)
  }
  return list.sort((a, b) => b.version - a.version)
}

function formatDateTimeVn(iso?: string | null): string {
  if (!iso) return '—'
  const parsed = Date.parse(iso)
  if (Number.isNaN(parsed)) return iso
  return new Date(parsed).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function parseCidrInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  )
}

interface PolicyFormState {
  code: string
  name: string
  isActive: boolean
  latitude: string
  longitude: string
  radiusMeters: string
  allowedCidrsText: string
  maxAccuracyMeters: string
  maxLocationAgeSeconds: string
  maxClockSkewSeconds: string
  note: string
}

const DEFAULT_CREATE_FORM: PolicyFormState = {
  code: '',
  name: '',
  isActive: true,
  latitude: '',
  longitude: '',
  radiusMeters: '150',
  allowedCidrsText: '',
  maxAccuracyMeters: '50',
  maxLocationAgeSeconds: '30',
  maxClockSkewSeconds: '60',
  note: '',
}

function formFromSite(site: AttendanceSiteDto): PolicyFormState {
  const policy = getActivePolicy(site)
  return {
    code: site.code,
    name: site.name,
    isActive: site.isActive,
    latitude: policy ? String(policy.latitude) : '',
    longitude: policy ? String(policy.longitude) : '',
    radiusMeters: policy ? String(policy.radiusMeters) : '150',
    allowedCidrsText: policy?.allowedCidrs?.join('\n') || '',
    maxAccuracyMeters: policy ? String(policy.maxAccuracyMeters) : '50',
    maxLocationAgeSeconds: policy ? String(policy.maxLocationAgeSeconds) : '30',
    maxClockSkewSeconds: policy ? String(policy.maxClockSkewSeconds) : '60',
    note: '',
  }
}

export interface SitePolicyManagerProps {
  canManagePolicy: boolean
}

export function SitePolicyManager({ canManagePolicy }: SitePolicyManagerProps) {
  const [sites, setSites] = useState<AttendanceSiteDto[]>([])
  const [loading, setLoading] = useState<boolean>(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(null)

  // Create / Edit modal state
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null)
  const [editingSite, setEditingSite] = useState<AttendanceSiteDto | null>(null)
  const [expectedVersion, setExpectedVersion] = useState<number>(1)
  const [form, setForm] = useState<PolicyFormState>(DEFAULT_CREATE_FORM)
  const [saving, setSaving] = useState<boolean>(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [versionConflict, setVersionConflict] = useState<{
    message: string
    latestServerVersion?: number
  } | null>(null)
  const [successBanner, setSuccessBanner] = useState<string | null>(null)
  const [detectingIp, setDetectingIp] = useState<boolean>(false)
  const [detectedNetwork, setDetectedNetwork] = useState<AttendanceCurrentNetworkDto | null>(null)
  const [detectIpError, setDetectIpError] = useState<string | null>(null)

  const fetchSites = useCallback(async (): Promise<AttendanceSiteDto[]> => {
    if (!canManagePolicy) {
      setLoading(false)
      return []
    }
    setLoading(true)
    setErrorMsg(null)
    const res = await apiClient.attendance.listSites()
    setLoading(false)

    if (!res.ok) {
      setErrorMsg(
        res.error ||
          (res.status === 403
            ? 'Bạn không có quyền quản trị cấu hình cơ sở chấm công (attendance:manage_policy).'
            : `Không thể tải danh sách cơ sở chấm công (HTTP ${res.status}).`)
      )
      return []
    }

    const raw = res.data
    const list: AttendanceSiteDto[] = Array.isArray(raw)
      ? raw
      : Array.isArray(raw?.sites)
        ? raw.sites
        : []

    setSites(list)
    setSelectedSiteId((prev) => {
      if (prev && list.some((s) => s.id === prev)) return prev
      return list[0]?.id ?? null
    })
    return list
  }, [canManagePolicy])

  useEffect(() => {
    fetchSites()
  }, [fetchSites])

  const selectedSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) || sites[0] || null,
    [sites, selectedSiteId]
  )

  const selectedActivePolicy = selectedSite ? getActivePolicy(selectedSite) : null
  const selectedHistory = selectedSite ? getVersionHistory(selectedSite) : []

  const openCreateModal = () => {
    setModalMode('create')
    setEditingSite(null)
    setExpectedVersion(1)
    setForm(DEFAULT_CREATE_FORM)
    setFormError(null)
    setVersionConflict(null)
    setDetectedNetwork(null)
    setDetectIpError(null)
  }

  const openEditModal = (site: AttendanceSiteDto) => {
    const activePolicy = getActivePolicy(site)
    setModalMode('edit')
    setEditingSite(site)
    setExpectedVersion(activePolicy?.version ?? 1)
    setForm(formFromSite(site))
    setFormError(null)
    setVersionConflict(null)
    setDetectedNetwork(null)
    setDetectIpError(null)
  }

  const appendCidrToForm = useCallback((cidrToAdd: string) => {
    setForm((prev) => {
      const existing = parseCidrInput(prev.allowedCidrsText)
      const normalizedLower = cidrToAdd.trim().toLowerCase()
      if (existing.some((item) => item.toLowerCase() === normalizedLower)) {
        return prev
      }
      return {
        ...prev,
        allowedCidrsText: [...existing, cidrToAdd.trim()].join('\n'),
      }
    })
  }, [])

  const handleDetectCurrentIp = async () => {
    setDetectIpError(null)
    setDetectingIp(true)
    try {
      const res = await apiClient.attendance.getCurrentIp()
      if (!res.ok || !res.data) {
        setDetectIpError(
          res.error ||
            (res.status === 503
              ? 'Cấu hình TRUST_PROXY của máy chủ chưa hợp lệ, không thể xác định IP tin cậy.'
              : `Không thể lấy địa chỉ IP mạng hiện tại (HTTP ${res.status}).`)
        )
        return
      }
      setDetectedNetwork(res.data)
      appendCidrToForm(res.data.cidr)
    } finally {
      setDetectingIp(false)
    }
  }

  const handleReloadLatestForConflict = async () => {
    if (!editingSite) return
    const latestList = await fetchSites()
    const freshSite = latestList.find((s) => s.id === editingSite.id)
    if (freshSite) {
      const freshPolicy = getActivePolicy(freshSite)
      setEditingSite(freshSite)
      setExpectedVersion(freshPolicy?.version ?? expectedVersion)
      setForm(formFromSite(freshSite))
      setVersionConflict(null)
      setFormError(null)
    }
  }

  const validateForm = ():
    | { ok: true; parsed: CreateAttendanceSiteInput }
    | { ok: false; error: string } => {
    const code = form.code.trim().toUpperCase()
    const name = form.name.trim()
    if (modalMode === 'create') {
      if (code.length < 2 || code.length > 50) {
        return { ok: false, error: 'Mã cơ sở phải từ 2 đến 50 ký tự (ví dụ: DAU_CS1).' }
      }
      if (!/^[A-Z0-9_-]+$/.test(code)) {
        return {
          ok: false,
          error: "Mã cơ sở chỉ gồm chữ in hoa (A-Z), số (0-9), '_' hoặc '-'.",
        }
      }
    }
    if (name.length < 2) {
      return { ok: false, error: 'Tên cơ sở tối thiểu 2 ký tự.' }
    }

    const latitude = Number(form.latitude)
    const longitude = Number(form.longitude)
    const radiusMeters = Math.round(Number(form.radiusMeters))
    const maxAccuracyMeters = Math.round(Number(form.maxAccuracyMeters))
    const maxLocationAgeSeconds = Math.round(Number(form.maxLocationAgeSeconds))
    const maxClockSkewSeconds = Math.round(Number(form.maxClockSkewSeconds))
    const allowedCidrs = parseCidrInput(form.allowedCidrsText)
    const note = form.note.trim()

    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
      return { ok: false, error: 'Vĩ độ (latitude) phải là số hợp lệ trong khoảng [-90, 90].' }
    }
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      return { ok: false, error: 'Kinh độ (longitude) phải là số hợp lệ trong khoảng [-180, 180].' }
    }
    if (!Number.isInteger(radiusMeters) || radiusMeters < 10 || radiusMeters > 50000) {
      return { ok: false, error: 'Bán kính khuôn viên (m) phải là số nguyên trong khoảng 10–50.000m.' }
    }
    if (allowedCidrs.length === 0) {
      return { ok: false, error: 'Vui lòng nhập ít nhất 1 dải IP hoặc CIDR IPv4/IPv6 hợp lệ.' }
    }
    if (!Number.isInteger(maxAccuracyMeters) || maxAccuracyMeters < 5 || maxAccuracyMeters > 500) {
      return { ok: false, error: 'Ngưỡng sai số GPS tối đa (m) phải là số nguyên trong khoảng 5–500m.' }
    }
    if (
      !Number.isInteger(maxLocationAgeSeconds) ||
      maxLocationAgeSeconds < 5 ||
      maxLocationAgeSeconds > 300
    ) {
      return {
        ok: false,
        error: 'Thời gian hiệu lực mẫu GPS (giây) phải là số nguyên trong khoảng 5–300 giây.',
      }
    }
    if (
      !Number.isInteger(maxClockSkewSeconds) ||
      maxClockSkewSeconds < 0 ||
      maxClockSkewSeconds > 300
    ) {
      return {
        ok: false,
        error: 'Ngưỡng lệch đồng hồ (giây) phải là số nguyên trong khoảng 0–300 giây.',
      }
    }

    const parsed: CreateAttendanceSiteInput = {
      code,
      name,
      isActive: form.isActive,
      latitude,
      longitude,
      radiusMeters,
      allowedCidrs,
      maxAccuracyMeters,
      maxLocationAgeSeconds,
      maxClockSkewSeconds,
      ...(note ? { note } : {}),
    }

    return { ok: true, parsed }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)
    setVersionConflict(null)

    const checked = validateForm()
    if (!checked.ok) {
      setFormError(checked.error)
      return
    }

    setSaving(true)
    if (modalMode === 'create') {
      const res = await apiClient.attendance.createSite(checked.parsed)
      setSaving(false)
      if (!res.ok) {
        setFormError(res.error || `Không thể tạo cơ sở mới (HTTP ${res.status}).`)
        return
      }
      setModalMode(null)
      setSuccessBanner(`Đã tạo cơ sở "${checked.parsed.name}" với phiên bản chính sách v1 (đã ghi AuditEvent).`)
      const updated = await fetchSites()
      if (res.data?.id) {
        setSelectedSiteId(res.data.id)
      } else if (updated[0]?.id) {
        setSelectedSiteId(updated[0].id)
      }
      return
    }

    if (modalMode === 'edit' && editingSite) {
      const payload: UpdateAttendanceSitePolicyInput = {
        expectedVersion,
        name: checked.parsed.name,
        isActive: checked.parsed.isActive,
        latitude: checked.parsed.latitude,
        longitude: checked.parsed.longitude,
        radiusMeters: checked.parsed.radiusMeters,
        allowedCidrs: checked.parsed.allowedCidrs,
        maxAccuracyMeters: checked.parsed.maxAccuracyMeters,
        maxLocationAgeSeconds: checked.parsed.maxLocationAgeSeconds,
        maxClockSkewSeconds: checked.parsed.maxClockSkewSeconds,
        ...(checked.parsed.note ? { note: checked.parsed.note } : {}),
      }

      const res = await apiClient.attendance.updateSitePolicy(editingSite.id, payload)
      setSaving(false)

      if (!res.ok) {
        if (res.status === 409 || res.errorCode === 'POLICY_VERSION_CONFLICT') {
          const latestVer =
            typeof res.errorDetails?.currentVersion === 'number'
              ? res.errorDetails.currentVersion
              : undefined
          setVersionConflict({
            message:
              res.error ||
              `Cấu hình cơ sở "${editingSite.name}" đã bị thay đổi bởi quản trị viên khác (phiên bản kỳ vọng v${expectedVersion} không còn mới nhất).`,
            latestServerVersion: latestVer,
          })
          return
        }
        setFormError(res.error || `Không thể cập nhật chính sách cơ sở (HTTP ${res.status}).`)
        return
      }

      setModalMode(null)
      setSuccessBanner(
        `Đã phát hành phiên bản chính sách mới cho cơ sở "${checked.parsed.name}" (từ v${expectedVersion} → v${expectedVersion + 1}, đã ghi AuditEvent).`
      )
      await fetchSites()
    }
  }

  if (!canManagePolicy) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-xs text-amber-900 flex items-start gap-3">
        <Shield size={18} className="text-amber-700 shrink-0 mt-0.5" />
        <div>
          <p className="font-bold text-sm">Yêu cầu quyền quản trị chính sách cơ sở</p>
          <p className="mt-1">
            Tài khoản hiện tại không có quyền <code className="font-mono">attendance:manage_policy</code>{' '}
            để xem hoặc chỉnh sửa cấu hình IP/tọa độ cơ sở chấm công.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <Building2 size={18} className="text-blue-800" />
            <span>Cấu Hình Cơ Sở &amp; Chính Sách IP / Vị Trí</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Mỗi lần chỉnh sửa sẽ tạo một phiên bản chính sách bất biến (AttendancePolicyVersion), áp dụng
            khóa lạc quan (expectedVersion) và ghi nhật ký AuditEvent.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fetchSites}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span>Tải lại</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-800 transition"
          >
            <Plus size={15} />
            <span>Thêm Cơ Sở Mới</span>
          </button>
        </div>
      </div>

      {successBanner && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            <span>{successBanner}</span>
          </div>
          <button
            type="button"
            aria-label="Đóng thông báo thành công" onClick={() => setSuccessBanner(null)}
            className="text-emerald-700 hover:text-emerald-900"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle size={16} className="text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Main Layout: Site List + Saved Config Preview & Version History */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Site List */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50/80 px-4 py-3 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800">
              Danh sách cơ sở ({sites.length})
            </span>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-400">
              Đang tải cấu hình cơ sở...
            </div>
          ) : sites.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-xs font-semibold text-slate-600">Chưa có cơ sở chấm công nào</p>
              <p className="text-[11px] text-slate-400">
                Thêm cơ sở với dải IP/CIDR công cộng và tọa độ đo thực tế từ IT trước khi bật pilot.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {sites.map((site) => {
                const policy = getActivePolicy(site)
                const isSelected = selectedSite?.id === site.id
                return (
                  <div
                    key={site.id}
                    onClick={() => setSelectedSiteId(site.id)}
                    className={`p-4 cursor-pointer transition ${
                      isSelected ? 'bg-blue-50/70 border-l-4 border-l-blue-700' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-blue-900">
                            {site.code}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              site.isActive
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {site.isActive ? 'Đang kích hoạt' : 'Tạm tắt'}
                          </span>
                          {policy && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                              v{policy.version}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-sm font-bold text-slate-900">{site.name}</p>
                        {policy && (
                          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
                            <span>Bán kính: {policy.radiusMeters}m</span>
                            <span>•</span>
                            <span>{policy.allowedCidrs.length} dải CIDR</span>
                            <span>•</span>
                            <span>GPS ≤ {policy.maxAccuracyMeters}m</span>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setSelectedSiteId(site.id)
                          openEditModal(site)
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 shrink-0"
                      >
                        <Edit3 size={12} />
                        <span>Sửa</span>
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Saved Config Preview + Version History */}
        <div className="lg:col-span-7 space-y-5">
          {selectedSite && selectedActivePolicy ? (
            <>
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                <div className="border-b border-slate-200 bg-slate-50/80 px-5 py-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Eye size={15} className="text-blue-700" />
                    <h3 className="text-xs font-bold text-slate-900">
                      Xem trước cấu hình đang hiệu lực — {selectedSite.name} (v
                      {selectedActivePolicy.version})
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditModal(selectedSite)}
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-800 transition"
                  >
                    <Edit3 size={12} />
                    <span>Cập nhật chính sách</span>
                  </button>
                </div>

                <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                        <MapPin size={14} className="text-emerald-600" />
                        <span>Tọa độ &amp; Bán kính khuôn viên</span>
                      </div>
                      <a
                        href={`https://www.google.com/maps?q=${selectedActivePolicy.latitude},${selectedActivePolicy.longitude}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-800 hover:underline"
                      >
                        <span>Bản đồ</span>
                        <ExternalLink size={11} />
                      </a>
                    </div>
                    <div className="font-mono text-slate-900">
                      Lat: <strong>{selectedActivePolicy.latitude}</strong> · Lng:{' '}
                      <strong>{selectedActivePolicy.longitude}</strong>
                    </div>
                    <div className="text-slate-600">
                      Bán kính Haversine:{' '}
                      <strong className="text-slate-900">
                        {selectedActivePolicy.radiusMeters} mét
                      </strong>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">
                    <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                      <Clock size={14} className="text-blue-600" />
                      <span>Ngưỡng chất lượng GPS &amp; Thời gian</span>
                    </div>
                    <div className="text-slate-600">
                      Sai số tối đa (maxAccuracy):{' '}
                      <strong className="text-slate-900">
                        {selectedActivePolicy.maxAccuracyMeters}m
                      </strong>
                    </div>
                    <div className="text-slate-600">
                      Tuổi mẫu tối đa:{' '}
                      <strong className="text-slate-900">
                        {selectedActivePolicy.maxLocationAgeSeconds}s
                      </strong>{' '}
                      · Lệch đồng hồ:{' '}
                      <strong className="text-slate-900">
                        ±{selectedActivePolicy.maxClockSkewSeconds}s
                      </strong>
                    </div>
                  </div>

                  <div className="sm:col-span-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                    <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                      <Wifi size={14} className="text-indigo-600" />
                      <span>
                        Danh sách IP / CIDR cho phép ({selectedActivePolicy.allowedCidrs.length})
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedActivePolicy.allowedCidrs.map((cidr) => (
                        <span
                          key={cidr}
                          className="inline-flex items-center rounded-md border border-indigo-200 bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-indigo-900"
                        >
                          {cidr}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 border-t border-slate-100">
                    <span>
                      Hiệu lực từ:{' '}
                      <strong className="text-slate-700">
                        {formatDateTimeVn(selectedActivePolicy.effectiveAt)}
                      </strong>
                    </span>
                    <span>
                      Cập nhật lúc:{' '}
                      <strong className="text-slate-700">
                        {formatDateTimeVn(selectedActivePolicy.createdAt)}
                      </strong>
                      {selectedActivePolicy.createdByName
                        ? ` bởi ${selectedActivePolicy.createdByName}`
                        : ''}
                    </span>
                  </div>
                </div>
              </div>

              {/* Version History */}
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                <div className="border-b border-slate-200 bg-slate-50/80 px-5 py-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <History size={15} className="text-slate-600" />
                    <h3 className="text-xs font-bold text-slate-900">
                      Lịch sử phiên bản chính sách ({selectedHistory.length})
                    </h3>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-600">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-4 py-2.5">Phiên bản</th>
                        <th className="px-4 py-2.5">Tọa độ / Bán kính</th>
                        <th className="px-4 py-2.5">CIDR</th>
                        <th className="px-4 py-2.5">Ngưỡng GPS</th>
                        <th className="px-4 py-2.5">Thời điểm tạo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedHistory.map((ver) => {
                        const isActive = ver.id === selectedActivePolicy.id
                        return (
                          <tr key={ver.id} className={isActive ? 'bg-blue-50/40' : ''}>
                            <td className="px-4 py-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                              v{ver.version}
                              {isActive && (
                                <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-emerald-800">
                                  Hiệu lực
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-[11px]">
                              {ver.latitude}, {ver.longitude} ({ver.radiusMeters}m)
                            </td>
                            <td className="px-4 py-2.5 font-mono text-[11px]">
                              {ver.allowedCidrs.join(', ')}
                            </td>
                            <td className="px-4 py-2.5 text-[11px]">
                              ≤{ver.maxAccuracyMeters}m · {ver.maxLocationAgeSeconds}s · ±
                              {ver.maxClockSkewSeconds}s
                            </td>
                            <td className="px-4 py-2.5 text-[11px] text-slate-500 whitespace-nowrap">
                              {formatDateTimeVn(ver.createdAt)}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-10 text-center text-xs text-slate-500">
              Chọn một cơ sở bên trái để xem trước cấu hình và lịch sử phiên bản.
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Site Policy Modal */}
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {modalMode === 'create'
                    ? 'Thêm Cơ Sở Chấm Công Mới'
                    : `Cập Nhật Chính Sách — ${editingSite?.name} (kỳ vọng v${expectedVersion})`}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Đánh giá vị trí theo khoảng cách Haversine ≤ bán kính và kiểm tra độ chính xác độc lập.
                </p>
              </div>
              <button
                type="button"
                aria-label="Đóng hộp thoại cấu hình cơ sở chấm công" onClick={() => setModalMode(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X size={18} />
              </button>
            </div>

            {/* 409 POLICY_VERSION_CONFLICT Alert */}
            {versionConflict && (
              <div
                role="alert"
                className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle size={17} className="text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">
                      Xung đột phiên bản cấu hình (409 POLICY_VERSION_CONFLICT)
                    </p>
                    <p className="mt-0.5 text-amber-900">{versionConflict.message}</p>
                    {versionConflict.latestServerVersion !== undefined && (
                      <p className="mt-1 font-mono text-[11px]">
                        Phiên bản mới nhất trên máy chủ: v{versionConflict.latestServerVersion} (bạn đang
                        sửa trên nền v{expectedVersion})
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleReloadLatestForConflict}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 font-semibold text-white hover:bg-amber-800 transition"
                  >
                    <RefreshCw size={13} />
                    <span>Tải phiên bản mới nhất</span>
                  </button>
                </div>
              </div>
            )}

            {formError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                {formError}
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Mã cơ sở (Code) *
                  </label>
                  <input
                    type="text"
                    aria-label="Mã cơ sở"
                    value={form.code}
                    disabled={modalMode === 'edit'}
                    onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
                    placeholder="VD: DAU_CS1"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-800 focus:border-blue-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
                    required
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tên cơ sở *</label>
                  <input
                    type="text"
                    aria-label="Tên cơ sở"
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="VD: Cơ sở 1 — 566 Núi Thành"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-800 focus:border-blue-500 focus:outline-none"
                    required
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  id="site-active-toggle"
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
                  className="h-4 w-4 rounded border-slate-300 text-blue-900 focus:ring-blue-500"
                />
                <label htmlFor="site-active-toggle" className="font-semibold text-slate-700">
                  Kích hoạt cơ sở này cho chấm công cá nhân
                </label>
              </div>

              <SiteLocationMapPicker
                latitude={form.latitude}
                longitude={form.longitude}
                radiusMeters={form.radiusMeters}
                onCoordinatesChange={(lat, lng) =>
                  setForm((f) => ({ ...f, latitude: lat, longitude: lng }))
                }
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Vĩ độ trung tâm (Latitude) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    aria-label="Vĩ độ trung tâm"
                    value={form.latitude}
                    onChange={(e) => setForm((f) => ({ ...f, latitude: e.target.value }))}
                    placeholder="16.0320"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-800 focus:border-blue-500 focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Kinh độ trung tâm (Longitude) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    aria-label="Kinh độ trung tâm"
                    value={form.longitude}
                    onChange={(e) => setForm((f) => ({ ...f, longitude: e.target.value }))}
                    placeholder="108.2210"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-800 focus:border-blue-500 focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Bán kính (mét) *
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={50000}
                    aria-label="Bán kính tính bằng mét"
                    value={form.radiusMeters}
                    onChange={(e) => setForm((f) => ({ ...f, radiusMeters: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-800 focus:border-blue-500 focus:outline-none"
                    required
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block font-semibold text-slate-700">
                    Danh sách IP công cộng / CIDR IPv4 hoặc IPv6 (mỗi dòng hoặc phân tách dấu phẩy) *
                  </label>
                  <button
                    type="button"
                    onClick={handleDetectCurrentIp}
                    disabled={detectingIp}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-900 hover:bg-indigo-100 transition disabled:opacity-60"
                  >
                    {detectingIp ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Wifi size={12} />
                    )}
                    <span>{detectingIp ? 'Đang kiểm tra IP...' : 'Lấy IP mạng hiện tại'}</span>
                  </button>
                </div>

                {detectIpError && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800 flex items-start gap-1.5">
                    <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                    <span>{detectIpError}</span>
                  </div>
                )}

                {detectedNetwork && (
                  <div
                    className={`rounded-lg border px-3 py-2 text-[11px] space-y-1.5 ${
                      detectedNetwork.isPrivateOrLoopback
                        ? 'border-amber-200 bg-amber-50 text-amber-950'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-950'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Đã thêm IP hiện tại:{' '}
                        <strong className="font-mono">{detectedNetwork.cidr}</strong>{' '}
                        <span className="text-[10px] opacity-80">
                          (nguồn: {detectedNetwork.source})
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => appendCidrToForm(detectedNetwork.suggestedSubnetCidr)}
                        className="inline-flex items-center gap-1 rounded border border-current/25 bg-white/80 px-2 py-0.5 font-mono text-[10px] font-semibold hover:bg-white transition"
                      >
                        <Plus size={10} />
                        <span>Thêm cả dải {detectedNetwork.suggestedSubnetCidr}</span>
                      </button>
                    </div>
                    {detectedNetwork.isPrivateOrLoopback && (
                      <p className="text-[10px] text-amber-900">
                        Lưu ý: Đây là địa chỉ nội bộ/loopback — chỉ phù hợp khi thử nghiệm local. Ở môi trường thật, hãy cấu hình đúng{' '}
                        <code className="font-mono font-semibold">TRUST_PROXY</code> và đứng trên mạng Wi-Fi trường để lấy IP công cộng.
                      </p>
                    )}
                  </div>
                )}

                <textarea
                  rows={3}
                  aria-label="Danh sách IP công cộng hoặc CIDR"
                  value={form.allowedCidrsText}
                  onChange={(e) => setForm((f) => ({ ...f, allowedCidrsText: e.target.value }))}
                  placeholder={'203.0.113.0/24\n198.51.100.10/32\n2001:db8:1::/48'}
                  className="w-full rounded-lg border border-slate-300 p-3 font-mono text-slate-800 focus:border-blue-500 focus:outline-none"
                  required
                />
              </div>

              <SiteLocationMapPicker
                latitude={form.latitude}
                longitude={form.longitude}
                radiusMeters={form.radiusMeters}
                onCoordinatesChange={(lat, lng) =>
                  setForm((f) => ({ ...f, latitude: lat, longitude: lng }))
                }
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Sai số GPS tối đa (m) *
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={500}
                    aria-label="Sai số GPS tối đa tính bằng mét"
                    value={form.maxAccuracyMeters}
                    onChange={(e) => setForm((f) => ({ ...f, maxAccuracyMeters: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-800 focus:border-blue-500 focus:outline-none"
                    required
                  />
                  <span className="text-[10px] text-slate-400">Đề xuất pilot: 50m (5–500)</span>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tuổi mẫu GPS tối đa (giây) *
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={300}
                    aria-label="Tuổi mẫu GPS tối đa tính bằng giây"
                    value={form.maxLocationAgeSeconds}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, maxLocationAgeSeconds: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-800 focus:border-blue-500 focus:outline-none"
                    required
                  />
                  <span className="text-[10px] text-slate-400">Đề xuất pilot: 30s (5–300)</span>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ngưỡng lệch đồng hồ (giây) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={300}
                    aria-label="Ngưỡng lệch đồng hồ tính bằng giây"
                    value={form.maxClockSkewSeconds}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, maxClockSkewSeconds: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-800 focus:border-blue-500 focus:outline-none"
                    required
                  />
                  <span className="text-[10px] text-slate-400">Đề xuất: 60s (0–300)</span>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Ghi chú phiên bản chính sách (tùy chọn — lưu AuditEvent)
                </label>
                <input
                  type="text"
                  maxLength={500}
                  aria-label="Ghi chú phiên bản chính sách"
                    value={form.note}
                  onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                  placeholder="VD: Cập nhật dải IP mới sau khi IT chuyển đường truyền ISP..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-800 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 px-4 py-2 font-semibold text-white hover:bg-blue-800 transition disabled:opacity-50"
                >
                  <Save size={14} />
                  <span>
                    {saving
                      ? 'Đang lưu...'
                      : modalMode === 'create'
                        ? 'Tạo Cơ Sở & Lưu Chính Sách'
                        : `Lưu Phiên Bản Mới (v${expectedVersion + 1})`}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
