'use client'

import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { CheckCircle2, Copy, X } from 'lucide-react'
import { CreateEmployeeSchema, EmployeeBasicDtoSchema, type CreateEmployeeInput, type EmployeeBasicDto } from '@bahau/contracts'
import { fetchRecordPages } from '../lib/fetch-record-pages'
import { authFetch } from '../lib/security'
import { RecordDialog } from './RecordDialog'
import { Button } from './ui'

type EmployeeField = keyof CreateEmployeeInput
type FieldErrors = Partial<Record<EmployeeField, string>>
type CatalogItem = { id: string; name: string }
type Unit = CatalogItem & { code: string }
type Position = CatalogItem & { positionType: 'ACADEMIC' | 'ADMINISTRATIVE' | 'MANAGEMENT' }
type CreateResult = { employee: EmployeeBasicDto; temporaryPassword: string | null }

const inputClassName = 'mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 aria-[invalid=true]:border-rose-500'

function Field({ name, label, required, error, hint, children }: {
  name: EmployeeField
  label: string
  required?: boolean
  error?: string
  hint?: string
  children: (control: {
    id: string
    name: EmployeeField
    required?: boolean
    className: string
    'aria-invalid'?: true
    'aria-describedby'?: string
  }) => ReactNode
}) {
  const id = `create-employee-${name}`
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}{required && <span aria-hidden="true"> *</span>}
      </label>
      {children({
        id,
        name,
        required,
        className: inputClassName,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': error ? `${id}-error` : hint ? `${id}-hint` : undefined,
      })}
      {error ? <p id={`${id}-error`} className="mt-1 text-xs text-rose-700">{error}</p> :
        hint && <p id={`${id}-hint`} className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  )
}

function todayInVietnam() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

function getFieldErrors(details: Array<{ field?: string; message: string }>): FieldErrors {
  const errors: FieldErrors = {}
  for (const item of details) {
    if (item.field && !errors[item.field as EmployeeField]) errors[item.field as EmployeeField] = item.message
  }
  return errors
}

export function CreateEmployeeDialog({ onClose, onCreated }: {
  onClose: () => void
  onCreated: (employee: EmployeeBasicDto) => void
}) {
  const [catalogs, setCatalogs] = useState<{ units: Unit[]; positions: Position[] } | null>(null)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [catalogRetry, setCatalogRetry] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [result, setResult] = useState<CreateResult | null>(null)
  const [copyMessage, setCopyMessage] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setCatalogError(null)
    Promise.all([
      fetchRecordPages<Unit>('/api/v1/units', controller.signal),
      fetchRecordPages<Position>('/api/v1/employees/positions', controller.signal),
    ])
      .then(([units, positions]) => {
        if (controller.signal.aborted) return
        const initialPositions = positions.filter((position) => position.positionType === 'ACADEMIC' || position.positionType === 'ADMINISTRATIVE')
        if (!units.length || !initialPositions.length) {
          setCatalogError('Cần có ít nhất một đơn vị và một chức vụ chuyên môn hoặc hành chính đang hoạt động để thêm nhân viên.')
          return
        }
        setCatalogs({ units, positions: initialPositions })
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        setCatalogError(err instanceof Error ? err.message : 'Không thể tải đơn vị và chức vụ.')
      })
    return () => controller.abort()
  }, [catalogRetry])

  const close = () => { if (!submitting) onClose() }
  const today = todayInVietnam()

  const showErrors = (form: HTMLFormElement, message: string, fields: FieldErrors = {}) => {
    setError(message)
    setFieldErrors(fields)
    const first = Object.keys(fields)[0]
    const control = first ? form.elements.namedItem(first) : null
    requestAnimationFrame(() => {
      if (control instanceof HTMLElement) {
        const details = control.closest('details')
        if (details) details.open = true
        control.focus()
      } else {
        form.querySelector<HTMLElement>('[data-create-employee-error]')?.focus()
      }
    })
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!catalogs || submitting) return

    const form = event.currentTarget
    const fields = new FormData(form)
    const read = (key: EmployeeField) => String(fields.get(key) ?? '').trim()
    const parsed = CreateEmployeeSchema.safeParse({
      employeeCode: read('employeeCode') || undefined,
      fullName: read('fullName'),
      gender: read('gender'),
      dateOfBirth: read('dateOfBirth'),
      idCardNumber: read('idCardNumber'),
      idCardIssueDate: read('idCardIssueDate'),
      idCardIssuePlace: read('idCardIssuePlace'),
      taxCode: read('taxCode') || null,
      personalEmail: read('personalEmail') || null,
      workEmail: read('workEmail'),
      phoneNumber: read('phoneNumber') || null,
      currentAddress: read('currentAddress') || null,
      academicTitle: read('academicTitle'),
      academicDegree: read('academicDegree'),
      employmentStatus: read('employmentStatus'),
      hireDate: read('hireDate'),
      initialUnitId: read('initialUnitId'),
      initialPositionId: read('initialPositionId'),
      createUserAccount: fields.has('createUserAccount'),
    })

    if (!parsed.success) {
      const errors = getFieldErrors(parsed.error.issues.map((issue) => ({ field: String(issue.path[0] ?? ''), message: issue.message })))
      showErrors(form, 'Kiểm tra lại các trường được đánh dấu.', errors)
      return
    }

    setError(null)
    setFieldErrors({})
    setSubmitting(true)
    try {
      const response = await authFetch('/api/v1/employees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        const details = Array.isArray(body?.error?.details) ? body.error.details : []
        showErrors(form, body?.error?.message || 'Không thể thêm nhân viên. Vui lòng thử lại.', getFieldErrors(details))
        return
      }

      const employee = EmployeeBasicDtoSchema.safeParse(body?.success === true ? body.data : null)
      if (!employee.success) {
        showErrors(form, 'Hệ thống chưa trả đủ thông tin hồ sơ. Kiểm tra danh bạ theo email làm việc trước khi gửi lại.')
        return
      }

      const temporaryPassword = typeof body.data.temporaryPassword === 'string' ? body.data.temporaryPassword : null
      onCreated(employee.data)
      if (parsed.data.createUserAccount) setResult({ employee: employee.data, temporaryPassword })
      else onClose()
    } catch {
      showErrors(form, 'Không thể xác nhận kết quả tạo hồ sơ. Kiểm tra danh bạ theo email làm việc trước khi gửi lại.')
    } finally {
      setSubmitting(false)
    }
  }

  const copyPassword = async () => {
    if (!result?.temporaryPassword) return
    try {
      await navigator.clipboard.writeText(result.temporaryPassword)
      setCopyMessage('Đã sao chép mật khẩu.')
    } catch {
      setCopyMessage('Hãy chọn và sao chép mật khẩu trong ô phía trên.')
    }
  }

  return (
    <RecordDialog labelledBy="create-employee-title" onClose={close} className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto overscroll-contain rounded-2xl bg-white p-0 text-ink shadow-2xl backdrop:bg-ink/40">
      <div>
        <header className="flex items-center justify-between gap-4 border-b border-line px-5 py-4 sm:px-6">
          <h2 id="create-employee-title" className="text-lg font-bold">{result ? 'Đã thêm nhân viên' : 'Thêm nhân viên'}</h2>
          <Button type="button" size="icon" variant="ghost" aria-label="Đóng hộp thoại thêm nhân viên" onClick={close} disabled={submitting}>
            <X size={18} aria-hidden="true" />
          </Button>
        </header>

        {result ? (
          <div className="space-y-4 p-5 sm:p-6">
            <p role="status" className="flex items-center gap-2 text-sm text-emerald-800">
              <CheckCircle2 size={18} aria-hidden="true" />
              Đã tạo hồ sơ {result.employee.fullName} ({result.employee.employeeCode}).
            </p>
            {result.temporaryPassword ? (
              <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm" aria-labelledby="initial-employee-account">
                <h3 id="initial-employee-account" className="font-semibold">Tài khoản đăng nhập đã được cấp</h3>
                <p>Email đăng nhập: <strong className="break-all">{result.employee.workEmail}</strong></p>
                <p className="text-amber-900">Mật khẩu chỉ hiển thị tại lần tạo này. Hãy lưu lại, chuyển riêng qua kênh an toàn và hướng dẫn nhân viên đổi mật khẩu sau lần đăng nhập đầu.</p>
                <div>
                  <label htmlFor="initial-employee-password" className="block font-medium">Mật khẩu cấp lần đầu</label>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <input id="initial-employee-password" className="min-w-0 flex-1 rounded-lg border border-line bg-white px-3 py-2 font-mono" readOnly value={result.temporaryPassword} autoComplete="off" spellCheck={false} onFocus={(event) => event.currentTarget.select()} />
                    <Button type="button" size="sm" variant="outline" onClick={copyPassword}><Copy size={14} aria-hidden="true" /> Sao chép</Button>
                  </div>
                  <p role="status" className="mt-1 text-xs text-muted">{copyMessage}</p>
                </div>
              </section>
            ) : (
              <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                Máy chủ chưa trả mật khẩu cấp lần đầu. Hãy liên hệ Quản trị hệ thống để xử lý tài khoản đăng nhập cho hồ sơ vừa tạo.
              </p>
            )}
            <div className="flex justify-end"><Button type="button" onClick={close}>Xong</Button></div>
          </div>
        ) : (
          <form
            onSubmit={submit}
            onInvalidCapture={(event) => {
              const details = (event.target as HTMLElement).closest('details')
              if (details) details.open = true
            }}
            className="space-y-5 p-5 sm:p-6"
            autoComplete="off"
          >
            {error && <p role="alert" tabIndex={-1} data-create-employee-error className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}

            <fieldset className="space-y-3" disabled={submitting}>
              <legend className="mb-2 text-base font-semibold">Thông tin nhân thân</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field name="fullName" label="Họ và tên" required error={fieldErrors.fullName}>{(props) => <input {...props} minLength={2} maxLength={255} autoComplete="section-employee name" />}</Field>
                <Field name="gender" label="Giới tính" required error={fieldErrors.gender}>{(props) => (
                  <select {...props} defaultValue=""><option value="" disabled>Chọn giới tính</option><option value="MALE">Nam</option><option value="FEMALE">Nữ</option><option value="OTHER">Khác</option></select>
                )}</Field>
                <Field name="dateOfBirth" label="Ngày sinh" required error={fieldErrors.dateOfBirth}>{(props) => <input {...props} type="date" max={today} />}</Field>
                <Field name="idCardNumber" label="Số CCCD / CMND" required hint="Nhập 9 hoặc 12 chữ số." error={fieldErrors.idCardNumber}>
                  {(props) => <input {...props} inputMode="numeric" pattern="[0-9]{9}|[0-9]{12}" maxLength={12} spellCheck={false} />}
                </Field>
                <Field name="idCardIssueDate" label="Ngày cấp CCCD" required error={fieldErrors.idCardIssueDate}>{(props) => <input {...props} type="date" max={today} />}</Field>
                <Field name="idCardIssuePlace" label="Nơi cấp CCCD" required error={fieldErrors.idCardIssuePlace}>{(props) => <input {...props} maxLength={255} />}</Field>
                <Field name="workEmail" label="Email làm việc" required error={fieldErrors.workEmail}>{(props) => <input {...props} type="email" autoComplete="section-employee work email" spellCheck={false} />}</Field>
                <Field name="phoneNumber" label="Số điện thoại" hint="Nhập 9–14 chữ số, có thể bắt đầu bằng dấu +." error={fieldErrors.phoneNumber}>
                  {(props) => <input {...props} type="tel" pattern={'\\+?[0-9]{9,14}'} maxLength={15} />}
                </Field>
              </div>
            </fieldset>

            <fieldset className="space-y-3 border-t border-line pt-3" disabled={submitting}>
              <legend className="pr-2 text-base font-semibold">Phân công ban đầu</legend>
              {catalogError ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                  <p role="alert">{catalogError}</p>
                  <Button type="button" variant="outline" size="sm" onClick={() => setCatalogRetry((attempt) => attempt + 1)}>Tải lại danh mục</Button>
                </div>
              ) : !catalogs && <p role="status" className="text-sm text-muted">Đang tải đơn vị và chức vụ…</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field name="initialUnitId" label="Đơn vị" required error={fieldErrors.initialUnitId}>{(props) => (
                  <select {...props} defaultValue="" disabled={!catalogs}><option value="" disabled>Chọn đơn vị</option>{catalogs?.units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name} ({unit.code})</option>)}</select>
                )}</Field>
                <Field name="initialPositionId" label="Chức vụ / chức danh" required hint="Ghi nhận quyết định bổ nhiệm chức vụ quản lý trong hồ sơ sau khi tạo." error={fieldErrors.initialPositionId}>{(props) => (
                  <select {...props} defaultValue="" disabled={!catalogs}><option value="" disabled>Chọn chức vụ</option>{catalogs?.positions.map((position) => <option key={position.id} value={position.id}>{position.name}</option>)}</select>
                )}</Field>
                <Field name="hireDate" label="Ngày tiếp nhận" required error={fieldErrors.hireDate}>{(props) => <input {...props} type="date" defaultValue={today} />}</Field>
                <Field name="employeeCode" label="Mã nhân viên" hint="Để trống để hệ thống tự sinh mã theo năm tiếp nhận." error={fieldErrors.employeeCode}>{(props) => <input {...props} minLength={3} maxLength={50} spellCheck={false} />}</Field>
                <Field name="academicDegree" label="Học vị" error={fieldErrors.academicDegree}>{(props) => (
                  <select {...props} defaultValue="BACHELOR"><option value="BACHELOR">Cử nhân / Kỹ sư / Kiến trúc sư</option><option value="MASTER">Thạc sĩ</option><option value="DOCTOR">Tiến sĩ</option></select>
                )}</Field>
                <Field name="academicTitle" label="Học hàm" error={fieldErrors.academicTitle}>{(props) => (
                  <select {...props} defaultValue="NONE"><option value="NONE">Không có</option><option value="ASSOCIATE_PROFESSOR">Phó Giáo sư</option><option value="PROFESSOR">Giáo sư</option></select>
                )}</Field>
                <Field name="employmentStatus" label="Trạng thái công tác" error={fieldErrors.employmentStatus}>{(props) => (
                  <select {...props} defaultValue="ACTIVE"><option value="ACTIVE">Đang công tác</option><option value="PROBATION">Đang thử việc</option><option value="ON_LEAVE">Đang nghỉ phép</option><option value="RESIGNED">Đã nghỉ việc</option><option value="RETIRED">Đã nghỉ hưu</option></select>
                )}</Field>
              </div>
            </fieldset>

            <details className="rounded-xl border border-line px-3 py-2.5">
              <summary className="cursor-pointer text-sm font-semibold">Thông tin bổ sung</summary>
              <fieldset className="mt-3 grid gap-3 sm:grid-cols-2" disabled={submitting}>
                <Field name="personalEmail" label="Email cá nhân" error={fieldErrors.personalEmail}>{(props) => <input {...props} type="email" spellCheck={false} />}</Field>
                <Field name="taxCode" label="Mã số thuế" error={fieldErrors.taxCode}>{(props) => <input {...props} maxLength={20} spellCheck={false} />}</Field>
                <div className="sm:col-span-2">
                  <Field name="currentAddress" label="Địa chỉ liên hệ" error={fieldErrors.currentAddress}>{(props) => <textarea {...props} rows={2} maxLength={500} />}</Field>
                </div>
              </fieldset>
            </details>

            <div className="rounded-xl border border-line bg-slate-50 p-3">
              <label className="flex cursor-pointer items-start gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  name="createUserAccount"
                  defaultChecked
                  aria-invalid={fieldErrors.createUserAccount ? true : undefined}
                  aria-describedby={fieldErrors.createUserAccount ? 'create-employee-account-error' : 'create-employee-account-hint'}
                  disabled={submitting}
                  className="mt-0.5 size-4 accent-brand-600"
                />
                Cấp tài khoản đăng nhập
              </label>
              {fieldErrors.createUserAccount ? (
                <p id="create-employee-account-error" className="mt-1 pl-6 text-xs text-rose-700">{fieldErrors.createUserAccount}</p>
              ) : (
                <p id="create-employee-account-hint" className="mt-1 pl-6 text-xs text-muted">
                  Tài khoản dùng email làm việc và có vai trò Nhân viên. Hãy bàn giao mật khẩu cấp lần đầu qua kênh an toàn.
                  {' '}Bỏ chọn để chỉ lưu hồ sơ. Hệ thống hiện chỉ hỗ trợ cấp tài khoản cho nhân viên tại bước tạo hồ sơ.
                </p>
              )}
            </div>

            <footer className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
              <Button type="button" variant="outline" onClick={close} disabled={submitting}>Hủy</Button>
              <Button type="submit" loading={submitting} disabled={!catalogs}>Thêm nhân viên</Button>
            </footer>
          </form>
        )}
      </div>
    </RecordDialog>
  )
}
