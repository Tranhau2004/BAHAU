import { Button } from './ui'

export const RECORDS_PER_PAGE = 30

export function RecordPagination({
  label,
  page,
  totalPages,
  onChange,
}: {
  label: string
  page: number
  totalPages: number
  onChange: (page: number) => void
}) {
  if (totalPages <= 1) return null

  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-end gap-3 border-t border-line px-4 py-3 text-xs text-muted">
      <Button type="button" size="sm" variant="outline" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        Trang trước
      </Button>
      <span aria-live="polite">Trang {page}/{totalPages}</span>
      <Button type="button" size="sm" variant="outline" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>
        Trang sau
      </Button>
    </nav>
  )
}
