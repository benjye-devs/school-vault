import type { Metadata } from 'next';
import { requirePageAdmin } from '@/server/auth/guards';
import { listSettings } from '@/server/services/admin';
import { PageHeader } from '@/components/ui';
import { SettingToggle } from '@/components/admin/settings-actions';

export const metadata: Metadata = { title: 'Settings' };

const SETTING_LABELS: Record<string, { label: string; description: string }> = {
  cr_auto_publish: {
    label: 'Publish representative uploads automatically',
    description:
      'When enabled, uploads from course representatives become visible to students without an administrator reviewing them first. Leave this off for a moderated library.',
  },
  allow_admin_self_approval: {
    label: 'Allow administrators to approve their own uploads',
    description:
      'When disabled, an administrator cannot approve a submission they uploaded themselves — another administrator has to do it.',
  },
  track_downloads: {
    label: 'Record download events',
    description:
      'Keeps a count of how often each material is opened, so the activity figures on the dashboard are real.',
  },
};

export default async function AdminSettingsPage() {
  const actor = await requirePageAdmin();
  const settings = await listSettings(actor);

  const controllable = settings.filter((setting) => setting.key in SETTING_LABELS);
  const other = settings.filter((setting) => !(setting.key in SETTING_LABELS));

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Administration"
        title="Settings"
        description="Control platform behavior with clear, auditable settings that take effect immediately."
      />

      <section className="cv-card p-5 sm:p-6">
        <div className="max-w-2xl">
          <h2 className="text-base font-semibold text-navy">Moderation and privacy</h2>
          <p className="mt-1 text-sm leading-6 text-muted">These controls affect how content is reviewed and how activity is recorded.</p>
        </div>
        <div className="mt-4 divide-y divide-line">
          {controllable.length === 0 ? (
            <p className="py-4 text-sm text-muted">No settings are available.</p>
          ) : (
            controllable.map((setting) => {
              const meta = SETTING_LABELS[setting.key];
              return (
                <SettingToggle
                  key={setting.key}
                  settingKey={setting.key}
                  enabled={setting.value.enabled === true}
                  label={meta.label}
                  description={meta.description}
                />
              );
            })
          )}
        </div>
      </section>

      {other.length > 0 ? (
        <section className="cv-card p-5 sm:p-6">
          <div className="max-w-2xl">
            <h2 className="text-base font-semibold text-navy">Other configuration</h2>
            <p className="mt-1 text-sm leading-6 text-muted">Additional server-managed configuration values.</p>
          </div>
          <div className="mt-4 grid gap-3">
            {other.map((setting) => (
              <div key={setting.key} className="rounded-2xl border border-line bg-surface-2/20 p-4">
                <p className="font-mono text-xs font-medium text-navy">{setting.key}</p>
                {typeof setting.description === 'string' ? (
                  <p className="mt-1 text-sm leading-6 text-muted">{setting.description}</p>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <p className="text-xs text-faint">
        The administrator role itself is never granted from this page. It is created only by the
        documented provisioning script, so nobody can hand themselves full access over the web.
      </p>
    </div>
  );
}
