import type { ReactNode } from 'react';
import Link from 'next/link';

/* -------------------------------------------------------------------------- */
/* Layout primitives                                                            */
/* -------------------------------------------------------------------------- */

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3 border-b border-line pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold sm:text-2xl">{title}</h1>
        {description ? (
          <div className="mt-1 text-sm text-muted">{description}</div>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function Card({
  children,
  className = '',
  as: Tag = 'div',
}: {
  children: ReactNode;
  className?: string;
  as?: 'div' | 'section' | 'article' | 'li';
}) {
  return <Tag className={`cv-card ${className}`}>{children}</Tag>;
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-[10px] border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
      {icon ? <div className="text-faint">{icon}</div> : null}
      <div>
        <p className="font-medium text-navy">{title}</p>
        {description ? <p className="mx-auto mt-1 max-w-md text-sm text-muted">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function Notice({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'success' | 'warning' | 'danger';
  title?: string;
  children?: ReactNode;
}) {
  const tones: Record<string, string> = {
    info: 'border-accent/20 bg-accent-soft text-accent-hover',
    success: 'border-ok/20 bg-ok-soft text-ok',
    warning: 'border-warn/20 bg-warn-soft text-warn',
    danger: 'border-danger/20 bg-danger-soft text-danger',
  };

  return (
    <div className={`rounded-lg border px-3.5 py-3 text-sm ${tones[tone]}`}>
      {title ? <p className="font-semibold">{title}</p> : null}
      {children ? <div className={title ? 'mt-1' : ''}>{children}</div> : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Badges                                                                       */
/* -------------------------------------------------------------------------- */

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'ok' | 'warn' | 'danger' | 'accent';
}) {
  const tones: Record<string, string> = {
    neutral: 'bg-surface-2 text-muted',
    ok: 'bg-ok-soft text-ok',
    warn: 'bg-warn-soft text-warn',
    danger: 'bg-danger-soft text-danger',
    accent: 'bg-accent-soft text-accent-hover',
  };

  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: string | null | undefined }) {
  const tone =
    status === 'approved' || status === 'active' || status === 'fulfilled' || status === 'published' || status === 'present' || status === 'finalized'
      ? 'ok'
      : status === 'pending'
        ? 'neutral'
        : status === 'open' || status === 'in_progress' || status === 'issued' || status === 'draft' || status === 'late'
          ? 'warn'
          : status === 'rejected' || status === 'suspended' || status === 'disabled' || status === 'revoked' || status === 'absent'
            ? 'danger'
            : 'neutral';

  const label: Record<string, string> = {
    approved: 'Approved',
    pending: 'Pending',
    rejected: 'Rejected',
    active: 'Active',
    superseded: 'Previous version',
    suspended: 'Suspended',
    disabled: 'Disabled',
    open: 'Open',
    in_progress: 'In progress',
    fulfilled: 'Fulfilled',
    issued: 'Link issued',
    revoked: 'Revoked',
    used: 'Used',
    draft: 'Draft',
    published: 'Published',
    archived: 'Archived',
    present: 'Present',
    absent: 'Absent',
    late: 'Late',
    finalized: 'Finalized',
  };

  return <Badge tone={tone}>{label[status ?? ''] ?? status ?? '—'}</Badge>;
}

/* -------------------------------------------------------------------------- */
/* Statistics                                                                   */
/* -------------------------------------------------------------------------- */

export function StatTile({
  label,
  value,
  hint,
  href,
}: {
  label: string;
  value: number | string;
  hint?: string;
  href?: string;
}) {
  const body = (
    <>
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-navy">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-faint">{hint}</p> : null}
    </>
  );

  if (href) {
    return (
      <Link href={href} className="cv-card px-4 py-3 transition-colors hover:bg-surface">
        {body}
      </Link>
    );
  }

  return <div className="cv-card px-4 py-3">{body}</div>;
}

/* -------------------------------------------------------------------------- */
/* Pagination                                                                   */
/* -------------------------------------------------------------------------- */

export function Pagination({
  page,
  pageCount,
  buildHref,
}: {
  page: number;
  pageCount: number;
  buildHref: (page: number) => string;
}) {
  if (pageCount <= 1) return null;

  const previous = page > 1 ? page - 1 : null;
  const next = page < pageCount ? page + 1 : null;

  return (
    <nav className="flex items-center justify-between gap-3 pt-5 text-sm" aria-label="Pagination">
      {previous ? (
        <Link href={buildHref(previous)} className="cv-btn cv-btn-secondary">
          Previous
        </Link>
      ) : (
        <span />
      )}
      <span className="text-muted">
        Page {page} of {pageCount}
      </span>
      {next ? (
        <Link href={buildHref(next)} className="cv-btn cv-btn-secondary">
          Next
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

/* -------------------------------------------------------------------------- */
/* Definition rows                                                              */
/* -------------------------------------------------------------------------- */

export function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-line py-2.5 last:border-b-0 sm:flex-row sm:items-baseline sm:gap-4">
      <dt className="w-40 shrink-0 text-xs font-medium uppercase tracking-wide text-muted">
        {label}
      </dt>
      <dd className="min-w-0 text-sm text-ink">{children}</dd>
    </div>
  );
}
