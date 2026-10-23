/**
 * Timetable upload policy.
 *
 * Timetables are documents: PDFs and pictures are previewed in the browser,
 * while spreadsheets are accepted for download. The content checks themselves
 * are shared with the material upload policy — this module only narrows the
 * accepted file types.
 */
import { badRequest } from '@/server/errors';
import { validateUpload, type ValidatedUpload } from '@/server/materials/file-policy';

export const TIMETABLE_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'xlsx'] as const;

export const TIMETABLE_ACCEPT = '.pdf,.png,.jpg,.jpeg,.xlsx';

const ALLOWED = new Set<string>(TIMETABLE_EXTENSIONS);

export function validateTimetableUpload(file: {
  filename: string;
  declaredType: string | null;
  size: number;
  bytes: Buffer;
}): ValidatedUpload {
  const extension = (file.filename || '').split('.').pop()?.toLowerCase() ?? '';
  if (!ALLOWED.has(extension)) {
    throw badRequest('Upload the timetable as a PDF, PNG, JPEG or XLSX file.');
  }
  return validateUpload(file);
}

/** How a timetable file can be shown inside the application. */
export function timetablePreviewKind(filename: string): 'pdf' | 'image' | null {
  const extension = filename.split('.').pop()?.toLowerCase() ?? '';
  if (extension === 'pdf') return 'pdf';
  if (extension === 'jpg' || extension === 'jpeg' || extension === 'png') return 'image';
  return null;
}
