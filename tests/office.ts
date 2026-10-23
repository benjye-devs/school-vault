/**
 * Minimal Office fixtures for the reader tests.
 *
 * A `.pptx`/`.docx` is only a ZIP of XML, so the tests build one by hand:
 * stored (uncompressed) entries, correct central directory, real CRCs. That
 * keeps the reader under test honest without shipping binary fixtures.
 */

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildZip(files: Record<string, string | Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  const names = Object.keys(files);
  for (const name of names) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.isBuffer(files[name]) ? files[name] : Buffer.from(files[name], 'utf8');
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }

  const centralDirectory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralDirectory, end]);
}

/** A one-pixel PNG, used as the picture embedded in each fixture. */
export const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function slide(title: string, body: string[], pictureId?: string): string {
  // A newline in the fixture title becomes a real line break between text runs,
  // which is how PowerPoint stores a title broken over two lines.
  const titleRuns = title
    .split('\n')
    .map((part, index) => `${index > 0 ? '<a:br/>' : ''}<a:r><a:t>${part}</a:t></a:r>`)
    .join('');

  const bodyShapes = body
    .map(
      (line) =>
        `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
        `<p:txBody><a:bodyPr/><a:p><a:r><a:t>${line}</a:t></a:r></a:p></p:txBody></p:sp>`,
    )
    .join('');

  return (
    `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<p:cSld><p:spTree>` +
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr>` +
    `<p:ph type="title"/></p:nvPr></p:nvSpPr>` +
    `<p:txBody><a:bodyPr/><a:p>${titleRuns}</a:p></p:txBody></p:sp>` +
    bodyShapes +
    (pictureId ? `<p:pic><p:blipFill><a:blip r:embed="${pictureId}"/></p:blipFill></p:pic>` : '') +
    `</p:spTree></p:cSld></p:sld>`
  );
}

/** A three-slide deck: numbered 1, 2 and 10 to prove the ordering is numeric. */
export function pptxBuffer(): Buffer {
  return buildZip({
    'ppt/slides/slide1.xml': slide('Week 1\n&amp; welcome', ['First point', 'Second point'], 'rId2'),
    'ppt/slides/_rels/slide1.xml.rels':
      '<Relationships><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>',
    'ppt/slides/slide2.xml': slide('Week 2', ['Vectors'], 'rId2'),
    'ppt/slides/_rels/slide2.xml.rels':
      '<Relationships><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>',
    'ppt/slides/slide10.xml': slide('Week 10', []),
    'ppt/media/image1.png': PNG_BYTES,
  });
}

export function docxBuffer(): Buffer {
  return buildZip({
    'word/document.xml':
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><w:body>' +
      '<w:p><w:r><w:t>Course outline</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>Assessment is 60% &amp; 40%.</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>Read the</w:t></w:r><w:r><w:t> handbook.</w:t></w:r></w:p>' +
      '<w:p><w:r><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:r></w:p>' +
      '</w:body></w:document>',
    'word/_rels/document.xml.rels':
      '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>',
    'word/media/image1.png': PNG_BYTES,
  });
}
