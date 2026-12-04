import { authFetch } from './security'

export async function fetchRecordPages<T extends { id: string }>(path: string, signal?: AbortSignal): Promise<T[]> {
  const records = new Map<string, T>()
  const separator = path.includes('?') ? '&' : '?'
  let page = 1

  while (true) {
    const res = await authFetch(`${path}${separator}page=${page}&pageSize=100`, { signal })
    const json = await res.json().catch(() => null)
    if (!res.ok || json?.success !== true || !Array.isArray(json?.data)) {
      throw new Error(json?.error?.message || `Không thể tải danh sách (HTTP ${res.status}).`)
    }

    for (const item of json.data as T[]) records.set(item.id, item)
    if (page >= (json.pagination?.totalPages ?? json.meta?.pagination?.totalPages ?? 1)) {
      return Array.from(records.values())
    }

    page += 1
  }
}
