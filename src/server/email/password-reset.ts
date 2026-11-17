/**
 * Transactional password-reset e-mail.
 *
 * Resend is used through its REST API with a plain `fetch` call, so no mail
 * SDK is needed. Only the server can reach this module; it never receives a
 * user-supplied address — the auth service passes the registered one.
 */
import { env } from '@/lib/env';

export const PASSWORD_RESET_TTL_MINUTES = 30;

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

export class EmailNotConfiguredError extends Error {
  constructor() {
    super('Password-reset e-mail is not configured.');
    this.name = 'EmailNotConfiguredError';
  }
}

export interface PasswordResetEmailInput {
  /** The address on file, looked up by index number — never user supplied. */
  to: string;
  /** Raw one-time token. It is only ever sent here, never persisted. */
  token: string;
  expiresAt: Date;
}

export interface RenderedPasswordResetEmail {
  subject: string;
  html: string;
  text: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildPasswordResetLink(token: string): string {
  const base = env.appUrl.replace(/\/+$/, '');
  return `${base}/reset-password?token=${encodeURIComponent(token)}`;
}

/** Build the e-mail body. Kept separate so it can be asserted in tests. */
export function renderPasswordResetEmail({
  link,
  expiresAt,
}: {
  link: string;
  expiresAt: Date;
}): RenderedPasswordResetEmail {
  const safeLink = escapeHtml(link);
  const expires = escapeHtml(expiresAt.toUTCString());

  return {
    subject: 'Reset your ClassVault password',
    html: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Reset your ClassVault password</title>
  </head>
  <body style="margin:0;padding:0;background:#f4f6f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#17212b;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;padding:32px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8ee;border-radius:14px;overflow:hidden;">
            <tr>
              <td style="background-color:#123b5e;background:linear-gradient(135deg,#123b5e,#1d6fa5);padding:28px 32px;color:#ffffff;">
                <div style="font-size:20px;font-weight:700;letter-spacing:0.3px;">ClassVault</div>
                <div style="font-size:12px;opacity:0.85;margin-top:4px;">Your class library</div>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;">
                <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;">Reset your password</h1>
                <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">
                  We received a request to reset your ClassVault password. Use the button below to
                  choose a new one.
                </p>
                <p style="margin:0 0 24px;text-align:center;">
                  <a href="${safeLink}" style="display:inline-block;background:#1d6fa5;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:13px 26px;border-radius:8px;">
                    Reset my password
                  </a>
                </p>
                <p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#526274;">
                  This link expires in ${PASSWORD_RESET_TTL_MINUTES} minutes (${expires} UTC) and can
                  only be used once. After a successful reset you will be signed out of all other
                  devices.
                </p>
                <p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#526274;">
                  If the button does not work, copy and paste this address into your browser:<br />
                  <span style="word-break:break-all;">${safeLink}</span>
                </p>
                <p style="margin:0;font-size:13px;line-height:1.6;color:#526274;">
                  If you did not request a password reset, you can ignore this message. Your
                  password has not changed. Never share this link with anyone.
                </p>
              </td>
            </tr>
            <tr>
              <td style="border-top:1px solid #e2e8ee;padding:18px 32px;font-size:12px;color:#788899;">
                ClassVault &middot; Automatic message, please do not reply.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`,
    text: [
      'Reset your ClassVault password',
      '',
      'We received a request to reset your ClassVault password. Open the link below to choose a new one.',
      '',
      link,
      '',
      `This link expires in ${PASSWORD_RESET_TTL_MINUTES} minutes (${expires}) and can only be used once.`,
      'After a successful reset you will be signed out of all other devices.',
      '',
      'If you did not request a password reset, you can ignore this message. Your password has not changed.',
      'Never share this link with anyone.',
      '',
      'ClassVault - automatic message, please do not reply.',
    ].join('\n'),
  };
}

/** Send the reset e-mail. Throws on configuration or provider failures. */
export async function sendPasswordResetEmail(input: PasswordResetEmailInput): Promise<void> {
  const apiKey = env.resendApiKey;
  const from = env.passwordResetFrom;
  if (!apiKey || !from) throw new EmailNotConfiguredError();

  const link = buildPasswordResetLink(input.token);
  const message = renderPasswordResetEmail({ link, expiresAt: input.expiresAt });

  const payload: Record<string, unknown> = {
    from,
    to: [input.to],
    subject: message.subject,
    html: message.html,
    text: message.text,
    tags: [{ name: 'category', value: 'password_reset' }],
  };
  const replyTo = env.passwordResetReplyTo;
  if (replyTo) payload.reply_to = replyTo;

  const response = await fetch(RESEND_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    // Do not include the body: provider errors can echo parts of the request.
    throw new Error(`Password-reset e-mail provider returned ${response.status}.`);
  }
}
