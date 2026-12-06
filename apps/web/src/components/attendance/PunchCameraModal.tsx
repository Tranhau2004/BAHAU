'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, CameraOff, CheckCircle2, Loader2, RefreshCw, X } from 'lucide-react'
import type { AttendancePunchAction } from './types'

export interface PunchCameraModalProps {
  action: AttendancePunchAction | null
  employeeName: string
  employeeCode: string
  isSubmitting?: boolean
  onConfirm: (photoDataUrl: string) => void
  onClose: () => void
}

type CameraStep = 'initializing' | 'preview' | 'captured' | 'error'

interface CameraError {
  code: 'insecure' | 'unsupported' | 'denied' | 'not_found' | 'in_use' | 'unknown'
  message: string
  recoverable: boolean
}

export function PunchCameraModal({
  action,
  employeeName,
  employeeCode,
  isSubmitting,
  onConfirm,
  onClose,
}: PunchCameraModalProps) {
  const [step, setStep] = useState<CameraStep>('initializing')
  const [cameraError, setCameraError] = useState<CameraError | null>(null)
  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null)

  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
  }, [])

  const startCamera = useCallback(async () => {
    setStep('initializing')
    setCameraError(null)
    setCapturedDataUrl(null)
    stopStream()

    const hostname = typeof window !== 'undefined' ? (window.location?.hostname ?? '') : ''
    const isLocalhost =
      hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
    if (typeof window !== 'undefined' && window.isSecureContext === false && !isLocalhost) {
      setCameraError({
        code: 'insecure',
        message:
          'Tính năng camera chỉ hoạt động trên kết nối an toàn (HTTPS) hoặc localhost. Vui lòng truy cập hệ thống qua HTTPS.',
        recoverable: false,
      })
      setStep('error')
      return
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError({
        code: 'unsupported',
        message:
          'Trình duyệt này không hỗ trợ truy cập camera. Vui lòng sử dụng Chrome, Firefox hoặc Safari phiên bản mới nhất.',
        recoverable: false,
      })
      setStep('error')
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play().catch(() => {})
      }
      setStep('preview')
    } catch (err: unknown) {
      stopStream()
      const name = (err as { name?: string })?.name ?? ''
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError({
          code: 'denied',
          message:
            'Trình duyệt chưa được cấp quyền sử dụng camera. Vui lòng:\n1. Nhấp vào biểu tượng khóa/camera trên thanh địa chỉ trình duyệt.\n2. Chọn "Cho phép" cho quyền Camera.\n3. Tải lại trang và thử lại.',
          recoverable: true,
        })
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCameraError({
          code: 'not_found',
          message:
            'Không tìm thấy camera trên thiết bị này. Vui lòng kiểm tra kết nối camera và thử lại.',
          recoverable: true,
        })
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        setCameraError({
          code: 'in_use',
          message:
            'Camera đang được ứng dụng khác sử dụng. Vui lòng đóng các ứng dụng đang dùng camera (Zoom, Teams, v.v.) rồi thử lại.',
          recoverable: true,
        })
      } else {
        setCameraError({
          code: 'unknown',
          message: `Không thể khởi động camera: ${(err as { message?: string })?.message ?? 'Lỗi không xác định'}. Vui lòng thử lại hoặc liên hệ CNTT.`,
          recoverable: true,
        })
      }
      setStep('error')
    }
  }, [stopStream])

  // Start camera when modal opens; stop on unmount
  useEffect(() => {
    if (!action) return
    void startCamera()
    return () => {
      stopStream()
    }
  }, [action, startCamera, stopStream])

  // Escape key handler
  useEffect(() => {
    if (!action || isSubmitting) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopStream()
        onClose()
      }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [action, isSubmitting, stopStream, onClose])

  const capturePhoto = useCallback(() => {
    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas || video.readyState < 2) return

    const MAX_W = 640
    const vw = video.videoWidth || 640
    const vh = video.videoHeight || 480
    const scale = Math.min(1, MAX_W / vw)
    canvas.width = Math.round(vw * scale)
    canvas.height = Math.round(vh * scale)

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    // Mirror to match the mirrored video preview
    ctx.save()
    ctx.translate(canvas.width, 0)
    ctx.scale(-1, 1)
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    ctx.restore()

    const dataUrl = canvas.toDataURL('image/jpeg', 0.78)

    // Stop camera tracks immediately after capture to turn off camera LED
    stopStream()
    setCapturedDataUrl(dataUrl)
    setStep('captured')
  }, [stopStream])

  const handleRetake = useCallback(() => {
    setCapturedDataUrl(null)
    void startCamera()
  }, [startCamera])

  const handleConfirm = useCallback(() => {
    if (!capturedDataUrl) return
    onConfirm(capturedDataUrl)
  }, [capturedDataUrl, onConfirm])

  if (!action) return null

  const isCheckIn = action === 'IN'
  const actionLabel = isCheckIn ? 'Vào ca (Check-in)' : 'Tan ca (Check-out)'
  const confirmLabel = isCheckIn ? 'Xác nhận Vào ca' : 'Xác nhận Tan ca'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Chụp ảnh khuôn mặt — ${actionLabel}`}
    >
      <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl overflow-hidden">
        {/* Header */}
        <div
          className={`px-5 py-4 border-b ${
            isCheckIn ? 'bg-emerald-50 border-emerald-100' : 'bg-blue-50 border-blue-100'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <h3
                className={`text-sm font-bold ${
                  isCheckIn ? 'text-emerald-900' : 'text-blue-900'
                }`}
              >
                Chụp ảnh khuôn mặt —{' '}
                <span className={isCheckIn ? 'text-emerald-700' : 'text-blue-700'}>
                  {actionLabel}
                </span>
              </h3>
              <p className="text-[11px] text-slate-600">
                <span className="font-semibold text-slate-800">{employeeName}</span>
                <span className="mx-1.5 text-slate-300">·</span>
                <span className="font-mono text-slate-700">{employeeCode}</span>
              </p>
            </div>
            <button
              type="button"
              aria-label="Đóng modal chụp ảnh"
              onClick={() => {
                stopStream()
                onClose()
              }}
              disabled={isSubmitting}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 shrink-0"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Step 1: Live Preview / Initializing */}
          {(step === 'initializing' || step === 'preview') && (
            <div className="space-y-3">
              <div className="relative rounded-xl overflow-hidden bg-slate-900 aspect-[4/3]">
                {step === 'initializing' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/70 z-10">
                    <Loader2 size={28} className="animate-spin" />
                    <span className="text-xs">Đang khởi động camera...</span>
                  </div>
                )}
                {/* Mirrored video element */}
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                  style={{ transform: 'scaleX(-1)' }}
                />
                {/* Oval face guide overlay — pointer-events-none so it never blocks clicks */}
                <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
                  <svg
                    className="w-full h-full"
                    viewBox="0 0 400 300"
                    preserveAspectRatio="xMidYMid slice"
                  >
                    <defs>
                      <mask id="face-oval-mask">
                        <rect width="400" height="300" fill="white" />
                        <ellipse cx="200" cy="148" rx="108" ry="128" fill="black" />
                      </mask>
                    </defs>
                    {/* Semi-transparent overlay outside oval */}
                    <rect
                      width="400"
                      height="300"
                      fill="rgba(0,0,0,0.42)"
                      mask="url(#face-oval-mask)"
                    />
                    {/* Dashed oval border */}
                    <ellipse
                      cx="200"
                      cy="148"
                      rx="108"
                      ry="128"
                      fill="none"
                      stroke="rgba(255,255,255,0.72)"
                      strokeWidth="2"
                      strokeDasharray="8 5"
                    />
                  </svg>
                </div>
              </div>

              <p className="text-center text-xs text-slate-500">
                <Camera size={13} className="inline mr-1 text-slate-400" />
                Đưa khuôn mặt vào khung hình và đảm bảo đủ ánh sáng
              </p>

              <button
                type="button"
                onClick={capturePhoto}
                disabled={step !== 'preview'}
                className={`w-full inline-flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold text-white shadow transition disabled:opacity-50 disabled:cursor-not-allowed ${
                  isCheckIn
                    ? 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800'
                    : 'bg-blue-700 hover:bg-blue-800 active:bg-blue-900'
                }`}
              >
                <Camera size={17} />
                Chụp ảnh
              </button>
            </div>
          )}

          {/* Step 2: Captured Photo Preview */}
          {step === 'captured' && capturedDataUrl && (
            <div className="space-y-3">
              <div className="relative rounded-xl overflow-hidden bg-slate-100 aspect-[4/3]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={capturedDataUrl}
                  alt="Ảnh khuôn mặt đã chụp"
                  className="w-full h-full object-cover"
                />
                <div className="absolute top-2 right-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600/90 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur-sm">
                    <CheckCircle2 size={12} />
                    Đã chụp ảnh
                  </span>
                </div>
              </div>

              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={handleRetake}
                  disabled={isSubmitting}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition disabled:opacity-50"
                >
                  <RefreshCw size={15} />
                  Chụp lại
                </button>
                <button
                  type="button"
                  onClick={handleConfirm}
                  disabled={isSubmitting}
                  className={`flex-[2] inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-bold text-white shadow transition disabled:opacity-50 ${
                    isCheckIn
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-blue-700 hover:bg-blue-800'
                  }`}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 size={15} className="animate-spin" />
                      Đang xử lý...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={15} />
                      {confirmLabel}
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Error State */}
          {step === 'error' && cameraError && (
            <div className="space-y-3">
              <div className="rounded-xl bg-slate-100 aspect-[4/3] flex flex-col items-center justify-center gap-3 text-slate-500">
                <CameraOff size={36} className="text-slate-300" />
                <span className="text-xs font-medium text-slate-500">Camera không khả dụng</span>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1.5">
                <p className="font-bold">Không thể truy cập camera</p>
                <p className="leading-relaxed whitespace-pre-line">{cameraError.message}</p>
              </div>
              {cameraError.recoverable && (
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition"
                >
                  <RefreshCw size={15} />
                  Thử bật lại camera
                </button>
              )}
            </div>
          )}
        </div>

        {/* Hidden offscreen canvas for photo capture */}
        <canvas ref={canvasRef} className="hidden" aria-hidden="true" />
      </div>
    </div>
  )
}
