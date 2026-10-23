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
  /** `true` when a browser can display the file inline. */
  previewable: boolean;
  label: string;
}

export const ALLOWED_FORMATS: AllowedFormat[] = [
  {
    extension: 'pdf',
    mimeTypes: ['application/pdf'],
    previewable: true,
    label: 'PDF document',
  },
  {
    extension: 'ppt',
    mimeTypes: ['application/vnd.ms-powerpoint'],
    previewable: false,
    label: 'PowerPoint presentation (97-2003)',
  },
  {
    extension: 'pptx',
    mimeTypes: [
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/zip',
      'application/octet-stream',
    ],
    previewable: false,
    label: 'PowerPoint presentation (2007+)',
  },
  {
    extension: 'doc',
    mimeTypes: ['application/msword'],
    previewable: false,
    label: 'Word document (97-2003)',
  },
  {
    extension: 'docx',
    mimeTypes: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/zip',
      'application/octet-stream',
    ],
    previewable: false,
    label: 'Word document (2007+)',
  },
  {
    extension: 'jpg',
    mimeTypes: ['image/jpeg'],
    previewable: true,
    label: 'JPEG image',
  },
  {
    extension: 'jpeg',
    mimeTypes: ['image/jpeg'],
    previewable: true,
    label: 'JPEG image',
  },
  {
    extension: 'png',
    mimeTypes: ['image/png'],
    previewable: true,
    label: 'PNG image',
  },
];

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
    default:
      return 'application/octet-stream';
  }
}

/** Magic-byte signatures used to confirm the real content of the file. */
const SIGNATURES: Record<string, Buffer[]> = {
  pdf: [Buffer.from('%PDF', 'ascii')],
  png: [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
  jpg: [Buffer.from([0xff, 0xd8, 0xff])],
  jpeg: [Buffer.from([0xff, 0xd8, 0xff])],
  ppt: [Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])],
  doc: [Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])],
  pptx: [Buffer.from([0x50, 0x4b, 0x03, 0x04])],
  docx: [Buffer.from([0x50, 0x4b, 0x03, 0x04])],
};

export interface ValidatedUpload {
  extension: string;
  contentType: string;
  size: number;
  previewable: boolean;
  originalFilename: string;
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
  const originalFilename = (file.filename || '').trim();
  if (!originalFilename) {
    throw badRequest('The uploaded file has no name.');
  }

  const extension = originalFilename.split('.').pop()?.toLowerCase() ?? '';
  const format = findFormat(extension);
  if (!format) {
    throw badRequest(
      'That file type is not supported. Upload a PDF, PPT, PPTX, DOC, DOCX, JPG, JPEG or PNG file.',
    );
  }

  if (file.size <= 0) {
    throw badRequest('The uploaded file is empty.');
  }

  const maxBytes = env.maxUploadBytes;
  if (file.size > maxBytes) {
    throw badRequest(
      `That file is too large. The maximum upload size is ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
    );
  }

  if (file.declaredType) {
    const declared = file.declaredType.toLowerCase();
    const acceptable = format.mimeTypes.includes(declared);
    if (!acceptable) {
      throw badRequest('The file type does not match its extension.');
    }
  }

  const signatures = SIGNATURES[extension] ?? [];
  if (signatures.length > 0) {
    const head = file.bytes.subarray(0, Math.min(16, file.bytes.length));
    const matches = signatures.some((signature) => head.subarray(0, signature.length).equals(signature));
    if (!matches) {
      throw badRequest('The contents of the file do not match its file type.');
    }
  }

  return {
    extension,
    contentType: canonicalMime(extension),
    size: file.size,
    previewable: format.previewable,
    originalFilename,
  };
}

export function isPreviewable(fileType: string): boolean {
  const extension = fileType.split('/').pop() ?? '';
  return findFormat(extension)?.previewable ?? false;
}

/** How a material can be read in the browser. */
export type PreviewKind = 'pdf' | 'image' | 'slides' | 'document';

/**
 * Choose the reader for a stored file.
 *
 * Takes the original filename rather than the MIME type: Office MIME types end
 * in `.presentation` or `.document`, so the extension cannot be recovered from
 * them. PDFs and pictures render natively; presentations and word-processing
 * files are unpacked by `readOfficeOutline` and shown as text and pictures.
 * Everything else (legacy `.ppt` / `.doc`, which are binary rather than zipped
 * XML) has no reader and must be downloaded.
 */
export function previewKind(filename: string): PreviewKind | null {
  const extension = filename.split('.').pop()?.toLowerCase() ?? '';
  if (extension === 'pdf') return 'pdf';
  if (extension === 'jpg' || extension === 'jpeg' || extension === 'png') return 'image';
  if (extension === 'pptx') return 'slides';
  if (extension === 'docx') return 'document';
  return null;
}

export function fileExtensionLabel(filename: string): string {
  const extension = filename.split('.').pop()?.toLowerCase() ?? '';
  return extension.toUpperCase();
}
