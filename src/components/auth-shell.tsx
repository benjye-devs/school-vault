import type { ReactNode } from 'react';
import { BookOpen, CheckCircle2, Layers3, ShieldCheck, Sparkles, Zap } from 'lucide-react';

type AuthVariant = 'signin' | 'signup' | 'recover';

const COPY: Record<AuthVariant, { eyebrow: string; headline: string; body: string }> = {
  signin: {
    eyebrow: 'Welcome back',
    headline: 'Your class library, right where you left it.',
    body: 'Sign in to reach approved slides, notes and assignments shared across your courses — all in one calm, focused place.',
  },
  signup: {
    eyebrow: 'Join your class',
    headline: 'Everything you need to study, together.',
    body: 'Create an account with your index number. If it is already on the class list, your library opens immediately.',
  },
  recover: {
    eyebrow: 'Account recovery',
    headline: 'Get back into your library, securely.',
    body: 'We will verify your index number and send a one-time link, or connect you with an administrator if you need help.',
  },
};

const FEATURES = [
  {
    icon: BookOpen,
    title: 'Curated materials',
    description: 'Slides and notes shared by your course representatives.',
  },
  {
    icon: ShieldCheck,
    title: 'Moderated & safe',
    description: 'Every upload is reviewed before students can see it.',
  },
  {
    icon: Zap,
    title: 'Instant access',
    description: 'Approved classes are ready the moment you sign in.',
  },
];

/**
 * Shared split-screen frame for the authentication pages.
 *
 * The visual side is decorative; every meaningful action stays in the form
 * panel so the layout works with a keyboard and on small screens.
 */
export function AuthShell({ variant, children }: { variant: AuthVariant; children: ReactNode }) {
  const copy = COPY[variant];

  return (
    <div className="auth-shell">
      <section className="auth-showcase" aria-label="About ClassVault">
        <div className="auth-showcase-inner pb-48 lg:pb-44">
          <span className="auth-badge">
            <Sparkles size={13} aria-hidden="true" />
            ClassVault · Virtual library
          </span>

          <h2>{copy.headline}</h2>
          <p className="auth-showcase-copy">{copy.body}</p>

          <div className="auth-feature-list">
            {FEATURES.map(({ icon: Icon, title, description }) => (
              <div className="auth-feature" key={title}>
                <span className="auth-feature-icon">
                  <Icon size={17} aria-hidden="true" />
                </span>
                <div>
                  <strong>{title}</strong>
                  <span>{description}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="auth-preview" aria-hidden="true">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-semibold text-white">
              <Layers3 size={14} /> Live library
            </span>
            <span className="flex items-center gap-1 text-[0.65rem] text-emerald-300">
              <CheckCircle2 size={12} /> Synced
            </span>
          </div>
          <div className="mt-3">
            <div className="auth-preview-row">
              <span className="auth-preview-dot" />
              <span className="truncate">Database systems · Lecture 04</span>
            </div>
            <div className="auth-preview-row">
              <span className="auth-preview-dot" />
              <span className="truncate">Algorithms · Week 06</span>
            </div>
            <div className="auth-preview-row">
              <span className="auth-preview-dot" />
              <span className="truncate">Operating systems · Notes</span>
            </div>
          </div>
        </div>
      </section>

      <section className="auth-form-panel">{children}</section>
    </div>
  );
}
