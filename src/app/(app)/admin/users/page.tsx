import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageAdmin } from '@/server/auth/guards';
import { listApprovedStudents, listProfiles, listRegistrations, listUnenrolledStudents, listCourseRepresentatives } from '@/server/services/admin';
import { listCourses } from '@/server/services/catalog';
import { listResetRequests } from '@/server/services/auth';
import { EmptyState, PageHeader, Pagination, StatusBadge } from '@/components/ui';
import { QueueFilters } from '@/components/queue-filters';
import { RegistrationActions } from '@/components/admin/registration-actions';
import { AddApprovedStudentForm, ImportApprovedStudentsForm } from '@/components/admin/students-actions';
import { UnenrolledStudentsQueue } from '@/components/admin/unenrolled-students-queue';
import { BulkEnrollAllStudentsButton } from '@/components/admin/bulk-enroll-all-students';
import { ChangeIndexNumberButton, DeleteApprovedStudentButton, DeleteProfileButton } from '@/components/admin/profile-actions';
import { AssignRepresentativeForm, RevokeAssignmentButton } from '@/components/admin/representatives-actions';
import { ResetRequestActions } from '@/components/admin/password-resets-actions';
import { formatDate, formatDateTime, roleLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'User Management' };

type Tab = 'accounts' | 'registrations' | 'representatives' | 'password-resets' | 'approved';

function tabHref(tab: Tab, extra?: Record<string, string | undefined>) {
  const q = new URLSearchParams();
  q.set('tab', tab);
  for (const [k, v] of Object.entries(extra ?? {})) if (v) q.set(k, v);
  return `/admin/users?${q.toString()}`;
}

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requirePageAdmin();
  const sp = await searchParams;
  const tab = (['accounts', 'registrations', 'representatives', 'password-resets', 'approved'] as Tab[]).includes(sp.tab as Tab) ? (sp.tab as Tab) : 'accounts';
  const q = sp.q?.trim() || undefined;
  const page = Number.parseInt(sp.page ?? '1', 10) || 1;

  const repSearch = sp.repQ?.trim() || '';
  const [profiles, registrations, representatives, resets, approved, courses, unenrolled, repCandidates] = await Promise.all([
    tab === 'accounts' ? listProfiles(actor, { q, role: (sp.role as any) || undefined, status: (sp.status as any) || undefined, registrationStatus: (sp.registrationStatus as any) || undefined, page, pageSize: 25 }) : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 25, pageCount: 1 }),
    tab === 'registrations' ? listRegistrations(actor, { status: (sp.regStatus as any) || 'pending', q, page, pageSize: 30 }) : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 30, pageCount: 1 }),
    tab === 'representatives' ? listCourseRepresentatives(actor) : Promise.resolve([]),
    tab === 'password-resets' ? listResetRequests(actor) : Promise.resolve([]),
    (tab === 'approved' || tab === 'registrations' || tab === 'representatives') ? listApprovedStudents(actor) : Promise.resolve([]),
    (tab === 'registrations' || tab === 'representatives' || tab === 'approved') ? listCourses(actor, { includeArchived: false }) : Promise.resolve([]),
    tab === 'approved' ? listUnenrolledStudents(actor) : Promise.resolve([]),
    tab === 'representatives' && repSearch.length >= 2 ? listProfiles(actor, { q: repSearch, pageSize: 25 }) : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 25, pageCount: 1 }),
  ]);

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: 'accounts', label: 'Accounts' },
    { key: 'registrations', label: 'Registrations' },
    { key: 'representatives', label: 'Representatives' },
    { key: 'password-resets', label: 'Password resets' },
    { key: 'approved', label: 'Approved index numbers' },
  ];

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Administration" title="User Management" description="Manage accounts, registrations, representative assignments, and account recovery using real system records." />

      <div className="cv-card p-2">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="User management sections">
          {tabs.map((t) => (
            <Link key={t.key} href={tabHref(t.key)} role="tab" aria-selected={tab === t.key} className={`rounded-xl px-3 py-2 text-sm font-medium transition ${tab === t.key ? 'bg-accent-soft text-accent-hover' : 'text-muted hover:bg-surface-2/70 hover:text-navy'}`}>
              {t.label}
            </Link>
          ))}
        </div>
      </div>

      {tab === 'accounts' ? (
        <section className="space-y-4">
          <QueueFilters basePath="/admin/users" query={q} queryPlaceholder="Name, index number, or email" status={sp.status} statuses={[{ value: '', label: 'Any status' }, { value: 'active', label: 'Active' }, { value: 'suspended', label: 'Suspended' }, { value: 'disabled', label: 'Disabled' }]} />
          <div className="flex flex-wrap gap-2 text-xs">
            {[{ label: 'All roles', href: tabHref('accounts', { q, status: sp.status }) }, { label: 'Students', href: tabHref('accounts', { q, role: 'student', status: sp.status }) }, { label: 'Representatives', href: tabHref('accounts', { q, role: 'course_rep', status: sp.status }) }, { label: 'Admins', href: tabHref('accounts', { q, role: 'admin', status: sp.status }) }].map((l) => <Link key={l.label} href={l.href} className="cv-btn cv-btn-ghost px-3 py-1.5">{l.label}</Link>)}
          </div>
          {profiles.items.length === 0 ? <EmptyState title="No accounts found" description="Try a different search or filter." /> : (
            <div className="grid gap-4">
              {profiles.items.map((profile) => (
                <article key={profile.id} className="cv-card p-5 sm:p-6">
                  <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                    <div className="min-w-0 space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-base font-semibold text-navy">{profile.displayName ?? 'Unnamed account'}</p>
                        <StatusBadge status={profile.accountStatus} />
                        <StatusBadge status={profile.registrationStatus} />
                        <span className="rounded-full bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-muted">{roleLabel(profile.role)}</span>
                      </div>
                      <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
                        <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Index number</p><p className="mt-1 font-mono text-xs text-navy">{profile.indexNumber}</p></div>
                        <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Email</p><p className="mt-1 break-all text-muted">{profile.email ?? '?'}</p></div>
                        <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Last active</p><p className="mt-1 text-muted">{profile.lastActiveAt ? formatDateTime(profile.lastActiveAt) : 'No session activity recorded'}</p></div>
                        <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Created</p><p className="mt-1 text-muted">{formatDate(profile.createdAt)}</p></div>
                      </div>
                      {profile.assignedCourses?.length ? <p className="text-xs text-faint">Assigned courses: {profile.assignedCourses.map((c) => c.courseCode ?? c.courseName).join(', ')}</p> : null}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <ChangeIndexNumberButton profileId={profile.id} indexNumber={profile.indexNumber} isSelf={profile.id === actor.id} />
                      {profile.id === actor.id ? <span className="rounded-full bg-surface-2 px-3 py-1.5 text-xs font-medium text-muted">This is you</span> : <DeleteProfileButton profileId={profile.id} label={profile.displayName ?? profile.indexNumber} />}
                    </div>
                  </div>
                  <p className="mt-3 text-xs text-faint">Sensitive actions are server-authorized and audited. Passwords/hashes are never shown.</p>
                </article>
              ))}
            </div>
          )}
          <Pagination page={profiles.page} pageCount={profiles.pageCount} buildHref={(p) => { const params = new URLSearchParams(); params.set('tab', 'accounts'); if (q) params.set('q', q); if (sp.role) params.set('role', sp.role); if (sp.status) params.set('status', sp.status); params.set('page', String(p)); return `/admin/users?${params.toString()}`; }} />
        </section>
      ) : null}

      {tab === 'registrations' ? (
        <section className="space-y-4">
          <p className="text-sm text-muted">Review account registrations. Approvals/rejections are audited.</p>
          {registrations.items.length === 0 ? <EmptyState title="No registrations found" description="New self-registrations appear here for review." /> : (
            <div className="grid gap-4">
              {registrations.items.map((registration) => (
                <article key={registration.id} className="cv-card overflow-hidden p-5 sm:p-6">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 space-y-3">
                      <div className="flex flex-wrap items-center gap-2"><h2 className="text-base font-semibold text-navy">{registration.displayName ?? 'Unnamed applicant'}</h2><StatusBadge status={registration.registrationStatus} /></div>
                      <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
                        <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Index number</p><p className="mt-1 font-mono text-xs text-navy">{registration.indexNumber}</p></div>
                        <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Contact</p><p className="mt-1 break-all text-muted">{registration.email ?? 'No email provided'}</p></div>
                        <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Programme / Level</p><p className="mt-1 text-muted">{registration.programme ?? '?'} {registration.level ? `? Level ${registration.level}` : ''}</p></div>
                        <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Requested</p><p className="mt-1 text-muted">{formatDateTime(registration.requestedAt)}</p></div>
                      </div>
                    </div>
                    <div className="w-full max-w-xl rounded-2xl border border-line bg-surface-2/30 p-4 lg:w-[28rem]">
                      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.08em] text-faint">Decision</p>
                      <RegistrationActions profileId={registration.id} status={registration.registrationStatus} courses={courses.map((course) => ({ id: course.id, courseName: course.courseName, courseCode: course.courseCode, academicYear: course.academicYear, semester: course.semester }))} requireCourses={registration.role === 'student'} programme={registration.programme} level={registration.level} />
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
          <Pagination page={registrations.page} pageCount={registrations.pageCount} buildHref={(p) => { const params = new URLSearchParams(); params.set('tab','registrations'); if (sp.regStatus) params.set('regStatus', sp.regStatus); if (q) params.set('q', q); params.set('page', String(p)); return `/admin/users?${params.toString()}`; }} />
          <p className="text-xs text-faint">Showing page {registrations.page} of {registrations.pageCount} ({registrations.total} total). For full legacy filters, use <Link href="/admin/registrations" className="text-accent hover:underline">Registrations page</Link>.</p>
        </section>
      ) : null}

      {tab === 'representatives' ? (
        <section className="space-y-4">
          <form method="get" action="/admin/users" className="cv-card p-4 flex flex-col gap-3 sm:flex-row sm:items-end">
            <input type="hidden" name="tab" value="representatives" />
            <div className="min-w-0 flex-1">
              <label className="cv-label" htmlFor="repQ">Find student to appoint</label>
              <input id="repQ" name="repQ" defaultValue={repSearch} className="cv-input" placeholder="Search name or index number (min 2 chars)" />
            </div>
            <button type="submit" className="cv-btn cv-btn-secondary">Search</button>
          </form>
          <p className="text-xs text-faint">Showing up to 25 matching active/student accounts. Search to find any user (not limited to first 200).</p>
          <AssignRepresentativeForm students={repCandidates.items.map((p) => ({ id: p.id, indexNumber: p.indexNumber, displayName: p.displayName, role: p.role }))} courses={courses.map((c) => ({ id: c.id, courseName: c.courseName, courseCode: c.courseCode }))} />
          {representatives.filter((a) => !a.revokedAt).length === 0 ? <EmptyState title="No active representative assignments" description="Appoint a representative above." /> : (
            <div className="grid gap-4">
              {representatives.filter((a) => !a.revokedAt).map((assignment) => (
                <article key={assignment.id} className="cv-card p-5">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-2">
                      <p className="font-medium text-navy">{assignment.displayName ?? 'Unnamed'} <span className="font-mono text-xs text-faint">{assignment.indexNumber}</span></p>
                      <p className="text-sm text-muted">{assignment.courseName}{assignment.courseCode ? ` (${assignment.courseCode})` : ''}</p>
                      <p className="text-xs text-faint">Assigned {formatDate(assignment.assignedAt)}{assignment.assignedByName ? ` by ${assignment.assignedByName}` : ''}</p>
                    </div>
                    <RevokeAssignmentButton assignmentId={assignment.id} />
                  </div>
                </article>
              ))}
            </div>
          )}
          <p className="text-xs text-faint">Revoking access takes effect immediately and is audited.</p>
        </section>
      ) : null}

      {tab === 'password-resets' ? (
        <section className="space-y-4">
          {resets.length === 0 ? <EmptyState title="No password reset requests" description="Admin-assisted reset requests appear here when a user asks for help." /> : (
            <div className="grid gap-4">
              {resets.map((r) => (
                <article key={r.id} className="cv-card p-5 sm:p-6">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-2"><p className="font-medium text-navy">{r.displayName ?? 'Unnamed account'}</p><StatusBadge status={r.status} /></div>
                      <p className="font-mono text-xs text-faint">{r.indexNumber}</p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint"><span>Requested {formatDateTime(r.requestedAt)}</span>{r.expiresAt ? <span>Expires {formatDateTime(r.expiresAt)}</span> : null}{r.usedAt ? <span>Used {formatDateTime(r.usedAt)}</span> : null}</div>
                      {r.reason ? <p className="text-sm text-muted">{r.reason}</p> : null}
                    </div>
                    <div className="shrink-0"><ResetRequestActions requestId={r.id} status={r.status} /></div>
                  </div>
                </article>
              ))}
            </div>
          )}
          <p className="text-xs text-faint">Reset links/tokens are shown only once when issued and are never stored in plaintext.</p>
        </section>
      ) : null}

      {tab === 'approved' ? (
        <section className="space-y-4">
          <UnenrolledStudentsQueue students={unenrolled.map((s) => ({ id: s.id, indexNumber: s.indexNumber, displayName: s.displayName, programme: s.programme, level: s.level }))} courses={courses.map((c) => ({ id: c.id, courseName: c.courseName, courseCode: c.courseCode }))} />
          <BulkEnrollAllStudentsButton courses={courses.map((c) => ({ id: c.id, courseName: c.courseName, courseCode: c.courseCode }))} />
          <div className="grid gap-4 lg:grid-cols-2"><AddApprovedStudentForm /><ImportApprovedStudentsForm /></div>
          <div className="grid gap-4">
            {approved.length === 0 ? <EmptyState title="No approved index numbers" description="Add an index number so its holder can register." /> : approved.map((student) => (
              <article key={student.id} className="cv-card p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2"><p className="font-mono text-sm font-medium text-navy">{student.indexNumber}</p><StatusBadge status={student.approved ? 'active' : 'disabled'} /></div>
                    <p className="text-sm text-muted">{student.fullName ?? 'No name on record'}</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint"><span>Approved {formatDate(student.createdAt)}</span><span>{student.registeredProfileId ? `Registered ${formatDate(student.claimedAt)}` : 'Not registered yet'}</span></div>
                  </div>
                  <div className="shrink-0">{student.registeredProfileId ? <span className="inline-flex rounded-full bg-surface-2 px-3 py-1 text-xs font-medium text-muted">Account linked</span> : <DeleteApprovedStudentButton approvedStudentId={student.id} indexNumber={student.indexNumber} />}</div>
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
