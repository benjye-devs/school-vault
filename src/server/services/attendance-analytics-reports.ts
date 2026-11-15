import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { AttendanceAnalytics } from '@/server/services/attendance-analytics';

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

export async function createAttendancePdfReport(
  analytics: AttendanceAnalytics,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({ size: 'A4', margin: 42, bufferPages: true });
    const chunks: Buffer[] = [];
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('error', reject);
    document.on('end', () => resolve(Buffer.concat(chunks)));

    document.fontSize(20).fillColor('#17365d').text('ClassVault');
    document.moveDown(0.25);
    document.fontSize(15).fillColor('#1f2937').text('Attendance Analytics Report');
    document.moveDown(0.35);
    document.fontSize(9).fillColor('#5b6472')
      .text(`Generated: ${new Date(analytics.generatedAt).toLocaleString('en')}`)
      .text(`Date range: ${analytics.filters.startDate ?? 'All dates'} to ${analytics.filters.endDate ?? 'All dates'}`)
      .text(`Attendance threshold: ${analytics.filters.threshold}%`);
    document.moveDown();

    document.fontSize(12).fillColor('#17365d').text('Institutional overview');
    document.moveDown(0.25);
    document.fontSize(10).fillColor('#1f2937')
      .text(`Unique enrolled students: ${analytics.summary.totalStudents}`)
      .text(`Finalized sessions: ${analytics.summary.totalFinalizedSessions}`)
      .text(`Average attendance: ${analytics.summary.averageAttendancePercentage === null ? 'N/A' : `${analytics.summary.averageAttendancePercentage}%`}`)
      .text(`Students below threshold: ${analytics.summary.lowAttendanceStudents}`);
    document.moveDown();

    document.fontSize(12).fillColor('#17365d').text('Course performance');
    document.moveDown(0.25);
    document.fontSize(8).fillColor('#1f2937');
    for (const course of analytics.courses) {
      const average = course.averageAttendancePercentage === null
        ? 'N/A'
        : `${course.averageAttendancePercentage}%`;
      document.text(
        `${courseLabel(course.courseName, course.courseCode)} | Students ${course.enrolledStudents} | Sessions ${course.finalizedSessions} | Average ${average} | Low ${course.lowAttendanceStudents}`,
      );
    }

    document.moveDown();
    document.fontSize(12).fillColor('#17365d').text('Students requiring attention');
    document.moveDown(0.25);
    document.fontSize(8).fillColor('#1f2937');
    const lowStudents = analytics.students.filter((student) =>
      student.attendancePercentage !== null
      && student.attendancePercentage < analytics.filters.threshold,
    );
    if (lowStudents.length === 0) {
      document.text('No students are below the selected attendance threshold.');
    } else {
      for (const student of lowStudents) {
        document.text(
          `${student.studentName ?? 'Unnamed student'} (${student.indexNumber}) | ${courseLabel(student.courseName, student.courseCode)} | ${student.attendancePercentage}% | Attended ${student.sessionsAttended} | Missed ${student.sessionsMissed} | Late ${student.lateSessions}`,
        );
      }
    }

    document.moveDown();
    document.fontSize(12).fillColor('#17365d').text('Monthly trends');
    document.moveDown(0.25);
    document.fontSize(8).fillColor('#1f2937');
    if (analytics.monthlyTrends.length === 0) {
      document.text('No finalized attendance sessions in the selected date range.');
    } else {
      for (const trend of analytics.monthlyTrends) {
        const average = trend.averageAttendancePercentage === null
          ? 'N/A'
          : `${trend.averageAttendancePercentage}%`;
        document.text(
          `${trend.month} | Sessions ${trend.finalizedSessions} | Present ${trend.presentRecords} | Absent ${trend.absentRecords} | Late ${trend.lateRecords} | Average ${average}`,
        );
      }
    }

    document.moveDown();
    document.fontSize(12).fillColor('#17365d').text('Student attendance breakdown');
    document.moveDown(0.25);
    document.fontSize(8).fillColor('#1f2937');
    for (const student of analytics.students) {
      document.text(
        `${student.studentName ?? 'Unnamed student'} (${student.indexNumber}) | ${courseLabel(student.courseName, student.courseCode)} | ${student.attendancePercentage === null ? 'N/A' : `${student.attendancePercentage}%`} | Present ${student.presentSessions} | Absent ${student.absentSessions} | Late ${student.lateSessions} | Marked ${student.markedSessions}`,
      );
    }

    const pages = document.bufferedPageRange();
    for (let page = pages.start; page < pages.start + pages.count; page += 1) {
      document.switchToPage(page);
      document.fontSize(8).fillColor('#6b7280')
        .text(`ClassVault Attendance Report · Page ${page + 1} of ${pages.count}`, 42, 800, {
          width: 510,
          align: 'center',
          lineBreak: false,
        });
    }
    document.end();
  });
}
