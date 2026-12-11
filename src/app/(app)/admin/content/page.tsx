import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageAdmin } from '@/server/auth/guards';
import { getAdminStorageBreakdown } from '@/server/services/admin';
import { listMaterials } from '@/server/services/materials';
import { listRequests } from '@/server/services/requests';
import { EmptyState, PageHeader, Pagination, StatTile, StatusBadge } from '@/components/ui';
import { ModerationActions } from '@/components/admin/moderation-actions';
import { formatBytes, formatDateTime, semesterLabel, titleCase } from '@/lib/format';

export const metadata: Metadata = { title: 'Content & Storage' };

export default async function AdminContentPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requirePageAdmin();
  const sp = await searchParams;
  const tab = sp.tab === 'uploads' || sp.tab === 'requests' || sp.tab === 'storage' ? sp.tab : 'materials';
  const scanRequested = sp.scan === '1';
  const page = Math.max(Number.parseInt(sp.page ?? '1', 10) || 1, 1);
  const [storage, materials, pending, requests] = await Promise.all([
    getAdminStorageBreakdown(actor, { scanBucket: tab === 'storage' && scanRequested }),
    tab === 'materials' ? listMaterials(actor, { q: sp.q, status: (sp.status as any) || undefined, page, pageSize: 20 }) : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 20, pageCount: 1 }),
    tab === 'uploads' ? listMaterials(actor, { status: 'pending', pageSize: 50, page: 1 }) : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 50, pageCount: 1 }),
    tab === 'requests' ? listRequests(actor, { status: (sp.requestStatus as any) || undefined, page, pageSize: 20 }) : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 20, pageCount: 1 }),
  ]);

  const tabs = [
    { key: 'materials', label: 'Materials' },
    { key: 'uploads', label: 'Pending uploads' },
    { key: 'requests', label: 'Requests' },
    { key: 'storage', label: 'Storage' },
  ] as const;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Administration" title="Content & Storage" description="Review materials and requests, monitor storage usage, and use existing moderated deletion flows. No storage objects are deleted without DB reference checks." />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="DB-tracked files" value={storage.dbTotals.fileCount} />
        <StatTile label="DB-tracked size" value={formatBytes(storage.dbTotals.bytes)} />
        <StatTile label="Storage objects" value={storage.bucketObjects.scanned ? storage.bucketObjects.count : 'Not scanned'} hint={storage.bucketObjects.scanned ? 'Scanned from bucket' : 'Run scan on Storage tab'} />
        <StatTile label="Orphan objects" value={storage.bucketObjects.scanned ? storage.bucketObjects.orphanCount : 'Not scanned'} hint="No auto-delete" />
      </section>

      <div className="cv-card p-2">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Content sections">
          {tabs.map((t) => (
            <Link key={t.key} href={`/admin/content?tab=${t.key}`} role="tab" aria-selected={tab === t.key} className={`rounded-xl px-3 py-2 text-sm font-medium transition ${tab === t.key ? 'bg-accent-soft text-accent-hover' : 'text-muted hover:bg-surface-2/70 hover:text-navy'}`}>{t.label}</Link>
          ))}
        </div>
      </div>

      {tab === 'materials' ? (
        <section className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Link href="/admin/content?tab=materials" className="cv-btn cv-btn-ghost">All</Link>
            <Link href="/admin/content?tab=materials&status=pending" className="cv-btn cv-btn-ghost">Pending</Link>
            <Link href="/admin/content?tab=materials&status=approved" className="cv-btn cv-btn-ghost">Approved</Link>
            <Link href="/admin/content?tab=materials&status=rejected" className="cv-btn cv-btn-ghost">Rejected</Link>
          </div>
          {materials.items.length === 0 ? <EmptyState title="No materials found" description="Try a different filter." /> : (
            <div className="grid gap-4">
              {materials.items.map((material) => (
                <article key={material.id} className="cv-card p-5 sm:p-6">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-2"><Link href={`/materials/${material.id}`} className="text-base font-semibold text-navy hover:text-accent">{material.title}</Link><StatusBadge status={material.status} /></div>
                      <p className="text-sm text-muted">{material.courseName}{material.courseCode ? ` (${material.courseCode})` : ''} ? {semesterLabel(material.semester)} ? {material.academicYear}</p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint"><span>{material.uploaderName ?? 'Unknown uploader'}</span><span>{formatDateTime(material.createdAt)}</span><span>{formatBytes(material.fileSize)}</span><span className="font-mono">{material.fileType}</span></div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <Link href={`/materials/${material.id}/edit`} className="cv-btn cv-btn-secondary">Edit</Link>
                      <ModerationActions materialId={material.id} canApprove={material.status !== 'approved'} canDelete />
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
          <p className="text-xs text-faint">Moderation/delete actions use existing server-side authorization and audited endpoints.</p>
          <Pagination page={materials.page} pageCount={materials.pageCount} buildHref={(p) => { const params = new URLSearchParams(); params.set('tab','materials'); if (sp.q) params.set('q', sp.q); if (sp.status) params.set('status', sp.status); params.set('page', String(p)); return `/admin/content?${params.toString()}`; }} />
          <p className="text-xs text-faint">Showing page {materials.page} of {materials.pageCount} ({materials.total} total).</p>
        </section>
      ) : null}

      {tab === 'uploads' ? (
        <section className="space-y-4">
          {pending.items.length === 0 ? <EmptyState title="No pending uploads" description="All submissions have been reviewed." /> : (
            <div className="grid gap-4">
              {pending.items.map((material) => (
                <article key={material.id} className="cv-card p-5 sm:p-6">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 space-y-2">
                      <Link href={`/materials/${material.id}`} className="text-base font-semibold text-navy hover:text-accent">{material.title}</Link>
                      <p className="text-sm text-muted">{material.courseName} ? {material.uploaderName ?? 'Unknown'} ? {formatDateTime(material.createdAt)} ? {formatBytes(material.fileSize)}</p>
                      {material.description ? <p className="text-sm text-muted">{material.description}</p> : null}
                    </div>
                    <div className="shrink-0 rounded-2xl border border-line bg-surface-2/20 p-4 lg:w-72">
                      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.08em] text-faint">Moderation</p>
                      <ModerationActions materialId={material.id} canApprove canDelete={false} />
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {tab === 'requests' ? (
        <section className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Link href="/admin/content?tab=requests" className="cv-btn cv-btn-ghost">All</Link>
            {['open','in_progress','fulfilled','rejected'].map((s) => <Link key={s} href={`/admin/content?tab=requests&requestStatus=${s}`} className="cv-btn cv-btn-ghost">{titleCase(s.replace('_',' '))}</Link>)}
          </div>
          {requests.items.length === 0 ? <EmptyState title="No requests found" description="Student material requests and reports appear here." /> : (
            <div className="grid gap-4">
              {requests.items.map((request) => (
                <article key={request.id} className="cv-card p-5 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2"><p className="font-medium text-navy">{request.title}</p><StatusBadge status={request.status} /></div>
                      <p className="text-sm text-muted">{titleCase(request.kind)} ? {request.courseName ?? 'General'} ? {request.requesterName ?? 'Unknown'}</p>
                      <p className="text-xs text-faint">{formatDateTime(request.createdAt)}</p>
                      {request.notes ? <p className="text-sm text-muted">{request.notes}</p> : null}
                    </div>
                    <Link href="/admin/requests" className="cv-btn cv-btn-secondary">Open legacy manager</Link>
                  </div>
                </article>
              ))}
            </div>
          )}
          <Pagination page={requests.page} pageCount={requests.pageCount} buildHref={(p) => { const params = new URLSearchParams(); params.set('tab','requests'); if (sp.requestStatus) params.set('requestStatus', sp.requestStatus); params.set('page', String(p)); return `/admin/content?${params.toString()}`; }} />
          <p className="text-xs text-faint">Showing page {requests.page} of {requests.pageCount} ({requests.total} total).</p>
        </section>
      ) : null}

      {tab === 'storage' ? (
        <section className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <article className="cv-card p-5 sm:p-6">
              <h2 className="text-base font-semibold text-navy">Database-tracked storage</h2>
              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex justify-between gap-3"><dt className="text-muted">Materials</dt><dd className="font-medium text-navy">{storage.dbTotals.materialCount} ? {formatBytes(storage.dbTotals.materialBytes)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted">Published timetables</dt><dd className="font-medium text-navy">{storage.dbTotals.timetableCount} ? {formatBytes(storage.dbTotals.timetableBytes)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted">Assignment attachments</dt><dd className="font-medium text-navy">{storage.dbTotals.assignmentCount} ? {formatBytes(storage.dbTotals.assignmentBytes)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted">Personal timetable uploads</dt><dd className="font-medium text-navy">{storage.dbTotals.personalTimetableCount} ? {formatBytes(storage.dbTotals.personalTimetableBytes)}</dd></div>
                <div className="flex justify-between gap-3 border-t border-line pt-2"><dt className="text-muted">Tracked total</dt><dd className="font-semibold text-navy">{storage.dbTotals.fileCount} ? {formatBytes(storage.dbTotals.bytes)}</dd></div>
              </dl>
            </article>
            <article className="cv-card p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-navy">Storage bucket scan</h2>
                  <p className="mt-1 text-xs text-faint">On-demand diagnostic. No files are deleted.</p>
                </div>
                <Link href="/admin/content?tab=storage&scan=1" className="cv-btn cv-btn-secondary">{storage.bucketObjects.scanned ? 'Rescan bucket' : 'Run bucket scan'}</Link>
              </div>
              {storage.bucketObjects.scanned ? (
                <dl className="mt-4 space-y-2 text-sm">
                  <div className="flex justify-between gap-3"><dt className="text-muted">Objects scanned</dt><dd className="font-medium text-navy">{storage.bucketObjects.count}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-muted">Scanned bytes</dt><dd className="font-medium text-navy">{formatBytes(storage.bucketObjects.bytes)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-muted">Orphan objects (not DB-referenced)</dt><dd className="font-medium text-navy">{storage.bucketObjects.orphanCount}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-muted">Missing DB-referenced objects</dt><dd className="font-medium text-navy">{storage.bucketObjects.missingCount}</dd></div>
                </dl>
              ) : storage.bucketObjects.error ? (
                <p className="mt-3 text-sm text-danger">{storage.bucketObjects.error}</p>
              ) : (
                <p className="mt-3 text-sm text-muted">No bucket scan has been run for this page view. DB-tracked totals above are loaded from database records only.</p>
              )}
              <p className="mt-4 text-xs text-faint">Cross-check compares storage object metadata to DB references (materials, published timetables, assignment attachments, personal timetable uploads). Cleanup should be a separate reviewed action.</p>
            </article>
          </div>
        </section>
      ) : null}
    </div>
  );
}
