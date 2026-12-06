'use client'

import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Building2,
  Camera,
  Clock,
  Loader2,
  MapPin,
  ShieldAlert,
  Wifi,
  X,
  ZoomIn,
} from 'lucide-react'
import apiClient from '../../services/api-client'
import type { AttendanceRecordEvidenceDto } from './types'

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
    second: '2-digit',
    hour12: false,
  })
}

export interface EvidenceViewerModalProps {
  recordId: string | null
  recordLabel?: string
  onClose: () => void
}

/**
 * On-demand evidence viewer gated by `attendance:view_evidence`.
 * NEVER auto-fetches evidence until an authorized user explicitly opens this modal for a recordId.
 * Fetches face-photo blobs in parallel for events that have photos, and strictly revokes
 * all created object URLs on data change and on component unmount to prevent memory leaks.
 */
export function EvidenceViewerModal({
  recordId,
  recordLabel,
  onClose,
}: EvidenceViewerModalProps) {
  const [loading, setLoading] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<AttendanceRecordEvidenceDto | null>(null)

  // eventId → object URL for face photos
  const [photoObjectUrls, setPhotoObjectUrls] = useState<Record<string, string>>({})
  const [photoLoadingIds, setPhotoLoadingIds] = useState<Set<string>>(new Set())
  // Lightbox state
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const [lightboxLabel, setLightboxLabel] = useState<string>('')

  // Track all created object URLs for cleanup
  const allCreatedUrlsRef = useRef<string[]>([])

  // Revoke ALL created object URLs on unmount
  useEffect(() => {
    return () => {
      allCreatedUrlsRef.current.forEach((u) => { try { URL.revokeObjectURL(u) } catch {} })
      allCreatedUrlsRef.current = []
    }
  }, [])

  // Fetch evidence record
  useEffect(() => {
    if (!recordId) {
      setData(null)
      setError(null)
      setLoading(false)
      return
    }

    let cancelled = false
    setLoading(true)
    setError(null)
    setData(null)

    apiClient.attendance.getRecordEvidence(recordId).then((res) => {
      if (cancelled) return
      setLoading(false)
      if (!res.ok || !res.data) {
        if (res.status === 403) {
          setError(
            res.error ||
              'Bạn không có quyền hoặc bản ghi nằm ngoài phạm vi đơn vị quản lý để xem bằng chứng (403 Forbidden).'
          )
        } else if (res.status === 404) {
          setError(res.error || 'Không tìm thấy bản ghi chấm công hoặc dữ liệu bằng chứng.')
        } else {
          setError(res.error || `Không thể tải bằng chứng chấm công (HTTP ${res.status}).`)
        }
        return
      }
      setData(res.data)
    })

    return () => {
      cancelled = true
    }
  }, [recordId])

  // Fetch face photos in parallel whenever data loads; revoke old URLs on data change / cleanup
  useEffect(() => {
    // Revoke URLs from the previous data load
    setPhotoObjectUrls((prev) => {
      Object.values(prev).forEach((u) => { try { URL.revokeObjectURL(u) } catch {} })
      return {}
    })
    setLightboxSrc(null)

    if (!data?.events?.length) return

    const photoEvents = data.events.filter(
      (ev) => ev.evidence?.hasPhoto && ev.evidence?.photoUrl
    )
    if (!photoEvents.length) return

    let cancelled = false

    // Show loading spinners for events being fetched
    setPhotoLoadingIds(new Set(photoEvents.map((ev) => ev.eventId)))

    void Promise.all(
      photoEvents.map(async (ev) => {
        try {
          const blob = await apiClient.attendance.getEventPhotoBlob(ev.evidence!.photoUrl!)
          if (cancelled || !blob) return null
          const objectUrl = URL.createObjectURL(blob)
          allCreatedUrlsRef.current.push(objectUrl)
          return { eventId: ev.eventId, objectUrl } as const
        } catch {
          return null
        }
      })
    ).then((results) => {
      if (cancelled) {
        // Revoke any blobs created before cancellation
        results.forEach((r) => r && ((): void => { try { URL.revokeObjectURL(r.objectUrl) } catch {} })())
        return
      }
      const map: Record<string, string> = {}
      for (const r of results) {
        if (r) map[r.eventId] = r.objectUrl
      }
      setPhotoObjectUrls(map)
      setPhotoLoadingIds(new Set())
    })

    return () => {
      cancelled = true
      setPhotoLoadingIds(new Set())
    }
  }, [data])

  if (!recordId) return null

  return (
    <>
      {/* Evidence Modal */}
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
        role="dialog"
        aria-modal="true"
        aria-label="Bằng chứng chấm công Ảnh, IP và vị trí"
      >
        <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl space-y-5">
          <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Bằng Chứng Đối Soát Chấm Công (Ảnh, IP &amp; Vị Trí)
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5 font-mono">
                {recordLabel || `Record ID: ${recordId}`}
              </p>
            </div>
            <button
              type="button"
              aria-label="Đóng hộp thoại xem minh chứng"
              onClick={onClose}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X size={18} />
            </button>
          </div>

          {/* Audit Notice */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-[11px] text-amber-900 flex items-start gap-2">
            <ShieldAlert size={15} className="text-amber-700 shrink-0 mt-0.5" />
            <span>
              Ảnh khuôn mặt, tọa độ GPS và địa chỉ IP là thông tin đối soát nhạy cảm. Mỗi lượt
              truy cập đều được hệ thống ghi nhận vào nhật ký kiểm toán (
              <strong>AuditEvent</strong>). Dữ liệu chỉ được dùng cho mục đích đối soát chấm công.
            </span>
          </div>

          {loading && (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 size={24} className="animate-spin text-blue-700" />
              <span>Đang tải bằng chứng chấm công theo yêu cầu...</span>
            </div>
          )}

          {!loading && error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 flex items-start gap-2.5">
              <AlertTriangle size={16} className="text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {!loading && data && (
            <div className="space-y-4 text-xs">
              {/* Summary Info */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <span className="text-slate-500">Nhân sự:</span>{' '}
                  <strong className="text-slate-900">
                    {data.fullName || data.employeeId}
                    {data.employeeCode ? ` (${data.employeeCode})` : ''}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">Ngày công:</span>{' '}
                  <strong className="font-mono text-slate-900">{data.workDate}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Nguồn bản ghi:</span>{' '}
                  <strong className="text-slate-900">
                    {data.deviceSource || (data.isLegacySource ? 'Nguồn cũ (Legacy)' : 'Hệ thống')}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">Trạng thái:</span>{' '}
                  <strong className="text-slate-900">{data.status || '—'}</strong>
                </div>
              </div>

              {/* Events & Evidence */}
              {!data.events || data.events.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center text-slate-600 space-y-1">
                  <p className="font-semibold text-slate-800">
                    Không có sự kiện chấm công IP/GPS gắn với bản ghi này
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Bản ghi này đến từ nguồn cũ (legacy), dữ liệu import hoặc đơn giải trình đã
                    duyệt. Hệ thống không suy diễn tọa độ cho bản ghi lịch sử.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {data.events.map((ev, idx) => {
                    const photoUrl = photoObjectUrls[ev.eventId]
                    const isPhotoLoading = photoLoadingIds.has(ev.eventId)
                    const hasPhoto = ev.evidence?.hasPhoto
                    const actionLabel = ev.action === 'IN' ? 'Vào ca' : 'Tan ca'

                    return (
                      <div
                        key={ev.eventId || `${ev.action}-${idx}`}
                        className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-2xs"
                      >
                        {/* Event Header */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                                ev.action === 'IN'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-blue-100 text-blue-800'
                              }`}
                            >
                              {ev.action === 'IN' ? 'VÀO CA (IN)' : 'TAN CA (OUT)'}
                            </span>
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-900">
                              <Clock size={13} className="text-slate-400" />
                              {formatDateTimeVn(ev.occurredAt)}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 text-[11px] text-slate-600">
                            {ev.siteName && (
                              <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-800">
                                <Building2 size={12} />
                                {ev.siteName}
                              </span>
                            )}
                            {ev.policyVersion != null && (
                              <span className="rounded bg-blue-50 px-2 py-0.5 font-mono font-semibold text-blue-800">
                                Policy v{ev.policyVersion}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Face Photo */}
                        {hasPhoto ? (
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-semibold text-slate-600 flex items-center gap-1">
                              <Camera size={12} className="text-violet-600" />
                              Ảnh khuôn mặt lúc {actionLabel}
                            </div>
                            {isPhotoLoading && (
                              <div className="rounded-lg bg-slate-50 border border-slate-200 h-24 flex items-center justify-center gap-2 text-slate-400 text-[11px]">
                                <Loader2 size={14} className="animate-spin" />
                                <span>Đang tải ảnh...</span>
                              </div>
                            )}
                            {!isPhotoLoading && photoUrl && (
                              <div className="relative group rounded-lg overflow-hidden border border-slate-200 bg-slate-50 inline-block max-w-[200px]">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={photoUrl}
                                  alt={`Ảnh khuôn mặt lúc ${actionLabel}`}
                                  className="block w-full h-auto object-cover rounded-lg"
                                  style={{ maxHeight: '160px' }}
                                />
                                <button
                                  type="button"
                                  aria-label={`Phóng to ảnh khuôn mặt lúc ${actionLabel}`}
                                  onClick={() => {
                                    setLightboxSrc(photoUrl)
                                    setLightboxLabel(`Ảnh khuôn mặt lúc ${actionLabel} — ${formatDateTimeVn(ev.occurredAt)}`)
                                  }}
                                  className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/30 transition rounded-lg"
                                >
                                  <ZoomIn
                                    size={22}
                                    className="text-white opacity-0 group-hover:opacity-100 transition drop-shadow"
                                  />
                                </button>
                              </div>
                            )}
                            {!isPhotoLoading && !photoUrl && (
                              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-800">
                                Không thể tải ảnh khuôn mặt (ảnh có thể đã bị dọn dẹp hoặc không thể truy cập).
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-[11px] text-slate-500">
                            <Camera size={11} className="text-slate-400" />
                            Không kèm ảnh khuôn mặt
                          </div>
                        )}

                        {/* IP & GPS Evidence */}
                        {ev.evidence && !ev.evidencePurged ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                            <div className="rounded-lg bg-slate-50 border border-slate-200/80 p-2.5 space-y-1">
                              <div className="text-slate-500 flex items-center gap-1">
                                <Wifi size={12} className="text-indigo-600" />
                                <span>IP mạng đã chuẩn hóa</span>
                              </div>
                              <div className="font-mono font-bold text-slate-900">
                                {ev.evidence.normalizedClientIp}
                              </div>
                            </div>

                            <div className="rounded-lg bg-slate-50 border border-slate-200/80 p-2.5 space-y-1">
                              <div className="text-slate-500 flex items-center gap-1">
                                <MapPin size={12} className="text-emerald-600" />
                                <span>Tọa độ GPS ghi nhận</span>
                              </div>
                              <div className="font-mono font-bold text-slate-900">
                                {ev.evidence.latitude.toFixed(6)},{' '}
                                {ev.evidence.longitude.toFixed(6)}
                              </div>
                            </div>

                            <div className="rounded-lg bg-slate-50 border border-slate-200/80 p-2.5 space-y-1">
                              <div className="text-slate-500">Khoảng cách tới tâm cơ sở</div>
                              <div className="font-mono font-bold text-slate-900">
                                {Math.round(ev.evidence.distanceMeters * 10) / 10} m
                              </div>
                            </div>

                            <div className="rounded-lg bg-slate-50 border border-slate-200/80 p-2.5 space-y-1">
                              <div className="text-slate-500">Sai số GPS &amp; Thời điểm lấy mẫu</div>
                              <div className="font-mono font-semibold text-slate-900">
                                ±{Math.round(ev.evidence.accuracyMeters * 10) / 10} m ·{' '}
                                {formatDateTimeVn(ev.evidence.sampledAtClient)}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600">
                            Chi tiết tọa độ/IP của lượt chấm này đã được dọn dẹp theo chính sách
                            lưu trữ (retention). Biên nhận, thời gian máy chủ và số công vẫn được
                            giữ nguyên.
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>

      {/* Lightbox overlay for full-size photo view */}
      {lightboxSrc && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxLabel}
          onClick={() => setLightboxSrc(null)}
        >
          <div className="relative max-w-lg w-full" onClick={(e) => e.stopPropagation()}>
            <div className="rounded-xl overflow-hidden shadow-2xl border border-white/10">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxSrc}
                alt={lightboxLabel}
                className="block w-full h-auto object-contain"
              />
            </div>
            {lightboxLabel && (
              <p className="mt-2.5 text-center text-xs text-white/70">{lightboxLabel}</p>
            )}
            <button
              type="button"
              aria-label="Đóng xem ảnh phóng to"
              onClick={() => setLightboxSrc(null)}
              className="absolute -top-3 -right-3 rounded-full bg-white/10 p-1.5 text-white hover:bg-white/20 transition"
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}
    </>
  )
}
