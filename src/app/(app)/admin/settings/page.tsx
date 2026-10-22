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
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="How the library behaves. Changes take effect immediately and are recorded in the activity log."
      />

      <section className="cv-card p-5">
        <h2 className="text-sm font-semibold">Moderation and privacy</h2>
        <div className="mt-2">
          {controllable.length === 0 ? (
            <p className="text-sm text-muted">No settings are available.</p>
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
        <section className="cv-card p-5">
          <h2 className="text-sm font-semibold">Other configuration</h2>
          <div className="mt-2 space-y-2">
            {other.map((setting) => (
              <div key={setting.key} className="border-b border-line py-2 last:border-b-0">
                <p className="font-mono text-xs text-navy">{setting.key}</p>
                {typeof setting.description === 'string' ? (
                  <p className="text-xs text-muted">{setting.description}</p>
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
