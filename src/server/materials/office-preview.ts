/**
 * Read the contents of an Office file without a rendering engine.
 *
 * A `.pptx` or `.docx` is a ZIP archive of XML. The slides (or paragraphs) are
 * extracted here so the browser can show a readable version of the deck instead
 * of forcing a download. Only the text and the embedded pictures are used: no
 * macro, script or external relationship is ever followed.
 *
 * The ZIP reader is deliberately small. It supports the two storage methods
 * PowerPoint and Word actually use (stored and deflate), reads sizes from the
 * central directory (authoritative, unlike the local header) and ignores
 * everything else. Archives it cannot parse produce `null`, and the caller
 * falls back to a download link.
 */
import { inflateRawSync } from 'node:zlib';
import path from 'node:path';

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;

const MAX_SLIDES = 400;
const MAX_PARAGRAPHS = 4000;
const MAX_TEXT_LENGTH = 120_000;
const MAX_ENTRY_BYTES = 32 * 1024 * 1024;

export interface OfficeSlide {
  /** 1-based position in the deck. */
  number: number;
  title: string;
  paragraphs: string[];
  /** Storage paths of pictures on this slide, e.g. `ppt/media/image1.png`. */
  images: string[];
}

export interface OfficeOutline {
  kind: 'slides' | 'document';
  slides: OfficeSlide[];
  /** Used for word-processing documents, which have no slide boundaries. */
  paragraphs: string[];
  images: string[];
  /** `true` when the file was longer than the reader is willing to show. */
  truncated: boolean;
}

/** Picture types a browser can render; anything else is dropped. */
const MEDIA_CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
};

export function officeExtension(filenameOrType: string): string {
  const value = filenameOrType.split('/').pop() ?? '';
  return (value.split('.').pop() ?? '').toLowerCase();
}

/** `true` for the formats {@link readOfficeOutline} understands. */
export function isReadableOfficeFile(extension: string): boolean {
  return extension === 'pptx' || extension === 'docx';
}

/* -------------------------------------------------------------------------- */
/* ZIP                                                                          */
/* -------------------------------------------------------------------------- */

function findEndOfCentralDirectory(bytes: Buffer): number {
  const lowest = Math.max(0, bytes.length - 0xffff - 22);
  for (let offset = bytes.length - 22; offset >= lowest; offset -= 1) {
    if (bytes.readUInt32LE(offset) === END_OF_CENTRAL_DIRECTORY) return offset;
  }
  return -1;
}

/** Extract every entry of a ZIP archive into memory. */
function readZip(bytes: Buffer): Map<string, Buffer> {
  const end = findEndOfCentralDirectory(bytes);
  if (end < 0) throw new Error('Not a ZIP archive.');

  const count = bytes.readUInt16LE(end + 10);
  let cursor = bytes.readUInt32LE(end + 16);
  const entries = new Map<string, Buffer>();

  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > bytes.length || bytes.readUInt32LE(cursor) !== CENTRAL_DIRECTORY_ENTRY) {
      break;
    }

    const method = bytes.readUInt16LE(cursor + 10);
    const compressedSize = bytes.readUInt32LE(cursor + 20);
    const uncompressedSize = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extraLength = bytes.readUInt16LE(cursor + 30);
    const commentLength = bytes.readUInt16LE(cursor + 32);
    const localHeader = bytes.readUInt32LE(cursor + 42);
    const name = bytes.toString('utf8', cursor + 46, cursor + 46 + nameLength);

    cursor += 46 + nameLength + extraLength + commentLength;

    // Ignore directories, oversized entries and anything it cannot inflate.
    if (name.endsWith('/') || uncompressedSize > MAX_ENTRY_BYTES) continue;

    const localNameLength = bytes.readUInt16LE(localHeader + 26);
    const localExtraLength = bytes.readUInt16LE(localHeader + 28);
    const start = localHeader + 30 + localNameLength + localExtraLength;
    const raw = bytes.subarray(start, start + compressedSize);

    try {
      if (method === 0) {
        entries.set(name, Buffer.from(raw));
      } else if (method === 8) {
        entries.set(name, inflateRawSync(raw));
      }
    } catch {
      // A damaged entry must not take the whole document down.
    }
  }

  return entries;
}

/* -------------------------------------------------------------------------- */
/* XML                                                                          */
/* -------------------------------------------------------------------------- */

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function attribute(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`));
  return match ? match[1] : null;
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Collect the visible text of each paragraph, joining runs within a line. */
function readParagraphs(xml: string, paragraphTag: string, textTag: string): string[] {
  const paragraphs: string[] = [];
  const paragraphPattern = new RegExp(`<${paragraphTag}(?:\\s[^>]*)?>([\\s\\S]*?)</${paragraphTag}>`, 'g');
  const textPattern = new RegExp(`<${textTag}(?:\\s[^>]*)?>([\\s\\S]*?)</${textTag}>`, 'g');
  // A line break or tab inside a paragraph separates words, which would
  // otherwise be glued together when the runs are joined.
  const prefix = textTag.split(':')[0];
  const breaks = new RegExp(`<${prefix}:(?:br|tab)(?:\\s[^>]*)?\\/?>`, 'g');

  for (const paragraph of xml.matchAll(paragraphPattern)) {
    const runs = [...paragraph[1].replace(breaks, `<${textTag}> </${textTag}>`).matchAll(textPattern)]
      .map((run) => decodeEntities(run[1]));
    const line = collapse(runs.join(''));
    if (line) paragraphs.push(line);
    if (paragraphs.length >= MAX_PARAGRAPHS) break;
  }

  return paragraphs;
}

/** Map relationship ids (`rId3`) to the pictures they point at. */
function readImageRelationships(relsXml: string | undefined, base: string): Map<string, string> {
  const images = new Map<string, string>();
  if (!relsXml) return images;

  for (const match of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const tag = match[0];
    const id = attribute(tag, 'Id');
    const target = attribute(tag, 'Target');
    if (!id || !target) continue;

    const resolved = target.startsWith('/')
      ? target.replace(/^\/+/, '')
      : path.posix.normalize(path.posix.join(base, target));
    const extension = (resolved.split('.').pop() ?? '').toLowerCase();
    if (MEDIA_CONTENT_TYPES[extension]) images.set(id, resolved);
  }

  return images;
}

function readSlideImages(xml: string, images: Map<string, string>): string[] {
  const found: string[] = [];
  for (const match of xml.matchAll(/<a:blip\b[^>]*r:(?:embed|link)="([^"]+)"/g)) {
    const entry = images.get(match[1]);
    if (entry && !found.includes(entry)) found.push(entry);
  }
  return found;
}

function readDocumentImages(xml: string, images: Map<string, string>): string[] {
  const found: string[] = [];
  for (const match of xml.matchAll(/r:(?:embed|link)="([^"]+)"/g)) {
    const entry = images.get(match[1]);
    if (entry && !found.includes(entry)) found.push(entry);
  }
  return found;
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Extract a readable outline of a `.pptx` or `.docx` file.
 *
 * Returns `null` when the format is not supported or the archive cannot be
 * understood, so the caller can offer a download instead.
 */
export function readOfficeOutline(bytes: Buffer, extension: string): OfficeOutline | null {
  let entries: Map<string, Buffer>;
  try {
    entries = readZip(bytes);
  } catch {
    return null;
  }

  if (extension === 'pptx') return readPresentation(entries);
  if (extension === 'docx') return readDocument(entries);
  return null;
}

function readPresentation(entries: Map<string, Buffer>): OfficeOutline | null {
  const numbered = [...entries.keys()]
    .map((name) => ({ name, match: name.match(/^ppt\/slides\/slide(\d+)\.xml$/) }))
    .filter((entry): entry is { name: string; match: RegExpMatchArray } => entry.match !== null)
    .map((entry) => ({ name: entry.name, number: Number(entry.match[1]) }))
    .sort((a, b) => a.number - b.number);

  if (numbered.length === 0) return null;

  const slides: OfficeSlide[] = [];
  let characters = 0;
  let truncated = false;

  for (const entry of numbered.slice(0, MAX_SLIDES)) {
    const xml = entries.get(entry.name)?.toString('utf8') ?? '';
    const rels = entries.get(`ppt/slides/_rels/slide${entry.number}.xml.rels`)?.toString('utf8');
    const imageMap = readImageRelationships(rels, 'ppt/slides');

    const all = readParagraphs(xml, 'a:p', 'a:t');
    const titleBlock = xml.match(
      /<p:sp(?:\s[^>]*)?>[\s\S]*?<p:ph[^>]*type="(?:title|ctrTitle)"[^>]*\/?>[\s\S]*?<\/p:sp>/,
    );
    const explicitTitle = titleBlock
      ? (readParagraphs(titleBlock[0], 'a:p', 'a:t')[0] ?? '')
      : '';

    const title = explicitTitle || all[0] || '';
    const body = [...all];
    if (title && body[0] === title) body.shift();

    characters += title.length + body.join('').length;
    if (characters > MAX_TEXT_LENGTH) {
      truncated = true;
      break;
    }

    slides.push({
      number: entry.number,
      title,
      paragraphs: body,
      images: readSlideImages(xml, imageMap),
    });
  }

  if (numbered.length > MAX_SLIDES) truncated = true;

  return { kind: 'slides', slides, paragraphs: [], images: [], truncated };
}

function readDocument(entries: Map<string, Buffer>): OfficeOutline | null {
  const xml = entries.get('word/document.xml')?.toString('utf8');
  if (!xml) return null;

  const rels = entries.get('word/_rels/document.xml.rels')?.toString('utf8');
  const imageMap = readImageRelationships(rels, 'word');

  const paragraphs = readParagraphs(xml, 'w:p', 'w:t');
  const images = readDocumentImages(xml, imageMap);

  const truncated = paragraphs.length > MAX_PARAGRAPHS;
  return {
    kind: 'document',
    slides: [],
    paragraphs: paragraphs.slice(0, MAX_PARAGRAPHS),
    images,
    truncated,
  };
}

/** Read one embedded picture out of an Office file. */
export function readOfficeMedia(
  bytes: Buffer,
  entryName: string,
): { bytes: Buffer; contentType: string } | null {
  if (!/^(?:ppt|word)\/media\/[A-Za-z0-9._-]+$/.test(entryName)) return null;

  const extension = (entryName.split('.').pop() ?? '').toLowerCase();
  const contentType = MEDIA_CONTENT_TYPES[extension];
  if (!contentType) return null;

  let entries: Map<string, Buffer>;
  try {
    entries = readZip(bytes);
  } catch {
    return null;
  }

  const data = entries.get(entryName);
  if (!data) return null;
  return { bytes: data, contentType };
}
