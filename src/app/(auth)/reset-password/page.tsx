import type { Metadata } from 'next';
import { ResetPasswordForm } from '@/components/auth-forms';
import { isPasswordResetTokenValid } from '@/server/services/auth';

// The token lives in the query string; never send it as a referrer.
export const metadata: Metadata = {
  title: 'Choose a new password',
  referrer: 'no-referrer',
};

function InvalidLinkCard() {
  return (
    <div className="cv-card p-6">
      <h1 className="text-xl">This reset link is not valid</h1>
      <p className="mt-2 text-sm text-muted">
        The link is either incomplete, already used, or has expired. Request a new link from the
        sign-in page and try again.
      </p>
      <a href="/forgot-password" className="cv-btn cv-btn-primary mt-5">
        Request a new link
      </a>
    </div>
  );
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;

  let valid = false;
  if (token) {
    try {
      valid = await isPasswordResetTokenValid(token);
    } catch (error) {
      // Treat an unavailable database the same as an invalid link; no detail
      // about the token or the failure reaches the browser.
      console.error('[classvault] could not validate a password reset token:', error);
    }
  }

  if (!valid) return <InvalidLinkCard />;

  return <ResetPasswordForm token={token as string} />;
}
