import type { Metadata } from 'next';
import { ResetPasswordForm } from '@/components/auth-forms';

export const metadata: Metadata = { title: 'Choose a new password' };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;

  if (!token) {
    return (
      <div className="cv-card p-6">
        <h1 className="text-xl">This reset link is incomplete</h1>
        <p className="mt-2 text-sm text-muted">
          The link you followed is missing its token. Request a new reset link from your
          administrator and try again.
        </p>
        <a href="/forgot-password" className="cv-btn cv-btn-primary mt-5">
          Request a new link
        </a>
      </div>
    );
  }

  return <ResetPasswordForm token={token} />;
}
