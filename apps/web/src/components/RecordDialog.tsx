'use client'

import { type ReactNode, useLayoutEffect, useRef } from 'react'

export function RecordDialog({
  children,
  labelledBy,
  onClose,
  className,
}: {
  children: ReactNode
  labelledBy: string
  onClose: () => void
  className: string
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={labelledBy}
      className={className}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {children}
    </dialog>
  )
}
