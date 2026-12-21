import PDFDocument from 'pdfkit';
import type { AttendanceSessionWithRecords, SchoolBranding } from '@/lib/types';

function formatDate(value: string): string {
  const d = new Date(`${value}T00:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
}

function formatTime(value: string | null | undefined): string {
  if (!value) return '—';
  const [hRaw, mRaw] = value.split(':');
  const h = Number(hRaw);
  const m = Number(mRaw ?? '0');
  if (!Number.isFinite(h) || !Number.isFinite(m)) return value;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function statusLabel(status: string): string {
  if (status === 'present') return 'Present';
  if (status === 'absent') return 'Absent';
  if (status === 'late') return 'Late';
  return 'Pending';
}

function statusColors(status: string): { fill: string; text: string } {
  if (status === 'present') return { fill: '#DCFCE7', text: '#166534' }; // light green
  if (status === 'absent') return { fill: '#FEE2E2', text: '#B91C1C' }; // light red
  if (status === 'late') return { fill: '#FEF3C7', text: '#92400E' };
  return { fill: '#F3F4F6', text: '#4B5563' };
}

export async function createAttendanceRegisterPdf(args: {
  school: SchoolBranding & { address?: string | null; email?: string | null; phone?: string | null; website?: string | null; academicYear?: string | null };
  session: AttendanceSessionWithRecords;
  lecturerName?: string | null;
  programme?: string | null;
  level?: string | null;
  classRepName?: string | null;
  classRepContact?: string | null;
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
    doc.moveDown(0.7);
    doc.fillColor('#102B25').font('Helvetica-Bold').fontSize(14).text('CLASS ATTENDANCE SHEET', left(), doc.y, { width: pageWidth(), align: 'center' });
    doc.moveDown(0.5);

    if (firstPage) {
      const infoTop = doc.y;
      const colW = pageWidth() / 2;
      const courseTitle = session.courseName || '—';
      const courseCode = session.courseCode || '—';
      const level = args.level?.trim() || '—';
      const academicSession = [session.academicYear, `Semester ${session.semester}`].filter(Boolean).join(' / ');
      const repName = args.classRepName?.trim() || (session.creatorRole === 'course_rep' ? session.creatorName : null) || '—';
      const repContact = args.classRepContact?.trim() || '—';
      const lecturerName = args.lecturerName?.trim() || session.creatorName || '—';
      const rows: Array<[string, string]> = [
        ['Course title', courseTitle],
        ['Course code', courseCode],
        ['Level', level],
        ['Academic session', academicSession || '—'],
        ['Programme', args.programme?.trim() || '—'],
        ["Lecturer's name", lecturerName],
        ['Start time', formatTime(session.startTime)],
        ['Finish time', formatTime(session.endTime)],
        ['Date', formatDate(session.sessionDate)],
        ["Class representative's name", repName],
        ['Class representative contact', repContact],
      ];
      doc.fontSize(9);
      let yy = infoTop;
      rows.forEach(([label, value], i) => {
        const x = left() + (i % 2) * colW;
        if (i % 2 === 0 && i > 0) yy += 16;
        doc.fillColor('#6b7280').font('Helvetica-Bold').text(`${label}: `, x, yy, { continued: true, width: colW - 8, lineBreak: false });
        doc.fillColor('#111827').font('Helvetica').text(String(value || '—'), { width: colW - 8, lineBreak: false, ellipsis: true });
      });
      doc.y = yy + 32;
      const sigY = doc.y;
      doc.fillColor('#374151').font('Helvetica').fontSize(9);
      doc.text("Lecturer's signature: ______________________________", left(), sigY, { width: colW - 10 });
      doc.text('Date: __________________', left(), sigY + 18, { width: colW - 10 });
      doc.text("Class rep's signature: ____________________________", left() + colW, sigY, { width: colW - 10 });
      doc.text('Date: __________________', left() + colW, sigY + 18, { width: colW - 10 });
      doc.y = sigY + 34;
    } else {
      doc.fillColor('#6b7280').font('Helvetica').fontSize(9).text(
        `${session.courseName}${session.courseCode ? ` (${session.courseCode})` : ''} | ${formatDate(session.sessionDate)} | ${formatTime(session.startTime)}${session.endTime ? ` - ${formatTime(session.endTime)}` : ''}`,
        left(), doc.y, { width: pageWidth(), align: 'center' }
      );
      doc.moveDown(0.6);
    }
  }

  function drawTableHeader() {
    const y = doc.y;
    const widths = [95, pageWidth() - 95 - 105 - 85, 105, 85];
    const headers = ['Index Number', 'Full Name', 'Date', 'Status'];
    doc.save();
    doc.fillColor('#102B25').rect(left(), y, pageWidth(), 22).fill();
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(9);
    let x = left();
    headers.forEach((h, i) => { doc.text(h, x + 4, y + 6, { width: widths[i] - 8, lineBreak: false }); x += widths[i]; });
    doc.restore();
    doc.y = y + 22;
    return widths;
  }

  function ensureSpace(rowHeight: number, widths: number[]) {
    const bottom = doc.page.height - doc.page.margins.bottom - 24;
    if (doc.y + rowHeight > bottom) {
      doc.addPage();
      drawHeader(false);
      return drawTableHeader();
    }
    return widths;
  }

  drawHeader(true);
  let widths = drawTableHeader();

  const sorted = [...session.records].sort((a, b) => {
    const idx = a.indexNumber.localeCompare(b.indexNumber, undefined, { numeric: true, sensitivity: 'base' });
    if (idx !== 0) return idx;
    return (a.studentName || '').localeCompare(b.studentName || '');
  });

  sorted.forEach((r, idx) => {
    const rowHeight = 20;
    widths = ensureSpace(rowHeight, widths);
    const y = doc.y;
    if (idx % 2 === 1) { doc.save(); doc.fillColor('#F8FAFC').rect(left(), y, pageWidth(), rowHeight).fill(); doc.restore(); }
    const values = [r.indexNumber, r.studentName || '—', formatDate(session.sessionDate), statusLabel(r.status)];
    let x = left();
    values.forEach((v, i) => {
      const isStatus = i === 3;
      if (isStatus) {
        const c = statusColors(r.status);
        doc.save().fillColor(c.fill).rect(x + 2, y + 2, widths[i] - 4, rowHeight - 4).fill().restore();
        doc.fillColor(c.text).font('Helvetica-Bold').fontSize(9)
          .text(String(v), x + 4, y + 6, { width: widths[i] - 8, align: 'center', lineBreak: false, ellipsis: true });
      } else {
        doc.fillColor('#111827').font('Helvetica').fontSize(9)
          .text(String(v), x + 4, y + 6, { width: widths[i] - 8, lineBreak: false, ellipsis: true });
      }
      x += widths[i];
    });
    doc.save().strokeColor('#E5E7EB').lineWidth(0.5).moveTo(left(), y + rowHeight).lineTo(left() + pageWidth(), y + rowHeight).stroke().restore();
    doc.y = y + rowHeight;
  });

  const bottom = doc.page.height - doc.page.margins.bottom - 54;
  if (doc.y + 44 > bottom) { doc.addPage(); drawHeader(false); }
  doc.moveDown(0.8);
  const totals = { total: sorted.length, present: session.presentCount, absent: session.absentCount, late: session.lateCount, pending: session.pendingCount };
  doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9).text(
    `Total: ${totals.total}   Present: ${totals.present}   Absent: ${totals.absent}   Late: ${totals.late}   Pending: ${totals.pending}`,
    left(), doc.y, { width: pageWidth() }
  );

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
