'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { FileStack, RotateCcw, Search, Upload } from 'lucide-react';
import type { Material } from '@/lib/types';
import { EmptyState, StatusBadge } from '@/components/ui';
import { formatBytes, formatDate, semesterLabel } from '@/lib/format';

const STATUSES = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
] as const;

/** Instant search and status filtering for the uploader's own submissions. */
export function SubmissionBrowser({ materials }: { materials: Material[] }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return materials.filter((material) => {
      if (status && material.status !== status) return false;
      if (!needle) return true;
      return `${material.title} ${material.topic ?? ''} ${material.courseName} ${material.courseCode ?? ''} ${material.moderationFeedback ?? ''}`
        .toLowerCase()
        .includes(needle);
    });
  }, [materials, query, status]);

  return (
    <div className="space-y-4">
      <div className="cv-card flex flex-col gap-3 p-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="min-w-56 flex-1">
          <label className="cv-label text-xs" htmlFor="submission-search">
            Search submissions
          </label>
          <div className="relative">
            <Search
              size={15}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint"
            />
            <input
              id="submission-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              type="search"
              placeholder="Title, topic, course, feedback…"
              className="cv-input py-1.5 pl-9 text-sm"
            />
          </div>
        </div>

        <div className="w-44">
          <label className="cv-label text-xs" htmlFor="submission-status">
            Status
          </label>
          <select
            id="submission-status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            className="cv-input py-1.5 text-sm"
          >
            {STATUSES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        {query || status ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setStatus('');
            }}
            className="cv-btn cv-btn-ghost"
          >
            <RotateCcw size={14} />
            Clear
          </button>
        ) : null}

        <span className="text-xs text-faint" aria-live="polite">
          {visible.length} of {materials.length} shown
        </span>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={<FileStack size={28} />}
          title={materials.length === 0 ? 'No submissions yet' : 'No matching submissions'}
          description={
            materials.length === 0
              ? 'Material you upload for a course will appear here with its review status.'
              : 'Nothing matches the current search or status filter. Try clearing them.'
          }
          action={
            materials.length === 0 ? (
              <Link href="/upload" className="cv-btn cv-btn-primary">
                <Upload size={15} />
                Upload material
              </Link>
            ) : (
              <button
                type="button"
                className="cv-btn cv-btn-secondary"
                onClick={() => {
                  setQuery('');
                  setStatus('');
                }}
              >
                <RotateCcw size={14} />
                Clear filters
              </button>
            )
          }
        />
      ) : (
        <div className="cv-card overflow-x-auto">
          <table className="cv-table">
            <thead>
              <tr>
                <th>Title</th>
                <th>Course</th>
                <th>Term</th>
                <th>Size</th>
                <th>Uploaded</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((material) => (
                <tr key={material.id} className="cv-enter">
                  <td data-label="Title">
                    <Link
                      href={`/materials/${material.id}`}
                      className="font-medium text-navy hover:text-accent hover:underline"
                    >
                      {material.title}
                    </Link>
                    {material.topic ? (
                      <p className="mt-0.5 text-xs text-muted">{material.topic}</p>
                    ) : null}
                    {material.status === 'rejected' && material.moderationFeedback ? (
                      <p className="mt-1 max-w-md text-xs text-danger">
                        {material.moderationFeedback}
                      </p>
                    ) : null}
                  </td>
                  <td data-label="Course" className="text-muted">
                    {material.courseName}
                    {material.courseCode ? ` (${material.courseCode})` : ''}
                  </td>
                  <td data-label="Term" className="whitespace-nowrap text-muted">
                    {semesterLabel(material.semester)}
                    <br />
                    <span className="text-xs">{material.academicYear}</span>
                  </td>
                  <td data-label="Size" className="whitespace-nowrap text-muted">
                    {formatBytes(material.fileSize)}
                  </td>
                  <td data-label="Uploaded" className="whitespace-nowrap text-muted">
                    {formatDate(material.createdAt)}
                  </td>
                  <td data-label="Status" className="whitespace-nowrap">
                    <StatusBadge status={material.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
