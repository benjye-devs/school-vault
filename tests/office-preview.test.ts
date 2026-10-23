/**
 * The Office reader: a deck or document is unpacked into text and pictures so
 * it can be read in the page. These are unit tests of the extractor; the
 * permission side is exercised in the main matrix suite.
 */
import { describe, expect, it } from 'vitest';
import { readOfficeMedia, readOfficeOutline } from '@/server/materials/office-preview';
import { docxBuffer, PNG_BYTES, pptxBuffer } from './office';

describe('office reader', () => {
  it('reads slides in numeric order, with their title, lines and pictures', () => {
    const outline = readOfficeOutline(pptxBuffer(), 'pptx');

    expect(outline).not.toBeNull();
    expect(outline!.kind).toBe('slides');
    expect(outline!.slides.map((slide) => slide.number)).toEqual([1, 2, 10]);

    const first = outline!.slides[0];
    // The XML entity is decoded and the title is not repeated in the body.
    expect(first.title).toBe('Week 1 & welcome');
    expect(first.paragraphs).toEqual(['First point', 'Second point']);
    expect(first.images).toEqual(['ppt/media/image1.png']);

    expect(outline!.slides[2]).toMatchObject({ number: 10, title: 'Week 10', paragraphs: [] });
  });

  it('reads a word document paragraph by paragraph', () => {
    const outline = readOfficeOutline(docxBuffer(), 'docx');

    expect(outline).not.toBeNull();
    expect(outline!.kind).toBe('document');
    expect(outline!.paragraphs).toEqual([
      'Course outline',
      'Assessment is 60% & 40%.',
      'Read the handbook.',
    ]);
    expect(outline!.images).toEqual(['word/media/image1.png']);
  });

  it('refuses anything that is not a readable archive', () => {
    expect(readOfficeOutline(Buffer.from('not a zip at all'), 'pptx')).toBeNull();
    expect(readOfficeOutline(Buffer.from('%PDF-1.4'), 'docx')).toBeNull();
    expect(readOfficeOutline(pptxBuffer(), 'ppt')).toBeNull();
  });

  it('serves only pictures that live in the media folders', () => {
    const bytes = pptxBuffer();

    const picture = readOfficeMedia(bytes, 'ppt/media/image1.png');
    expect(picture?.contentType).toBe('image/png');
    expect(picture?.bytes.equals(PNG_BYTES)).toBe(true);

    // Slide XML, a traversal attempt and an unsupported format are all refused.
    expect(readOfficeMedia(bytes, 'ppt/slides/slide1.xml')).toBeNull();
    expect(readOfficeMedia(bytes, '../secret.png')).toBeNull();
    expect(readOfficeMedia(bytes, 'ppt/media/image1.svg')).toBeNull();
    expect(readOfficeMedia(bytes, 'ppt/media/missing.png')).toBeNull();
  });
});
