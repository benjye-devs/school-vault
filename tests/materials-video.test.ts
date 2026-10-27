/**
 * Video uploads.
 *
 * The policy accepts the common phone and desktop video formats, checks the
 * real bytes (an MP4 carries its `ftyp` box at offset 4, not offset 0) and
 * allows a video to be larger than a document.
 */
import { describe, expect, it } from 'vitest';
import {
  assertFileSignature,
  previewKind,
  uploadLimitFor,
  validateUploadMetadata,
} from '@/server/materials/file-policy';
import { env } from '@/lib/env';

/** A minimal MP4 head: box length, then the `ftyp` box. */
function mp4Head(): Buffer {
  const head = Buffer.alloc(16);
  head.writeUInt32BE(24, 0);
  head.write('ftypisom', 4, 'ascii');
  head.write('isom', 12, 'ascii');
  return head;
}

/** The EBML header that starts every WebM file. */
function webmHead(): Buffer {
  const head = Buffer.alloc(16);
  head.set([0x1a, 0x45, 0xdf, 0xa3], 0);
  return head;
}

describe('video uploads', () => {
  it('has a reader for the video formats', () => {
    expect(previewKind('Lecture 1.MP4')).toBe('video');
    expect(previewKind('practical.webm')).toBe('video');
    expect(previewKind('phone.mov')).toBe('video');
    expect(previewKind('notes.pdf')).toBe('pdf');
    expect(previewKind('slides.pptx')).toBe('slides');
  });

  it('checks the ftyp marker rather than the first four bytes', () => {
    expect(() => assertFileSignature('mp4', mp4Head())).not.toThrow();
    expect(() => assertFileSignature('mov', mp4Head())).not.toThrow();
    expect(() => assertFileSignature('webm', webmHead())).not.toThrow();
    // The same string at offset 0 is not a valid MP4.
    expect(() => assertFileSignature('mp4', Buffer.from('ftypisom............'))).toThrow(
      /do not match/i,
    );
  });

  it('allows a video to be larger than a document', () => {
    expect(uploadLimitFor('mp4')).toBe(env.maxVideoUploadBytes);
    expect(uploadLimitFor('pdf')).toBe(env.maxUploadBytes);

    const betweenLimits = Math.floor((env.maxUploadBytes + env.maxVideoUploadBytes) / 2);
    const accepted = validateUploadMetadata({
      filename: 'lecture.mp4',
      declaredType: 'video/mp4',
      size: betweenLimits,
    });
    expect(accepted.contentType).toBe('video/mp4');

    expect(() =>
      validateUploadMetadata({
        filename: 'lecture.mp4',
        declaredType: 'video/mp4',
        size: env.maxVideoUploadBytes + 1,
      }),
    ).toThrow(/video is too large/i);

    expect(() =>
      validateUploadMetadata({
        filename: 'notes.pdf',
        declaredType: 'application/pdf',
        size: env.maxUploadBytes + 1,
      }),
    ).toThrow(/file is too large/i);
  });

  it('rejects a video whose declared type contradicts its extension', () => {
    expect(() =>
      validateUploadMetadata({
        filename: 'lecture.mp4',
        declaredType: 'application/pdf',
        size: 1024,
      }),
    ).toThrow(/does not match its extension/i);
  });

  it('accepts a phone recording that arrives with no declared type', () => {
    const validated = validateUploadMetadata({
      filename: 'clip.MOV',
      declaredType: null,
      size: 1024,
    });
    expect(validated.extension).toBe('mov');
    expect(validated.contentType).toBe('video/quicktime');
  });
});
