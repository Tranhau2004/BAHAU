'use client'

import { AuthGuard } from '../../components/AuthGuard'
import { Contracts } from '../../components/Contracts'

export default function ContractsPage() {
  return (
    <AuthGuard
      allowedRoles={['LECTURER', 'DEAN', 'HR_SPECIALIST', 'RECTOR', 'SYSTEM_ADMIN']}
      moduleName="Quản lý Hợp đồng lao động"
    >
      <Contracts />
    </AuthGuard>
  )
}
