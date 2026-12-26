'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSearchParams } from 'next/navigation';
import { apiPost } from '@/lib/client';
import { PasswordInput } from '@/components/password-input';
import {
  ArrowRight,
  AtSign,
  GraduationCap,
  Hash,
  Layers3,
  LockKeyhole,
  Sparkles,
  UserRound,
} from 'lucide-react';

function Message({ tone, children }: { tone: 'error' | 'success'; children: string }) {
  if (tone === 'error') {
    return (
      <p
        role="alert"
        className="cv-enter rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger"
      >
        {children}
      </p>
    );
  }
  return (
    <p
      role="status"
      className="cv-enter rounded-lg border border-ok/20 bg-ok-soft px-3 py-2 text-sm text-ok"
    >
      {children}
    </p>
  );
}

function AuthField({
  id,
  label,
  icon,
  hint,
  children,
}: {
  id: string;
  label: string;
  icon?: React.ReactNode;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="auth-field">
      <label className="auth-label" htmlFor={id}>
        {label}
      </label>
      <div className="auth-input-wrap">
        {icon ? (
          <span className="auth-input-icon" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        {children}
      </div>
      {hint ? <p className="auth-hint">{hint}</p> : null}
    </div>
  );
}

function passwordScore(value: string): number {
  if (!value) return 0;
  let score = 0;
  if (value.length >= 6) score += 1;
  if (/[A-Za-z]/.test(value) && /\d/.test(value)) score += 1;
  if (value.length >= 10) score += 1;
  if (/[^A-Za-z0-9]/.test(value) || (/[a-z]/.test(value) && /[A-Z]/.test(value))) score += 1;
  return Math.min(score, 4);
}

const STRENGTH_LABELS = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'];

function PasswordStrength({ value }: { value: string }) {
  const score = passwordScore(value);

  return (
    <div className="auth-strength" aria-live="polite">
      <div className="auth-strength-bars">
        {[1, 2, 3, 4].map((level) => (
          <span
            key={level}
            data-filled={level <= score}
            data-level={score}
            aria-hidden="true"
          />
        ))}
      </div>
      <p className="auth-strength-label">
        {value ? `Password strength: ${STRENGTH_LABELS[score]}` : 'Use at least 6 characters with a letter and a number.'}
      </p>
    </div>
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
  const [redirecting, setRedirecting] = useState(false);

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
      if (result.status === 503 || result.status === 429) {
        const wait = result.retryAfterSeconds;
        setError(
          wait
            ? `${result.error ?? 'Sign-in is busy right now.'} Please wait about ${wait} second${wait === 1 ? '' : 's'} and try again.`
            : `${result.error ?? 'Sign-in is busy right now.'} Please wait a moment and try again.`,
        );
      } else {
        setError(result.error ?? 'Could not sign in.');
      }
      setBusy(false);
      return;
    }

    setRedirecting(true);
    router.push(result.data?.user?.registrationStatus === 'approved' ? '/dashboard' : '/pending');
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="auth-card">
      <div>
        <span className="auth-eyebrow">
          <Sparkles size={12} aria-hidden="true" /> Student access
        </span>
        <h1 className="auth-title">Sign in to ClassVault</h1>
        <p className="auth-subtitle">
          Use the index number and password you chose when registering. Approved class lists get
          instant access; new accounts wait for administrator approval.
        </p>
      </div>

      <div className="mt-6 space-y-4">
        {error ? (
          <Message
            tone={params.get('registered') || params.get('reset') === 'success' ? 'success' : 'error'}
          >
            {error}
          </Message>
        ) : null}

        <AuthField id="indexNumber" label="Index number" icon={<Hash size={16} />}>
          <input
            id="indexNumber"
            name="indexNumber"
            className="auth-input"
            placeholder="e.g. 12345678"
            autoComplete="username"
            required
            autoFocus
          />
        </AuthField>

        <AuthField id="password" label="Password">
          <PasswordInput
            id="password"
            name="password"
            className="auth-input auth-input-password"
            icon={<LockKeyhole size={16} />}
            autoComplete="current-password"
          />
        </AuthField>

        <button type="submit" className="auth-btn" disabled={busy || redirecting} aria-busy={busy || redirecting}>
          {busy || redirecting ? (
            <>
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              {redirecting ? 'Opening dashboard…' : 'Signing in…'}
            </>
          ) : (
            <>
              Sign in <ArrowRight size={16} aria-hidden="true" />
            </>
          )}
        </button>
        {busy && !redirecting ? (
          <p className="text-sm text-muted" role="status" aria-live="polite">
            Checking your account. This can take a few seconds…
          </p>
        ) : null}
        {redirecting ? (
          <p className="text-sm text-muted" role="status" aria-live="polite">
            Signed in. Loading your dashboard…
          </p>
        ) : null}
      </div>

      <div className="auth-foot">
        <a href="/forgot-password" className="auth-link">
          Forgot password?
        </a>
        <a href="/register" className="auth-link">
          Create an account <ArrowRight size={14} aria-hidden="true" />
        </a>
      </div>
    </form>
  );
}

export function RegisterForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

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
    <form onSubmit={onSubmit} className="auth-card">
      <div>
        <span className="auth-eyebrow">
          <Sparkles size={12} aria-hidden="true" /> Join your class
        </span>
        <h1 className="auth-title">Create your account</h1>
        <p className="auth-subtitle">
          Use a valid index number to register. An administrator will approve the account and assign
          the courses for your programme before your library opens.
        </p>
      </div>

      <div className="mt-5 space-y-4">
        {error ? <Message tone="error">{error}</Message> : null}

        <AuthField id="indexNumber" label="Index number" icon={<Hash size={16} />}>
          <input
            id="indexNumber"
            name="indexNumber"
            className="auth-input"
            placeholder="e.g. 12345678"
            autoComplete="username"
            required
            autoFocus
          />
        </AuthField>

        <AuthField id="displayName" label="Full name" icon={<UserRound size={16} />}>
          <input
            id="displayName"
            name="displayName"
            className="auth-input"
            autoComplete="name"
            placeholder="Your name as it appears on the class list"
            required
            minLength={2}
          />
        </AuthField>

        <AuthField id="email" label="E-mail address" icon={<AtSign size={16} />}>
          <input
            id="email"
            name="email"
            type="email"
            className="auth-input"
            placeholder="you@example.com"
            autoComplete="email"
            required
          />
        </AuthField>

        <div className="grid gap-4 sm:grid-cols-2">
          <AuthField id="programme" label="Programme" icon={<GraduationCap size={16} />}>
            <input
              id="programme"
              name="programme"
              className="auth-input"
              placeholder="e.g. BSc Computer Science"
              required
            />
          </AuthField>
          <AuthField id="level" label="Level" icon={<Layers3 size={16} />}>
            <input
              id="level"
              name="level"
              className="auth-input"
              placeholder="e.g. 100"
              defaultValue="100"
              required
            />
          </AuthField>
        </div>

        <div>
          <label className="auth-label" htmlFor="password">
            Password
          </label>
          <PasswordInput
            id="password"
            name="password"
            className="auth-input auth-input-password"
            icon={<LockKeyhole size={16} />}
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <PasswordStrength value={password} />
        </div>

        <AuthField id="confirmPassword" label="Confirm password">
          <PasswordInput
            id="confirmPassword"
            name="confirmPassword"
            className="auth-input auth-input-password"
            icon={<LockKeyhole size={16} />}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
        </AuthField>

        <button type="submit" className="auth-btn" disabled={busy}>
          {busy ? (
            <>
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              Creating your account…
            </>
          ) : (
            <>
              Create account <ArrowRight size={16} aria-hidden="true" />
            </>
          )}
        </button>
      </div>

      <div className="auth-foot">
        <span>Already registered?</span>
        <a href="/login" className="auth-link">
          Sign in <ArrowRight size={14} aria-hidden="true" />
        </a>
      </div>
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
    <form onSubmit={onSubmit} className="auth-card">
      <div>
        <span className="auth-eyebrow">
          <Sparkles size={12} aria-hidden="true" /> Account recovery
        </span>
        <h1 className="auth-title">Forgot your password?</h1>
        <p className="auth-subtitle">
          Enter your student index number. If an email is registered, we&apos;ll send a one-time
          reset link. Otherwise you can ask an administrator to send you one.
        </p>
      </div>

      <div className="mt-5 space-y-4">
        {error ? <Message tone="error">{error}</Message> : null}
        {message ? <Message tone={messageTone}>{message}</Message> : null}

        <AuthField
          id="indexNumber"
          label="Index number"
          icon={<Hash size={16} />}
          hint="No need to enter your email — we use the one on your account."
        >
          <input
            id="indexNumber"
            name="indexNumber"
            className="auth-input"
            placeholder="e.g. 12345678"
            autoComplete="username"
            maxLength={64}
            required
            autoFocus
          />
        </AuthField>

        <button type="submit" className="auth-btn" disabled={busy}>
          {busy ? (
            <>
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              Checking…
            </>
          ) : (
            <>
              Continue <ArrowRight size={16} aria-hidden="true" />
            </>
          )}
        </button>

        {canRequestAdmin ? (
          <div className="cv-enter auth-mini-note flex-col items-stretch">
            <p className="flex items-start gap-0.5">
              <Sparkles size={14} aria-hidden="true" />
              <span>
                Once an administrator issues your link, sign in with it to add your email address
                from My account.
              </span>
            </p>
            <button
              type="button"
              className="auth-btn mt-2"
              onClick={requestAdminLink}
              disabled={adminBusy}
            >
              {adminBusy ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                  Sending request…
                </>
              ) : (
                <>
                  Request reset link from admin <ArrowRight size={16} aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        ) : null}
      </div>

      <div className="auth-foot">
        <a href="/login" className="auth-link">
          <ArrowRight size={14} aria-hidden="true" className="rotate-180" /> Back to sign in
        </a>
      </div>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newPassword, setNewPassword] = useState('');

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
    <form onSubmit={onSubmit} className="auth-card">
      <div>
        <span className="auth-eyebrow">
          <Sparkles size={12} aria-hidden="true" /> One-time link
        </span>
        <h1 className="auth-title">Choose a new password</h1>
        <p className="auth-subtitle">
          This link can be used once and expires after 30 minutes. All other sessions will be signed
          out when you save.
        </p>
      </div>

      <div className="mt-5 space-y-4">
        {error ? <Message tone="error">{error}</Message> : null}

        <div>
          <label className="auth-label" htmlFor="newPassword">
            New password
          </label>
          <PasswordInput
            id="newPassword"
            name="newPassword"
            className="auth-input auth-input-password"
            icon={<LockKeyhole size={16} />}
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            autoFocus
          />
          <PasswordStrength value={newPassword} />
        </div>

        <AuthField id="confirmPassword" label="Confirm new password">
          <PasswordInput
            id="confirmPassword"
            name="confirmPassword"
            className="auth-input auth-input-password"
            icon={<LockKeyhole size={16} />}
            autoComplete="new-password"
          />
        </AuthField>

        <button type="submit" className="auth-btn" disabled={busy}>
          {busy ? (
            <>
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              Saving…
            </>
          ) : (
            <>
              Set new password <ArrowRight size={16} aria-hidden="true" />
            </>
          )}
        </button>
      </div>
    </form>
  );
}
