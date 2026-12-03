'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, MapPin, ShieldCheck } from 'lucide-react'

/**
 * Legacy /checkin kiosk route is retired per agent-handoff.md §7.
 * Immediately redirects users to personal attendance punch at /attendance.
 */
export default function RetiredCheckinRedirectPage() {
  const router = useRouter()

  useEffect(() => {
    router.replace('/attendance')
  }, [router])

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-8 shadow-sm space-y-5 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-900 border border-blue-200">
          <MapPin size={28} />
        </div>

        <div className="space-y-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-semibold text-amber-800">
            Trạm Kiosk cũ đã ngừng hoạt động
          </span>
          <h1 className="text-xl font-extrabold text-slate-900">
            Đang chuyển đến Trang Chấm Công Cá Nhân
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Quy trình chấm công đã được chuyển sang chấm công cá nhân bằng tài khoản đăng nhập,
            mạng Wi-Fi cơ sở và vị trí GPS tại trang <strong>/attendance</strong>.
          </p>
        </div>

        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-600 flex items-start gap-2.5 text-left">
          <ShieldCheck size={16} className="text-emerald-600 shrink-0 mt-0.5" />
          <span>
            Mỗi cán bộ sử dụng tài khoản cá nhân để thực hiện Vào ca / Tan ca. Hệ thống chỉ thu
            nhận vị trí tại thời điểm bấm chấm công.
          </span>
        </div>

        <div className="pt-1">
          <Link
            href="/attendance"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 transition"
          >
            <span>Đi tới Trang Chấm Công Cá Nhân</span>
            <ArrowRight size={16} />
          </Link>
        </div>
      </div>
    </div>
  )
}
