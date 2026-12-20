/**
 * Telegram bot integration.
 *
 * The tests exercise the real webhook route, the real database migrations and
 * the real material service. Telegram's HTTP API is mocked; nothing leaves the
 * process.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appointRepresentative,
  clearDatabase,
  createAccount,
  createCourse,
  createTestDatabase,
  samplePdf,
  signIn,
  signOut,
} from './helpers';
import { withOwner } from '@/server/db/client';
import { getStorage } from '@/server/storage';
import { POST as webhookRoute } from '@/app/api/webhooks/telegram/route';
import { POST as linkCodeRoute } from '@/app/api/telegram/link-code/route';
import { GET as linkStatusRoute } from '@/app/api/telegram/link/route';
import { POST as unlinkRoute } from '@/app/api/telegram/unlink/route';
import { POST as approveRoute } from '@/app/api/materials/[id]/approve/route';
import { POST as rejectRoute } from '@/app/api/materials/[id]/reject/route';

const PASSWORD = 'password123';
const SECRET = 'telegram-test-secret';
const TELEGRAM_USER = 7001;

process.env.TELEGRAM_BOT_TOKEN = 'telegram-test-token';
process.env.TELEGRAM_WEBHOOK_SECRET = SECRET;

let nextUpdateId = 1;
let sentMessages: string[] = [];
let downloadBytes: Buffer<ArrayBufferLike> = Buffer.alloc(0);
let telegramFilePath = 'documents/file.bin';

function jsonRequest(url: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function telegramUpdate(updateId: number, message: Record<string, unknown>): Record<string, unknown> {
  return { update_id: updateId, message };
}

function textUpdate(text: string, telegramUserId = TELEGRAM_USER): Record<string, unknown> {
  return telegramUpdate(nextUpdateId++, {
    message_id: nextUpdateId,
    date: Math.floor(Date.now() / 1000),
    text,
    from: { id: telegramUserId, is_bot: false, username: 'classvault_rep' },
    chat: { id: telegramUserId, type: 'private' },
  });
}

function documentUpdate(
  filename: string,
  options: { mime?: string; size?: number; telegramUserId?: number; caption?: string } = {},
): Record<string, unknown> {
  return telegramUpdate(nextUpdateId++, {
    message_id: nextUpdateId,
    date: Math.floor(Date.now() / 1000),
    from: { id: options.telegramUserId ?? TELEGRAM_USER, is_bot: false, username: 'classvault_rep' },
    chat: { id: options.telegramUserId ?? TELEGRAM_USER, type: 'private' },
    caption: options.caption,
    document: {
      file_id: 'telegram-file-id',
      file_unique_id: 'telegram-file-unique',
      file_name: filename,
      mime_type: options.mime,
      file_size: options.size ?? downloadBytes.length,
    },
  });
}

async function sendWebhook(
  update: unknown,
  secret = SECRET,
): Promise<{ status: number; body: { ok?: boolean; processed?: boolean; ignored?: boolean } }> {
  const response = await webhookRoute(
    jsonRequest('http://localhost/api/webhooks/telegram', update, {
      'x-telegram-bot-api-secret-token': secret,
    }),
  );
  return { status: response.status, body: (await response.json()) as { ok?: boolean; processed?: boolean; ignored?: boolean } };
}

async function sendText(app: string, telegramUserId = TELEGRAM_USER): Promise<void> {
  const result = await sendWebhook(textUpdate(app, telegramUserId));
  expect(result.status).toBe(200);
}

async function sendDocument(
  filename: string,
  options: { mime?: string; size?: number; caption?: string } = {},
): Promise<void> {
  const result = await sendWebhook(documentUpdate(filename, options));
  expect(result.status).toBe(200);
}

async function linkTelegramUser(profileId: string, telegramUserId = TELEGRAM_USER): Promise<void> {
  await withOwner(async (tx) => {
    await tx.query(
      `INSERT INTO public.telegram_account_links
         (profile_id, telegram_user_id, telegram_chat_id, telegram_username, linked_at, last_seen_at)
       VALUES ($1, $2, $2, 'classvault_rep', now(), now())`,
      [profileId, telegramUserId],
    );
  });
}

async function setUploadState(
  profileId: string,
  courseId: string,
  title = 'Week 4 - Normalisation',
  telegramUserId = TELEGRAM_USER,
): Promise<void> {
  await withOwner(async (tx) => {
    await tx.query(
      `INSERT INTO public.telegram_bot_states (telegram_user_id, profile_id, state, payload, expires_at)
       VALUES ($1, $2, 'upload', $3::jsonb, now() + interval '20 minutes')
       ON CONFLICT (telegram_user_id) DO UPDATE
         SET profile_id = EXCLUDED.profile_id, state = EXCLUDED.state,
             payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at, updated_at = now()`,
      [
        telegramUserId,
        profileId,
        JSON.stringify({
          step: 'document',
          courseId,
          courseLabel: 'CSC401 - Database Systems',
          title,
          academicYear: '2025/2026',
          semester: 1,
        }),
      ],
    );
  });
}

async function createRepresentative(indexNumber = 'REP/001'): Promise<{
  id: string;
  courseId: string;
}> {
  const rep = await createAccount({ indexNumber, password: PASSWORD, displayName: 'Course Rep' });
  const courseId = await createCourse({ courseName: 'Database Systems', courseCode: 'CSC401' });
  await appointRepresentative(rep.id, [courseId]);
  return { id: rep.id, courseId };
}

async function materialCount(): Promise<number> {
  return withOwner(async (tx) => {
    const result = await tx.query<{ count: string }>('SELECT count(*)::text AS count FROM public.materials');
    return Number(result.rows[0]?.count ?? 0);
  });
}

async function latestMaterial(): Promise<{
  id: string;
  status: string;
  uploaded_by: string;
  course_id: string;
  storage_path: string;
  title: string;
} | null> {
  return withOwner(async (tx) => {
    const result = await tx.query<{
      id: string;
      status: string;
      uploaded_by: string;
      course_id: string;
      storage_path: string;
      title: string;
    }>(
      `SELECT id, status, uploaded_by, course_id, storage_path, title
         FROM public.materials
        ORDER BY created_at DESC
        LIMIT 1`,
    );
    return result.rows[0] ?? null;
  });
}

async function materialDetails(): Promise<{ academic_year: string; semester: number } | null> {
  return withOwner(async (tx) => {
    const result = await tx.query<{ academic_year: string; semester: number }>(
      `SELECT academic_year, semester FROM public.materials ORDER BY created_at DESC LIMIT 1`,
    );
    return result.rows[0] ?? null;
  });
}

/** Complete the /upload conversation and send one document. */
async function uploadViaBot(
  filename: string,
  bytes: Buffer,
  options: { title?: string; mime?: string; size?: number } = {},
): Promise<void> {
  downloadBytes = bytes;
  await sendText('/upload');
  await sendText('CSC401');
  await sendText(options.title ?? 'Week 4 - Normalisation');
  await sendText('2025/2026');
  await sendText('1');
  await sendDocument(filename, { mime: options.mime, size: options.size });
}

beforeAll(async () => {
  await createTestDatabase();
}, 180_000);

beforeEach(async () => {
  await clearDatabase();
  signOut();
  nextUpdateId = 1;
  sentMessages = [];
  downloadBytes = Buffer.alloc(0);
  telegramFilePath = 'documents/file.bin';

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/sendMessage')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
        sentMessages.push(body.text ?? '');
        return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/getFile')) {
        return new Response(
          JSON.stringify({ ok: true, result: { file_path: telegramFilePath, file_size: downloadBytes.length } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/file/bot')) {
        return new Response(new Uint8Array(downloadBytes), {
          status: 200,
          headers: { 'content-length': String(downloadBytes.length) },
        });
      }
      return new Response('not found', { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Telegram account linking', () => {
  it('generates a hashed one-time code and links the Telegram account', async () => {
    const rep = await createRepresentative();
    await signIn('REP/001', PASSWORD);

    const response = await linkCodeRoute(jsonRequest('http://localhost/api/telegram/link-code', {}));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { ok: boolean; code: string; expiresAt: string };
    expect(payload.ok).toBe(true);
    expect(payload.code.length).toBeGreaterThan(10);

    const stored = await withOwner(async (tx) => {
      const result = await tx.query<{ code_hash: string }>(
        `SELECT code_hash FROM public.telegram_link_codes WHERE profile_id = $1`,
        [rep.id],
      );
      return result.rows[0];
    });
    expect(stored?.code_hash).not.toBe(payload.code);
    expect(stored?.code_hash).toHaveLength(64);

    await sendText(`/link ${payload.code}`);

    const link = await withOwner(async (tx) => {
      const result = await tx.query<{ profile_id: string; telegram_user_id: string }>(
        `SELECT profile_id, telegram_user_id FROM public.telegram_account_links WHERE revoked_at IS NULL`,
      );
      return result.rows[0];
    });
    expect(link?.profile_id).toBe(rep.id);
    expect(Number(link?.telegram_user_id)).toBe(TELEGRAM_USER);
    expect(sentMessages.join('\n')).toContain('linked successfully');

    // The same code cannot be used twice.
    await sendText(`/link ${payload.code}`);
    expect(sentMessages.at(-1)).toContain('invalid or has already been used');
  });

  it('rejects an expired link code', async () => {
    const rep = await createRepresentative();
    await signIn('REP/001', PASSWORD);
    const response = await linkCodeRoute(jsonRequest('http://localhost/api/telegram/link-code', {}));
    const payload = (await response.json()) as { code: string };

    await withOwner(async (tx) => {
      await tx.query(
        `UPDATE public.telegram_link_codes SET expires_at = now() - interval '1 minute' WHERE profile_id = $1`,
        [rep.id],
      );
    });

    await sendText(`/link ${payload.code}`);
    expect(sentMessages.at(-1)).toContain('expired');

    const links = await withOwner(async (tx) => {
      const result = await tx.query('SELECT 1 FROM public.telegram_account_links WHERE revoked_at IS NULL');
      return result.rows.length;
    });
    expect(links).toBe(0);
  });

  it('does not issue link codes to ordinary students', async () => {
    await createAccount({ indexNumber: 'STU/001', password: PASSWORD, role: 'student' });
    await signIn('STU/001', PASSWORD);

    const response = await linkCodeRoute(jsonRequest('http://localhost/api/telegram/link-code', {}));
    expect(response.status).toBe(403);
  });

  it('prevents one Telegram account from linking to multiple profiles', async () => {
    const first = await createRepresentative('REP/001');
    const second = await createRepresentative('REP/002');

    await signIn('REP/001', PASSWORD);
    const firstCode = (await (await linkCodeRoute(jsonRequest('http://localhost/api/telegram/link-code', {}))).json()) as {
      code: string;
    };
    await sendText(`/link ${firstCode.code}`);

    await signIn('REP/002', PASSWORD);
    const secondCode = (await (await linkCodeRoute(jsonRequest('http://localhost/api/telegram/link-code', {}))).json()) as {
      code: string;
    };
    await sendText(`/link ${secondCode.code}`);

    expect(sentMessages.at(-1)).toContain('already linked to a different ClassVault account');
    const links = await withOwner(async (tx) => {
      const result = await tx.query<{ profile_id: string }>(
        `SELECT profile_id FROM public.telegram_account_links WHERE revoked_at IS NULL`,
      );
      return result.rows;
    });
    expect(links).toHaveLength(1);
    expect(links[0].profile_id).toBe(first.id);
    expect(second.id).not.toBe(first.id);
  });

  it('prevents one profile from linking multiple Telegram accounts', async () => {
    await createRepresentative();
    await signIn('REP/001', PASSWORD);
    const firstCode = (await (await linkCodeRoute(jsonRequest('http://localhost/api/telegram/link-code', {}))).json()) as {
      code: string;
    };
    await sendText(`/link ${firstCode.code}`);

    const secondCode = (await (await linkCodeRoute(jsonRequest('http://localhost/api/telegram/link-code', {}))).json()) as {
      code: string;
    };
    await sendText(`/link ${secondCode.code}`, 7002);

    expect(sentMessages.at(-1)).toContain('already linked to a different Telegram account');
  });

  it('unlinks the Telegram account without deleting the ClassVault profile', async () => {
    const rep = await createRepresentative();
    await linkTelegramUser(rep.id);
    await signIn('REP/001', PASSWORD);

    const statusResponse = await linkStatusRoute();
    const status = (await statusResponse.json()) as { status: { linked: boolean } };
    expect(status.status.linked).toBe(true);

    const response = await unlinkRoute();
    expect(response.status).toBe(200);

    const rows = await withOwner(async (tx) => {
      const result = await tx.query<{ revoked_at: string | null }>(
        'SELECT revoked_at FROM public.telegram_account_links WHERE profile_id = $1',
        [rep.id],
      );
      return result.rows;
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].revoked_at).not.toBeNull();
  });
});

describe('Telegram webhook security', () => {
  it('rejects requests without the correct secret token', async () => {
    const response = await webhookRoute(
      jsonRequest('http://localhost/api/webhooks/telegram', { update_id: 1 }, {
        'x-telegram-bot-api-secret-token': 'wrong-secret',
      }),
    );
    expect(response.status).toBe(401);
  });

  it('acknowledges malformed payloads without processing them', async () => {
    const response = await webhookRoute(
      new Request('http://localhost/api/webhooks/telegram', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-telegram-bot-api-secret-token': SECRET,
        },
        body: 'not-json',
      }),
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as { processed: boolean }).processed).toBe(false);
  });
});

describe('Telegram upload authorization', () => {
  it('rejects unlinked Telegram users', async () => {
    await sendText('/upload');
    expect(sentMessages.at(-1)).toContain('not linked');
  });

  it('rejects an ordinary student even if a link row exists', async () => {
    const student = await createAccount({ indexNumber: 'STU/001', password: PASSWORD, role: 'student' });
    await linkTelegramUser(student.id);

    await sendText('/upload');
    expect(sentMessages.at(-1)).toContain('Students cannot upload materials through Telegram');
  });

  it('rejects a suspended representative', async () => {
    const rep = await createRepresentative();
    await linkTelegramUser(rep.id);
    await withOwner(async (tx) => {
      await tx.query(`UPDATE public.profiles SET account_status = 'suspended' WHERE id = $1`, [rep.id]);
    });

    await sendText('/upload');
    expect(sentMessages.at(-1)).toContain('not active');
  });

  it('rejects a representative whose assignment was revoked', async () => {
    const rep = await createRepresentative();
    await linkTelegramUser(rep.id);
    await withOwner(async (tx) => {
      await tx.query(
        `UPDATE public.course_representatives SET revoked_at = now() WHERE profile_id = $1`,
        [rep.id],
      );
    });

    await sendText('/upload');
    expect(sentMessages.at(-1)).toContain('no active course assignments');
  });

  it('rejects an upload to a course the representative does not represent', async () => {
    const rep = await createRepresentative();
    const otherCourse = await createCourse({ courseName: 'Operating Systems', courseCode: 'CSC305' });
    await linkTelegramUser(rep.id);
    await setUploadState(rep.id, otherCourse);

    downloadBytes = samplePdf('unassigned');
    await sendDocument('unassigned.pdf', { mime: 'application/pdf' });

    expect(sentMessages.at(-1)).toContain('not a representative for this course');
    expect(await materialCount()).toBe(0);
  });
});

describe('Telegram document uploads', () => {
  const formats: Array<{ name: string; filename: string; mime: string; bytes: () => Buffer }> = [
    { name: 'PDF', filename: 'week4.pdf', mime: 'application/pdf', bytes: () => samplePdf('telegram') },
    {
      name: 'PPT',
      filename: 'week4.ppt',
      mime: 'application/vnd.ms-powerpoint',
      bytes: () =>
        Buffer.concat([
          Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
          Buffer.alloc(64),
        ]),
    },
    {
      name: 'PPTX',
      filename: 'week4.pptx',
      mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      bytes: () => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)]),
    },
  ];

  for (const format of formats) {
    it(`accepts a valid ${format.name} and creates a pending material`, async () => {
      const rep = await createRepresentative();
      await linkTelegramUser(rep.id);
      await uploadViaBot(format.filename, format.bytes(), { mime: format.mime });

      const material = await latestMaterial();
      expect(material).not.toBeNull();
      expect(material?.status).toBe('pending');
      expect(material?.uploaded_by).toBe(rep.id);
      expect(material?.course_id).toBe(rep.courseId);
      expect(sentMessages.at(-1)).toContain('pending administrator review');
      expect(await getStorage().exists(material?.storage_path ?? '')).toBe(true);
    });
  }

  it('rejects a file whose contents do not match its extension', async () => {
    const rep = await createRepresentative();
    await linkTelegramUser(rep.id);
    await uploadViaBot('fake.pdf', Buffer.from('this is not a pdf'), { mime: 'application/pdf' });

    expect(sentMessages.at(-1)).toContain('do not match');
    expect(await materialCount()).toBe(0);
  });

  it('rejects a suspicious Telegram file path instead of downloading it', async () => {
    const rep = await createRepresentative();
    await linkTelegramUser(rep.id);
    await sendText('/upload');
    await sendText('CSC401');
    await sendText('Week 4 - Normalisation');
    await sendText('2025/2026');
    await sendText('1');

    // A compromised or malformed Bot API response must not become a request to
    // an arbitrary URL.
    telegramFilePath = 'https://example.test/internal-metadata';
    downloadBytes = samplePdf('ssrf');
    await sendDocument('week4.pdf', { mime: 'application/pdf' });

    expect(sentMessages.at(-1)).toContain('could not be downloaded');
    expect(await materialCount()).toBe(0);
  });

  it('rejects an oversized document before downloading it', async () => {
    const rep = await createRepresentative();
    await linkTelegramUser(rep.id);
    await sendText('/upload');
    await sendText('CSC401');
    await sendText('Week 4 - Normalisation');
    await sendText('2025/2026');
    await sendText('1');
    await sendDocument('huge.pdf', { mime: 'application/pdf', size: 21 * 1024 * 1024 });

    expect(sentMessages.at(-1)).toContain('too large');
    expect(await materialCount()).toBe(0);
  });

  it('processes a duplicate Telegram update only once', async () => {
    const rep = await createRepresentative();
    await linkTelegramUser(rep.id);
    await sendText('/upload');
    await sendText('CSC401');
    await sendText('Week 4 - Normalisation');
    await sendText('2025/2026');
    await sendText('1');

    downloadBytes = samplePdf('duplicate');
    const update = documentUpdate('week4.pdf', { mime: 'application/pdf' });
    const first = await sendWebhook(update);
    const second = await sendWebhook(update);

    expect(first.body.processed).toBe(true);
    expect(second.body.ignored).toBe(true);
    expect(await materialCount()).toBe(1);
  });

  it('removes the stored object when the database insert fails', async () => {
    const rep = await createRepresentative();
    await linkTelegramUser(rep.id);
    await uploadViaBot('week4.pdf', samplePdf('first'), { mime: 'application/pdf', title: 'Week 4 - Normalisation' });
    expect(await materialCount()).toBe(1);

    const storage = getStorage();
    const removeSpy = vi.spyOn(storage, 'remove');

    await uploadViaBot('week4.pdf', samplePdf('second'), { mime: 'application/pdf', title: 'Week 4 - Normalisation' });

    expect(await materialCount()).toBe(1);
    expect(removeSpy).toHaveBeenCalled();
    const removedPath = removeSpy.mock.calls.at(-1)?.[0] ?? '';
    expect(removedPath).toContain('materials/');
    removeSpy.mockRestore();
  });
});

describe('Telegram smart upload detection', () => {
  it('uploads a document directly when the filename identifies the course', async () => {
    const rep = await createRepresentative();
    await linkTelegramUser(rep.id);
    downloadBytes = samplePdf('detected');

    await sendDocument('CSC401_Lecture_4_2025-2026_Sem2.pdf', { mime: 'application/pdf' });

    const material = await latestMaterial();
    expect(material?.course_id).toBe(rep.courseId);
    expect(material?.title).toBe('Lecture 4');
    expect(material?.status).toBe('pending');
    expect(await materialDetails()).toEqual({ academic_year: '2025/2026', semester: 2 });
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toContain('pending administrator review');
  });

  it('uses the caption as the title and the course record for year and semester', async () => {
    const rep = await createRepresentative();
    await linkTelegramUser(rep.id);
    downloadBytes = samplePdf('caption');

    await sendDocument('CSC401.pdf', { mime: 'application/pdf', caption: 'Normalisation revision slides' });

    const material = await latestMaterial();
    expect(material?.title).toBe('Normalisation revision slides');
    expect(await materialDetails()).toEqual({ academic_year: '2024/2025', semester: 1 });
  });

  it('uploads without questions when the representative has only one course', async () => {
    const rep = await createRepresentative();
    await linkTelegramUser(rep.id);
    downloadBytes = samplePdf('single-course');

    await sendDocument('week4.pdf', { mime: 'application/pdf' });

    expect((await latestMaterial())?.course_id).toBe(rep.courseId);
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toContain('pending administrator review');
  });

  it('asks one confirmation when the course match is ambiguous', async () => {
    const rep = await createRepresentative();
    const secondCourse = await createCourse({ courseName: 'Operating Systems', courseCode: 'CSC305' });
    await appointRepresentative(rep.id, [rep.courseId, secondCourse]);
    await linkTelegramUser(rep.id);
    downloadBytes = samplePdf('ambiguous');

    await sendDocument('CSC401_CSC305_slides.pdf', { mime: 'application/pdf' });

    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toContain('Reply 1 to upload it');

    await sendText('1');

    expect(sentMessages.at(-1)).toContain('pending administrator review');
    expect((await latestMaterial())?.course_id).toBe(rep.courseId);
  });

  it('asks for the course once, then uploads the retained file without more questions', async () => {
    const rep = await createRepresentative();
    const secondCourse = await createCourse({ courseName: 'Operating Systems', courseCode: 'CSC305' });
    await appointRepresentative(rep.id, [rep.courseId, secondCourse]);
    await linkTelegramUser(rep.id);
    downloadBytes = samplePdf('retained');

    await sendDocument('week4.pdf', { mime: 'application/pdf' });

    expect(sentMessages[0]).toContain("couldn't detect the course");

    await sendText('CSC401');

    expect(sentMessages.at(-1)).toContain('pending administrator review');
    expect((await latestMaterial())?.course_id).toBe(rep.courseId);
    expect(await getStorage().exists((await latestMaterial())?.storage_path ?? '')).toBe(true);
  });
});

describe('Telegram submissions use the existing moderation workflow', () => {
  async function createPendingMaterial(): Promise<string> {
    const rep = await createRepresentative();
    await linkTelegramUser(rep.id);
    await uploadViaBot('week4.pdf', samplePdf('moderation'), { mime: 'application/pdf' });
    const material = await latestMaterial();
    expect(material?.status).toBe('pending');
    return material?.id ?? '';
  }

  it('lets an administrator approve a Telegram submission', async () => {
    const materialId = await createPendingMaterial();
    await createAccount({ indexNumber: 'ADMIN/001', password: PASSWORD, role: 'admin' });
    await signIn('ADMIN/001', PASSWORD);

    const response = await approveRoute(
      jsonRequest('http://localhost/api/materials/approve', { note: 'Looks good' }),
      { params: Promise.resolve({ id: materialId }) },
    );
    expect(response.status).toBe(200);

    const material = await latestMaterial();
    expect(material?.status).toBe('approved');
  });

  it('lets an administrator reject a Telegram submission with feedback', async () => {
    const materialId = await createPendingMaterial();
    await createAccount({ indexNumber: 'ADMIN/001', password: PASSWORD, role: 'admin' });
    await signIn('ADMIN/001', PASSWORD);

    const response = await rejectRoute(
      jsonRequest('http://localhost/api/materials/reject', { feedback: 'Wrong course' }),
      { params: Promise.resolve({ id: materialId }) },
    );
    expect(response.status).toBe(200);

    const material = await latestMaterial();
    expect(material?.status).toBe('rejected');
  });
});
