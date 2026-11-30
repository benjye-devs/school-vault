/** Small formatting helpers used by the interface. */

/**
 * What a material's uploader should be called in the catalogue. Administrator
 * uploads are shown as a role rather than a person, since the admin is acting
 * on behalf of the class rather than as an individual contributor.
 */
export function uploaderLabel(
  name: string | null | undefined,
  role: string | null | undefined,
): string {
  if (role === 'admin') return 'Administrator';
  return name ?? 'Unknown';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const UTC_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Deterministic timestamp for server-rendered client components. Locale- and
 * timezone-dependent formatting differs between the server and browsers and
 * causes hydration mismatches, so deadlines are shown in UTC instead.
 */
export function formatUtcDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hour = String(date.getUTCHours()).padStart(2, '0');
  const minute = String(date.getUTCMinutes()).padStart(2, '0');
  return `${day} ${UTC_MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}, ${hour}:${minute} UTC`;
}

export function semesterLabel(semester: number | null | undefined): string {
  if (semester === null || semester === undefined) return '—';
  switch (semester) {
    case 1:
      return 'Semester 1';
    case 2:
      return 'Semester 2';
    case 3:
      return 'Semester 3';
    default:
      return `Semester ${semester}`;
  }
}

export function fileTypeLabel(contentType: string | null | undefined): string {
  if (!contentType) return 'File';
  if (contentType === 'application/pdf') return 'PDF';
  if (contentType.includes('presentation')) return 'Slides';
  if (contentType.includes('wordprocessing') || contentType.includes('msword')) return 'Document';
  if (contentType.startsWith('image/')) return 'Image';
  return contentType.split('/').pop()?.toUpperCase() ?? 'File';
}

export function roleLabel(role: string | null | undefined): string {
  switch (role) {
    case 'admin':
      return 'Administrator';
    case 'course_rep':
      return 'Course representative';
    case 'student':
      return 'Student';
    default:
      return 'Member';
  }
}

export function statusLabel(status: string | null | undefined): string {
  switch (status) {
    case 'approved':
      return 'Approved';
    case 'pending':
      return 'Pending review';
    case 'rejected':
      return 'Rejected';
    case 'open':
      return 'Open';
    case 'in_progress':
      return 'In progress';
    case 'fulfilled':
      return 'Fulfilled';
    case 'active':
      return 'Active';
    case 'suspended':
      return 'Suspended';
    case 'disabled':
      return 'Disabled';
    case 'issued':
      return 'Link issued';
    case 'revoked':
      return 'Revoked';
    case 'used':
      return 'Used';
    default:
      return status ?? '—';
  }
}

export function titleCase(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase())
    .trim();
}
