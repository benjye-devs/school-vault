# ClassVault

A virtual class library for university courses. Course representatives share lecture
slides, notes and past papers; an administrator reviews everything before students can
see it; students browse, preview and download — but never upload.

Built with Next.js (App Router) and TypeScript, on PostgreSQL with row-level security.
Designed to be deployed on Vercel with Supabase for the database and file storage.

---

## Contents

- [What it does](#what-it-does)
- [Roles and permissions](#roles-and-permissions)
- [How the security model works](#how-the-security-model-works)
- [Getting started locally](#getting-started-locally)
- [Using Supabase](#using-supabase)
- [Deploying to Vercel](#deploying-to-vercel)
- [Scripts](#scripts)
- [Testing](#testing)
- [Project structure](#project-structure)
- [Security checklist](#security-checklist)
- [Deliberately out of scope](#deliberately-out-of-scope)

---

## What it does

| Area | Behaviour |
| --- | --- |
| Accounts | Registration is restricted to index numbers an administrator has approved. There is exactly one account per index number, stored trimmed and upper-cased — `20456789` and `CSC/2021/001` are both valid formats. |
| Sign-in | Index number + password. Passwords are hashed with Argon2id; sessions are HTTP-only cookies backed by hashed tokens in the database. |
| Uploads | Course representatives upload for the courses they are assigned to. Every upload is validated on the server and stored privately. |
| Moderation | An administrator approves or rejects each submission. Rejected uploads show the reviewer's feedback to the uploader. |
| Library | Only approved material is visible to students. Browse and filter by course, academic year, semester, file type and free-text search. |
| Search | One search bar covers materials, courses, Q&A, published timetables and the caller's own bookmarks. A type filter narrows the results; row-level security still hides pending submissions and other people's private data. |
| Devices | The whole interface adapts from small phones to wide desktops: a mobile drawer with its own search field, card-style tables on narrow screens, touch-sized controls, and inputs that do not trigger iOS zoom. |
| Files | PDFs preview inline. Every download is authorised server-side and served as a short-lived signed URL (Supabase) or a private stream (local). |
| Requests | Students can ask for missing material or report a wrong file. A request never creates a material and never grants upload rights. |
| Questions | Students can ask questions on an approved material. Course representatives for that course and administrators answer, mark resolved and moderate the thread. |
| Attendance | Administrators manage dated course enrollment rosters; course representatives record attendance and view analytics only for assigned courses. Students view their own attendance. |
| Administration | Approved index numbers (single or CSV import), course catalogue, representative assignments, accounts, password resets, settings and an audit log. |

---

## Roles and permissions

| Action | Student | Course representative | Administrator |
| --- | :---: | :---: | :---: |
| Browse approved material | ✅ | ✅ | ✅ |
| Preview / download approved material | ✅ | ✅ | ✅ |
| Bookmark material | ✅ | ✅ | ✅ |
| Search all academic content | ✅ | ✅ | ✅ |
| Request missing material | ✅ | ✅ | ✅ |
| Ask a question on approved material | ✅ | ✅ | ✅ |
| Answer or resolve questions | ❌ | ✅ *assigned courses only* | ✅ any course |
| Delete own question or answer | ✅ | ✅ | ✅ *and anyone's* |
| Upload material | ❌ | ✅ *assigned courses only* | ✅ any course |
| See own pending / rejected uploads | — | ✅ | ✅ |
| Approve or reject a submission | ❌ | ❌ | ✅ |
| Approve **own** submission | — | — | Configurable (off by default in the interface settings) |
| Create / archive courses | ❌ | ❌ | ✅ |
| Approve index numbers | ❌ | ❌ | ✅ |
| Appoint representatives | ❌ | ❌ | ✅ |
| Change roles | ❌ | ❌ | ✅ *but never to `admin`* |
| Reset another user's password | ❌ | ❌ | ✅ |
| Read the audit log | ❌ | ❌ | ✅ |

The `admin` role cannot be granted from the web interface at all — the API rejects it and
the database trigger blocks a direct `UPDATE`, even for an administrator. The only way to
create the first administrator is the provisioning script (see below).

---

## How the security model works

Three independent layers enforce every rule. Any one of them failing does not silently
grant access.

**1. The interface.** Each role sees only the navigation and controls it may use. This is a
convenience, never a control.

**2. The service layer.** Every operation resolves the caller from the database and checks
the permission matrix in code, producing readable errors.

**3. PostgreSQL row-level security.** The application connects with ordinary database
credentials, but every user request runs inside a transaction that switches to a
non-privileged role and states who is acting:

```sql
SET LOCAL ROLE classvault_app;              -- NOLOGIN, NOSUPERUSER, NOBYPASSRLS
SELECT set_config('app.user_id', $1, true); -- the verified profile id
```

`classvault_app` is subject to RLS. Its role and course assignments are read from
`profiles` and `course_representatives` by `SECURITY DEFINER` helpers — never from the
request body. Consequently:

- A student cannot see pending or rejected material, even with a direct `SELECT`.
- A representative cannot insert a material for a course they are not assigned to.
- Revoking an assignment takes effect on the very next statement.
- Nobody can escalate their own role, approve their own upload when the policy forbids it,
  or write an audit entry attributed to someone else.

The schema also enforces constraints beyond RLS: one account per index number, one
material per (course, semester, academic year, title), valid file metadata, and a
`status` value that only moderation may change.

**Secrets.** The service-role key is only ever read on the server. No secret is sent to
the browser. Signed URLs expire after 60 seconds and are issued only after the caller's
access has been checked.

**Passwords.** Argon2id, 19 MiB memory, 2 iterations, 1 lane. Minimum 10 characters with a
letter and a number. Plain passwords are never logged or stored.

**Sessions.** A 32-byte random token lives in an HTTP-only, SameSite=Lax cookie (Secure in
production). Only its SHA-256 hash is stored. Sessions expire after 7 days. Changing a
password, redeeming a reset link or suspending an account destroys every session.

**Password recovery.** Self-service reset is deliberately not offered. A student requests
help; an administrator issues a one-time link whose hash is stored with a 1-hour expiry;
the student redeems it once. The raw token is shown to the administrator exactly once.

**Rate limiting.** Sign-in, registration, uploads, requests and reset attempts are throttled
using a database-backed counter, so the limit holds across serverless instances. On Vercel the
client address is read from `x-vercel-forwarded-for` (which the edge overwrites and which
survives an additional proxy), falling back to `x-real-ip` and then the right-most
`x-forwarded-for` hop. On any other host forwarded headers are ignored — and every request is
counted against a single `unknown` bucket — unless `TRUST_PROXY_HEADERS=true` is set and the
proxy is known to replace them.

---

## Getting started locally

Requirements: **Node.js 20.9+** and npm. No database server is needed for development —
the project runs on [PGlite](https://pglite.dev/), which is PostgreSQL compiled to
WebAssembly, so the real migrations and the real RLS policies apply locally.

```bash
npm install --legacy-peer-deps     # see note below
cp .env.example .env.local         # optional; sensible defaults apply
npm run db:migrate                 # apply the schema
npm run db:seed                    # optional: eight example courses
npm run admin:provision -- --index=ADMIN/001 --password="a-long-password" --name="Registrar"
npm run dev
```

Open <http://localhost:3000>. Sign in with the administrator account and, from
**Manage students**, approve an index number. That student can then register at
`/register`.

> **npm note.** This project pins a dependency set that trips npm's strict peer resolution
> on some machines. `npm install --legacy-peer-deps` installs it cleanly. The script prints
> `added N packages`; PowerShell may still report a non-zero exit code for warnings, which
> is harmless.

### Local data

| Path | What it holds |
| --- | --- |
| `.data/pgdata` | The embedded database |
| `.data/storage` | Uploaded files (local storage driver) |

Both are git-ignored. `npm run db:reset` drops the schema and clears local storage.

---

## Using Supabase

### 1. Create the project

Create a Supabase project, then note the **direct** connection string
(*Project settings → Database → Connection string → URI*, port 5432) and the
**service-role** key (*Project settings → API*).

Use a direct connection or a session-mode pooler. The application switches roles inside a
transaction, which transaction-mode pooling does not support.

On many projects the direct host (`db.<ref>.supabase.co`) resolves to IPv6 only. If the
machine or network has no IPv6 route, use the session pooler instead:
`postgresql://postgres.<ref>:PASSWORD@aws-0-<region>.pooler.supabase.com:5432/postgres`
— port **5432**, never the transaction-mode port 6543.

### 2. Apply the schema

```bash
DATABASE_URL="postgresql://postgres:PASSWORD@db.PROJECT.supabase.co:5432/postgres" npm run db:migrate
```

The migrations create the `classvault_app` role, tables, triggers and policies, including
attendance and dated course enrollment. They are idempotent — each is recorded in
`schema_migrations`. Existing attendance records are used to initialize enrollment dates
from each student's first recorded session in that course; the old schema did not retain
course enrollment dates, so earlier history cannot be reconstructed more precisely.

### 3. Create the private bucket

In *Storage*, create a bucket called `materials` and leave **Public bucket off**. The
server uploads and signs URLs with the service-role key; the browser never talks to
Storage directly.

### 4. Configure the environment

```env
DATABASE_URL=postgresql://...:5432/postgres
SUPABASE_URL=https://PROJECT.supabase.co
SUPABASE_SERVICE_ROLE_KEY=service-role-key
SUPABASE_STORAGE_BUCKET=materials
APP_URL=https://your-domain.example
BREVO_API_KEY=your_brevo_api_key
PASSWORD_RESET_FROM=no-reply@your-domain.example
PASSWORD_RESET_REPLY_TO=support@your-domain.example
```

`DATABASE_URL` is the Postgres connection used by attendance and all other application
data. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` configure private file storage; they
do not connect the application to the Supabase database. In production, the app now fails
clearly if `DATABASE_URL` is missing instead of silently using local PGlite.

Password recovery uses [Brevo](https://www.brevo.com) transactional e-mail through its
official `POST https://api.brevo.com/v3/smtp/email` REST endpoint. Create an API key with
transactional e-mail permission, verify the sender address or authenticate its sending
domain, and set `BREVO_API_KEY` plus `PASSWORD_RESET_FROM` in production. Configure
`PASSWORD_RESET_FROM` as the bare verified address; the legacy `Name <address>` form is also
accepted. `PASSWORD_RESET_REPLY_TO` is optional.

Brevo cannot authenticate free sender domains such as `gmail.com`. A verified free address
can still be configured, but Brevo treats this as a temporary fallback and rewrites the
actual outbound From address to a managed transactional domain (for example,
`benjaminsarpong444@5000001.t-sender-sib.com`). Recipients will see that managed address,
not the configured Gmail address; preserving a branded From address requires a custom
domain authenticated with DKIM and DMARC. Do not attempt to authenticate a free domain.

The reset link is built from `APP_URL`, so it must be the public origin. No e-mail library is
added — the provider is called with `fetch`. If the provider is not configured, requests
still receive the identical generic
success response, and no reset token is left active. The earlier administrator-assisted
workflow is preserved: clients that post `mode: 'admin'` (and an optional `reason`) to
`/api/auth/password/forgot` still create a pending request for the admin console instead of
sending e-mail.

### 5. Provision the first administrator

```bash
npm run admin:provision -- --index=ADMIN/001 --password="a-long-password" --name="Registrar" --force
```

The script refuses to touch a production database unless `--force` is passed, so an
accidental run cannot silently create an administrator in a live environment.

### 6. Verify RLS

The migration is only half the story — confirm the application role really is untrusted:

```sql
SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'classvault_app';
-- expect: classvault_app | f | f
```

---

## Deploying to Vercel

1. Push the repository to GitHub and import it into Vercel.
2. Add the environment variables above under *Settings → Environment Variables*
   (Production and Preview). Never expose `SUPABASE_SERVICE_ROLE_KEY` with a `NEXT_PUBLIC_`
   prefix.
3. Deploy. The build runs `next build`; migrations are **not** run automatically, so apply
   them from a trusted machine:
   ```bash
   DATABASE_URL="..." npm run db:migrate
   ```
4. Provision the administrator once, with `--force`.
5. Visit the deployment, sign in, and approve the first index numbers.
6. In **Manage courses**, use **Manage roster** to enroll students and set their enrollment
   dates before creating attendance sessions. New sessions only seed records for students
   enrolled in that course on the session date.

Notes:

- Node.js 20 is required.
- The app is fully dynamic (it reads the session cookie), so there is nothing to
  pre-render beyond the marketing-free shell.
- Set `APP_URL` to the production origin so generated reset links are correct, and set the
  Resend variables above so self-service password-reset e-mails can be delivered.
- Apply `supabase/migrations/0016_email_password_reset.sql` before deploying the code that
  calls it (`npm run db:migrate`).

---

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server with hot reload |
| `npm run build` / `npm start` | Production build and server |
| `npm run typecheck` | Strict TypeScript check (`tsc --noEmit`) |
| `npm test` | Integration test-suite (Vitest + PGlite) |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:seed` | Insert example courses (non-production only) |
| `npm run db:reset` | Drop the schema and clear storage (local only) |
| `npm run admin:provision` | Create or promote the first administrator |

---

## Testing

The suite runs the **real** PostgreSQL engine (PGlite) with the **real** migration, so RLS
policies and trigger guards are exercised, not mocked. Route handlers are called directly
with a mocked cookie jar, so the HTTP surface is covered too.

```bash
npm test
```

Coverage includes every acceptance criterion:

- A student cannot upload — neither through the interface nor by calling the API directly.
- A representative can upload only to assigned courses and is refused elsewhere.
- Revoking an assignment blocks the very next upload.
- A representative cannot approve or reject any submission, including their own.
- A representative cannot promote themselves; even an administrator cannot grant `admin`.
- An administrator can approve and reject; rejection feedback reaches the uploader.
- Pending and rejected material is invisible to students at the service layer **and**
  through RLS; the file endpoint refuses it too.
- Approved material previews inline and downloads as an attachment.
- Students can request missing material without creating an upload or gaining rights.
- Registration, sign-in, session lifecycle, admin-assisted password reset, single-use
  tokens, CSV import, course archival and settings auditing.
- Two simultaneous registrations for the same index number produce exactly one account.
- Attendance analytics use finalized sessions and enrollment dates, exclude pending marks,
  restrict representatives to assigned courses, and generate protected PDF and Excel reports.

---

## Project structure

```
src/
  app/
    (auth)/                sign-in, registration, password recovery
    (app)/                 the signed-in application
      admin/               administration screens
      api/                 route handlers (the server boundary)
    globals.css            Tailwind theme and component classes
  components/              interface components (server and client)
  lib/                     environment, types, formatting, navigation
  server/
    auth/                  Argon2id hashing, sessions, guards
    db/                    pg and PGlite drivers, role switching
    materials/             upload policy and magic-byte validation
    services/              business logic (materials, catalogue, attendance, admin, auth, requests)
    storage/               Supabase and local storage drivers
supabase/migrations/       the canonical schema, RLS policies and triggers
scripts/                   migrate, seed, reset, provision-admin
tests/                     acceptance and integration tests
```

---

## Security checklist

Use this before putting an instance in front of real students.

- [ ] `classvault_app` exists with `rolsuper = false` and `rolbypassrls = false`.
- [ ] RLS is enabled on every table in `public` (the migration does this; verify with
      `SELECT relname, relrowsecurity FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace;`).
- [ ] The `materials` bucket is **private**.
- [ ] `SUPABASE_SERVICE_ROLE_KEY` is set only in server-side environment variables and never
      appears in client bundles.
- [ ] `DATABASE_URL` uses a direct connection or a session-mode pooler (not transaction mode).
- [ ] Session cookies are `Secure` in production (automatic when `NODE_ENV=production`).
- [ ] The first administrator was created with `admin:provision`, not by seeding or a public
      registration route.
- [ ] `ALLOW_SEED_DATA` is unset in production.
- [ ] Rate limits are appropriate for your cohort size.
- [ ] Forwarded headers are trustworthy: deploy on Vercel, or set `TRUST_PROXY_HEADERS=true`
      only behind a proxy that overwrites `X-Forwarded-For` and `X-Real-IP`. Otherwise clients
      can spoof the address used for rate limiting.
- [ ] Backups are enabled on the Supabase project.
- [ ] The activity log fills up as you moderate — if it stays empty, something is bypassing
      the service layer.

---

## Deliberately out of scope

This is the MVP. The following are explicitly not built: notifications, threaded discussions,
public profiles, social feeds and AI features. The schema keeps room for them
(the audit log, download events and view counts are already recorded), but no interface
exposes them.
