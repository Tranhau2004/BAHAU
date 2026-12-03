/**
 * Actionable Vietnamese error mapping for personal attendance punch
 * (Geolocation browser errors + API error codes from agent-handoff.md §5).
 */

export type AttendanceErrorTone = 'danger' | 'warning' | 'info'

export interface AttendanceErrorGuide {
  code: string
  title: string
  description: string
  steps: string[]
  tone: AttendanceErrorTone
  /** Outcome may have committed on server (network timeout / 5xx) — preserve idempotencyKey */
  isUnknownOutcome: boolean
  /** Allow retrying with fresh geolocation capture */
  canRetryFreshLocation: boolean
  /** Show direct button to open Adjustment Request modal */
  showAdjustmentLink: boolean
  /** Show login redirect link */
  showLoginLink?: boolean
  retryAfterSeconds?: number
}

export interface AttendanceErrorInput {
  code?: string | null
  status?: number
  message?: string | null
  retryAfterSeconds?: number
  isTimeout?: boolean
  isNetworkError?: boolean
}

export function resolveAttendanceErrorGuide(input: AttendanceErrorInput): AttendanceErrorGuide {
  const code = (input.code || '').toUpperCase().trim()
  const serverMessage = input.message?.trim() || ''
  const retryAfter =
    typeof input.retryAfterSeconds === 'number' && Number.isFinite(input.retryAfterSeconds) && input.retryAfterSeconds > 0
      ? Math.ceil(input.retryAfterSeconds)
      : undefined

  // ---------------------------------------------------------------------------
  // Client-side Geolocation & Browser Context errors (never sent to server)
  // ---------------------------------------------------------------------------
  if (code === 'INSECURE_CONTEXT') {
    return {
      code: 'INSECURE_CONTEXT',
      title: 'Kết nối chưa bảo mật (yêu cầu HTTPS)',
      description:
        'Trình duyệt chỉ cho phép truy cập vị trí GPS trên kết nối HTTPS an toàn. Hệ thống chưa gửi yêu cầu chấm công.',
      steps: [
        'Mở lại hệ thống bằng đường dẫn HTTPS chính thức của nhà trường.',
        'Nếu đang gặp sự cố truy cập HTTPS, hãy gửi đơn giải trình giờ công.',
      ],
      tone: 'danger',
      isUnknownOutcome: false,
      canRetryFreshLocation: false,
      showAdjustmentLink: true,
    }
  }

  if (code === 'GEOLOCATION_UNSUPPORTED') {
    return {
      code: 'GEOLOCATION_UNSUPPORTED',
      title: 'Trình duyệt không hỗ trợ định vị GPS',
      description:
        'Thiết bị hoặc trình duyệt hiện tại không hỗ trợ Web Geolocation API nên không thể xác minh vị trí chấm công.',
      steps: [
        'Mở trang bằng Safari (iOS) hoặc Chrome (Android) phiên bản mới nhất.',
        'Hoặc gửi đơn giải trình giờ công để được phê duyệt.',
      ],
      tone: 'danger',
      isUnknownOutcome: false,
      canRetryFreshLocation: false,
      showAdjustmentLink: true,
    }
  }

  if (code === 'PERMISSION_DENIED') {
    return {
      code: 'PERMISSION_DENIED',
      title: 'Chưa cấp quyền truy cập vị trí (GPS)',
      description:
        'Trình duyệt đang chặn quyền truy cập vị trí. Chưa có lượt chấm công nào được ghi nhận và hệ thống không tạo ngày vắng.',
      steps: [
        'Trên iOS Safari: Cài đặt → Quyền riêng tư & Bảo mật → Dịch vụ định vị → Trang web Safari → Chọn "Khi dùng ứng dụng" và bật "Vị trí chính xác".',
        'Trên Android Chrome: Bấm biểu tượng khóa cạnh thanh địa chỉ → Quyền → Vị trí → Cho phép.',
        'Sau khi bật quyền, bấm thử lại hoặc gửi đơn giải trình nếu cần.',
      ],
      tone: 'warning',
      isUnknownOutcome: false,
      canRetryFreshLocation: true,
      showAdjustmentLink: true,
    }
  }

  if (code === 'TIMEOUT') {
    return {
      code: 'TIMEOUT',
      title: 'Hết thời gian lấy tín hiệu vị trí (GPS)',
      description:
        'Thiết bị không lấy được tọa độ trong thời gian quy định (15 giây). Chưa có yêu cầu chấm công nào được gửi lên máy chủ.',
      steps: [
        'Di chuyển ra khu vực thoáng hơn, gần cửa sổ hoặc ngoài trời để cải thiện tín hiệu GPS.',
        'Đảm bảo Dịch vụ định vị (Location Services) trên điện thoại đang bật, sau đó thử lại.',
        'Nếu vẫn không bắt được tín hiệu, bạn có thể gửi đơn giải trình giờ công.',
      ],
      tone: 'warning',
      isUnknownOutcome: false,
      canRetryFreshLocation: true,
      showAdjustmentLink: true,
    }
  }

  if (code === 'POSITION_UNAVAILABLE') {
    return {
      code: 'POSITION_UNAVAILABLE',
      title: 'Không xác định được vị trí thiết bị',
      description:
        'Hệ điều hành hoặc cảm biến GPS hiện không cung cấp được tọa độ hợp lệ. Hệ thống chưa gửi lượt chấm công.',
      steps: [
        'Bật GPS / Dịch vụ định vị trên điện thoại và bật Wi-Fi để hỗ trợ định vị.',
        'Tắt chế độ máy bay hoặc VPN định tuyến lại vị trí nếu đang bật, rồi bấm thử lại.',
        'Hoặc nộp đơn giải trình công nếu thiết bị gặp lỗi cảm biến.',
      ],
      tone: 'warning',
      isUnknownOutcome: false,
      canRetryFreshLocation: true,
      showAdjustmentLink: true,
    }
  }

  // ---------------------------------------------------------------------------
  // Unknown-outcome network / 5xx errors (MUST preserve idempotencyKey!)
  // ---------------------------------------------------------------------------
  if (
    input.isTimeout ||
    input.isNetworkError ||
    code === 'REQUEST_TIMEOUT' ||
    code === 'NETWORK_ERROR' ||
    code === 'DATABASE_UNAVAILABLE' ||
    input.status === 0 ||
    input.status === 502 ||
    input.status === 504 ||
    (input.status === 503 && code !== 'ATTENDANCE_POLICY_UNAVAILABLE')
  ) {
    return {
      code: code || (input.isTimeout ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR'),
      title: 'Chưa xác định được kết quả từ máy chủ',
      description:
        serverMessage ||
        'Kết nối bị gián đoạn hoặc hết thời gian chờ. Lượt chấm công của bạn có thể đã được máy chủ ghi nhận hoặc chưa.',
      steps: [
        'Bấm "Kiểm tra trạng thái" để đối chiếu giờ công mới nhất từ máy chủ.',
        'Hoặc bấm "Thử gửi lại (cùng mã thao tác)" để gửi lại an toàn mà không bị tạo trùng lượt.',
      ],
      tone: 'warning',
      isUnknownOutcome: true,
      canRetryFreshLocation: true,
      showAdjustmentLink: true,
    }
  }

  // ---------------------------------------------------------------------------
  // Server-side deterministic API error codes (§5)
  // ---------------------------------------------------------------------------
  switch (code) {
    case 'UNAUTHENTICATED':
      return {
        code,
        title: 'Phiên đăng nhập đã hết hạn',
        description: serverMessage || 'Vui lòng đăng nhập lại bằng tài khoản công tác (@dau.edu.vn) để chấm công.',
        steps: ['Đăng nhập lại hệ thống và thực hiện chấm công.'],
        tone: 'danger',
        isUnknownOutcome: false,
        canRetryFreshLocation: false,
        showAdjustmentLink: false,
        showLoginLink: true,
      }

    case 'FORBIDDEN':
      return {
        code,
        title: 'Tài khoản chưa đủ quyền chấm công',
        description:
          serverMessage ||
          'Tài khoản của bạn chưa được cấp quyền chấm công cá nhân hoặc chưa liên kết hồ sơ nhân sự.',
        steps: [
          'Liên hệ Phòng Tổ chức - Hành chính hoặc Trung tâm CNTT để kiểm tra liên kết hồ sơ và quyền attendance:punch_own.',
        ],
        tone: 'danger',
        isUnknownOutcome: false,
        canRetryFreshLocation: false,
        showAdjustmentLink: false,
      }

    case 'EMPLOYEE_PROFILE_REQUIRED':
      return {
        code,
        title: 'Tài khoản chưa liên kết hồ sơ nhân sự',
        description:
          serverMessage ||
          'Tài khoản đăng nhập chưa được gắn với hồ sơ cán bộ/giảng viên nên không thể ghi nhận chấm công.',
        steps: [
          'Liên hệ Phòng Tổ chức - Hành chính để liên kết hồ sơ nhân sự cho tài khoản của bạn.',
        ],
        tone: 'danger',
        isUnknownOutcome: false,
        canRetryFreshLocation: false,
        showAdjustmentLink: false,
      }

    case 'NETWORK_NOT_ALLOWED':
      return {
        code,
        title: 'Địa chỉ mạng không thuộc mạng nội bộ nhà trường',
        description:
          serverMessage ||
          'Kết nối hiện tại (ví dụ 4G/5G hoặc Wi-Fi ngoài trường) không nằm trong dải IP được phép chấm công của cơ sở.',
        steps: [
          'Chuyển sang kết nối Wi-Fi chính thức của cơ sở trường và tắt 4G/5G hoặc VPN ngoài trường.',
          'Sau khi kết nối lại Wi-Fi trường, bấm chấm công lại.',
          'Nếu đang công tác ngoài trường hoặc mạng Wi-Fi cơ sở gặp sự cố, hãy gửi đơn giải trình giờ công.',
        ],
        tone: 'danger',
        isUnknownOutcome: false,
        canRetryFreshLocation: true,
        showAdjustmentLink: true,
      }

    case 'LOCATION_OUTSIDE_SITE':
      return {
        code,
        title: 'Vị trí GPS nằm ngoài phạm vi cơ sở',
        description:
          serverMessage ||
          'Tọa độ GPS ghi nhận được đang nằm ngoài bán kính khuôn viên của cơ sở khớp với mạng Wi-Fi bạn đang kết nối.',
        steps: [
          'Đảm bảo bạn đang đứng trong khuôn viên cơ sở và kết nối đúng Wi-Fi của cơ sở đó.',
          'Di chuyển ra khu vực thoáng (gần cửa sổ/hành lang) để GPS cập nhật lại tọa độ chính xác hơn rồi thử lại.',
          'Nếu vị trí vẫn lệch do điều kiện tòa nhà, hãy nộp đơn giải trình giờ công.',
        ],
        tone: 'danger',
        isUnknownOutcome: false,
        canRetryFreshLocation: true,
        showAdjustmentLink: true,
      }

    case 'LOCATION_TOO_INACCURATE':
      return {
        code,
        title: 'Độ chính xác GPS chưa đạt ngưỡng cho phép',
        description:
          serverMessage ||
          'Sai số định vị hiện tại vượt quá giới hạn chính sách của cơ sở nên hệ thống chưa ghi nhận lượt chấm.',
        steps: [
          'Bật chế độ "Vị trí chính xác" (Precise Location / High Accuracy) trong cài đặt thiết bị.',
          'Di chuyển gần cửa sổ hoặc khu vực ít che chắn, chờ vài giây rồi bấm thử lại.',
          'Nếu tín hiệu GPS tại tầng/khu vực làm việc liên tục yếu, hãy gửi đơn giải trình.',
        ],
        tone: 'warning',
        isUnknownOutcome: false,
        canRetryFreshLocation: true,
        showAdjustmentLink: true,
      }

    case 'LOCATION_STALE':
      return {
        code,
        title: 'Dữ liệu vị trí đã quá hạn',
        description:
          serverMessage ||
          'Tọa độ thiết bị gửi lên đã cũ hơn ngưỡng thời gian cho phép của chính sách.',
        steps: [
          'Bấm thử lại để trình duyệt lấy mẫu tọa độ GPS mới nhất.',
          'Nếu lỗi lặp lại, hãy kiểm tra ngày giờ tự động trên điện thoại hoặc gửi đơn giải trình.',
        ],
        tone: 'warning',
        isUnknownOutcome: false,
        canRetryFreshLocation: true,
        showAdjustmentLink: true,
      }

    case 'LOCATION_TIME_INVALID':
      return {
        code,
        title: 'Đồng hồ thiết bị lệch quá xa so với máy chủ',
        description:
          serverMessage ||
          'Thời điểm lấy mẫu GPS từ điện thoại không khớp với giờ máy chủ (lệch quá ngưỡng cho phép).',
        steps: [
          'Vào Cài đặt điện thoại → Ngày & Giờ → Bật "Đặt tự động" (Automatic Date & Time) theo múi giờ Việt Nam (GMT+7).',
          'Sau khi đồng bộ lại giờ thiết bị, bấm chấm công lại hoặc gửi đơn giải trình.',
        ],
        tone: 'warning',
        isUnknownOutcome: false,
        canRetryFreshLocation: true,
        showAdjustmentLink: true,
      }

    case 'PERIOD_LOCKED':
      return {
        code,
        title: 'Kỳ chấm công đã bị khóa sổ',
        description:
          serverMessage ||
          'Kỳ công tháng này đã được Phòng TCHC chốt sổ bất biến nên không thể ghi nhận thêm lượt chấm công.',
        steps: [
          'Tải lại trạng thái bảng công để xác nhận dữ liệu kỳ công.',
          'Liên hệ Phòng Tổ chức - Hành chính nếu cần hỗ trợ nghiệp vụ sau khi khóa sổ.',
        ],
        tone: 'danger',
        isUnknownOutcome: false,
        canRetryFreshLocation: false,
        showAdjustmentLink: false,
      }

    case 'NO_CHECKIN_RECORD':
      return {
        code,
        title: 'Chưa có lượt Vào ca để chấm Tan ca',
        description:
          serverMessage ||
          'Hệ thống chưa ghi nhận giờ Vào ca của bạn trong ngày hôm nay nên chưa thể thực hiện Tan ca.',
        steps: [
          'Bấm "Kiểm tra trạng thái" để cập nhật dữ liệu mới nhất.',
          'Nếu bạn chưa chấm vào ca sáng nay, hãy gửi đơn giải trình giờ công cho ngày hôm nay.',
        ],
        tone: 'warning',
        isUnknownOutcome: false,
        canRetryFreshLocation: false,
        showAdjustmentLink: true,
      }

    case 'IDEMPOTENCY_CONFLICT':
      return {
        code,
        title: 'Xung đột mã thao tác chấm công',
        description:
          serverMessage ||
          'Mã thao tác này đã được dùng cho một yêu cầu chấm công khác trước đó.',
        steps: [
          'Bấm "Kiểm tra trạng thái" để xem lượt chấm công hiện tại.',
          'Nếu chưa ghi nhận, bấm Vào ca / Tan ca lại để tạo mã thao tác mới.',
        ],
        tone: 'warning',
        isUnknownOutcome: false,
        canRetryFreshLocation: true,
        showAdjustmentLink: false,
      }

    case 'POLICY_VERSION_CONFLICT':
      return {
        code,
        title: 'Xung đột phiên bản cấu hình cơ sở',
        description:
          serverMessage ||
          'Cấu hình cơ sở vừa được người quản trị khác cập nhật. Vui lòng tải phiên bản mới nhất trước khi lưu.',
        steps: ['Tải lại cấu hình mới nhất và kiểm tra lại thay đổi trước khi lưu.'],
        tone: 'warning',
        isUnknownOutcome: false,
        canRetryFreshLocation: false,
        showAdjustmentLink: false,
      }

    case 'RATE_LIMIT_EXCEEDED':
      return {
        code,
        title: 'Thao tác quá nhanh — vui lòng chờ giây lát',
        description:
          serverMessage ||
          (retryAfter
            ? `Bạn đã gửi quá nhiều yêu cầu chấm công liên tiếp. Vui lòng thử lại sau ${retryAfter} giây.`
            : 'Bạn đã gửi quá nhiều yêu cầu chấm công liên tiếp. Vui lòng chờ một lát rồi thử lại.'),
        steps: [
          retryAfter
            ? `Chờ tối thiểu ${retryAfter} giây trước khi bấm chấm công lại.`
            : 'Chờ khoảng 30–60 giây trước khi bấm chấm công lại.',
        ],
        tone: 'warning',
        isUnknownOutcome: false,
        canRetryFreshLocation: true,
        showAdjustmentLink: false,
        retryAfterSeconds: retryAfter,
      }

    case 'ATTENDANCE_POLICY_UNAVAILABLE':
      return {
        code,
        title: 'Cấu hình chấm công cơ sở chưa sẵn sàng',
        description:
          serverMessage ||
          'Hệ thống hiện chưa có cấu hình cơ sở (IP/tọa độ) hợp lệ hoặc tính năng chấm công tự động đang tạm dừng.',
        steps: [
          'Liên hệ Phòng TCHC / Trung tâm CNTT để xác nhận cấu hình cơ sở.',
          'Trong thời gian chờ, bạn hãy gửi đơn giải trình giờ công theo quy trình hiện có.',
        ],
        tone: 'warning',
        isUnknownOutcome: false,
        canRetryFreshLocation: false,
        showAdjustmentLink: true,
      }

    case 'ENDPOINT_RETIRED':
      return {
        code,
        title: 'Phương thức chấm công cũ đã ngừng hoạt động',
        description:
          serverMessage ||
          'Cổng chấm công kiosk/khuôn mặt cũ đã được ngưng sử dụng. Vui lòng dùng chấm công cá nhân bằng IP & vị trí tại trang này.',
        steps: ['Tải lại trang và dùng nút Vào ca / Tan ca cá nhân.'],
        tone: 'info',
        isUnknownOutcome: false,
        canRetryFreshLocation: false,
        showAdjustmentLink: false,
      }

    default: {
      if (input.status === 401) {
        return resolveAttendanceErrorGuide({ ...input, code: 'UNAUTHENTICATED' })
      }
      if (input.status === 403) {
        return resolveAttendanceErrorGuide({ ...input, code: 'FORBIDDEN' })
      }
      if (input.status === 429) {
        return resolveAttendanceErrorGuide({ ...input, code: 'RATE_LIMIT_EXCEEDED' })
      }
      return {
        code: code || `HTTP_${input.status ?? 'ERROR'}`,
        title: 'Không thể ghi nhận lượt chấm công',
        description:
          serverMessage ||
          'Yêu cầu chấm công chưa được chấp nhận. Chưa có lượt công mới nào được tạo.',
        steps: [
          'Kiểm tra lại kết nối Wi-Fi trường, quyền GPS và thử lại.',
          'Nếu vẫn không thành công, hãy gửi đơn giải trình giờ công.',
        ],
        tone: 'danger',
        isUnknownOutcome: false,
        canRetryFreshLocation: true,
        showAdjustmentLink: true,
      }
    }
  }
}
