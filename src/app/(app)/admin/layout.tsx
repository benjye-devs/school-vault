import { requirePageAdmin } from '@/server/auth/guards';
import { AdminControlCentreNav } from '@/components/admin/admin-control-centre-nav';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requirePageAdmin();
  return (
    <div className="space-y-6">
      <AdminControlCentreNav />
      {children}
    </div>
  );
}
