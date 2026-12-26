import type { ReactNode } from 'react';
import Link from 'next/link';

/* -------------------------------------------------------------------------- */
/* Layout primitives                                                            */
/* -------------------------------------------------------------------------- */

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: string;
}) {
  return (
    <header className="flex flex-col gap-4 pb-1 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-1">
        {eyebrow ? <p className="text-xs font-semibold uppercase tracking-[0.08em] text-accent-hover">{eyebrow}</p> : null}
        <h1 className="font-display text-3xl font-semibold tracking-tight text-navy sm:text-4xl">{title}</h1>
        {description ? (
          <div className="max-w-3xl text-sm leading-6 text-muted">{description}</div>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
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
    <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed border-line-strong bg-surface/70 px-6 py-14 text-center">
      {icon ? (
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          {icon}
        </div>
      ) : null}
      <div className="max-w-md">
        <p className="text-base font-semibold text-navy">{title}</p>
        {description ? <p className="mt-1.5 text-sm leading-6 text-muted">{description}</p> : null}
      </div>
      {action ? <div className="mt-1">{action}</div> : null}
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
    <div className={`rounded-xl border px-4 py-3.5 text-sm ${tones[tone]}`}>
      {title ? <p className="font-semibold">{title}</p> : null}
      {children ? <div className={title ? 'mt-1 leading-6' : ''}>{children}</div> : null}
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
    neutral: 'bg-surface-2 text-muted ring-1 ring-inset ring-line',
    ok: 'bg-ok-soft text-ok ring-1 ring-inset ring-ok/10',
    warn: 'bg-warn-soft text-warn ring-1 ring-inset ring-warn/10',
    danger: 'bg-danger-soft text-danger ring-1 ring-inset ring-danger/10',
    accent: 'bg-accent-soft text-accent-hover ring-1 ring-inset ring-accent/10',
  };

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${tones[tone]}`}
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

/* -------------------------------------------------------------------------- */
/* Loading states                                                              */
/* -------------------------------------------------------------------------- */

/** Shared route-level skeleton used by loading.tsx files. */
export function PageSkeleton({
  cards = 4,
  showFilters = true,
}: {
  cards?: number;
  showFilters?: boolean;
}) {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading page">
      <div className="space-y-3">
        <div className="cv-skeleton h-3 w-24" />
        <div className="cv-skeleton h-9 w-64 max-w-full" />
        <div className="cv-skeleton h-4 w-full max-w-2xl" />
      </div>
      {showFilters ? (
        <div className="cv-card space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="cv-skeleton h-10 w-24 rounded-full" />
            ))}
          </div>
          <div className="cv-skeleton h-11 w-full" />
        </div>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        {Array.from({ length: cards }).map((_, index) => (
          <div key={index} className="cv-card space-y-3 p-5">
            <div className="cv-skeleton h-4 w-2/3" />
            <div className="cv-skeleton h-4 w-full" />
            <div className="cv-skeleton h-4 w-3/4" />
            <div className="cv-skeleton mt-4 h-10 w-28" />
          </div>
        ))}
      </div>
    </div>
  );
}
