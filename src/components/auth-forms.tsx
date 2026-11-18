'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSearchParams } from 'next/navigation';
import { apiPost } from '@/lib/client';
import { PasswordInput } from '@/components/password-input';

function Message({ tone, children }: { tone: 'error' | 'success'; children: string }) {
  if (tone === 'error') {
    return (
      <p
        role="alert"
        className="rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger"
      >
        {children}
      </p>
    );
  }
  return (
    <p
      role="status"
      className="rounded-lg border border-ok/20 bg-ok-soft px-3 py-2 text-sm text-ok"
    >
      {children}
    </p>
  );
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(
    params.get('reset') === 'success'
      ? 'Your password has been reset. Sign in with your new password.'
      : params.get('registered') === 'approved'
        ? 'Account created. Your index number was already approved, so you can sign in right away.'
        : params.get('registered')
          ? 'Account created. You can sign in, but an administrator must approve it before you can use the library.'
          : null,
  );
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const form = new FormData(event.currentTarget);
    const result = await apiPost<{ user?: { registrationStatus?: string } }>('/api/auth/login', {
      indexNumber: String(form.get('indexNumber') ?? ''),
      password: String(form.get('password') ?? ''),
    });

    if (!result.ok) {
      setError(result.error ?? 'Could not sign in.');
      setBusy(false);
      return;
    }

    router.push(result.data?.user?.registrationStatus === 'approved' ? '/dashboard' : '/pending');
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="cv-card p-6">
      <h1 className="text-xl">Sign in</h1>
      <p className="mt-1 text-sm text-muted">
        Use the index number and password you chose when creating your account. Accounts for index
        numbers already on the class list are ready immediately; new index numbers wait for
        administrator approval.
      </p>

      <div className="mt-5 space-y-4">
        {error ? (
          <Message
            tone={params.get('registered') || params.get('reset') === 'success' ? 'success' : 'error'}
          >
            {error}
          </Message>
        ) : null}

        <div>
          <label className="cv-label" htmlFor="indexNumber">
            Index number
          </label>
          <input
            id="indexNumber"
            name="indexNumber"
            className="cv-input"
            placeholder="e.g. 12345678"
            autoComplete="username"
            required
            autoFocus
          />
        </div>

        <div>
          <label className="cv-label" htmlFor="password">
            Password
          </label>
          <PasswordInput
            id="password"
            name="password"
            autoComplete="current-password"
          />
        </div>

        <button type="submit" className="cv-btn cv-btn-primary w-full" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </div>

      <div className="mt-5 flex flex-col gap-1 border-t border-line pt-4 text-sm">
        <a href="/forgot-password" className="text-accent hover:underline">
          Forgot password?
        </a>
        <a href="/register" className="text-accent hover:underline">
          Create an account
        </a>
      </div>
    </form>
  );
}

export function RegisterForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const form = new FormData(event.currentTarget);
    const result = await apiPost<{ registrationStatus?: string }>('/api/auth/register', {
      indexNumber: String(form.get('indexNumber') ?? ''),
      displayName: String(form.get('displayName') ?? ''),
      email: String(form.get('email') ?? ''),
      programme: String(form.get('programme') ?? ''),
      level: String(form.get('level') ?? ''),
      password: String(form.get('password') ?? ''),
      confirmPassword: String(form.get('confirmPassword') ?? ''),
    });

    if (!result.ok) {
      setError(result.error ?? 'Could not create your account.');
      setBusy(false);
      return;
    }

    const autoApproved = result.data?.registrationStatus === 'approved';
    router.push(autoApproved ? '/login?registered=approved' : '/login?registered=pending');
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="cv-card p-6">
      <h1 className="text-xl">Create your account</h1>
      <p className="mt-1 text-sm text-muted">
        Anyone with a valid index number can register. If your index number is already on the class
        list you can use the library immediately; otherwise an administrator must approve you first.
      </p>

      <div className="mt-5 space-y-4">
        {error ? <Message tone="error">{error}</Message> : null}

        <div>
          <label className="cv-label" htmlFor="indexNumber">
            Index number
          </label>
          <input
            id="indexNumber"
            name="indexNumber"
            className="cv-input"
            placeholder="e.g. 12345678"
            autoComplete="username"
            required
            autoFocus
          />
        </div>

        <div>
          <label className="cv-label" htmlFor="displayName">
            Full name
          </label>
          <input
            id="displayName"
            name="displayName"
            className="cv-input"
            autoComplete="name"
            required
            minLength={2}
          />
        </div>

        <div>
          <label className="cv-label" htmlFor="email">
            E-mail address
          </label>
          <input
            id="email"
            name="email"
            type="email"
            className="cv-input"
            autoComplete="email"
            required
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="cv-label" htmlFor="programme">
              Programme
            </label>
            <input
              id="programme"
              name="programme"
              className="cv-input"
              placeholder="e.g. BSc Computer Science"
              required
            />
          </div>
          <div>
            <label className="cv-label" htmlFor="level">
              Level
            </label>
            <input
              id="level"
              name="level"
              className="cv-input"
              placeholder="e.g. 100"
              defaultValue="100"
              required
            />
          </div>
        </div>

        <div>
          <label className="cv-label" htmlFor="password">
            Password
          </label>
          <PasswordInput
            id="password"
            name="password"
            autoComplete="new-password"
          />
          <p className="mt-1 text-xs text-faint">
            At least 6 characters, including a letter and a number.
          </p>
        </div>

        <div>
          <label className="cv-label" htmlFor="confirmPassword">
            Confirm password
          </label>
          <PasswordInput
            id="confirmPassword"
            name="confirmPassword"
            autoComplete="new-password"
          />
        </div>

        <button type="submit" className="cv-btn cv-btn-primary w-full" disabled={busy}>
          {busy ? 'Creating your account…' : 'Create account'}
        </button>
      </div>

      <p className="mt-5 border-t border-line pt-4 text-sm">
        Already registered?{' '}
        <a href="/login" className="text-accent hover:underline">
          Sign in
        </a>
      </p>
    </form>
  );
}

type EmailResetStatus = 'sent' | 'no_email' | 'delivery_failed' | 'admin_requested' | null;

export function ForgotPasswordForm() {
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [status, setStatus] = useState<EmailResetStatus>(null);
  const [indexNumber, setIndexNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [adminBusy, setAdminBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);

    const form = new FormData(event.currentTarget);
    const enteredIndex = String(form.get('indexNumber') ?? '');
    setIndexNumber(enteredIndex);

    const result = await apiPost<{ status?: EmailResetStatus; message?: string }>(
      '/api/auth/password/forgot',
      { indexNumber: enteredIndex },
    );

    setBusy(false);

    if (!result.ok) {
      setStatus(null);
      setError(result.error ?? 'Could not send your request.');
      return;
    }

    setStatus(result.data?.status ?? null);
    setMessage(result.data?.message ?? 'Reset request received.');
  }

  async function requestAdminLink() {
    setAdminBusy(true);
    setError(null);

    const result = await apiPost<{ message?: string }>('/api/auth/password/forgot', {
      indexNumber,
      mode: 'admin',
      reason:
        'No e-mail address is registered to this index number; the student requested a reset link from an administrator.',
    });

    setAdminBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not send your request to an administrator.');
      return;
    }

    setStatus('admin_requested');
    setMessage(result.data?.message ?? 'Your request has been sent to your administrator.');
  }

  const canRequestAdmin = status === 'no_email' || status === 'delivery_failed';
  const messageTone: 'error' | 'success' =
    status === 'sent' || status === 'admin_requested' ? 'success' : 'error';

  return (
    <form onSubmit={onSubmit} className="cv-card p-6">
      <h1 className="text-xl">Forgot your password?</h1>
      <p className="mt-1 text-sm text-muted">
        Enter your student index number. If an email is registered to it, we&apos;ll send a one-time
        reset link. Otherwise you can ask an administrator to send you one.
      </p>

      <div className="mt-5 space-y-4">
        {error ? <Message tone="error">{error}</Message> : null}
        {message ? <Message tone={messageTone}>{message}</Message> : null}

        <div>
          <label className="cv-label" htmlFor="indexNumber">
            Index number
          </label>
          <input
            id="indexNumber"
            name="indexNumber"
            className="cv-input"
            placeholder="e.g. 12345678"
            autoComplete="username"
            maxLength={64}
            required
            autoFocus
          />
          <p className="mt-1 text-xs text-faint">
            You don&apos;t need to enter your email address — we use the one on your account.
          </p>
        </div>

        <button type="submit" className="cv-btn cv-btn-primary w-full" disabled={busy}>
          {busy ? 'Checking…' : 'Continue'}
        </button>

        {canRequestAdmin ? (
          <div className="rounded-lg border border-line bg-surface-2 p-3">
            <p className="text-sm text-muted">
              Once an administrator issues your link, sign in with it to add your email address to
              your account from My account.
            </p>
            <button
              type="button"
              className="cv-btn cv-btn-secondary mt-3 w-full"
              onClick={requestAdminLink}
              disabled={adminBusy}
            >
              {adminBusy ? 'Sending request…' : 'Request reset link from admin'}
            </button>
          </div>
        ) : null}
      </div>

      <p className="mt-5 border-t border-line pt-4 text-sm">
        <a href="/login" className="text-accent hover:underline">
          Back to sign in
        </a>
      </p>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const form = new FormData(event.currentTarget);
    const result = await apiPost('/api/auth/password/reset', {
      token,
      newPassword: String(form.get('newPassword') ?? ''),
      confirmPassword: String(form.get('confirmPassword') ?? ''),
    });

    if (!result.ok) {
      setError(result.error ?? 'Could not reset your password.');
      setBusy(false);
      return;
    }

    router.push('/login?reset=success');
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="cv-card p-6">
      <h1 className="text-xl">Choose a new password</h1>
      <p className="mt-1 text-sm text-muted">
        This link can be used once and expires after 30 minutes. All of your other sessions will be
        signed out.
      </p>

      <div className="mt-5 space-y-4">
        {error ? <Message tone="error">{error}</Message> : null}

        <div>
          <label className="cv-label" htmlFor="newPassword">
            New password
          </label>
          <PasswordInput
            id="newPassword"
            name="newPassword"
            autoComplete="new-password"
            autoFocus
          />
          <ul className="mt-2 space-y-1 text-xs text-faint">
            <li>• At least 6 characters</li>
            <li>• At least one letter</li>
            <li>• At least one number</li>
            <li>• No more than 200 characters</li>
          </ul>
        </div>

        <div>
          <label className="cv-label" htmlFor="confirmPassword">
            Confirm new password
          </label>
          <PasswordInput
            id="confirmPassword"
            name="confirmPassword"
            autoComplete="new-password"
          />
        </div>

        <button type="submit" className="cv-btn cv-btn-primary w-full" disabled={busy}>
          {busy ? 'Saving…' : 'Set new password'}
        </button>
      </div>
    </form>
  );
}
