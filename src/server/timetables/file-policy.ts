/**
 * Timetable upload policy.
 *
 * Timetables are documents: PDFs and pictures are previewed in the browser,
 * while spreadsheets are accepted for download. The content checks themselves
 * are shared with the material upload policy — this module only narrows the
 * accepted file types.
 */
import { badRequest } from '@/server/errors';
import { validateUpload, validateUploadMetadata, type ValidatedUpload } from '@/server/materials/file-policy';

export const TIMETABLE_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'xlsx'] as const;

export const TIMETABLE_ACCEPT = '.pdf,.png,.jpg,.jpeg,.xlsx';

const ALLOWED = new Set<string>(TIMETABLE_EXTENSIONS);

function assertTimetableExtension(filename: string): void {
  const extension = (filename || '').split('.').pop()?.toLowerCase() ?? '';
  if (!ALLOWED.has(extension)) {
    throw badRequest('Upload the timetable as a PDF, PNG, JPEG or XLSX file.');
  }
}

/** Validate a timetable's metadata before its bytes go straight to storage. */
export function validateTimetableUploadMetadata(file: {
  filename: string;
  declaredType: string | null;
  size: number;
}): ValidatedUpload {
  assertTimetableExtension(file.filename);
  return validateUploadMetadata(file);
}

export function validateTimetableUpload(file: {
  filename: string;
  declaredType: string | null;
  size: number;
  bytes: Buffer;
}): ValidatedUpload {
  assertTimetableExtension(file.filename);
  return validateUpload(file);
}

/** How a timetable file can be shown inside the application. */
export function timetablePreviewKind(filename: string): 'pdf' | 'image' | null {
  const extension = filename.split('.').pop()?.toLowerCase() ?? '';
  if (extension === 'pdf') return 'pdf';
  if (extension === 'jpg' || extension === 'jpeg' || extension === 'png') return 'image';
  return null;
}
