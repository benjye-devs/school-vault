import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { ensurePdfPolyfills } from '@/server/pdf-polyfills';
import { withActor } from '@/server/db/client';
import { badRequest, isAppError, serviceUnavailable } from '@/server/errors';
import { aiConfigured, runAiStructured } from '@/server/ai/provider';
import { canonicalMime } from '@/server/materials/file-policy';
import { logServerError } from '@/server/logging';
import { getStorage } from '@/server/storage';
import { validateTimetableUpload } from '@/server/timetables/file-policy';
import type { Actor } from '@/lib/types';
import type {
  ExtractedTimetableEntry,
  PersonalTimetableEntry,
  PersonalTimetableUpload,
  PersonalTimetableUploadStatus,
} from '@/lib/types';

const DAY_ALIASES: Array<[string, number]> = [
  ['monday', 0],
  ['mon', 0],
  ['tuesday', 1],
  ['tue', 1],
  ['tues', 1],
  ['wednesday', 2],
  ['wed', 2],
  ['thursday', 3],
  ['thu', 3],
  ['thur', 3],
  ['thurs', 3],
  ['friday', 4],
  ['fri', 4],
  ['saturday', 5],
  ['sat', 5],
  ['sunday', 6],
  ['sun', 6],
];

const TIME_RANGE_RE =
  /\b(\d{1,2}[:.]\d{2}(?:\s*(?:am|pm))?)\s*(?:-|–|—|to)\s*(\d{1,2}[:.]\d{2}(?:\s*(?:am|pm))?)\b/i;

const COURSE_CODE_RE = /\b([A-Z]{2,5}\s?\d{2,4}[A-Z]?)\b/;

const VENUE_RE =
  /\b(Room|Lab|Laboratory|Hall|Lecture\s*Theatre|LT|Block|Venue|Auditorium|Theatre)\s*[:#-]?\s*([A-Za-z0-9]+(?:\s+(?!Dr|Mr|Mrs|Ms|Prof|Professor)[A-Za-z0-9]+)?)/i;

const LECTURER_RE =
  /\b(Dr|Mr|Mrs|Ms|Prof|Professor)\.?\s+[A-Z][A-Za-z .'-]{2,40}/i;

function cleanLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function findDay(value: string): number | null {
  const lower = value.toLowerCase();
  const aliases = [...DAY_ALIASES].sort((a, b) => b[0].length - a[0].length);
  for (const [alias, day] of aliases) {
    const pattern = new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (pattern.test(lower)) return day;
  }
  return null;
}

function normaliseTimeToken(token: string): string | null {
  const match = token.trim().match(/^(\d{1,2})[:.](\d{2})\s*(am|pm)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = match[3]?.toLowerCase();
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'pm' && hour !== 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
  } else if (hour > 23) {
    return null;
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function parseTimeRange(line: string): { start: string; end: string } | null {
  const match = line.match(TIME_RANGE_RE);
  if (!match) return null;
  const start = normaliseTimeToken(match[1]);
  const end = normaliseTimeToken(match[2]);
  if (!start || !end || end <= start) return null;
  return { start, end };
}

function extractVenue(line: string): string | null {
  const match = line.match(VENUE_RE);
  if (!match) return null;
  const venue = `${match[1]} ${match[2]}`.replace(/\s+/g, ' ').trim();
  return venue.length > 2 ? venue.slice(0, 120) : null;
}

function extractLecturer(line: string): string | null {
  const match = line.match(LECTURER_RE);
  if (!match) return null;
  return match[0].replace(/\s+/g, ' ').trim().slice(0, 120);
}

function extractCourseCode(line: string): string | null {
  const match = line.match(COURSE_CODE_RE);
  if (!match) return null;
  return match[1].replace(/\s+/g, ' ').trim().slice(0, 40);
}

function stripExtractedFragments(line: string, timeRange: { start: string; end: string }): string {
  let value = line;
  value = value.replace(TIME_RANGE_RE, ' ');
  const code = value.match(COURSE_CODE_RE)?.[1];
  if (code) value = value.replace(code, ' ');
  const venue = extractVenue(line);
  if (venue) value = value.replace(venue, ' ');
  const lecturer = extractLecturer(line);
  if (lecturer) value = value.replace(lecturer, ' ');
  for (const [alias] of DAY_ALIASES) {
    value = value.replace(new RegExp(`\\b${alias}\\b`, 'gi'), ' ');
  }
  return cleanLine(value);
}

function parseEntries(text: string): { entries: ExtractedTimetableEntry[]; warnings: string[] } {
  const warnings: string[] = [];
  const lines = text
    .split(/\r?\n/)
    .map(cleanLine)
    .filter(Boolean);

  let currentDay: number | null = null;
  const raw: ExtractedTimetableEntry[] = [];

  for (const line of lines) {
    const dayInLine = findDay(line);
    const timeRange = parseTimeRange(line);

    if (dayInLine !== null && !timeRange) {
      currentDay = dayInLine;
      continue;
    }

    if (!timeRange) continue;
    const day = dayInLine ?? currentDay;
    if (day === null) continue;

    const code = extractCourseCode(line);
    const venue = extractVenue(line);
    const lecturer = extractLecturer(line);
    const title = stripExtractedFragments(line, timeRange);
    const uncertain = !title || title.length < 3 || !code || !venue;

    raw.push({
      dayOfWeek: day,
      startTime: timeRange.start,
      endTime: timeRange.end,
      courseCode: code,
      courseTitle: title || 'Untitled class',
      venue,
      lecturer,
      uncertain,
      confidence: uncertain ? 0.55 : 0.82,
    });
  }

  // Remove exact duplicates produced by OCR noise.
  const seen = new Set<string>();
  const entries: ExtractedTimetableEntry[] = [];
  for (const entry of raw) {
    const key = `${entry.dayOfWeek}|${entry.startTime}|${entry.endTime}|${entry.courseCode}|${entry.courseTitle}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(entry);
  }

  // Detect overlaps.
  const byDay = new Map<number, ExtractedTimetableEntry[]>();
  for (const entry of entries) {
    const list = byDay.get(entry.dayOfWeek) ?? [];
    list.push(entry);
    byDay.set(entry.dayOfWeek, list);
  }
  for (const [day, list] of byDay) {
    list.sort((a, b) => a.startTime.localeCompare(b.startTime));
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        if (list[i].endTime > list[j].startTime && list[j].endTime > list[i].startTime) {
          warnings.push(`Overlapping classes detected on day ${day + 1}.`);
        }
      }
    }
  }

  if (entries.length === 0) {
    warnings.push('No structured classes could be extracted. Please review and add entries manually.');
  }

  return { entries, warnings: [...new Set(warnings)] };
}

function toDbEntry(row: any): PersonalTimetableEntry {
  return {
    id: row.id,
    profileId: row.profile_id,
    uploadId: row.upload_id,
    dayOfWeek: Number(row.day_of_week),
    startTime: String(row.start_time).slice(0, 5),
    endTime: String(row.end_time).slice(0, 5),
    courseCode: row.course_code,
    courseTitle: row.course_title,
    venue: row.venue,
    lecturer: row.lecturer,
    uncertain: Boolean(row.uncertain),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

function toDbUpload(row: any): PersonalTimetableUpload {
  return {
    id: row.id,
    profileId: row.profile_id,
    storagePath: row.storage_path,
    originalFilename: row.original_filename,
    fileType: row.file_type,
    fileSize: Number(row.file_size),
    status: row.status as PersonalTimetableUploadStatus,
    extractedEntries: Array.isArray(row.extracted_entries) ? row.extracted_entries : [],
    warnings: Array.isArray(row.warnings) ? row.warnings : [],
    errorMessage: row.error_message,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

export function validateEntryInput(input: {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  courseTitle: string;
  courseCode?: string | null;
  venue?: string | null;
  lecturer?: string | null;
  uncertain?: boolean;
}): {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  courseTitle: string;
  courseCode: string | null;
  venue: string | null;
  lecturer: string | null;
  uncertain: boolean;
} {
  const dayOfWeek = Number(input.dayOfWeek);
  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
    throw badRequest('Please choose a valid day of the week.');
  }
  const startTime = normaliseTimeToken(input.startTime);
  const endTime = normaliseTimeToken(input.endTime);
  if (!startTime) throw badRequest('Please provide a valid start time.');
  if (!endTime) throw badRequest('Please provide a valid end time.');
  if (endTime <= startTime) throw badRequest('End time must be after start time.');
  const courseTitle = String(input.courseTitle ?? '').trim();
  if (!courseTitle) throw badRequest('Please provide a course title.');
  if (courseTitle.length > 200) throw badRequest('Course title is too long.');
  const courseCode = input.courseCode == null ? null : String(input.courseCode).trim().slice(0, 40) || null;
  const venue = input.venue == null ? null : String(input.venue).trim().slice(0, 120) || null;
  const lecturer = input.lecturer == null ? null : String(input.lecturer).trim().slice(0, 120) || null;
  return {
    dayOfWeek,
    startTime,
    endTime,
    courseTitle,
    courseCode,
    venue,
    lecturer,
    uncertain: Boolean(input.uncertain),
  };
}

export async function getPersonalTimetable(actor: Actor): Promise<{
  entries: PersonalTimetableEntry[];
  latestUpload: PersonalTimetableUpload | null;
  lastUpdatedAt: string | null;
}> {
  return withActor(actor.id, async (tx) => {
    const entriesResult = await tx.query(
      `SELECT * FROM public.student_timetable_entries WHERE profile_id = $1 ORDER BY day_of_week, start_time`,
      [actor.id],
    );
    const uploadResult = await tx.query(
      `SELECT * FROM public.student_timetable_uploads WHERE profile_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [actor.id],
    );
    const entries = entriesResult.rows.map(toDbEntry);
    const latestUpload = uploadResult.rows[0] ? toDbUpload(uploadResult.rows[0]) : null;
    const lastUpdatedAt =
      entries.length > 0
        ? entries.reduce((latest, entry) => (entry.updatedAt > latest ? entry.updatedAt : latest), entries[0].updatedAt)
        : latestUpload?.updatedAt ?? null;
    return { entries, latestUpload, lastUpdatedAt };
  });
}

const MAX_TIMETABLE_EXTRACT_BYTES = 4 * 1024 * 1024; // 4 MB (within Vercel serverless payload limit)
const OCR_TIMEOUT_MS = 25_000;

const aiEntrySchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: z.string(),
  endTime: z.string(),
  courseCode: z.string().nullable().optional(),
  courseTitle: z.string(),
  venue: z.string().nullable().optional(),
  lecturer: z.string().nullable().optional(),
  uncertain: z.boolean().optional(),
});

const aiTimetableSchema = z.object({
  entries: z.array(aiEntrySchema).default([]),
  warnings: z.array(z.string()).default([]),
});

const TIMETABLE_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['entries', 'warnings'],
  properties: {
    entries: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['dayOfWeek', 'startTime', 'endTime', 'courseCode', 'courseTitle', 'venue', 'lecturer', 'uncertain'],
        properties: {
          dayOfWeek: { type: 'integer', minimum: 0, maximum: 6 },
          startTime: { type: 'string' },
          endTime: { type: 'string' },
          courseCode: { type: ['string', 'null'] },
          courseTitle: { type: 'string' },
          venue: { type: ['string', 'null'] },
          lecturer: { type: ['string', 'null'] },
          uncertain: { type: 'boolean' },
        },
      },
    },
    warnings: { type: 'array', items: { type: 'string' } },
  },
} as const;

function stripPdfPageMarkers(text: string): string {
  return text.replace(/(?:^|\n)\s*--\s*\d+\s+of\s+\d+\s*--\s*(?:\n|$)/g, '\n').trim();
}

function finalizeEntries(
  raw: ExtractedTimetableEntry[],
  extraWarnings: string[] = [],
): { entries: ExtractedTimetableEntry[]; warnings: string[] } {
  const warnings = [...extraWarnings];
  const seen = new Set<string>();
  const entries: ExtractedTimetableEntry[] = [];
  for (const entry of raw) {
    const key = `${entry.dayOfWeek}|${entry.startTime}|${entry.endTime}|${entry.courseCode}|${entry.courseTitle}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(entry);
  }

  const byDay = new Map<number, ExtractedTimetableEntry[]>();
  for (const entry of entries) {
    const list = byDay.get(entry.dayOfWeek) ?? [];
    list.push(entry);
    byDay.set(entry.dayOfWeek, list);
  }
  for (const [day, list] of byDay) {
    list.sort((a, b) => a.startTime.localeCompare(b.startTime));
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        if (list[i].endTime > list[j].startTime && list[j].endTime > list[i].startTime) {
          warnings.push(`Overlapping classes detected on day ${day + 1}.`);
        }
      }
    }
  }

  if (entries.length === 0 && warnings.length === 0) {
    warnings.push('No structured classes could be extracted. Please review and add entries manually.');
  }

  return { entries, warnings: [...new Set(warnings)] };
}

async function extractWithAi(
  actor: Actor,
  extension: string,
  buffer: Buffer,
): Promise<{ entries: ExtractedTimetableEntry[]; warnings: string[] }> {
  return extractTimetableEntriesFromBuffer(actor, extension, buffer);
}

/**
 * Structured timetable extraction from any supported document buffer.
 * Shared by personal uploads and the official published timetable:
 * PDFs contribute their text layer, images go to the AI vision block,
 * Office documents contribute their outline text, and spreadsheets are
 * flattened cell-by-cell.
 */
export async function extractTimetableEntriesFromBuffer(
  actor: Actor,
  extension: string,
  buffer: Buffer,
): Promise<{ entries: ExtractedTimetableEntry[]; warnings: string[] }> {
  // The AI provider accepts images directly, but not PDF files, so PDFs go
  // through text extraction first. A scanned PDF with no text layer throws
  // here and the caller falls back to its existing manual-review warning.
  let input: Array<
    | { type: 'image'; data: string; mime_type: string }
    | { type: 'text'; text: string }
  >;
  if (extension === 'pdf') {
    ensurePdfPolyfills();
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const result = await parser.getText();
      const text = stripPdfPageMarkers(String(result?.text ?? ''));
      if (!text) {
        throw new Error('Timetable PDF has no extractable text layer.');
      }
      input = [
        {
          type: 'text',
          text: `Timetable text extracted from the uploaded PDF:\n\n${text}\n\nExtract all scheduled classes into the JSON schema.`,
        },
      ];
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  } else if (['png', 'jpg', 'jpeg', 'webp'].includes(extension)) {
    input = [
      {
        type: 'image',
        data: buffer.toString('base64'),
        mime_type: canonicalMime(extension),
      },
      { type: 'text', text: 'Extract all scheduled classes into the JSON schema.' },
    ];
  } else if (['ppt', 'pptx', 'odp', 'doc', 'docx', 'odt'].includes(extension)) {
    const { readOfficeOutline } = await import('@/server/materials/office-preview');
    const outline = readOfficeOutline(buffer, extension);
    const text = outline
      ? outline.kind === 'slides'
        ? outline.slides
            .map((slide) => [slide.title, ...slide.paragraphs].filter(Boolean).join('\n'))
            .join('\n\n')
        : outline.paragraphs.join('\n')
      : '';
    if (!text.trim()) {
      throw new Error('Timetable document has no readable text.');
    }
    input = [
      {
        type: 'text',
        text: `Timetable text extracted from the uploaded document:\n\n${text}\n\nExtract all scheduled classes into the JSON schema.`,
      },
    ];
  } else if (['xlsx', 'xls', 'csv'].includes(extension)) {
    let text: string;
    if (extension === 'csv') {
      text = buffer.toString('utf8');
    } else {
      const { default: ExcelJS } = await import('exceljs');
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as never);
      const lines: string[] = [];
      workbook.eachSheet((sheet) => {
        sheet.eachRow({ includeEmpty: false }, (row) => {
          const values = Array.isArray(row.values) ? row.values.slice(1) : [];
          const line = values
            .map((value) => {
              if (value === null || value === undefined) return '';
              if (typeof value === 'object') {
                if ('text' in value && typeof value.text === 'string') return value.text;
                if ('result' in value && value.result !== undefined) return String(value.result);
                return '';
              }
              return String(value);
            })
            .filter(Boolean)
            .join(' | ');
          if (line.trim()) lines.push(line);
        });
      });
      text = lines.join('\n');
    }
    if (!text.trim()) {
      throw new Error('Timetable spreadsheet has no readable text.');
    }
    input = [
      {
        type: 'text',
        text: `Timetable text extracted from the uploaded spreadsheet:\n\n${text}\n\nExtract all scheduled classes into the JSON schema.`,
      },
    ];
  } else {
    throw badRequest('Unsupported timetable file type for extraction.');
  }

  const parsed = await runAiStructured({
    actor,
    operation: 'timetable_extract',
    systemInstruction:
      'Extract university class timetable entries from the attached image or the extracted PDF text. ' +
      'Map Monday=0, Tuesday=1, Wednesday=2, Thursday=3, Friday=4, Saturday=5, Sunday=6. ' +
      'Use 24-hour HH:MM times. Set uncertain=true if any field is hard to read. ' +
      'Return only classes clearly visible in the timetable.',
    input,
    responseSchema: TIMETABLE_RESPONSE_SCHEMA,}, undefined, (val) => aiTimetableSchema.parse(val));
  const raw: ExtractedTimetableEntry[] = [];
  for (const item of parsed.entries) {
    const startTime = normaliseTimeToken(item.startTime);
    const endTime = normaliseTimeToken(item.endTime);
    if (!startTime || !endTime || endTime <= startTime) continue;
    const courseTitle = cleanLine(item.courseTitle).slice(0, 200);
    if (!courseTitle) continue;
    raw.push({
      dayOfWeek: item.dayOfWeek,
      startTime,
      endTime,
      courseCode: item.courseCode ? cleanLine(item.courseCode).slice(0, 40) || null : null,
      courseTitle,
      venue: item.venue ? cleanLine(item.venue).slice(0, 120) || null : null,
      lecturer: item.lecturer ? cleanLine(item.lecturer).slice(0, 120) || null : null,
      uncertain: Boolean(item.uncertain),
      confidence: item.uncertain ? 0.6 : 0.9,
    });
  }
  return finalizeEntries(raw, parsed.warnings);
}

function resolveTesseractWorkerPath(): string | undefined {
  try {
    const req = createRequire(import.meta.url);
    return req.resolve('tesseract.js/src/worker-script/node/index.js');
  } catch {
    const fallback = path.join(process.cwd(), 'node_modules', 'tesseract.js', 'src', 'worker-script', 'node', 'index.js');
    return existsSync(fallback) ? fallback : undefined;
  }
}

async function extractText(file: File, buffer: Buffer): Promise<string> {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (extension === 'pdf') {
    if (!buffer.subarray(0, 1024).toString('latin1').includes('%PDF-')) {
      throw badRequest('This file is not a valid PDF or is corrupted.');
    }
    ensurePdfPolyfills();
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const result = await parser.getText();
      return stripPdfPageMarkers(String(result?.text ?? ''));
    } catch (error) {
      if (isAppError(error)) throw error;
      throw badRequest('Could not read text from this PDF. Please upload a valid PDF or an image of the timetable.');
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  }
  if (['png', 'jpg', 'jpeg'].includes(extension)) {
    const { createWorker } = await import('tesseract.js');
    const cachePath = path.join(tmpdir(), 'tesseract');
    mkdirSync(cachePath, { recursive: true });
    const workerPath = resolveTesseractWorkerPath();

    let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const ocrTask = async (): Promise<string> => {
        worker = await createWorker('eng', undefined, {
          ...(workerPath ? { workerPath } : {}),
          cachePath,
          errorHandler: () => undefined,
        });
        const result = await worker.recognize(buffer);
        return String(result?.data?.text ?? '').trim();
      };

      const text = await Promise.race([
        ocrTask(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(serviceUnavailable('OCR timed out. Please try a smaller or clearer image.')),
            OCR_TIMEOUT_MS,
          );
        }),
      ]);

      if (!text) throw badRequest('No readable text was found in this image.');
      return text;
    } catch (error) {
      if (isAppError(error)) throw error;
      throw badRequest('Could not extract text from this image. Please try a clearer image or add entries manually.');
    } finally {
      if (timer) clearTimeout(timer);
      if (worker) {
        await Promise.race([
          (worker as Awaited<ReturnType<typeof createWorker>>).terminate().catch(() => undefined),
          new Promise((resolve) => setTimeout(resolve, 2000)),
        ]);
      }
    }
  }
  throw badRequest('Unsupported file type. Upload a JPG, JPEG, PNG, or PDF timetable.');
}

export async function extractPersonalTimetable(
  actor: Actor,
  file: File,
): Promise<{ upload: PersonalTimetableUpload; entries: ExtractedTimetableEntry[]; warnings: string[] }> {
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length === 0) {
    throw badRequest('The uploaded timetable file is empty.');
  }
  if (buffer.length > MAX_TIMETABLE_EXTRACT_BYTES) {
    throw badRequest('Timetable file is too large for automatic extraction (maximum 4 MB). Please compress the file or add classes manually.');
  }
  validateTimetableUpload({
    filename: file.name,
    declaredType: file.type || null,
    size: file.size,
    bytes: buffer,
  });
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (extension === 'pdf' && !buffer.subarray(0, 1024).toString('latin1').includes('%PDF-')) {
    throw badRequest('This file is not a valid PDF or is corrupted.');
  }
  if (!['pdf', 'png', 'jpg', 'jpeg'].includes(extension)) {
    throw badRequest('Unsupported file type. Upload a JPG, JPEG, PNG, or PDF timetable.');
  }

  const storagePath = `student-timetables/${actor.id}/${randomUUID()}/${file.name}`;
  const storage = getStorage();
  await storage.put(storagePath, buffer, file.type || 'application/octet-stream');

  let uploadRow: any;
  try {
    let extracted: { entries: ExtractedTimetableEntry[]; warnings: string[] } | null = null;
    if (aiConfigured()) {
      try {
        extracted = await extractWithAi(actor, extension, buffer);
      } catch (aiError) {
        logServerError(aiError, { event: 'timetable_ai_extract_fallback' });
      }
    }

    if (!extracted) {
      const text = await extractText(file, buffer);
      extracted = text
        ? parseEntries(text)
        : {
            entries: [],
            warnings: [
              'This PDF does not contain extractable text. Please upload an image of the timetable or add entries manually.',
            ],
          };
    }

    const { entries, warnings } = extracted;

    uploadRow = await withActor(actor.id, async (tx) => {
      const result = await tx.query(
        `INSERT INTO public.student_timetable_uploads
           (profile_id, storage_path, original_filename, file_type, file_size, status, extracted_entries, warnings)
         VALUES ($1,$2,$3,$4,$5,'review_required',$6,$7)
         RETURNING *`,
        [actor.id, storagePath, file.name, file.type || 'application/octet-stream', file.size, JSON.stringify(entries), JSON.stringify(warnings)],
      );
      return result.rows[0];
    });

    return { upload: toDbUpload(uploadRow), entries, warnings };
  } catch (error) {
    await withActor(actor.id, async (tx) => {
      await tx.query(
        `INSERT INTO public.student_timetable_uploads
           (profile_id, storage_path, original_filename, file_type, file_size, status, extracted_entries, warnings, error_message)
         VALUES ($1,$2,$3,$4,$5,'failed','[]'::jsonb,'[]'::jsonb,$6)`,
        [actor.id, storagePath, file.name, file.type || 'application/octet-stream', file.size, error instanceof Error ? error.message : 'Extraction failed.'],
      );
    }).catch(() => undefined);
    throw error;
  }
}

export async function confirmPersonalTimetable(
  actor: Actor,
  uploadId: string,
  entries: Array<{
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    courseTitle: string;
    courseCode?: string | null;
    venue?: string | null;
    lecturer?: string | null;
    uncertain?: boolean;
  }>,
): Promise<PersonalTimetableEntry[]> {
  const validated = entries.map((entry) => validateEntryInput(entry));

  return withActor(actor.id, async (tx) => {
    const uploadResult = await tx.query(
      `SELECT id FROM public.student_timetable_uploads WHERE id = $1 AND profile_id = $2`,
      [uploadId, actor.id],
    );
    if (!uploadResult.rows[0]) throw badRequest('That timetable upload could not be found.');

    await tx.query(`DELETE FROM public.student_timetable_entries WHERE profile_id = $1`, [actor.id]);

    const inserted: PersonalTimetableEntry[] = [];
    for (const entry of validated) {
      const result = await tx.query(
        `INSERT INTO public.student_timetable_entries
           (profile_id, upload_id, day_of_week, start_time, end_time, course_code, course_title, venue, lecturer, uncertain)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING *`,
        [
          actor.id,
          uploadId,
          entry.dayOfWeek,
          entry.startTime,
          entry.endTime,
          entry.courseCode,
          entry.courseTitle,
          entry.venue,
          entry.lecturer,
          entry.uncertain,
        ],
      );
      inserted.push(toDbEntry(result.rows[0]));
    }

    await tx.query(
      `UPDATE public.student_timetable_uploads SET status = 'saved', updated_at = now() WHERE id = $1`,
      [uploadId],
    );

    return inserted;
  });
}

export async function addPersonalTimetableEntry(
  actor: Actor,
  input: Parameters<typeof validateEntryInput>[0],
): Promise<PersonalTimetableEntry> {
  const entry = validateEntryInput(input);
  return withActor(actor.id, async (tx) => {
    const result = await tx.query(
      `INSERT INTO public.student_timetable_entries
         (profile_id, day_of_week, start_time, end_time, course_code, course_title, venue, lecturer, uncertain)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING *`,
      [actor.id, entry.dayOfWeek, entry.startTime, entry.endTime, entry.courseCode, entry.courseTitle, entry.venue, entry.lecturer, entry.uncertain],
    );
    return toDbEntry(result.rows[0]);
  });
}

export async function updatePersonalTimetableEntry(
  actor: Actor,
  entryId: string,
  input: Partial<Parameters<typeof validateEntryInput>[0]>,
): Promise<PersonalTimetableEntry> {
  return withActor(actor.id, async (tx) => {
    const existing = await tx.query(
      `SELECT * FROM public.student_timetable_entries WHERE id = $1 AND profile_id = $2`,
      [entryId, actor.id],
    );
    if (!existing.rows[0]) throw badRequest('That timetable entry could not be found.');
    const current = toDbEntry(existing.rows[0]);
    const merged = validateEntryInput({
      dayOfWeek: input.dayOfWeek ?? current.dayOfWeek,
      startTime: input.startTime ?? current.startTime,
      endTime: input.endTime ?? current.endTime,
      courseTitle: input.courseTitle ?? current.courseTitle,
      courseCode: input.courseCode ?? current.courseCode,
      venue: input.venue ?? current.venue,
      lecturer: input.lecturer ?? current.lecturer,
      uncertain: input.uncertain ?? current.uncertain,
    });
    const result = await tx.query(
      `UPDATE public.student_timetable_entries
          SET day_of_week = $3, start_time = $4, end_time = $5, course_code = $6,
              course_title = $7, venue = $8, lecturer = $9, uncertain = $10, updated_at = now()
        WHERE id = $1 AND profile_id = $2
        RETURNING *`,
      [entryId, actor.id, merged.dayOfWeek, merged.startTime, merged.endTime, merged.courseCode, merged.courseTitle, merged.venue, merged.lecturer, merged.uncertain],
    );
    return toDbEntry(result.rows[0]);
  });
}

export async function deletePersonalTimetableEntry(actor: Actor, entryId: string): Promise<void> {
  await withActor(actor.id, async (tx) => {
    const result = await tx.query(
      `DELETE FROM public.student_timetable_entries WHERE id = $1 AND profile_id = $2`,
      [entryId, actor.id],
    );
    if (result.rowCount === 0) throw badRequest('That timetable entry could not be found.');
  });
}

// Exported for unit tests.
export { parseEntries as parseTimetableText };