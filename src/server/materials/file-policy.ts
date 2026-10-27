/**
 * Upload policy: which files may be uploaded, and how they are validated.
 *
 * Validation happens on the server only — the browser's `accept` attribute is
 * a convenience, not a control.
 */
import { env } from '@/lib/env';
import { badRequest } from '@/server/errors';

export interface AllowedFormat {
  extension: string;
  mimeTypes: string[];
  label: string;
}

export const ALLOWED_FORMATS: AllowedFormat[] = [
  {
    extension: 'pdf',
    mimeTypes: ['application/pdf'],
    label: 'PDF document',
  },
  {
    extension: 'ppt',
    mimeTypes: ['application/vnd.ms-powerpoint'],
    label: 'PowerPoint presentation (97-2003)',
  },
  {
    extension: 'pptx',
    mimeTypes: [
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/zip',
      'application/octet-stream',
    ],
    label: 'PowerPoint presentation (2007+)',
  },
  {
    extension: 'doc',
    mimeTypes: ['application/msword'],
    label: 'Word document (97-2003)',
  },
  {
    extension: 'docx',
    mimeTypes: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/zip',
      'application/octet-stream',
    ],
    label: 'Word document (2007+)',
  },
  {
    extension: 'jpg',
    mimeTypes: ['image/jpeg'],
    label: 'JPEG image',
  },
  {
    extension: 'jpeg',
    mimeTypes: ['image/jpeg'],
    label: 'JPEG image',
  },
  {
    extension: 'png',
    mimeTypes: ['image/png'],
    label: 'PNG image',
  },
  {
    extension: 'xlsx',
    mimeTypes: [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/zip',
      'application/octet-stream',
    ],
    label: 'Excel spreadsheet (2007+)',
  },
  {
    // Videos are allowed a larger size ceiling than documents; see
    // `maxVideoUploadBytes`. Phone recordings often arrive with no declared
    // type, so an empty type is accepted and the signature check decides.
    extension: 'mp4',
    mimeTypes: ['video/mp4', 'application/octet-stream'],
    label: 'MP4 video',
  },
  {
    extension: 'webm',
    mimeTypes: ['video/webm', 'application/octet-stream'],
    label: 'WebM video',
  },
  {
    extension: 'mov',
    mimeTypes: ['video/quicktime', 'video/mp4', 'application/octet-stream'],
    label: 'QuickTime video',
  },
];

const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov']);

export function isVideoExtension(extension: string): boolean {
  return VIDEO_EXTENSIONS.has(extension.toLowerCase());
}

/** Videos get their own, larger ceiling so a lecture recording is not rejected. */
export function uploadLimitFor(extension: string): number {
  return isVideoExtension(extension) ? env.maxVideoUploadBytes : env.maxUploadBytes;
}

export function findFormat(extension: string): AllowedFormat | undefined {
  return ALLOWED_FORMATS.find((format) => format.extension === extension);
}

export function formatForMime(mime: string): AllowedFormat | undefined {
  return ALLOWED_FORMATS.find((format) => format.mimeTypes.includes(mime));
}

/** MIME type recorded in the database for a given extension. */
export function canonicalMime(extension: string): string {
  switch (extension) {
    case 'pdf':
      return 'application/pdf';
    case 'ppt':
      return 'application/vnd.ms-powerpoint';
    case 'pptx':
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case 'doc':
      return 'application/msword';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'mp4':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
    case 'mov':
      return 'video/quicktime';
    default:
      return 'application/octet-stream';
  }
}

/**
 * Magic-byte signatures used to confirm the real content of the file.
 *
 * Most files carry their marker at the start. An MP4 or QuickTime file starts
 * with a box length, so the `ftyp` box that identifies it sits at offset 4.
 * WebM starts with the EBML header.
 */
const SIGNATURES: Record<string, { offset: number; bytes: Buffer }[]> = {
  pdf: [{ offset: 0, bytes: Buffer.from('%PDF', 'ascii') }],
  png: [{ offset: 0, bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }],
  jpg: [{ offset: 0, bytes: Buffer.from([0xff, 0xd8, 0xff]) }],
  jpeg: [{ offset: 0, bytes: Buffer.from([0xff, 0xd8, 0xff]) }],
  ppt: [{ offset: 0, bytes: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) }],
  doc: [{ offset: 0, bytes: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) }],
  pptx: [{ offset: 0, bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04]) }],
  docx: [{ offset: 0, bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04]) }],
  xlsx: [{ offset: 0, bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04]) }],
  mp4: [{ offset: 4, bytes: Buffer.from('ftyp', 'ascii') }],
  mov: [{ offset: 4, bytes: Buffer.from('ftyp', 'ascii') }],
  webm: [{ offset: 0, bytes: Buffer.from([0x1a, 0x45, 0xdf, 0xa3]) }],
};

export interface ValidatedUpload {
  extension: string;
  contentType: string;
  size: number;
  originalFilename: string;
}

/**
 * Validate the metadata of a file without its contents.
 *
 * Used before a large upload is handed a signed storage URL: the extension,
 * declared type and size are checked, then the real size and leading bytes are
 * confirmed when the upload is finalised.
 */
export function validateUploadMetadata(file: {
  filename: string;
  declaredType: string | null;
  size: number;
}): ValidatedUpload {
  const originalFilename = (file.filename || '').trim();
  if (!originalFilename) {
    throw badRequest('The uploaded file has no name.');
  }

  const extension = originalFilename.split('.').pop()?.toLowerCase() ?? '';
  const format = findFormat(extension);
  if (!format) {
    throw badRequest(
      'That file type is not supported. Upload a PDF, PPT, PPTX, DOC, DOCX, JPG, JPEG, PNG, MP4, WEBM or MOV file.',
    );
  }

  if (file.size <= 0) {
    throw badRequest('The uploaded file is empty.');
  }

  const maxBytes = uploadLimitFor(extension);
  if (file.size > maxBytes) {
    const kind = isVideoExtension(extension) ? 'video' : 'file';
    throw badRequest(
      `That ${kind} is too large. The maximum upload size is ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
    );
  }

  if (file.declaredType) {
    const declared = file.declaredType.toLowerCase();
    const acceptable = format.mimeTypes.includes(declared);
    if (!acceptable) {
      throw badRequest('The file type does not match its extension.');
    }
  }

  return {
    extension,
    contentType: canonicalMime(extension),
    size: file.size,
    originalFilename,
  };
}

/** Confirm that the leading bytes match the format's magic-byte signature. */
export function assertFileSignature(extension: string, head: Buffer): void {
  const signatures = SIGNATURES[extension] ?? [];
  if (signatures.length === 0) return;

  const matches = signatures.some(
    (signature) =>
      head.length >= signature.offset + signature.bytes.length &&
      head.subarray(signature.offset, signature.offset + signature.bytes.length).equals(signature.bytes),
  );
  if (!matches) {
    throw badRequest('The contents of the file do not match its file type.');
  }
}

/**
 * Validate an uploaded file: extension, declared MIME type, size and the
 * leading bytes of the file itself.
 */
export function validateUpload(file: {
  filename: string;
  declaredType: string | null;
  size: number;
  bytes: Buffer;
}): ValidatedUpload {
  const validated = validateUploadMetadata(file);
  const head = file.bytes.subarray(0, Math.min(16, file.bytes.length));
  assertFileSignature(validated.extension, head);
  return validated;
}

/** How a material can be read in the browser. */
export type PreviewKind = 'pdf' | 'image' | 'video' | 'slides' | 'document';

/**
 * Choose the reader for a stored file.
 *
 * Takes the original filename rather than the MIME type: Office MIME types end
 * in `.presentation` or `.document`, so the extension cannot be recovered from
 * them. PDFs, pictures and videos render natively; presentations and
 * word-processing files are unpacked by `readOfficeOutline` and shown as text
 * and pictures. Everything else (legacy `.ppt` / `.doc`, which are binary
 * rather than zipped XML) has no reader and must be downloaded.
 */
export function previewKind(filename: string): PreviewKind | null {
  const extension = filename.split('.').pop()?.toLowerCase() ?? '';
  if (extension === 'pdf') return 'pdf';
  if (extension === 'jpg' || extension === 'jpeg' || extension === 'png') return 'image';
  if (isVideoExtension(extension)) return 'video';
  if (extension === 'pptx') return 'slides';
  if (extension === 'docx') return 'document';
  return null;
}

export function fileExtensionLabel(filename: string): string {
  const extension = filename.split('.').pop()?.toLowerCase() ?? '';
  return extension.toUpperCase();
}
