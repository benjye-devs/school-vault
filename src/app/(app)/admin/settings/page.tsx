import type { Metadata } from 'next';
import { requirePageAdmin } from '@/server/auth/guards';
import { listSettings } from '@/server/services/admin';
import { getMySchoolSettings } from '@/server/services/schools';
import { PageHeader } from '@/components/ui';
import { SettingToggle } from '@/components/admin/settings-actions';
import { SchoolSettingsForm } from '@/components/admin/school-settings-form';

export const metadata: Metadata = { title: 'Platform Settings' };

const SETTING_LABELS: Record<string, { label: string; description: string; category: 'Access & moderation' | 'Content & downloads' | 'General' }> = {
  cr_auto_publish: {
    label: 'Publish representative uploads automatically',
    description: 'When enabled, uploads from course representatives become visible to students without an administrator reviewing them first. Leave this off for a moderated library.',
    category: 'Access & moderation',
  },
  allow_admin_self_approval: {
    label: 'Allow administrators to approve their own uploads',
    description: 'When disabled, an administrator cannot approve a submission they uploaded themselves ? another administrator must do it.',
    category: 'Access & moderation',
  },
  track_downloads: {
    label: 'Record download events',
    description: 'Keeps a count of how often each material is opened, so dashboard/activity figures are real.',
    category: 'Content & downloads',
  },
};

export default async function AdminSettingsPage() {
  const actor = await requirePageAdmin();
  const [settings, school] = await Promise.all([listSettings(actor), getMySchoolSettings(actor)]);
  const controllable = settings.filter((setting) => setting.key in SETTING_LABELS);
  const other = settings.filter((setting) => !(setting.key in SETTING_LABELS));
  const categories = ['Access & moderation', 'Content & downloads', 'General'] as const;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Administration" title="Platform Settings" description="Configure your school profile and backend-enforced platform controls. Changes take effect immediately and are audited." />
      <SchoolSettingsForm initial={school} />

      {categories.map((category) => {
        const items = controllable.filter((s) => SETTING_LABELS[s.key].category === category);
        if (items.length === 0) return null;
        return (
          <section key={category} className="cv-card p-5 sm:p-6">
            <div className="max-w-2xl">
              <h2 className="text-base font-semibold text-navy">{category}</h2>
              <p className="mt-1 text-sm leading-6 text-muted">Server-enforced controls stored in the platform settings table.</p>
            </div>
            <div className="mt-4 divide-y divide-line">
              {items.map((setting) => {
                const meta = SETTING_LABELS[setting.key];
                return <SettingToggle key={setting.key} settingKey={setting.key} enabled={setting.value.enabled === true} label={meta.label} description={meta.description} />;
              })}
            </div>
          </section>
        );
      })}

      {other.length > 0 ? (
        <section className="cv-card p-5 sm:p-6">
          <div className="max-w-2xl">
            <h2 className="text-base font-semibold text-navy">Other server-managed configuration</h2>
            <p className="mt-1 text-sm leading-6 text-muted">Additional configuration values present in the database.</p>
          </div>
          <div className="mt-4 grid gap-3">
            {other.map((setting) => (
              <div key={setting.key} className="rounded-2xl border border-line bg-surface-2/20 p-4">
                <p className="font-mono text-xs font-medium text-navy">{setting.key}</p>
                {typeof setting.description === 'string' ? <p className="mt-1 text-sm leading-6 text-muted">{setting.description}</p> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="cv-card p-5 sm:p-6">
        <h2 className="text-base font-semibold text-navy">Not configurable here (by design)</h2>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Admin role provisioning is script/DB controlled only; no web role-escalation path is exposed.</li>
          <li>Passwords, API keys, bot tokens, and secrets are never shown or editable from this page.</li>
          <li>Notification/upload-limit/site-branding controls are only shown when backed by real server-enforced settings.</li>
        </ul>
      </section>
    </div>
  );
}
