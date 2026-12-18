import PDFDocument from 'pdfkit';
import type { AttendanceSessionWithRecords, SchoolBranding } from '@/lib/types';

function formatDate(value: string): string {
  const d = new Date(`${value}T00:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
}

function statusLabel(status: string): string {
  if (status === 'present') return 'PRESENT';
  if (status === 'absent') return 'ABSENT';
  if (status === 'late') return 'LATE';
  return 'PENDING';
}

function statusColor(status: string): string {
  if (status === 'present') return '#15803d';
  if (status === 'absent') return '#dc2626';
  if (status === 'late') return '#b45309';
  return '#6b7280';
}

export async function createAttendanceRegisterPdf(args: {
  school: SchoolBranding & { address?: string | null; email?: string | null; phone?: string | null; website?: string | null; academicYear?: string | null };
  session: AttendanceSessionWithRecords;
  lecturerName?: string | null;
  programme?: string | null;
  level?: string | null;
}): Promise<Buffer> {
  const { school, session } = args;
  const doc = new PDFDocument({ size: 'A4', margin: 36, bufferPages: true });
  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(Buffer.from(c)));

  const pageWidth = () => doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const left = () => doc.page.margins.left;

  function drawHeader(firstPage: boolean) {
    const y = doc.page.margins.top;
    doc.fillColor('#102B25').font('Helvetica-Bold').fontSize(16).text(school.name, left(), y, { width: pageWidth(), align: 'center' });
    doc.moveDown(0.2);
    doc.fillColor('#374151').font('Helvetica').fontSize(9);
    const contact = [school.address, school.email, school.phone, school.website].filter(Boolean).join(' | ');
    if (contact) doc.text(contact, left(), doc.y, { width: pageWidth(), align: 'center' });
    doc.moveDown(0.6);
    doc.fillColor('#102B25').font('Helvetica-Bold').fontSize(13).text('OFFICIAL ATTENDANCE REGISTER', left(), doc.y, { width: pageWidth(), align: 'center' });
    doc.moveDown(0.5);

    if (firstPage) {
      const infoTop = doc.y;
      const colW = pageWidth() / 2;
      const rows: Array<[string, string]> = [
        ['Course', `${session.courseName}${session.courseCode ? ` (${session.courseCode})` : ''}`],
        ['Programme / Level', [args.programme, args.level].filter(Boolean).join(' / ') || '—'],
        ['Lecturer', args.lecturerName || session.creatorName || '—'],
        ['Class Representative', session.creatorRole === 'course_rep' ? (session.creatorName || '—') : '—'],
        ['Date', formatDate(session.sessionDate)],
        ['Time', `${session.startTime}${session.endTime ? ` - ${session.endTime}` : ''}`],
        ['Academic Year / Semester', `${session.academicYear} / Semester ${session.semester}`],
        ['Session Topic', session.topic || '—'],
      ];
      doc.fontSize(9);
      let yy = infoTop;
      rows.forEach(([label, value], i) => {
        const x = left() + (i % 2) * colW;
        if (i % 2 === 0 && i > 0) yy += 16;
        doc.fillColor('#6b7280').font('Helvetica-Bold').text(`${label}:`, x, yy, { continued: true, width: colW - 8 });
        doc.fillColor('#111827').font('Helvetica').text(` ${value}`, { width: colW - 8 });
      });
      doc.y = yy + 24;
      // signature placeholders
      const sigY = doc.y + 8;
      doc.fillColor('#374151').font('Helvetica').fontSize(9);
      doc.text('Lecturer Signature: ______________________________', left(), sigY, { width: colW - 10 });
      doc.text('Class Rep Signature: _____________________________', left() + colW, sigY, { width: colW - 10 });
      doc.y = sigY + 24;
    } else {
      doc.fillColor('#6b7280').font('Helvetica').fontSize(9).text(
        `${session.courseName}${session.courseCode ? ` (${session.courseCode})` : ''} | ${formatDate(session.sessionDate)} | ${session.startTime}${session.endTime ? ` - ${session.endTime}` : ''}`,
        left(), doc.y, { width: pageWidth(), align: 'center' }
      );
      doc.moveDown(0.6);
    }
  }

  function drawTableHeader() {
    const y = doc.y;
    const widths = [90, pageWidth() - 90 - 120 - 90, 120, 90];
    const headers = ['Index Number', 'Full Name', 'Date', 'Status'];
    doc.save();
    doc.fillColor('#102B25').rect(left(), y, pageWidth(), 20).fill();
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(9);
    let x = left();
    headers.forEach((h, i) => { doc.text(h, x + 4, y + 6, { width: widths[i] - 8, lineBreak: false }); x += widths[i]; });
    doc.restore();
    doc.y = y + 20;
    return widths;
  }

  function ensureSpace(rowHeight: number, widths: number[]) {
    const bottom = doc.page.height - doc.page.margins.bottom - 30;
    if (doc.y + rowHeight > bottom) {
      doc.addPage();
      drawHeader(false);
      drawTableHeader();
    }
    return widths;
  }

  drawHeader(true);
  let widths = drawTableHeader();

  const rows = session.records;
  rows.forEach((r, idx) => {
    const rowHeight = 20;
    widths = ensureSpace(rowHeight, widths);
    const y = doc.y;
    if (idx % 2 === 1) { doc.save(); doc.fillColor('#F8FAFC').rect(left(), y, pageWidth(), rowHeight).fill(); doc.restore(); }
    const values = [r.indexNumber, r.studentName || '—', formatDate(session.sessionDate), statusLabel(r.status)];
    let x = left();
    values.forEach((v, i) => {
      const isStatus = i === 3;
      doc.fillColor(isStatus ? statusColor(r.status) : '#111827').font(isStatus ? 'Helvetica-Bold' : 'Helvetica').fontSize(9)
        .text(String(v), x + 4, y + 6, { width: widths[i] - 8, lineBreak: false, ellipsis: true });
      x += widths[i];
    });
    // row border
    doc.save().strokeColor('#E5E7EB').lineWidth(0.5).moveTo(left(), y + rowHeight).lineTo(left() + pageWidth(), y + rowHeight).stroke().restore();
    doc.y = y + rowHeight;
  });

  // totals/signature footer on last page
  const bottom = doc.page.height - doc.page.margins.bottom - 80;
  if (doc.y + 90 > bottom) { doc.addPage(); drawHeader(false); }
  doc.moveDown(1);
  doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9).text(
    `Total: ${session.records.length}   Present: ${session.presentCount}   Absent: ${session.absentCount}   Pending: ${session.pendingCount}`,
    left(), doc.y, { width: pageWidth() }
  );
  doc.moveDown(1.2);
  doc.fillColor('#374151').font('Helvetica').fontSize(9);
  const colW = pageWidth() / 2;
  const sigY = doc.y;
  doc.text('Lecturer Signature: ______________________________', left(), sigY, { width: colW - 10 });
  doc.text('Date: __________________', left(), sigY + 18, { width: colW - 10 });
  doc.text('Class Representative Signature: ___________________', left() + colW, sigY, { width: colW - 10 });
  doc.text('Date: __________________', left() + colW, sigY + 18, { width: colW - 10 });

  // page numbers
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.fillColor('#6b7280').font('Helvetica').fontSize(8).text(
      `Page ${i + 1} of ${range.count} | Generated ${new Date().toLocaleString('en-GB')}`,
      left(), doc.page.height - doc.page.margins.bottom + 8, { width: pageWidth(), align: 'center' }
    );
  }

  doc.end();
  return await new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}
