'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import apiClient from '../services/api-client'
import {
  resolveAttendanceErrorGuide,
  type AttendanceErrorGuide,
} from '../components/attendance/attendance-errors'
import type {
  AttendancePunchAction,
  AttendancePunchLocation,
  AttendancePunchRequestInput,
  AttendancePunchResponseDto,
  AttendancePunchStatusDto,
} from '../components/attendance/types'

export type PunchPhase =
  | 'idle'
  | 'locating'
  | 'submitting'
  | 'success'
  | 'unknown_outcome'
  | 'error'

export interface PendingPunchAttempt {
  action: AttendancePunchAction
  idempotencyKey: string
  location: AttendancePunchLocation
  createdAtIso: string
  photoDataUrl?: string
}

export interface NormalizedPunchAvailability {
  canCheckIn: boolean
  canCheckOut: boolean
  nextAction: AttendancePunchAction | null
  isCompletedToday: boolean
  isInShift: boolean
}

const GEOLOCATION_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 15000,
  maximumAge: 0,
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  // RFC 4122 v4 fallback using crypto.getRandomValues
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }
  const s4 = () =>
    Math.floor((1 + Math.random()) * 0x10000)
      .toString(16)
      .substring(1)
  return `${s4()}${s4()}-${s4()}-4${s4().slice(1)}-a${s4().slice(1)}-${s4()}${s4()}${s4()}`
}

type GeoCaptureResult =
  | { ok: true; location: AttendancePunchLocation }
  | { ok: false; code: string; message?: string }

/**
 * Captures current GPS position strictly on user click.
 * Never invoked on page mount or in background effects.
 */
function captureCurrentLocation(): Promise<GeoCaptureResult> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve({ ok: false, code: 'GEOLOCATION_UNSUPPORTED' })
      return
    }

    const hostname = window.location?.hostname || ''
    const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
    if (window.isSecureContext === false && !isLocalhost) {
      resolve({ ok: false, code: 'INSECURE_CONTEXT' })
      return
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve({ ok: false, code: 'GEOLOCATION_UNSUPPORTED' })
      return
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords
        if (
          !Number.isFinite(latitude) ||
          !Number.isFinite(longitude) ||
          !Number.isFinite(accuracy) ||
          latitude < -90 ||
          latitude > 90 ||
          longitude < -180 ||
          longitude > 180 ||
          accuracy <= 0
        ) {
          resolve({
            ok: false,
            code: 'POSITION_UNAVAILABLE',
            message: 'Tọa độ hoặc sai số GPS thiết bị trả về không hợp lệ.',
          })
          return
        }

        const sampleMs =
          typeof position.timestamp === 'number' && Number.isFinite(position.timestamp) && position.timestamp > 0
            ? position.timestamp
            : Date.now()

        resolve({
          ok: true,
          location: {
            latitude,
            longitude,
            accuracyMeters: Math.round(accuracy * 100) / 100,
            sampledAt: new Date(sampleMs).toISOString(),
          },
        })
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED || err.code === 1) {
          resolve({ ok: false, code: 'PERMISSION_DENIED', message: err.message })
        } else if (err.code === err.TIMEOUT || err.code === 3) {
          resolve({ ok: false, code: 'TIMEOUT', message: err.message })
        } else {
          resolve({ ok: false, code: 'POSITION_UNAVAILABLE', message: err.message })
        }
      },
      GEOLOCATION_OPTIONS
    )
  })
}

export function derivePunchAvailability(
  status: AttendancePunchStatusDto | null
): NormalizedPunchAvailability {
  const hasIn = Boolean(status?.checkInTime)
  const hasOut = Boolean(status?.checkOutTime)
  const isCompletedToday = hasIn && hasOut
  const isInShift = hasIn && !hasOut

  if (!status || status.periodLocked) {
    return {
      canCheckIn: false,
      canCheckOut: false,
      nextAction: null,
      isCompletedToday,
      isInShift,
    }
  }

  return {
    canCheckIn: Boolean(status.availability?.canCheckIn),
    canCheckOut: Boolean(status.availability?.canCheckOut),
    nextAction: status.availability?.nextAction ?? null,
    isCompletedToday,
    isInShift,
  }
}

export interface UseAttendancePunchOptions {
  onPunchCommitted?: (receipt: AttendancePunchResponseDto) => void | Promise<void>
}

export function useAttendancePunch(options: UseAttendancePunchOptions = {}) {
  const { onPunchCommitted } = options

  const [punchStatus, setPunchStatus] = useState<AttendancePunchStatusDto | null>(null)
  const [statusLoading, setStatusLoading] = useState<boolean>(true)
  const [statusError, setStatusError] = useState<AttendanceErrorGuide | null>(null)

  const [phase, setPhase] = useState<PunchPhase>('idle')
  const [activeAction, setActiveAction] = useState<AttendancePunchAction | null>(null)
  const [errorGuide, setErrorGuide] = useState<AttendanceErrorGuide | null>(null)
  const [lastReceipt, setLastReceipt] = useState<AttendancePunchResponseDto | null>(null)
  const [pendingAttempt, setPendingAttempt] = useState<PendingPunchAttempt | null>(null)
  const [statusResolvedNote, setStatusResolvedNote] = useState<string | null>(null)
  const [retryCountdown, setRetryCountdown] = useState<number>(0)

  // Live server clock synced via serverTime offset
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0)
  const [serverNowMs, setServerNowMs] = useState<number>(() => Date.now())

  const inFlightRef = useRef<boolean>(false)
  const mountedRef = useRef<boolean>(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Tick server-synchronized display clock every second
  useEffect(() => {
    setServerNowMs(Date.now() + serverOffsetMs)
    const timer = setInterval(() => {
      setServerNowMs(Date.now() + serverOffsetMs)
    }, 1000)
    return () => clearInterval(timer)
  }, [serverOffsetMs])

  // Countdown for 429 Retry-After
  useEffect(() => {
    if (retryCountdown <= 0) return
    const timer = setInterval(() => {
      setRetryCountdown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => clearInterval(timer)
  }, [retryCountdown])

  const fetchPunchStatus = useCallback(async (): Promise<AttendancePunchStatusDto | null> => {
    setStatusLoading(true)
    setStatusError(null)
    const res = await apiClient.attendance.getPunchStatus()
    if (!mountedRef.current) return null

    setStatusLoading(false)
    if (!res.ok || !res.data) {
      setStatusError(
        resolveAttendanceErrorGuide({
          code: res.errorCode,
          status: res.status,
          message: res.error,
          retryAfterSeconds: res.retryAfterSeconds,
          isTimeout: res.isTimeout,
          isNetworkError: res.isNetworkError,
        })
      )
      return null
    }

    const data = res.data
    setPunchStatus(data)

    if (data.serverTime) {
      const parsedServerMs = Date.parse(data.serverTime)
      if (!Number.isNaN(parsedServerMs)) {
        const offset = parsedServerMs - Date.now()
        setServerOffsetMs(offset)
        setServerNowMs(parsedServerMs)
      }
    }

    return data
  }, [])

  // Fetch read-only punch status on mount (NEVER triggers geolocation!)
  useEffect(() => {
    fetchPunchStatus()
  }, [fetchPunchStatus])

  const executePunchRequest = useCallback(
    async (attempt: PendingPunchAttempt) => {
      if (inFlightRef.current) return
      inFlightRef.current = true
      setActiveAction(attempt.action)
      setPhase('submitting')
      setErrorGuide(null)
      setStatusResolvedNote(null)

      const payload: AttendancePunchRequestInput = {
        action: attempt.action,
        idempotencyKey: attempt.idempotencyKey,
        location: attempt.location,
        ...(attempt.photoDataUrl ? { photoDataUrl: attempt.photoDataUrl } : {}),
      }

      const res = await apiClient.attendance.punch(payload)
      inFlightRef.current = false
      if (!mountedRef.current) return

      if (res.ok && res.data) {
        const receipt = res.data
        setPendingAttempt(null)
        setLastReceipt(receipt)
        setPhase('success')
        setActiveAction(null)
        setErrorGuide(null)

        const nextCheckIn =
          receipt.checkInTime ?? (receipt.action === 'IN' ? receipt.occurredAt : punchStatus?.checkInTime ?? null)
        const nextCheckOut =
          receipt.checkOutTime ?? (receipt.action === 'OUT' ? receipt.occurredAt : punchStatus?.checkOutTime ?? null)

        // Immediately reflect server receipt in local status before background refresh
        setPunchStatus((prev) => ({
          serverTime: receipt.occurredAt || prev?.serverTime || new Date().toISOString(),
          timezone: prev?.timezone || 'Asia/Ho_Chi_Minh',
          workDate: receipt.workDate || prev?.workDate || '',
          employee: prev?.employee ?? null,
          recordId: receipt.recordId,
          checkInTime: nextCheckIn,
          checkOutTime: nextCheckOut,
          status: receipt.status,
          source: receipt.source ?? prev?.source ?? null,
          checkInSiteName:
            receipt.action === 'IN' ? receipt.siteName ?? prev?.checkInSiteName : prev?.checkInSiteName,
          checkOutSiteName:
            receipt.action === 'OUT' ? receipt.siteName ?? prev?.checkOutSiteName : prev?.checkOutSiteName,
          periodLocked: prev?.periodLocked ?? false,
          punchEnabled: prev?.punchEnabled ?? true,
          availability: {
            canCheckIn: !Boolean(nextCheckIn),
            canCheckOut: Boolean(nextCheckIn) && !Boolean(nextCheckOut),
            nextAction: !Boolean(nextCheckIn) ? 'IN' : !Boolean(nextCheckOut) ? 'OUT' : null,
          },
          reasonCode:
            Boolean(nextCheckIn) && Boolean(nextCheckOut)
              ? 'COMPLETED_TODAY'
              : Boolean(nextCheckIn)
                ? 'READY_CHECK_OUT'
                : 'READY_CHECK_IN',
          reasonMessage: null,
        }))

        // Refresh authoritative status + parent monthly attendance table
        await Promise.all([
          fetchPunchStatus(),
          Promise.resolve(onPunchCommitted?.(receipt)).catch(() => {}),
        ])
        return
      }

      const guide = resolveAttendanceErrorGuide({
        code: res.errorCode,
        status: res.status,
        message: res.error,
        retryAfterSeconds: res.retryAfterSeconds,
        isTimeout: res.isTimeout,
        isNetworkError: res.isNetworkError,
      })

      setErrorGuide(guide)
      setActiveAction(null)

      if (guide.retryAfterSeconds) {
        setRetryCountdown(guide.retryAfterSeconds)
      }

      if (guide.isUnknownOutcome) {
        // Preserve EXACT idempotencyKey + location payload for safe replay!
        setPendingAttempt(attempt)
        setPhase('unknown_outcome')
      } else {
        // Deterministic server rejection: clear pending attempt so next retry uses a fresh key
        setPendingAttempt(null)
        setPhase('error')
        if (
          guide.code === 'PERIOD_LOCKED' ||
          guide.code === 'NO_CHECKIN_RECORD' ||
          guide.code === 'IDEMPOTENCY_CONFLICT'
        ) {
          fetchPunchStatus()
        }
      }
    },
    [fetchPunchStatus, onPunchCommitted]
  )

  /**
   * Starts a brand-new user-triggered punch attempt:
   * 1. Generates a fresh UUID idempotencyKey
   * 2. Captures fresh GPS coordinates (enableHighAccuracy: true, timeout: 15000, maximumAge: 0)
   * 3. Sends strict POST /api/v1/attendance/punch payload
   */
  const startFreshPunch = useCallback(
    async (action: AttendancePunchAction, photoDataUrl?: string) => {
      if (inFlightRef.current) return
      inFlightRef.current = true
      setPendingAttempt(null)
      setErrorGuide(null)
      setStatusResolvedNote(null)
      setActiveAction(action)
      setPhase('locating')

      const geo = await captureCurrentLocation()
      if (!mountedRef.current) {
        inFlightRef.current = false
        return
      }

      if (!geo.ok) {
        inFlightRef.current = false
        setActiveAction(null)
        setPhase('error')
        setErrorGuide(
          resolveAttendanceErrorGuide({
            code: geo.code,
            message: geo.message,
          })
        )
        return
      }

      const attempt: PendingPunchAttempt = {
        action,
        idempotencyKey: generateIdempotencyKey(),
        location: geo.location,
        createdAtIso: new Date().toISOString(),
        ...(photoDataUrl ? { photoDataUrl } : {}),
      }

      // Release guard briefly so executePunchRequest acquires it cleanly
      inFlightRef.current = false
      await executePunchRequest(attempt)
    },
    [executePunchRequest]
  )

  /**
   * Replays the EXACT preserved idempotencyKey + payload after an unknown-outcome
   * network timeout or 503 error.
   */
  const retryPreservedAttempt = useCallback(async () => {
    if (!pendingAttempt || inFlightRef.current) return
    await executePunchRequest(pendingAttempt)
  }, [executePunchRequest, pendingAttempt])

  /**
   * Checks server punch-status to determine if an unknown-outcome request
   * actually committed on the server.
   */
  const verifyPendingOutcome = useCallback(async () => {
    if (inFlightRef.current) return
    const latest = await fetchPunchStatus()
    if (!latest || !mountedRef.current) return

    if (pendingAttempt) {
      const committed =
        (pendingAttempt.action === 'IN' && Boolean(latest.checkInTime)) ||
        (pendingAttempt.action === 'OUT' && Boolean(latest.checkOutTime))

      if (committed) {
        setPendingAttempt(null)
        setErrorGuide(null)
        setPhase('idle')
        setStatusResolvedNote(
          pendingAttempt.action === 'IN'
            ? 'Máy chủ xác nhận lượt Vào ca của bạn đã được ghi nhận thành công.'
            : 'Máy chủ xác nhận lượt Tan ca của bạn đã được ghi nhận thành công.'
        )
        await Promise.resolve(
          onPunchCommitted?.({
            receiptId: pendingAttempt.idempotencyKey,
            recordId: latest.recordId || '',
            action: pendingAttempt.action,
            occurredAt:
              (pendingAttempt.action === 'IN' ? latest.checkInTime : latest.checkOutTime) ||
              latest.serverTime,
            workDate: latest.workDate,
            siteId: null,
            siteName:
              (pendingAttempt.action === 'IN'
                ? latest.checkInSiteName
                : latest.checkOutSiteName) ?? null,
            checkInTime: latest.checkInTime ?? null,
            checkOutTime: latest.checkOutTime ?? null,
            status: latest.status || 'PRESENT',
            outcome: 'ALREADY_RECORDED',
          })
        ).catch(() => {})
      } else {
        setStatusResolvedNote(
          'Máy chủ chưa thấy lượt chấm công này. Bạn có thể bấm "Thử gửi lại (cùng mã thao tác)" hoặc "Lấy vị trí mới".'
        )
      }
    }
  }, [fetchPunchStatus, onPunchCommitted, pendingAttempt])

  const discardPendingAttempt = useCallback(() => {
    setPendingAttempt(null)
    setErrorGuide(null)
    setStatusResolvedNote(null)
    setPhase('idle')
  }, [])

  const clearFeedback = useCallback(() => {
    setErrorGuide(null)
    setStatusResolvedNote(null)
    if (phase === 'error' || phase === 'success') {
      setPhase('idle')
    }
  }, [phase])

  const availability = derivePunchAvailability(punchStatus)
  const isBusy = phase === 'locating' || phase === 'submitting'

  return {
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
    fetchPunchStatus,
    startFreshPunch,
    retryPreservedAttempt,
    verifyPendingOutcome,
    discardPendingAttempt,
    clearFeedback,
  }
}
