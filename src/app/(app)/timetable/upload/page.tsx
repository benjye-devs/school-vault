import type { Metadata } from 'next';
import Link from 'next/link';
import { Info } from 'lucide-react';
import { requirePageUploader } from '@/server/auth/guards';
import { listTimetables } from '@/server/services/timetables';
import { env } from '@/lib/env';
import { semesterLabel } from '@/lib/format';
import { Notice, PageHeader } from '@/components/ui';
import { TimetableUploadForm } from '@/components/timetable-upload-form';

export const metadata: Metadata = { title: 'Upload timetable' };

export default async function UploadTimetablePage() {
  const actor = await requirePageUploader();
  const board = await listTimetables(actor);
  const isAdmin = actor.role === 'admin';

  return (
    <div className="space-y-8">
      <PageHeader
        title={isAdmin ? 'Upload timetable' : 'Propose a timetable replacement'}
        description={
          isAdmin
            ? 'Publish the class timetable as a PDF, picture or spreadsheet. The file is shown to you before you publish it.'
            : 'Submit a corrected timetable as a proposal. An administrator must approve it before it becomes official.'
        }
        actions={
          <Link href="/timetable" className="cv-btn cv-btn-secondary">
            Back to timetable
          </Link>
        }
      />

      {isAdmin ? (
        board.active ? (
          <Notice tone="warning" title="This will replace the active timetable">
            <strong>{board.active.title}</strong> ({board.active.academicYear},{' '}
            {semesterLabel(board.active.semester)}) is currently active. Publishing a new document
            moves it to the replacement history so it can still be downloaded later.
          </Notice>
        ) : (
          <Notice tone="info" title="No timetable is active">
            The document you publish will become the class timetable immediately.
          </Notice>
        )
      ) : (
        <Notice tone="info" title="Administrator approval required">
          Your proposal will not be visible to students until an administrator approves it. The
          current active timetable stays in place in the meantime.
        </Notice>
      )}

      <TimetableUploadForm
        mode={isAdmin ? 'admin' : 'rep'}
        active={
          board.active
            ? {
                title: board.active.title,
                academicYear: board.active.academicYear,
                semester: board.active.semester,
              }
            : null
        }
        maxUploadMb={Math.floor(env.maxUploadBytes / (1024 * 1024))}
      />

      <p className="flex items-start gap-2 text-xs text-faint">
        <Info size={14} className="mt-0.5 shrink-0" />
        <span>
          Accepted formats: PDF, PNG, JPEG and XLSX. PDFs and pictures can be read in the browser;
          spreadsheets are downloaded and opened in Excel. Files are stored privately and served only
          to signed-in members.
        </span>
      </p>
    </div>
  );
}
