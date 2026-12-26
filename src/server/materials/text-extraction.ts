/**
 * Turn an uploaded lecture into text with stable page/slide references.
 *
 * PDFs are read page by page, PowerPoint and Word files slide by slide through
 * the existing `readOfficeOutline` reader, and spreadsheets sheet by sheet.
 * A scanned PDF with no text layer (or an image/video) is handed to the AI provider as
 * a media block instead of pretending the extraction succeeded.
 *
 * No macro, external relationship or embedded object is ever executed.
 */
import { ensurePdfPolyfills } from '@/server/pdf-polyfills';
import { env } from '@/lib/env';
import type { Material } from '@/lib/types';
import { badRequest } from '@/server/errors';
import type { AiMediaBlock } from '@/server/ai/provider';
import { canonicalMime, isVideoExtension } from './file-policy';
import { readOfficeOutline } from './office-preview';

export interface SourceChunk {
  /** Human-readable reference, e.g. `Page 4` or `Slide 7`. */
  ref: string;
  text: string;
}

export type StudySource =
  | {
      kind: 'text';
      chunks: SourceChunk[];
      totalChars: number;
      truncated: boolean;
      pageCount: number | null;
      slideCount: number | null;
      label: string;
    }
  | {
      kind: 'media';
      media: AiMediaBlock;
      label: string;
      reason: string;
    };

const MIN_PDF_TEXT_CHARS = 40;
const TARGET_CHUNK_CHARS = 6_000;

function extensionOf(filename: string): string {
  return filename.split('.').pop()?.toLowerCase() ?? '';
}

function cleanText(value: string): string {
  return value
    .replace(/\u0000/g, '')
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Split an over-long page or section while keeping its reference. */
function addChunk(chunks: SourceChunk[], ref: string, text: string): void {
  const cleaned = cleanText(text);
  if (!cleaned) return;

  if (cleaned.length <= TARGET_CHUNK_CHARS) {
    chunks.push({ ref, text: cleaned });
    return;
  }

  let offset = 0;
  let part = 1;
  while (offset < cleaned.length) {
    const slice = cleaned.slice(offset, offset + TARGET_CHUNK_CHARS);
    chunks.push({ ref: `${ref} (part ${part})`, text: slice.trim() });
    offset += TARGET_CHUNK_CHARS;
    part += 1;
  }
}

function finishText(
  chunks: SourceChunk[],
  extras: { pageCount?: number | null; slideCount?: number | null; label: string },
  alreadyTruncated = false,
): StudySource {
  const maxChars = env.aiMaxInputChars;
  let totalChars = 0;
  let truncated = alreadyTruncated;
  const limited: SourceChunk[] = [];

  for (const chunk of chunks) {
    if (totalChars >= maxChars) {
      truncated = true;
      break;
    }
    const remaining = maxChars - totalChars;
    if (chunk.text.length > remaining) {
      limited.push({ ref: chunk.ref, text: chunk.text.slice(0, remaining).trim() });
      totalChars += remaining;
      truncated = true;
      break;
    }
    limited.push(chunk);
    totalChars += chunk.text.length;
  }

  return {
    kind: 'text',
    chunks: limited,
    totalChars,
    truncated,
    pageCount: extras.pageCount ?? null,
    slideCount: extras.slideCount ?? null,
    label: extras.label,
  };
}

function mediaSource(bytes: Buffer, extension: string, reason: string): StudySource {
  const mimeType = canonicalMime(extension);
  const data = bytes.toString('base64');

  if (extension === 'jpg' || extension === 'jpeg' || extension === 'png') {
    return { kind: 'media', media: { type: 'image', data, mime_type: mimeType }, label: 'image', reason };
  }
  if (isVideoExtension(extension)) {
    return { kind: 'media', media: { type: 'video', data, mime_type: mimeType }, label: 'video', reason };
  }
  return { kind: 'media', media: { type: 'document', data, mime_type: mimeType }, label: 'document', reason };
}

async function readPdf(bytes: Buffer): Promise<StudySource> {
  if (!bytes.subarray(0, 1024).toString('latin1').includes('%PDF-')) {
    throw badRequest('This file is not a valid PDF or is corrupted.');
  }

  ensurePdfPolyfills();
  const { PDFParse } = await import('pdf-parse');
  let parser: InstanceType<typeof PDFParse> | null = null;
  try {
    parser = new PDFParse({ data: new Uint8Array(bytes) });
    const result = await parser.getText();
    const chunks: SourceChunk[] = [];
    for (const page of result.pages ?? []) {
      addChunk(chunks, `Page ${page.num}`, page.text ?? '');
    }
    const total = chunks.reduce((sum, chunk) => sum + chunk.text.length, 0);
    if (total < MIN_PDF_TEXT_CHARS) {
      // A scanned PDF: no text layer, so it is handed over as a media block.
      return mediaSource(bytes, 'pdf', 'This PDF has no extractable text layer, so the pages were read as images.');
    }
    return finishText(chunks, { pageCount: result.total ?? result.pages?.length ?? null, label: 'PDF' });
  } catch {
    // A damaged or unusual PDF must not block studying; try the document block.
    return mediaSource(bytes, 'pdf', 'The PDF text layer could not be read, so the document was sent directly.');
  } finally {
    if (parser) {
      await parser.destroy().catch(() => undefined);
    }
  }
}

function readOffice(bytes: Buffer, extension: 'pptx' | 'docx'): StudySource {
  const outline = readOfficeOutline(bytes, extension);
  if (!outline) {
    throw badRequest(
      'This file could not be read. Ask the uploader to re-save it as a PDF or a modern Office file.',
    );
  }

  const chunks: SourceChunk[] = [];
  if (outline.kind === 'slides') {
    for (const slide of outline.slides) {
      const body = [slide.title, ...slide.paragraphs].filter(Boolean).join('\n');
      addChunk(chunks, `Slide ${slide.number}`, body);
    }
    return finishText(
      chunks,
      { slideCount: outline.slides.length, label: 'presentation' },
      outline.truncated,
    );
  }

  addChunk(chunks, 'Document', outline.paragraphs.join('\n'));
  return finishText(chunks, { label: 'document' }, outline.truncated);
}

async function readSpreadsheet(bytes: Buffer): Promise<StudySource> {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  // ExcelJS declares its own Buffer interface, which conflicts with the Node
  // Buffer type on recent TypeScript versions. The runtime value is a Buffer.
  await workbook.xlsx.load(bytes as never);
  const chunks: SourceChunk[] = [];

  workbook.eachSheet((sheet) => {
    const rows: string[] = [];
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
      if (line.trim()) rows.push(line);
    });
    addChunk(chunks, `Sheet ${sheet.name}`, rows.join('\n'));
  });

  if (chunks.length === 0) {
    throw badRequest('This spreadsheet does not contain any readable text.');
  }
  return finishText(chunks, { label: 'spreadsheet' });
}

/** Extract the study source for an authorised material. */
export async function extractStudySource(material: Material, bytes: Buffer): Promise<StudySource> {
  const extension = extensionOf(material.originalFilename);

  if (bytes.length === 0) {
    throw badRequest('This material file is empty and cannot be studied.');
  }

  switch (extension) {
    case 'pdf':
      return readPdf(bytes);
    case 'pptx':
    case 'docx':
      return readOffice(bytes, extension);
    case 'xlsx':
      return readSpreadsheet(bytes);
    case 'jpg':
    case 'jpeg':
    case 'png':
    case 'mp4':
    case 'webm':
    case 'mov':
      return mediaSource(bytes, extension, 'This file is read directly by the AI model.');
    case 'ppt':
    case 'doc':
      throw badRequest(
        'Legacy .ppt and .doc files cannot be studied. Ask the uploader to save the file as PDF, PPTX or DOCX.',
      );
    default:
      throw badRequest('This file type cannot be studied with the AI Learning System.');
  }
}

/** The lecture text as one labelled block, ready for a prompt. */
export function formatSourceContext(source: StudySource): string {
  if (source.kind === 'media') {
    return `The attached ${source.label} is the lecture material.`;
  }
  return source.chunks.map((chunk) => `[${chunk.ref}]\n${chunk.text}`).join('\n\n');
}

/** Every reference the model is allowed to cite. */
export function allowedSourceRefs(source: StudySource): string[] {
  if (source.kind === 'media') return [source.label];
  return source.chunks.map((chunk) => chunk.ref);
}

/**
 * Keep a model-supplied reference only when it names a real page/slide/section.
 * Anything invented is replaced with a neutral label so the UI never shows a
 * fabricated citation.
 */
export function sanitiseSourceRef(value: string | null | undefined, allowed: string[]): string | null {
  if (!value) return null;
  const cleaned = value.trim();
  if (!cleaned) return null;

  const exact = allowed.find((ref) => ref.toLowerCase() === cleaned.toLowerCase());
  if (exact) return exact;

  const number = cleaned.match(/\d+/)?.[0];
  if (number) {
    const byNumber = allowed.find((ref) => new RegExp(`\\b${number}\\b`).test(ref));
    if (byNumber) return byNumber;
  }

  return null;
}

export function sanitiseSourceRefs(values: unknown, allowed: string[]): string[] {
  if (!Array.isArray(values)) return [];
  const refs = values
    .map((value) => sanitiseSourceRef(typeof value === 'string' ? value : null, allowed))
    .filter((value): value is string => value !== null);
  return [...new Set(refs)];
}
