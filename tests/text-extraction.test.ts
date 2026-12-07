/**
 * Lecture text extraction.
 *
 * These are unit tests of the extractor: real Office/PDF/spreadsheet bytes in,
 * stable page/slide references out. The database, authorisation and Gemini
 * sides are covered by `ai-learning.test.ts`.
 */
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  allowedSourceRefs,
  extractStudySource,
  formatSourceContext,
  sanitiseSourceRef,
  sanitiseSourceRefs,
} from '@/server/materials/text-extraction';
import type { Material } from '@/lib/types';
import { docxBuffer, PNG_BYTES, pptxBuffer } from './office';
import { samplePdf } from './helpers';

function material(filename: string): Material {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    title: 'Week 1',
    topic: null,
    description: null,
    lecturerName: null,
    courseId: '00000000-0000-0000-0000-000000000002',
    courseName: 'Algorithms',
    courseCode: 'CS101',
    academicYear: '2025/2026',
    semester: 1,
    storagePath: `materials/${filename}`,
    originalFilename: filename,
    fileType: 'application/octet-stream',
    fileSize: 1,
    uploadedBy: '00000000-0000-0000-0000-000000000003',
    uploaderName: null,
    uploaderRole: null,
    status: 'approved',
    moderationFeedback: null,
    approvedBy: null,
    approvedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('lecture text extraction', () => {
  it('reads a PPTX slide by slide, keeping the real slide numbers', async () => {
    const source = await extractStudySource(material('week-1.pptx'), pptxBuffer());

    expect(source.kind).toBe('text');
    if (source.kind !== 'text') return;

    expect(source.label).toBe('presentation');
    expect(source.slideCount).toBe(3);
    expect(source.pageCount).toBeNull();
    expect(source.chunks.map((chunk) => chunk.ref)).toEqual(['Slide 1', 'Slide 2', 'Slide 10']);
    expect(source.chunks[0].text).toContain('Week 1 & welcome');
    expect(source.chunks[0].text).toContain('First point');
    expect(source.chunks[1].text).toContain('Vectors');
    expect(source.totalChars).toBeGreaterThan(20);
    expect(source.truncated).toBe(false);
  });

  it('reads a DOCX as one document section', async () => {
    const source = await extractStudySource(material('outline.docx'), docxBuffer());

    expect(source.kind).toBe('text');
    if (source.kind !== 'text') return;

    expect(source.label).toBe('document');
    expect(source.chunks).toHaveLength(1);
    expect(source.chunks[0].ref).toBe('Document');
    expect(source.chunks[0].text).toContain('Course outline');
    expect(source.chunks[0].text).toContain('Assessment is 60% & 40%.');
    expect(source.chunks[0].text).toContain('Read the handbook.');
  });

  it('reads a spreadsheet sheet by sheet', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Marks');
    sheet.addRow(['Name', 'Score']);
    sheet.addRow(['Ada', 95]);
    const bytes = Buffer.from((await workbook.xlsx.writeBuffer()) as ArrayBuffer);

    const source = await extractStudySource(material('marks.xlsx'), bytes);

    expect(source.kind).toBe('text');
    if (source.kind !== 'text') return;

    expect(source.label).toBe('spreadsheet');
    expect(source.chunks[0].ref).toBe('Sheet Marks');
    expect(source.chunks[0].text).toContain('Ada | 95');
  });

  it('hands a scanned PDF to the model as a document block', async () => {
    const source = await extractStudySource(material('scanned.pdf'), samplePdf());

    expect(source.kind).toBe('media');
    if (source.kind !== 'media') return;

    expect(source.label).toBe('document');
    expect(source.media).toMatchObject({
      type: 'document',
      mime_type: 'application/pdf',
    });
    expect(source.media.data.length).toBeGreaterThan(10);
    expect(source.reason).toMatch(/text layer|sent directly/i);
  });

  it('classifies images and videos as the matching media block', async () => {
    const image = await extractStudySource(material('diagram.png'), PNG_BYTES);
    expect(image.kind).toBe('media');
    if (image.kind === 'media') {
      expect(image.media).toMatchObject({ type: 'image', mime_type: 'image/png' });
      expect(image.label).toBe('image');
    }

    const video = await extractStudySource(material('lecture.mp4'), Buffer.from([0, 0, 0, 1]));
    expect(video.kind).toBe('media');
    if (video.kind === 'media') {
      expect(video.media.type).toBe('video');
      expect(video.media.mime_type).toBe('video/mp4');
    }
  });

  it('rejects legacy Office files with a helpful message', async () => {
    await expect(
      extractStudySource(material('old.ppt'), Buffer.from([0xd0, 0xcf, 0x11, 0xe0])),
    ).rejects.toThrow(/Legacy \.ppt and \.doc/);
    await expect(
      extractStudySource(material('old.doc'), Buffer.from([0xd0, 0xcf, 0x11, 0xe0])),
    ).rejects.toThrow(/Legacy \.ppt and \.doc/);
  });

  it('rejects unsupported and empty files', async () => {
    await expect(
      extractStudySource(material('notes.txt'), Buffer.from('hello')),
    ).rejects.toThrow(/cannot be studied/);
    await expect(extractStudySource(material('empty.pdf'), Buffer.alloc(0))).rejects.toThrow(
      /empty/,
    );
  });

  it('only keeps references that exist in the lecture', () => {
    const allowed = ['Page 1', 'Page 2', 'Slide 10', 'Slide 10 (part 2)'];

    expect(sanitiseSourceRef('page 1', allowed)).toBe('Page 1');
    expect(sanitiseSourceRef('Page 2 (continued)', allowed)).toBe('Page 2');
    expect(sanitiseSourceRef('Slide 10', allowed)).toBe('Slide 10');
    expect(sanitiseSourceRef('Slide 99', allowed)).toBeNull();
    expect(sanitiseSourceRef('   ', allowed)).toBeNull();
    expect(sanitiseSourceRef(null, allowed)).toBeNull();

    expect(sanitiseSourceRefs(['Page 1', 'Slide 99', 'Page 1', 42, null], allowed)).toEqual([
      'Page 1',
    ]);
    expect(sanitiseSourceRefs('Page 1', allowed)).toEqual([]);
  });

  it('formats the lecture and its allowed references for a prompt', async () => {
    const source = await extractStudySource(material('week-1.pptx'), pptxBuffer());
    expect(source.kind).toBe('text');
    if (source.kind !== 'text') return;

    expect(allowedSourceRefs(source)).toEqual(['Slide 1', 'Slide 2', 'Slide 10']);
    const context = formatSourceContext(source);
    expect(context).toContain('[Slide 1]');
    expect(context).toContain('First point');
    expect(context).toContain('[Slide 10]');
  });

  it('rejects a corrupted or non-PDF file with a .pdf extension', async () => {
    await expect(
      extractStudySource(material('corrupted.pdf'), Buffer.from('not-a-pdf-header')),
    ).rejects.toThrow(/valid PDF/i);
  });
});
