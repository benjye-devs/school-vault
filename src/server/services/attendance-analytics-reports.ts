import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type {
  AnalyticsStudent,
  AttendanceAnalytics,
  AttendanceRegisterSession,
} from '@/server/services/attendance-analytics';

function safeCell(value: string | null): string {
  const text = value ?? '';
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

function courseLabel(courseName: string, courseCode: string | null): string {
  return courseCode ? `${courseName} (${courseCode})` : courseName;
}

export async function createAttendanceExcelReport(
  analytics: AttendanceAnalytics,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'ClassVault';
  workbook.created = new Date(analytics.generatedAt);
  workbook.subject = 'Attendance analytics';
  workbook.title = 'ClassVault Attendance Analytics';

  const overview = workbook.addWorksheet('Overview');
  overview.columns = [
    { header: 'Course', key: 'course', width: 36 },
    { header: 'Academic year', key: 'academicYear', width: 18 },
    { header: 'Semester', key: 'semester', width: 12 },
    { header: 'Enrolled students', key: 'students', width: 20 },
    { header: 'Finalized sessions', key: 'sessions', width: 20 },
    { header: 'Average attendance', key: 'average', width: 22 },
    { header: `Below ${analytics.filters.threshold}%`, key: 'low', width: 18 },
  ];
  overview.addRows(analytics.courses.map((course) => ({
    course: safeCell(courseLabel(course.courseName, course.courseCode)),
    academicYear: safeCell(course.academicYear),
    semester: course.semester,
    students: course.enrolledStudents,
    sessions: course.finalizedSessions,
    average: course.averageAttendancePercentage === null
      ? 'N/A'
      : `${course.averageAttendancePercentage}%`,
    low: course.lowAttendanceStudents,
  })));
  overview.addRow([]);
  overview.addRow(['Report generated', new Date(analytics.generatedAt).toISOString()]);
  overview.addRow(['Date range', `${analytics.filters.startDate ?? 'All'} – ${analytics.filters.endDate ?? 'All'}`]);
  overview.addRow(['Selected courses', analytics.courses.length]);
  overview.addRow(['Unique students', analytics.summary.totalStudents]);
  overview.addRow(['Finalized sessions', analytics.summary.totalFinalizedSessions]);
  overview.addRow([
    'Average attendance',
    analytics.summary.averageAttendancePercentage === null
      ? 'N/A'
      : `${analytics.summary.averageAttendancePercentage}%`,
  ]);
  overview.addRow([`Students below ${analytics.filters.threshold}%`, analytics.summary.lowAttendanceStudents]);

  const qrCount = analytics.register.records.filter((r) => r.verificationMethod === 'QR').length;
  const codeCount = analytics.register.records.filter((r) => r.verificationMethod === 'CODE').length;
  overview.addRow([]);
  overview.addRow(['Verification method', 'Records']);
  overview.addRow(['QR code', qrCount]);
  overview.addRow(['Manual code', codeCount]);

  const studentAttendance = workbook.addWorksheet('Student Attendance');
  studentAttendance.columns = [
    { header: 'Student name', key: 'name', width: 28 },
    { header: 'Index number', key: 'index', width: 20 },
    { header: 'Course', key: 'course', width: 36 },
    { header: 'Sessions attended', key: 'attended', width: 19 },
    { header: 'Sessions absent', key: 'absent', width: 18 },
    { header: 'Sessions late', key: 'late', width: 16 },
    { header: 'Finalized sessions', key: 'sessions', width: 19 },
    { header: 'Attendance percentage', key: 'percentage', width: 24 },
  ];
  studentAttendance.addRows(analytics.students.map((student) => ({
    name: safeCell(student.studentName),
    index: safeCell(student.indexNumber),
    course: safeCell(courseLabel(student.courseName, student.courseCode)),
    attended: student.sessionsAttended,
    absent: student.sessionsMissed,
    late: student.lateSessions,
    sessions: student.finalizedSessions,
    percentage: student.attendancePercentage === null
      ? 'N/A'
      : `${student.attendancePercentage}%`,
  })));

  const monthlyTrends = workbook.addWorksheet('Monthly Trends');
  monthlyTrends.columns = [
    { header: 'Month', key: 'month', width: 16 },
    { header: 'Finalized sessions', key: 'sessions', width: 20 },
    { header: 'Present', key: 'present', width: 14 },
    { header: 'Absent', key: 'absent', width: 14 },
    { header: 'Late', key: 'late', width: 14 },
    { header: 'Average attendance', key: 'average', width: 22 },
  ];
  monthlyTrends.addRows(analytics.monthlyTrends.map((trend) => ({
    month: trend.month,
    sessions: trend.finalizedSessions,
    present: trend.presentRecords,
    absent: trend.absentRecords,
    late: trend.lateRecords,
    average: trend.averageAttendancePercentage === null
      ? 'N/A'
      : `${trend.averageAttendancePercentage}%`,
  })));

  const lowAttendance = workbook.addWorksheet('Low Attendance');
  lowAttendance.columns = [
    { header: 'Student name', key: 'name', width: 28 },
    { header: 'Index number', key: 'index', width: 20 },
    { header: 'Course', key: 'course', width: 36 },
    { header: 'Attendance percentage', key: 'percentage', width: 24 },
    { header: 'Sessions attended', key: 'attended', width: 19 },
    { header: 'Sessions missed', key: 'missed', width: 18 },
  ];
  lowAttendance.addRows(analytics.students
    .filter((student) =>
      student.attendancePercentage !== null
      && student.attendancePercentage < analytics.filters.threshold,
    )
    .map((student) => ({
      name: safeCell(student.studentName),
      index: safeCell(student.indexNumber),
      course: safeCell(courseLabel(student.courseName, student.courseCode)),
      percentage: `${student.attendancePercentage}%`,
      attended: student.sessionsAttended,
      missed: student.sessionsMissed,
    })));

  for (const sheet of workbook.worksheets) {
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    const header = sheet.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF17365D' } };
    header.alignment = { vertical: 'middle', wrapText: true };
    header.height = 28;
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: sheet.columnCount },
    };
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

type PdfReportType = 'summary' | 'register';

interface PdfColumn {
  label: string;
  width: number;
  align?: 'left' | 'center' | 'right';
  headerFontSize?: number;
}

interface PdfCell {
  text: string;
  align?: 'left' | 'center' | 'right';
}

const NAVY = '#17365D';
const INK = '#1F2937';
const MUTED = '#5B6472';
const BORDER = '#D5DBE4';
const STRIPE = '#F5F7FA';
const PAGE_GUTTER = 39;
const BODY_FONT_SIZE = 8.2;

function percentage(value: number | null): string {
  return value === null ? 'N/A' : `${value}%`;
}

function periodLabel(analytics: AttendanceAnalytics): string {
  const start = analytics.filters.startDate ?? 'All dates';
  const end = analytics.filters.endDate ?? 'All dates';
  return start === end ? start : `${start} to ${end}`;
}

function generatedDate(analytics: AttendanceAnalytics): string {
  return new Date(analytics.generatedAt).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function sessionDateLabel(session: AttendanceRegisterSession): string {
  const parsed = new Date(`${session.sessionDate}T00:00:00Z`);
  const date = Number.isNaN(parsed.getTime())
    ? session.sessionDate
    : parsed.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      timeZone: 'UTC',
    });
  return `${date}\n${session.startTime.slice(0, 5)}`;
}

function studentCategory(student: AnalyticsStudent, threshold: number): string {
  if (student.attendancePercentage === null) return 'No records';
  return student.attendancePercentage < threshold ? 'Below threshold' : 'Meets threshold';
}

function withAttendanceCount(analytics: AttendanceAnalytics, key: 'presentSessions' | 'absentSessions' | 'lateSessions') {
  return analytics.students.reduce((total, student) => total + student[key], 0);
}

function reportTitle(type: PdfReportType): string {
  return type === 'summary'
    ? 'STUDENT ATTENDANCE REPORT · SUMMARY'
    : 'STUDENT ATTENDANCE REPORT · DETAILED REGISTER';
}

export async function createAttendancePdfReport(
  analytics: AttendanceAnalytics,
  type: PdfReportType = 'summary',
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const layout = type === 'summary' ? 'portrait' : 'landscape';
    const document = new PDFDocument({
      size: 'A4',
      layout,
      margin: 0,
      bufferPages: true,
    });
    const chunks: Buffer[] = [];
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('error', reject);
    document.on('end', () => resolve(Buffer.concat(chunks)));

    const pageWidth = document.page.width;
    const pageHeight = document.page.height;
    const contentWidth = pageWidth - PAGE_GUTTER * 2;
    const contentBottom = pageHeight - (type === 'register' ? 42 : 47);
    const contentTop = type === 'register' ? 68 : 76;
    let y = contentTop;

    const drawPageHeader = () => {
      document.save();
      document.font('Helvetica-Bold').fontSize(13).fillColor(NAVY)
        .text('ClassVault', PAGE_GUTTER, 23, { lineBreak: false });
      document.font('Helvetica').fontSize(8).fillColor(MUTED)
        .text('ACADEMIC ADMINISTRATIVE RECORD', PAGE_GUTTER, 42, {
          lineBreak: false,
        });
      document.font('Helvetica-Bold').fontSize(9).fillColor(NAVY)
        .text('STUDENT ATTENDANCE REPORT', PAGE_GUTTER, 26, {
          width: contentWidth,
          align: 'right',
          lineBreak: false,
        });
      document.moveTo(PAGE_GUTTER, 60).lineTo(pageWidth - PAGE_GUTTER, 60)
        .lineWidth(0.7).strokeColor(BORDER).stroke();
      document.restore();
    };

    const addReportPage = () => {
      document.addPage({ size: 'A4', layout, margin: 0 });
      drawPageHeader();
      y = contentTop;
    };

    const drawText = (
      text: string,
      x: number,
      top: number,
      width: number,
      options: { font?: string; size?: number; color?: string; align?: 'left' | 'center' | 'right' } = {},
    ) => {
      document.font(options.font ?? 'Helvetica')
        .fontSize(options.size ?? BODY_FONT_SIZE)
        .fillColor(options.color ?? INK)
        .text(text, x, top, {
          width,
          align: options.align ?? 'left',
          lineGap: 1,
        });
    };

    const ensureSpace = (height: number) => {
      if (y + height > contentBottom) addReportPage();
    };

    const drawSectionTitle = (title: string, subtitle?: string) => {
      ensureSpace(subtitle ? 38 : 25);
      drawText(title, PAGE_GUTTER, y, contentWidth, {
        font: 'Helvetica-Bold',
        size: 10,
        color: NAVY,
      });
      y += 16;
      if (subtitle) {
        drawText(subtitle, PAGE_GUTTER, y, contentWidth, { size: 7.5, color: MUTED });
        y += 14;
      }
    };

    const drawTableHeader = (columns: PdfColumn[]) => {
      const height = 28;
      let x = PAGE_GUTTER;
      document.save();
      document.rect(PAGE_GUTTER, y, contentWidth, height).fill(NAVY);
      columns.forEach((column) => {
        drawText(column.label, x + 4, y + 5, column.width - 8, {
          font: 'Helvetica-Bold',
          size: column.headerFontSize ?? 7,
          color: '#FFFFFF',
          align: column.align ?? 'left',
        });
        x += column.width;
      });
      document.restore();
      y += height;
    };

    const rowHeight = (columns: PdfColumn[], cells: PdfCell[]) => {
      document.font('Helvetica').fontSize(BODY_FONT_SIZE);
      const heights = cells.map((cell, index) => document.heightOfString(cell.text, {
        width: Math.max(columns[index].width - 10, 10),
        lineGap: 1,
      }));
      return Math.max(19, ...heights.map((height) => height + 7));
    };

    const drawTableRow = (
      columns: PdfColumn[],
      cells: PdfCell[],
      rowIndex: number,
      height: number,
    ) => {
      document.save();
      if (rowIndex % 2 === 1) {
        document.rect(PAGE_GUTTER, y, contentWidth, height).fill(STRIPE);
      }
      document.rect(PAGE_GUTTER, y, contentWidth, height)
        .lineWidth(0.35).strokeColor(BORDER).stroke();
      let x = PAGE_GUTTER;
      columns.forEach((column, index) => {
        const cell = cells[index] ?? { text: '' };
        drawText(cell.text, x + 5, y + 4, column.width - 10, {
          size: BODY_FONT_SIZE,
          color: INK,
          align: cell.align ?? column.align ?? 'left',
        });
        x += column.width;
      });
      document.restore();
      y += height;
    };

    const drawTableMessage = (message: string) => {
      const height = 25;
      ensureSpace(height);
      document.save();
      document.rect(PAGE_GUTTER, y, contentWidth, height)
        .lineWidth(0.35).strokeColor(BORDER).stroke();
      drawText(message, PAGE_GUTTER + 6, y + 7, contentWidth - 12, {
        size: 8,
        color: MUTED,
      });
      document.restore();
      y += height;
    };

    const drawPagedTable = (
      title: string,
      subtitle: string,
      columns: PdfColumn[],
      rows: PdfCell[][],
    ) => {
      const totalRowsHeight = rows.reduce(
        (total, cells) => total + rowHeight(columns, cells),
        0,
      );
      const beginTable = (continued: boolean) => {
        const tableNeedsFreshPage = !continued
          && y > contentTop
          && y + 87 + totalRowsHeight > contentBottom;
        if (continued || tableNeedsFreshPage || y + 87 > contentBottom) addReportPage();
        drawSectionTitle(continued ? `${title} · continued` : title, subtitle);
        drawTableHeader(columns);
      };
      beginTable(false);
      let rowIndex = 0;
      for (const cells of rows) {
        const height = rowHeight(columns, cells);
        if (y + height > contentBottom) {
          beginTable(true);
          rowIndex = 0;
        }
        drawTableRow(columns, cells, rowIndex, height);
        rowIndex += 1;
      }
      y += 13;
    };

    const drawReportMetadata = () => {
      drawText(
        type === 'summary' ? 'Attendance Summary Report' : 'Detailed Attendance Register',
        PAGE_GUTTER,
        y,
        contentWidth,
        { font: 'Helvetica-Bold', size: 14, color: NAVY },
      );
      y += 23;
      drawText(`Reporting period: ${periodLabel(analytics)}`, PAGE_GUTTER, y, contentWidth / 2, {
        size: 8,
      });
      drawText(`Generated: ${generatedDate(analytics)}`, PAGE_GUTTER + contentWidth / 2, y, contentWidth / 2, {
        size: 8,
        color: MUTED,
        align: 'right',
      });
      y += 19;
    };

    const drawFooter = (pageIndex: number, pageCount: number) => {
      document.save();
      document.moveTo(PAGE_GUTTER, pageHeight - 34)
        .lineTo(pageWidth - PAGE_GUTTER, pageHeight - 34)
        .lineWidth(0.55).strokeColor(BORDER).stroke();
      drawText(
        `${reportTitle(type)} · ${generatedDate(analytics)}`,
        PAGE_GUTTER,
        pageHeight - 26,
        contentWidth - 65,
        { size: 6.8, color: MUTED },
      );
      drawText(`Page ${pageIndex + 1} of ${pageCount}`, pageWidth - PAGE_GUTTER - 65, pageHeight - 26, 65, {
        size: 6.8,
        color: MUTED,
        align: 'right',
      });
      document.restore();
    };

    const drawSummaryReport = () => {
      drawReportMetadata();
      const courseColumns: PdfColumn[] = [
        { label: 'COURSE', width: 198 },
        { label: 'CODE', width: 68 },
        { label: 'ACADEMIC YEAR', width: 91 },
        { label: 'SEMESTER', width: 61 },
        { label: 'ENROLLED', width: 48, align: 'right' },
        { label: 'SESSIONS', width: contentWidth - 466, align: 'right' },
      ];
      const courseRows = analytics.courses.map((course) => [
        { text: course.courseName },
        { text: course.courseCode ?? '—' },
        { text: course.academicYear },
        { text: `Semester ${course.semester}` },
        { text: String(course.enrolledStudents), align: 'right' as const },
        { text: String(course.finalizedSessions), align: 'right' as const },
      ]);
      if (courseRows.length === 0) {
        courseRows.push([{ text: 'No courses match the selected filters.' }]);
      }
      drawPagedTable(
        'Course information',
        'Selected academic courses included in this report',
        courseColumns,
        courseRows,
      );

      drawSectionTitle('Attendance summary');
      const summaryCards = [
        ['Enrolled students', analytics.summary.totalStudents.toLocaleString()],
        ['Finalized sessions', analytics.summary.totalFinalizedSessions.toLocaleString()],
        ['Average attendance', percentage(analytics.summary.averageAttendancePercentage)],
        ['Present records', withAttendanceCount(analytics, 'presentSessions').toLocaleString()],
        ['Absent records', withAttendanceCount(analytics, 'absentSessions').toLocaleString()],
        ['Late records', withAttendanceCount(analytics, 'lateSessions').toLocaleString()],
      ];
      const cardGap = 7;
      const cardWidth = (contentWidth - cardGap * 2) / 3;
      summaryCards.forEach(([label, value], index) => {
        const row = Math.floor(index / 3);
        const column = index % 3;
        const x = PAGE_GUTTER + column * (cardWidth + cardGap);
        const top = y + row * 39;
        document.save();
        document.roundedRect(x, top, cardWidth, 33, 2)
          .lineWidth(0.55).strokeColor(BORDER).stroke();
        drawText(label, x + 7, top + 5, cardWidth - 14, {
          size: 7,
          color: MUTED,
        });
        drawText(value, x + 7, top + 16, cardWidth - 14, {
          font: 'Helvetica-Bold',
          size: 11,
          color: NAVY,
        });
        document.restore();
      });
      y += 83;

      const lowStudents = analytics.students.filter((student) =>
        student.attendancePercentage !== null
        && student.attendancePercentage < analytics.filters.threshold,
      );
      if (lowStudents.length === 0) {
        drawSectionTitle(
          'Students below the attendance threshold',
          `Threshold: ${analytics.filters.threshold}%`,
        );
        drawTableMessage('No students are below the selected threshold.');
      } else {
        const lowColumns: PdfColumn[] = [
          { label: 'NO.', width: 25, align: 'center' },
          { label: 'INDEX NUMBER', width: 108, headerFontSize: 6.4 },
          { label: 'STUDENT NAME', width: 140 },
          { label: 'COURSE', width: 130 },
          { label: 'ATTENDANCE', width: 60, align: 'right', headerFontSize: 6.4 },
          { label: 'ATTENDED', width: contentWidth - 463, align: 'right', headerFontSize: 6.4 },
        ];
        const lowRows = lowStudents.map((student, index) => [
          { text: String(index + 1), align: 'center' as const },
          { text: student.indexNumber },
          { text: student.studentName ?? 'Unnamed student' },
          { text: courseLabel(student.courseName, student.courseCode) },
          { text: percentage(student.attendancePercentage), align: 'right' as const },
          { text: String(student.sessionsAttended), align: 'right' as const },
        ]);
        drawPagedTable(
          'Students below the attendance threshold',
          `Threshold: ${analytics.filters.threshold}%`,
          lowColumns,
          lowRows,
        );
      }

      const studentColumns: PdfColumn[] = [
        { label: 'NO.', width: 25, align: 'center' },
        { label: 'INDEX NUMBER', width: 112, headerFontSize: 6.4 },
        { label: 'STUDENT NAME', width: 120 },
        { label: 'ATTENDED', width: 46, align: 'right', headerFontSize: 6.4 },
        { label: 'ABSENCES', width: 44, align: 'right', headerFontSize: 6.4 },
        { label: 'LATE', width: 32, align: 'right' },
        { label: 'ATTENDANCE', width: 55, align: 'right', headerFontSize: 6.4 },
        { label: 'CATEGORY', width: contentWidth - 434, headerFontSize: 6.4 },
      ];
      for (const course of analytics.courses) {
        const courseStudents = analytics.students
          .filter((student) => student.courseId === course.courseId);
        const rows: PdfCell[][] = courseStudents.map((student, index) => [
            { text: String(index + 1), align: 'center' },
            { text: student.indexNumber },
            { text: student.studentName ?? 'Unnamed student' },
            { text: String(student.sessionsAttended), align: 'right' },
            { text: String(student.sessionsMissed), align: 'right' },
            { text: String(student.lateSessions), align: 'right' },
            { text: percentage(student.attendancePercentage), align: 'right' },
            { text: studentCategory(student, analytics.filters.threshold) },
          ]);
        if (rows.length === 0) {
          drawSectionTitle(
            'Student attendance breakdown',
            `${courseLabel(course.courseName, course.courseCode)} · ${course.academicYear} · Semester ${course.semester}`,
          );
          drawTableMessage('No enrolled students.');
        } else {
          drawPagedTable(
            'Student attendance breakdown',
            `${courseLabel(course.courseName, course.courseCode)} · ${course.academicYear} · Semester ${course.semester}`,
            studentColumns,
            rows,
          );
        }
      }

    };

    const drawRegisterReport = () => {
      drawText(`Reporting period: ${periodLabel(analytics)}`, PAGE_GUTTER, y, contentWidth / 2, {
        size: 7.5,
      });
      drawText(`Generated: ${generatedDate(analytics)}`, PAGE_GUTTER + contentWidth / 2, y, contentWidth / 2, {
        size: 7.5,
        color: MUTED,
        align: 'right',
      });
      y += 14;
      const recordMap = new Map(
        analytics.register.records.map((record) => [
          `${record.courseId}:${record.studentId}:${record.sessionId}`,
          {
            status: record.status,
            verificationMethod: record.verificationMethod,
          },
        ]),
      );
      const courseIds = [...new Set(analytics.courses.map((course) => course.courseId))];
      if (analytics.register.sessions.length === 0) {
        drawSectionTitle('Session-by-session attendance register');
        drawText(
          'No finalized attendance sessions are available for this reporting period.',
          PAGE_GUTTER,
          y,
          contentWidth,
          { size: 9, color: MUTED },
        );
        return;
      }

      const maxSessionsPerPage = 8;
      let hasStartedRegisterTable = false;
      for (const courseId of courseIds) {
        const course = analytics.courses.find((item) => item.courseId === courseId);
        if (!course) continue;
        const sessions = analytics.register.sessions.filter((session) => session.courseId === courseId);
        const students = analytics.students.filter((student) => student.courseId === courseId);
        for (let sessionOffset = 0; sessionOffset < sessions.length; sessionOffset += maxSessionsPerPage) {
          const visibleSessions = sessions.slice(sessionOffset, sessionOffset + maxSessionsPerPage);
          const indexWidth = 130;
          const nameWidth = 164;
          const numberWidth = 26;
          const attendanceWidth = 57;
          const sessionWidth = (contentWidth - indexWidth - nameWidth - numberWidth - attendanceWidth)
            / visibleSessions.length;
          const columns: PdfColumn[] = [
            { label: 'NO.', width: numberWidth, align: 'center' },
            { label: 'INDEX NUMBER', width: indexWidth, headerFontSize: 6.4 },
            { label: 'STUDENT NAME', width: nameWidth },
            ...visibleSessions.map((session) => ({
              label: sessionDateLabel(session),
              width: sessionWidth,
              align: 'center' as const,
              headerFontSize: 6.4,
            })),
            { label: 'OVERALL', width: attendanceWidth, align: 'right', headerFontSize: 6.4 },
          ];
          const subtitle = `${course.academicYear} · Semester ${course.semester} · `
            + `Sessions ${sessionOffset + 1}–${sessionOffset + visibleSessions.length} of ${sessions.length}`;
          const beginRegisterPage = (continued: boolean) => {
            if (continued || hasStartedRegisterTable) addReportPage();
            drawSectionTitle(
              `Session-by-session attendance register · ${courseLabel(course.courseName, course.courseCode)}`,
              subtitle,
            );
            drawTableHeader(columns);
            hasStartedRegisterTable = true;
          };
          beginRegisterPage(false);
          const rows = students.length > 0 ? students : [];
          if (rows.length === 0) {
            drawTableMessage('No enrolled students for this course.');
            y += 12;
            continue;
          }
          let rowIndex = 0;
          for (const [studentIndex, student] of rows.entries()) {
            const cells: PdfCell[] = [
              { text: String(studentIndex + 1), align: 'center' },
              { text: student.indexNumber },
              { text: student.studentName ?? 'Unnamed student' },
              ...visibleSessions.map((session) => {
                const entry = recordMap.get(`${courseId}:${student.studentId}:${session.id}`);
                const recordStatus = entry?.status;
                const method = entry?.verificationMethod;
                const text = recordStatus
                  ? `${recordStatus[0].toUpperCase() + recordStatus.slice(1)}${method ? ` (${method})` : ''}`
                  : '—';
                return {
                  text,
                  align: 'center' as const,
                };
              }),
              { text: percentage(student.attendancePercentage), align: 'right' },
            ];
            const height = rowHeight(columns, cells);
            if (y + height > contentBottom) {
              beginRegisterPage(true);
              rowIndex = 0;
            }
            drawTableRow(columns, cells, rowIndex, height);
            rowIndex += 1;
          }
          y += 14;
        }
      }
    };

    drawPageHeader();
    if (type === 'summary') drawSummaryReport();
    else drawRegisterReport();

    const pages = document.bufferedPageRange();
    for (let page = pages.start; page < pages.start + pages.count; page += 1) {
      document.switchToPage(page);
      drawFooter(page - pages.start, pages.count);
    }
    document.end();
  });
}
