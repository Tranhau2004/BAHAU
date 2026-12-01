import apiClient from '../services/api-client'

/**
 * Validate and normalize external HTTP(S) URLs to prevent XSS (javascript:, data:, vbscript:)
 * and broken relative path navigation on user-provided strings (e.g. ISBN numbers).
 */
export function sanitizeExternalUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

/**
 * Validate relative redirect targets to prevent open-redirect vulnerabilities.
 * Only permits same-origin relative paths starting with a single '/'.
 */
export function sanitizeRedirectPath(raw?: string | null, fallback = '/dashboard'): string {
  if (!raw || typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return fallback
  }
  try {
    const url = new URL(trimmed, 'http://localhost')
    if (url.origin !== 'http://localhost') return fallback
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return fallback
  }
}

/**
 * Centralized auth-aware fetch wrapper that attaches Bearer session token,
 * forwards credentials cookies, and triggers global 401 session invalidation.
 */
export function authFetch(input: string, init?: RequestInit): Promise<Response> {
  return apiClient.rawFetch(input, init)
}

/**
 * Build request headers with active session Bearer token (checks both sessionStorage and localStorage).
 */
export function getAuthHeaders(extra?: boolean | Record<string, string>): Record<string, string> {
  const headers: Record<string, string> =
    typeof extra === 'object' && extra !== null ? { ...extra } : {}
  if (extra === true) {
    headers['Content-Type'] = 'application/json'
  }
  const token = apiClient.getSessionId()
  if (token && !headers['Authorization']) {
    headers['Authorization'] = `Bearer ${token}`
  }
  return headers
}
