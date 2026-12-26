'use client';

import { useState } from 'react';
import { apiPatch } from '@/lib/client';

type School = {
  name: string; shortName: string | null; abbreviation: string | null; address: string | null;
  email: string | null; phone: string | null; website: string | null; country: string | null;
  academicYear: string | null; levelStructure: string | null; logoPath: string | null;
  brandColor?: string | null;
};

const DEFAULT_BRAND = '#168568';

export function SchoolSettingsForm({ initial }: { initial: School }) {
  const [form, setForm] = useState({
    name: initial.name ?? '',
    shortName: initial.shortName ?? '',
    abbreviation: initial.abbreviation ?? '',
    address: initial.address ?? '',
    email: initial.email ?? '',
    phone: initial.phone ?? '',
    website: initial.website ?? '',
    country: initial.country ?? '',
    academicYear: initial.academicYear ?? '',
    levelStructure: initial.levelStructure ?? '',
    logoPath: initial.logoPath ?? '',
    brandColor: initial.brandColor ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  function set<K extends keyof typeof form>(key: K, value: string) { setForm(p => ({ ...p, [key]: value })); }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null); setMsg(null);
    const res = await apiPatch('/api/admin/school', form);
    setBusy(false);
    if (!res.ok) { setErr(res.error ?? 'Could not save school settings.'); return; }
    setMsg('School settings saved.');
  }

  const field = (name: keyof typeof form, label: string, placeholder = '', type='text') => (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-muted">{label}</span>
      <input className="cv-input" type={type} value={form[name]} onChange={e=>set(name, e.target.value)} placeholder={placeholder} />
    </label>
  );

  return (
    <form onSubmit={save} className="cv-card p-5 sm:p-6 space-y-4">
      <div>
        <h2 className="text-base font-semibold text-navy">School profile</h2>
        <p className="mt-1 text-sm text-muted">Used across dashboards, attendance, reports, and exported PDFs for this school only.</p>
      </div>
      {err ? <p className="text-sm text-danger">{err}</p> : null}
      {msg ? <p className="text-sm text-green-700">{msg}</p> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {field('name','School name','e.g. Ghana Communication Technology University')}
        {field('shortName','Short name','e.g. GCTU')}
        {field('abbreviation','Abbreviation','e.g. GCTU')}
        {field('academicYear','Academic year','e.g. 2025/2026')}
        {field('address','Address','Campus address')}
        {field('country','Country','Ghana')}
        {field('email','Email','info@school.edu','email')}
        {field('phone','Phone','+233 ...')}
        {field('website','Website','https://...')}
        {field('levelStructure','Level structure','e.g. 100,200,300,400')}
        {field('logoPath','Logo path / URL','/school-logo.png or storage path')}
        <div>
          <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-muted">
            Brand colour (app accent)
          </span>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Pick brand colour"
              className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-line-strong bg-surface p-1"
              value={/^#[0-9a-fA-F]{6}$/.test(form.brandColor) ? form.brandColor : DEFAULT_BRAND}
              onChange={e => set('brandColor', e.target.value)}
            />
            <input
              className="cv-input"
              value={form.brandColor}
              onChange={e=>set('brandColor', e.target.value)}
              placeholder={`${DEFAULT_BRAND} (ClassVault green)`}
              aria-label="Brand colour hex value"
            />
          </div>
          <p className="mt-1 text-xs text-muted">
            Tints buttons and highlights for everyone in this school. Clear the hex value to use the ClassVault green.
          </p>
        </div>
      </div>
      <div className="flex justify-end">
        <button type="submit" className="cv-btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Save school settings'}</button>
      </div>
    </form>
  );
}
