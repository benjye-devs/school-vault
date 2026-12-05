import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth-shell';
import { ResetPasswordForm } from '@/components/auth-forms';
import { isPasswordResetTokenValid } from '@/server/services/auth';
import { logServerError } from '@/server/logging';

// The token lives in the query string; never send it as a referrer.
export const metadata: Metadata = {
  title: 'Choose a new password',
  referrer: 'no-referrer',
};

function InvalidLinkCard() {
  return (
    <div className="auth-card">
      <h1 className="auth-title">This reset link is not valid</h1>
      <p className="auth-subtitle">
        The link is either incomplete, already used, or has expired. Request a new link from the
        sign-in page and try again.
      </p>
      <a href="/forgot-password" className="auth-btn mt-5">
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
      logServerError(error, { event: 'password_reset_token_validation_failed' });
    }
  }

  if (!valid) {
    return (
      <AuthShell variant="recover">
        <InvalidLinkCard />
      </AuthShell>
    );
  }

  return (
    <AuthShell variant="recover">
      <ResetPasswordForm token={token as string} />
    </AuthShell>
  );
}
