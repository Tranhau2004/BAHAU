/**
 * BAHAU API Client
 * Kết nối giữa Next.js UI và Backend API (Port 4000 hoặc same-origin rewrite /api/v1/*)
 */

import type {
  AttendanceCurrentNetworkDto,
  AttendancePunchRequestInput,
  AttendancePunchResponseDto,
  AttendancePunchStatusDto,
  AttendanceRecordEvidenceDto,
  AttendanceSiteDto,
  AttendanceSitesResponseDto,
  CreateAttendanceSiteInput,
  UpdateAttendanceSitePolicyInput,
} from '@bahau/contracts'

const DEFAULT_SERVER_API_URL = 'http://127.0.0.1:4000'
const SESSION_KEY = 'bahau_session_id'

export const AUTH_UNAUTHORIZED_EVENT = 'bahau:unauthorized'

export interface ApiPagination {
  page: number
  pageSize: number
  totalItems: number
  totalPages: number
  hasNextPage?: boolean
  hasPreviousPage?: boolean
}

export interface ApiResponse<T = any> {
  success: boolean
  data?: T
  pagination?: ApiPagination
  error?: {
    code: string
    message: string
    details?: any
  }
  meta?: {
    timestamp: string
    requestId: string
    pagination?: ApiPagination
  }
}

export interface ApiRequestOptions extends RequestInit {
  _retried?: boolean
  timeoutMs?: number
}

export interface ApiClientResult<T = any> {
  ok: boolean
  status: number
  data?: T
  error?: string
  errorCode?: string
  errorDetails?: any
  retryAfterSeconds?: number
  isTimeout?: boolean
  isNetworkError?: boolean
  pagination?: ApiPagination
  meta?: ApiResponse['meta']
}

function resolveBaseUrl(): string {
  const configured =
    typeof process !== 'undefined' ? process.env?.NEXT_PUBLIC_API_URL?.trim() : undefined
  if (configured) {
    return configured.replace(/\/+$/, '')
  }
  if (typeof window !== 'undefined') {
    // Use same-origin relative /api/v1/* in browser so Next.js rewrites forward cookies cleanly
    return ''
  }
  return DEFAULT_SERVER_API_URL
}

class ApiClient {
  private baseUrl: string
  private isServerHealthy: boolean | null = null
  private lastHealthCheckTime = 0

  constructor() {
    this.baseUrl = resolveBaseUrl()
  }

  private getBaseUrl(): string {
    return resolveBaseUrl() || this.baseUrl
  }

  public getSessionId(): string | null {
    if (typeof window === 'undefined') return null
    try {
      return sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY)
    } catch {
      return null
    }
  }

  public setSessionId(sessionId: string | null, remember = true): void {
    if (typeof window === 'undefined') return
    try {
      if (sessionId) {
        if (remember) {
          localStorage.setItem(SESSION_KEY, sessionId)
          sessionStorage.removeItem(SESSION_KEY)
        } else {
          sessionStorage.setItem(SESSION_KEY, sessionId)
          localStorage.removeItem(SESSION_KEY)
        }
      } else {
        localStorage.removeItem(SESSION_KEY)
        sessionStorage.removeItem(SESSION_KEY)
      }
    } catch (e) {
      console.warn('[ApiClient] Failed to access web storage', e)
    }
  }

  private clearSessionOnUnauthorized(): void {
    this.setSessionId(null)
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('bahau_auth_user')
        sessionStorage.removeItem('bahau_auth_user')
      } catch {
        // ignore storage cleanup errors
      }
      window.dispatchEvent(new CustomEvent(AUTH_UNAUTHORIZED_EVENT))
    }
  }

  /**
   * Kiểm tra nhanh trạng thái kết nối tới Backend API (cache 5s)
   */
  public async checkHealth(): Promise<boolean> {
    const now = Date.now()
    if (this.isServerHealthy !== null && now - this.lastHealthCheckTime < 5000) {
      return this.isServerHealthy
    }

    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 2000)
    try {
      const res = await fetch(`${this.getBaseUrl()}/api/v1/health`, {
        method: 'GET',
        credentials: 'include',
        signal: controller.signal,
        cache: 'no-store',
      })

      this.isServerHealthy = res.ok
      this.lastHealthCheckTime = now
      return this.isServerHealthy
    } catch {
      this.isServerHealthy = false
      this.lastHealthCheckTime = now
      return false
    } finally {
      clearTimeout(timeoutId)
    }
  }

  /**
   * Thực hiện HTTP fetch thô (dùng cho stream/PDF/text hoặc caller tự parse JSON)
   * kèm session Bearer token, credentials và tự động xóa phiên khi gặp 401.
   */
  public async rawFetch(
    path: string,
    options: ApiRequestOptions = {}
  ): Promise<Response> {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`
    const url = `${this.getBaseUrl()}${normalizedPath}`
    const { _retried, ...fetchOptions } = options
    const headers = new Headers(fetchOptions.headers || {})

    const sessionId = this.getSessionId()
    if (sessionId && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${sessionId}`)
    }

    const response = await fetch(url, {
      ...fetchOptions,
      headers,
      credentials: fetchOptions.credentials ?? 'include',
    })

    if (
      response.status === 401 &&
      !_retried &&
      sessionId === this.getSessionId() &&
      !normalizedPath.startsWith('/api/v1/auth/login')
    ) {
      this.clearSessionOnUnauthorized()
    }

    return response
  }

  /**
   * Thực hiện HTTP request có kèm session Bearer token và cookie credentials
   */
  public async request<T = any>(
    path: string,
    options: ApiRequestOptions = {}
  ): Promise<ApiClientResult<T>> {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`
    const url = `${this.getBaseUrl()}${normalizedPath}`
    const { _retried, timeoutMs, ...fetchOptions } = options
    const headers = new Headers(fetchOptions.headers || {})

    if (!headers.has('Content-Type') && !(fetchOptions.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json')
    }

    const sessionId = this.getSessionId()
    if (sessionId && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${sessionId}`)
    }

    const controller = new AbortController()
    const effectiveTimeoutMs = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 6000
    let timedOut = false
    const timeoutId = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, effectiveTimeoutMs)

    try {
      const response = await fetch(url, {
        ...fetchOptions,
        headers,
        credentials: 'include',
        signal: controller.signal,
      })

      let json: any = null
      try {
        json = await response.json()
      } catch {
        json = null
      }

      if (response.ok && json?.success !== false) {
        return {
          ok: true,
          status: response.status,
          data: json?.data !== undefined ? json.data : json,
          pagination: json?.pagination ?? json?.meta?.pagination,
          meta: json?.meta,
        }
      }

      // Clear persisted session only on a real 401 (never on transient 5xx, and never recurse on /auth/login)
      if (
        response.status === 401 &&
        !_retried &&
        sessionId === this.getSessionId() &&
        !normalizedPath.startsWith('/api/v1/auth/login')
      ) {
        this.clearSessionOnUnauthorized()
      }

      const retryAfterRaw = response.headers.get('Retry-After')
      let retryAfterSeconds: number | undefined
      if (retryAfterRaw) {
        const numeric = Number(retryAfterRaw)
        if (Number.isFinite(numeric) && numeric > 0) {
          retryAfterSeconds = Math.ceil(numeric)
        } else {
          const parsedDate = Date.parse(retryAfterRaw)
          if (!Number.isNaN(parsedDate)) {
            const deltaSec = Math.ceil((parsedDate - Date.now()) / 1000)
            if (deltaSec > 0) retryAfterSeconds = deltaSec
          }
        }
      }

      const errorMessage = json?.error?.message || json?.message || `HTTP ${response.status}`
      const errorCode =
        typeof json?.error?.code === 'string'
          ? json.error.code
          : typeof json?.code === 'string'
            ? json.code
            : undefined
      return {
        ok: false,
        status: response.status,
        error: errorMessage,
        errorCode,
        errorDetails: json?.error?.details,
        retryAfterSeconds,
        pagination: json?.pagination ?? json?.meta?.pagination,
        meta: json?.meta,
      }
    } catch (err: any) {
      const isTimeout = timedOut || err?.name === 'AbortError'
      return {
        ok: false,
        status: 0,
        error: isTimeout
          ? 'Yêu cầu tới máy chủ quá thời gian chờ.'
          : err?.message || 'Network request failed',
        errorCode: isTimeout ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR',
        isTimeout,
        isNetworkError: !isTimeout,
      }
    } finally {
      clearTimeout(timeoutId)
    }
  }

  // ===========================================================================
  // AUTH SERVICE
  // ===========================================================================
  private getDevSeedUser(email: string) {
    const clean = email.trim().toLowerCase()
    const seedMap: Record<string, any> = {
      'employee@dau.edu.vn': {
        id: 'usr-gv-01',
        email: clean,
        employeeId: 'DAU260003-ID',
        employeeCode: 'DAU260003',
        fullName: 'ThS. Nguyễn Văn An',
        roles: ['ROLE_EMPLOYEE'],
        permissions: ['attendance:view_own', 'attendance:punch_own', 'leave:create_request', 'payroll:view_own'],
        unitsManaged: [],
        unitName: 'Khoa Kiến trúc',
        title: 'Giảng viên',
      },
      'unithead@dau.edu.vn': {
        id: 'usr-tk-02',
        email: clean,
        employeeId: 'DAU260001-ID',
        employeeCode: 'DAU260001',
        fullName: 'PGS.TS. Trần Thị Bình',
        roles: ['ROLE_UNIT_HEAD'],
        permissions: [
          'attendance:view_own',
          'attendance:punch_own',
          'attendance:view_unit',
          'attendance:view_evidence',
          'workflow:approve_unit',
          'payroll:view_all',
        ],
        unitsManaged: ['unit-arch'],
        unitName: 'Khoa Kiến trúc',
        title: 'Trưởng khoa',
      },
      'hrspecialist@dau.edu.vn': {
        id: 'usr-hr-03',
        email: clean,
        employeeId: 'DAU260008-ID',
        employeeCode: 'DAU260008',
        fullName: 'ThS. Lê Minh Cường',
        roles: ['ROLE_HR_OFFICER'],
        permissions: [
          'payroll:view_all',
          'payroll:calculate',
          'payroll:submit',
          'attendance:view_own',
          'attendance:punch_own',
          'attendance:view_all',
          'attendance:lock_period',
          'attendance:manage_policy',
          'attendance:view_evidence',
        ],
        unitsManaged: [],
        unitName: 'Phòng TCHC',
        title: 'Chuyên viên TCHC',
      },
      'hrmanager@dau.edu.vn': {
        id: 'usr-hr-03',
        email: clean,
        employeeId: 'DAU260008-ID',
        employeeCode: 'DAU260008',
        fullName: 'ThS. Lê Minh Cường',
        roles: ['ROLE_HR_OFFICER'],
        permissions: [
          'payroll:view_all',
          'payroll:calculate',
          'payroll:submit',
          'attendance:view_own',
          'attendance:punch_own',
          'attendance:view_all',
          'attendance:lock_period',
          'attendance:manage_policy',
          'attendance:view_evidence',
        ],
        unitsManaged: [],
        unitName: 'Phòng TCHC',
        title: 'Trưởng phòng TCHC',
      },
      'rector@dau.edu.vn': {
        id: 'usr-rector-04',
        email: clean,
        employeeId: 'DAU260002-ID',
        employeeCode: 'DAU260002',
        fullName: 'GS.TS. Hoàng Đức Dũng',
        roles: ['ROLE_RECTOR'],
        permissions: [
          'payroll:view_all',
          'payroll:approve',
          'attendance:view_own',
          'attendance:punch_own',
          'attendance:view_all',
          'attendance:view_evidence',
          'executive:all',
        ],
        unitsManaged: [],
        unitName: 'Ban Giám hiệu',
        title: 'Hiệu trưởng',
      },
      'admin@dau.edu.vn': {
        id: 'usr-admin-05',
        email: clean,
        employeeId: 'DAU260000-ID',
        employeeCode: 'DAU260000',
        fullName: 'KS. Phạm Quản Trị',
        roles: ['ROLE_SYSADMIN', 'ROLE_HR_OFFICER', 'ROLE_RECTOR'],
        permissions: [
          'payroll:view_all',
          'payroll:calculate',
          'payroll:submit',
          'payroll:approve',
          'attendance:view_own',
          'attendance:punch_own',
          'attendance:view_all',
          'attendance:manage_policy',
          'attendance:view_evidence',
        ],
        unitsManaged: [],
        unitName: 'Trung tâm CNTT',
        title: 'Quản trị hệ thống',
      },
    }
    return seedMap[clean] || null
  }

  public auth = {
    login: async (email: string, password: string, remember = true) => {
      const res = await this.request('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, remember }),
        _retried: true,
      })
      if (res.ok && res.data?.sessionId) {
        this.setSessionId(res.data.sessionId, remember)
        return res
      }
      if (process.env.NODE_ENV !== 'production' && (res.status === 0 || res.status >= 500) && password === 'Admin@123456') {
        const seedUser = this.getDevSeedUser(email)
        if (seedUser) {
          const sessionId = `dev-local-${Date.now()}`
          this.setSessionId(sessionId, remember)
          return {
            ok: true,
            status: 200,
            data: { sessionId, user: seedUser },
          }
        }
      }
      return res
    },

    logout: async () => {
      const logoutRequest = this.request('/api/v1/auth/logout', { method: 'POST', _retried: true })
      this.setSessionId(null)
      await logoutRequest
    },

    getMe: async () => {
      return await this.request('/api/v1/auth/me', { method: 'GET' })
    },
  }

  // ===========================================================================
  // ORGANIZATIONAL UNITS SERVICE
  // ===========================================================================
  public units = {
    getTree: async () => {
      return await this.request('/api/v1/units/tree', { method: 'GET' })
    },

    getAll: async () => {
      return await this.request('/api/v1/units', { method: 'GET' })
    },
  }

  // ===========================================================================
  // NOTIFICATIONS SERVICE
  // ===========================================================================
  public notifications = {
    getMy: async (limit = 30) => {
      return await this.request(`/api/v1/notifications/my?limit=${encodeURIComponent(String(limit))}`, {
        method: 'GET',
      })
    },

    markAsRead: async (id: string) => {
      return await this.request(`/api/v1/notifications/${encodeURIComponent(id)}/read`, {
        method: 'PATCH',
      })
    },

    markAllAsRead: async () => {
      return await this.request('/api/v1/notifications/read-all', {
        method: 'POST',
      })
    },
  }

  // ===========================================================================
  // CONTRACTS SERVICE
  // ===========================================================================
  public contracts = {
    list: async (params?: {
      page?: number
      pageSize?: number
      search?: string
      status?: string
      contractType?: string
      unitId?: string
      expiringWithinDays?: number
    }) => {
      const q = new URLSearchParams()
      if (params?.page) q.set('page', String(params.page))
      if (params?.pageSize) q.set('pageSize', String(params.pageSize))
      if (params?.search) q.set('search', params.search)
      if (params?.status) q.set('status', params.status)
      if (params?.contractType) q.set('contractType', params.contractType)
      if (params?.unitId) q.set('unitId', params.unitId)
      if (params?.expiringWithinDays !== undefined) {
        q.set('expiringWithinDays', String(params.expiringWithinDays))
      }
      const queryStr = q.toString()
      const res = await this.request(`/api/v1/contracts${queryStr ? `?${queryStr}` : ''}`, {
        method: 'GET',
      })
      const items = Array.isArray(res.data) ? res.data : res.data?.items || []
      const pagination = res.pagination ?? res.meta?.pagination ?? null
      return {
        ...res,
        items,
        pagination,
      }
    },

    getContracts: async (params?: {
      page?: number
      pageSize?: number
      search?: string
      status?: string
      contractType?: string
      unitId?: string
      expiringWithinDays?: number
    }) => {
      return await this.contracts.list(params)
    },

    getAlertSummary: async () => {
      return await this.request('/api/v1/contracts/summary/alerts', { method: 'GET' })
    },

    getById: async (id: string) => {
      return await this.request(`/api/v1/contracts/${encodeURIComponent(id)}`, { method: 'GET' })
    },

    create: async (data: Record<string, any>) => {
      return await this.request('/api/v1/contracts', {
        method: 'POST',
        body: JSON.stringify(data),
      })
    },

    renew: async (id: string, data: Record<string, any>) => {
      return await this.request(`/api/v1/contracts/${encodeURIComponent(id)}/renew`, {
        method: 'POST',
        body: JSON.stringify(data),
      })
    },
  }

  // ===========================================================================
  // LEAVE & TIME OFF SERVICE
  // ===========================================================================
  public leave = {
    getMyBalance: async () => {
      return await this.request('/api/v1/leave/balance/my', { method: 'GET' })
    },

    getMyRequests: async () => {
      return await this.request('/api/v1/leave/requests/my', { method: 'GET' })
    },

    createRequest: async (data: {
      leaveType: string
      startDate: string
      endDate: string
      totalDays: number
      reason: string
      substituteEmployeeId?: string | null
    }) => {
      return await this.request('/api/v1/leave/requests', {
        method: 'POST',
        body: JSON.stringify(data),
      })
    },

    cancelRequest: async (id: string) => {
      return await this.request(`/api/v1/leave/requests/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
      })
    },
  }

  // ===========================================================================
  // WORKFLOW & APPROVALS SERVICE
  // ===========================================================================
  public workflow = {
    getPending: async () => {
      return await this.request('/api/v1/workflow/pending', { method: 'GET' })
    },

    approveStep: async (stepId: string, comment = 'Đồng ý phê duyệt') => {
      return await this.request(`/api/v1/workflow/steps/${encodeURIComponent(stepId)}/approve`, {
        method: 'POST',
        body: JSON.stringify({ comment }),
      })
    },

    rejectStep: async (stepId: string, reason: string) => {
      return await this.request(`/api/v1/workflow/steps/${encodeURIComponent(stepId)}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      })
    },
  }

  // ===========================================================================
  // EMPLOYEES & DIRECTORY SERVICE
  // ===========================================================================
  public employees = {
    getAll: async () => {
      return await this.request('/api/v1/employees', { method: 'GET' })
    },

    getById: async (id: string) => {
      return await this.request(`/api/v1/employees/${encodeURIComponent(id)}`, { method: 'GET' })
    },

    getMyProfile: async () => {
      return await this.request('/api/v1/employees/me', { method: 'GET' })
    },

    updateMyContact: async (data: {
      phoneNumber?: string | null
      personalEmail?: string | null
      currentAddress?: string | null
    }) => {
      return await this.request('/api/v1/employees/me/contact', {
        method: 'PUT',
        body: JSON.stringify(data),
      })
    },

    getEvents: async (employeeId: string) => {
      return await this.request(`/api/v1/employees/${encodeURIComponent(employeeId)}/events`, {
        method: 'GET',
      })
    },
  }

  // ===========================================================================
  // TRỤC 1: ACADEMIC WORKLOAD & STUDIO SERVICE
  // ===========================================================================
  public workload = {
    getMyQuota: async (academicYear = '2025-2026') => {
      return await this.request(
        `/api/v1/workload/my-quota?academicYear=${encodeURIComponent(academicYear)}`,
        {
          method: 'GET',
        }
      )
    },

    getSettlement: async (academicYear = '2025-2026') => {
      return await this.request(
        `/api/v1/workload/settlement?academicYear=${encodeURIComponent(academicYear)}`,
        {
          method: 'GET',
        }
      )
    },

    convert: async (data: { workloadType: string; rawHours: number; studentCount?: number }) => {
      return await this.request('/api/v1/workload/convert', {
        method: 'POST',
        body: JSON.stringify(data),
      })
    },
  }

  // ===========================================================================
  // TRỤC 3: PAYROLL & COMPENSATION SERVICE
  // ===========================================================================
  public payroll = {
    getMyPayslip: async (month = 9, year = 2026) => {
      return await this.request(`/api/v1/payroll/my-payslip?month=${encodeURIComponent(String(month))}&year=${encodeURIComponent(String(year))}`, {
        method: 'GET',
      })
    },

    getPeriodSummary: async (month = 9, year = 2026) => {
      return await this.request(`/api/v1/payroll/period-summary?month=${encodeURIComponent(String(month))}&year=${encodeURIComponent(String(year))}`, {
        method: 'GET',
      })
    },

    getPayrollTable: async (params?: { month?: number; year?: number; unitName?: string; search?: string }) => {
      const month = params?.month || 9
      const year = params?.year || 2026
      const q = new URLSearchParams({ month: String(month), year: String(year) })
      if (params?.unitName) q.set('unitName', params.unitName)
      if (params?.search) q.set('search', params.search)
      return await this.request(`/api/v1/payroll/table?${q.toString()}`, {
        method: 'GET',
      })
    },

    calculatePeriod: async (month = 9, year = 2026, recalculate = false) => {
      return await this.request('/api/v1/payroll/calculate', {
        method: 'POST',
        body: JSON.stringify({ month, year, recalculate }),
      })
    },

    submitPeriod: async (month = 9, year = 2026) => {
      return await this.request('/api/v1/payroll/submit', {
        method: 'POST',
        body: JSON.stringify({ month, year }),
      })
    },

    approvePeriod: async (month = 9, year = 2026, pkiSignature?: string) => {
      return await this.request('/api/v1/payroll/approve', {
        method: 'POST',
        body: JSON.stringify({ month, year, pkiSignature }),
      })
    },

    exportPayslipPdf: async (employeeId = 'my', month = 9, year = 2026): Promise<Blob | null> => {
      try {
        const res = await this.rawFetch(
          `/api/v1/payroll/payslip/${encodeURIComponent(employeeId)}/pdf?month=${encodeURIComponent(String(month))}&year=${encodeURIComponent(String(year))}`,
          { method: 'GET' }
        )
        if (!res.ok) return null
        return await res.blob()
      } catch (e) {
        console.error('[ApiClient] Failed to export payslip PDF:', e)
        return null
      }
    },
  }

  // ===========================================================================
  // TRỤC 4: EXECUTIVE AUTOMATION & OFFICIAL RESOLUTIONS
  // ===========================================================================
  public executive = {
    getSalaryIncrementCandidates: async () => {
      return await this.request('/api/v1/executive/salary-increments', {
        method: 'GET',
      })
    },

    generateResolution: async (data: {
      type: 'BUSINESS_TRIP' | 'APPOINTMENT' | 'AWARD' | 'SALARY_PROMOTION'
      recipientName: string
      recipientCode: string
      unitName: string
      contentTitle: string
      details?: Record<string, any>
    }) => {
      return await this.request('/api/v1/executive/generate-resolution', {
        method: 'POST',
        body: JSON.stringify(data),
      })
    },

    signResolution: async (resolution: any) => {
      return await this.request('/api/v1/executive/sign-resolution', {
        method: 'POST',
        body: JSON.stringify(resolution),
      })
    },

    exportPdf: async (resolution: any): Promise<Blob | null> => {
      try {
        const res = await this.rawFetch('/api/v1/executive/export-pdf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(resolution),
        })
        if (!res.ok) return null
        return await res.blob()
      } catch (e) {
        console.error('[ApiClient] Failed to export PDF:', e)
        return null
      }
    },

    verifyResolution: async (resolutionNumber: string) => {
      return await this.request(`/api/v1/executive/verify/${encodeURIComponent(resolutionNumber)}`, {
        method: 'GET',
      })
    },
  }

  // ===========================================================================
  // PHASE 5: SYSTEM ADMINISTRATION, OBSERVABILITY & BACKGROUND WORKER QUEUE
  // ===========================================================================
  public system = {
    getHealth: async () => {
      return await this.request('/api/v1/health', { method: 'GET' })
    },

    getLiveness: async () => {
      return await this.request('/api/v1/health/liveness', { method: 'GET' })
    },

    getReadiness: async () => {
      return await this.request('/api/v1/health/readiness', { method: 'GET' })
    },

    getMetricsJson: async () => {
      return await this.request('/api/v1/metrics/json', { method: 'GET' })
    },

    getMetricsText: async (): Promise<string | null> => {
      try {
        const res = await this.rawFetch('/api/v1/metrics', { method: 'GET' })
        if (!res.ok) return null
        return await res.text()
      } catch {
        return null
      }
    },

    getOutboxEvents: async (params?: {
      status?: string
      eventType?: string
      page?: number
      limit?: number
    }) => {
      const q = new URLSearchParams()
      if (params?.status && params.status !== 'ALL') q.set('status', params.status)
      if (params?.eventType) q.set('eventType', params.eventType)
      if (params?.page) q.set('page', String(params.page))
      if (params?.limit) q.set('limit', String(params.limit))
      const queryStr = q.toString()
      return await this.request(`/api/v1/outbox/events${queryStr ? `?${queryStr}` : ''}`, { method: 'GET' })
    },

    getOutboxEventById: async (id: string) => {
      return await this.request(`/api/v1/outbox/events/${encodeURIComponent(id)}`, { method: 'GET' })
    },

    retryOutboxEvent: async (id: string) => {
      return await this.request(`/api/v1/outbox/events/${encodeURIComponent(id)}/retry`, {
        method: 'POST',
      })
    },

    processOutboxBatch: async (limit = 10) => {
      return await this.request('/api/v1/outbox/process-batch', {
        method: 'POST',
        body: JSON.stringify({ limit }),
      })
    },

    getJobs: async (params?: {
      status?: string
      type?: string
      jobType?: string
      page?: number
      limit?: number
    }) => {
      const q = new URLSearchParams()
      if (params?.status && params.status !== 'ALL') q.set('status', params.status)
      const jobType = params?.type || params?.jobType
      if (jobType) q.set('type', jobType)
      if (params?.page) q.set('page', String(params.page))
      if (params?.limit) q.set('limit', String(params.limit))
      const queryStr = q.toString()
      return await this.request(`/api/v1/jobs${queryStr ? `?${queryStr}` : ''}`, { method: 'GET' })
    },

    getJobById: async (id: string) => {
      return await this.request(`/api/v1/jobs/${encodeURIComponent(id)}`, { method: 'GET' })
    },

    enqueueJob: async (
      type: string,
      payload: Record<string, any> = {},
      priority: 'LOW' | 'NORMAL' | 'HIGH' | 'CRITICAL' = 'NORMAL'
    ) => {
      return await this.request('/api/v1/jobs/enqueue', {
        method: 'POST',
        body: JSON.stringify({ type, payload, priority }),
      })
    },

    cancelJob: async (id: string, reason?: string) => {
      return await this.request(`/api/v1/jobs/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      })
    },

    retryJob: async (id: string) => {
      return await this.request(`/api/v1/jobs/${encodeURIComponent(id)}/retry`, {
        method: 'POST',
      })
    },

    getJobSummary: async () => {
      return await this.request('/api/v1/jobs/stats/summary', { method: 'GET' })
    },

    triggerOutboxPoll: async () => {
      return await this.request('/api/v1/jobs/trigger-outbox-poll', { method: 'POST' })
    },
  }

  public rewards = {
    getSummary: async (month = 9, year = 2026) => {
      return await this.request(`/api/v1/rewards/summary?month=${month}&year=${year}`, {
        method: 'GET',
      })
    },
    list: async (params?: {
      month?: number
      year?: number
      category?: string
      status?: string
      search?: string
      scope?: 'all' | 'own' | 'recognition'
    }) => {
      const q = new URLSearchParams()
      if (params?.month) q.set('month', String(params.month))
      if (params?.year) q.set('year', String(params.year))
      if (params?.category && params.category !== 'ALL') q.set('category', params.category)
      if (params?.status && params.status !== 'ALL') q.set('status', params.status)
      if (params?.search?.trim()) q.set('search', params.search.trim())
      if (params?.scope) q.set('scope', params.scope)
      const qs = q.toString()
      return await this.request(`/api/v1/rewards${qs ? `?${qs}` : ''}`, { method: 'GET' })
    },
    create: async (payload: {
      employeeId: string
      title: string
      category: string
      amount: number
      month?: number
      year?: number
      awardDate?: string
      achievementMetric?: string
      reason: string
      decisionNumber?: string
      autoApprove?: boolean
    }) => {
      return await this.request('/api/v1/rewards', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    },
    approve: async (id: string, decisionNumber?: string) => {
      return await this.request(`/api/v1/rewards/${encodeURIComponent(id)}/approve`, {
        method: 'POST',
        body: JSON.stringify({ decisionNumber }),
      })
    },
    reject: async (id: string, reason: string) => {
      return await this.request(`/api/v1/rewards/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      })
    },
    remove: async (id: string) => {
      return await this.request(`/api/v1/rewards/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
    },
  }

  public overtime = {
    list: async (params?: {
      month?: number
      year?: number
      dayType?: string
      status?: string
      search?: string
      scope?: 'all' | 'own'
    }) => {
      const q = new URLSearchParams()
      if (params?.month) q.set('month', String(params.month))
      if (params?.year) q.set('year', String(params.year))
      if (params?.dayType && params.dayType !== 'ALL') q.set('dayType', params.dayType)
      if (params?.status && params.status !== 'ALL') q.set('status', params.status)
      if (params?.search?.trim()) q.set('search', params.search.trim())
      if (params?.scope) q.set('scope', params.scope)
      const qs = q.toString()
      return await this.request(`/api/v1/overtime${qs ? `?${qs}` : ''}`, { method: 'GET' })
    },
    estimate: async (payload: {
      employeeId?: string
      hours: number
      dayType: 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY'
      customHourlyRate?: number
      month?: number
      year?: number
    }) => {
      return await this.request('/api/v1/overtime/estimate', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    },
    create: async (payload: {
      employeeId?: string
      workDate: string
      startTime: string
      endTime: string
      hours: number
      dayType: 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY'
      customHourlyRate?: number
      reason: string
    }) => {
      return await this.request('/api/v1/overtime', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    },
    approve: async (id: string) => {
      return await this.request(`/api/v1/overtime/${encodeURIComponent(id)}/approve`, {
        method: 'POST',
        body: JSON.stringify({}),
      })
    },
    reject: async (id: string, reason: string) => {
      return await this.request(`/api/v1/overtime/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      })
    },
    remove: async (id: string) => {
      return await this.request(`/api/v1/overtime/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
    },
  }

  // ===========================================================================
  // ATTENDANCE (PERSONAL IP + GEOLOCATION PUNCH, HR POLICY & EVIDENCE)
  // Legacy face-checkin / face-checkout / kiosk-* endpoints are retired (410).
  // ===========================================================================
  public attendance = {
    getMyAttendance: async (month: number, year: number) => {
      return await this.request(
        `/api/v1/attendance/me?month=${encodeURIComponent(String(month))}&year=${encodeURIComponent(String(year))}`,
        { method: 'GET', cache: 'no-store' }
      )
    },

    getUnitAttendance: async (params: { month: number; year: number; unitId?: string }) => {
      const q = new URLSearchParams({
        month: String(params.month),
        year: String(params.year),
      })
      if (params.unitId) q.set('unitId', params.unitId)
      return await this.request(`/api/v1/attendance/unit?${q.toString()}`, {
        method: 'GET',
        cache: 'no-store',
      })
    },

    getPunchStatus: async () => {
      return await this.request<AttendancePunchStatusDto>('/api/v1/attendance/punch-status', {
        method: 'GET',
        cache: 'no-store',
      })
    },

    /**
     * Strict personal attendance punch payload:
     * NEVER sends employeeId, occurredAt/timestamp, or clientIp.
     */
    punch: async (payload: AttendancePunchRequestInput) => {
      const strictBody: AttendancePunchRequestInput = {
        action: payload.action,
        idempotencyKey: payload.idempotencyKey,
        location: {
          latitude: payload.location.latitude,
          longitude: payload.location.longitude,
          accuracyMeters: payload.location.accuracyMeters,
          sampledAt: payload.location.sampledAt,
        },
        ...(payload.photoDataUrl ? { photoDataUrl: payload.photoDataUrl } : {}),
      }
      return await this.request<AttendancePunchResponseDto>('/api/v1/attendance/punch', {
        method: 'POST',
        body: JSON.stringify(strictBody),
        timeoutMs: 15000,
      })
    },

    createAdjustment: async (payload: {
      workDate: string
      adjustedCheckIn?: string | null
      adjustedCheckOut?: string | null
      reason: string
    }) => {
      return await this.request('/api/v1/attendance/adjustments', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    },

    importRecords: async (payload: {
      month: number
      year: number
      records: Array<{
        employeeCode: string
        workDate: string
        checkInTime?: string | null
        checkOutTime?: string | null
        deviceSource?: string | null
      }>
    }) => {
      return await this.request('/api/v1/attendance/import', {
        method: 'POST',
        body: JSON.stringify(payload),
        timeoutMs: 15000,
      })
    },

    lockPeriod: async (payload: {
      month: number
      year: number
      isLocked: boolean
      note?: string
    }) => {
      return await this.request('/api/v1/attendance/lock-period', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    },

    listSites: async () => {
      return await this.request<AttendanceSitesResponseDto>('/api/v1/attendance/sites', {
        method: 'GET',
        cache: 'no-store',
      })
    },

    getCurrentIp: async () => {
      return await this.request<AttendanceCurrentNetworkDto>('/api/v1/attendance/sites/current-ip', {
        method: 'GET',
        cache: 'no-store',
      })
    },

    createSite: async (payload: CreateAttendanceSiteInput) => {
      return await this.request<AttendanceSiteDto>('/api/v1/attendance/sites', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    },

    updateSitePolicy: async (siteId: string, payload: UpdateAttendanceSitePolicyInput) => {
      return await this.request<AttendanceSiteDto>(
        `/api/v1/attendance/sites/${encodeURIComponent(siteId)}/policy`,
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      )
    },

    getRecordEvidence: async (recordId: string) => {
      return await this.request<AttendanceRecordEvidenceDto>(
        `/api/v1/attendance/records/${encodeURIComponent(recordId)}/evidence`,
        {
          method: 'GET',
          cache: 'no-store',
        }
      )
    },

    /**
     * Fetches the protected face-photo image for an attendance event.
     * Uses the same cookie + Bearer auth as all other attendance endpoints.
     * Returns the raw Blob on success, or null on error/404/403.
     * @param photoUrl - relative path like `/api/v1/attendance/events/:eventId/photo`
     */
    getEventPhotoBlob: async (photoUrl: string): Promise<Blob | null> => {
      try {
        const res = await this.rawFetch(photoUrl, { method: 'GET' })
        return res.ok ? await res.blob() : null
      } catch (e) {
        console.error('[ApiClient] Failed to fetch event photo:', e)
        return null
      }
    },
  }
}

export const apiClient = new ApiClient()
export default apiClient
