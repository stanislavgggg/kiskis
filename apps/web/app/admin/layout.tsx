import type { ReactNode } from 'react';
import { AdminShell } from '@/components/layout/admin-shell';
import { AdminGate } from '@/components/admin/admin-gate';

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <AdminShell>
      <AdminGate>{children}</AdminGate>
    </AdminShell>
  );
}
