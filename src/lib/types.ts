/** Domain-level types shared by the server, the API layer and the UI. */

export type Role = 'student' | 'course_rep' | 'admin';
export type AccountStatus = 'active' | 'suspended' | 'disabled';
export type RegistrationStatus = 'pending' | 'approved' | 'rejected';
export type MaterialStatus = 'pending' | 'approved' | 'rejected';
export type CourseStatus = 'active' | 'archived';
export type RequestStatus = 'open' | 'in_progress' | 'fulfilled' | 'rejected';
export type RequestKind = 'missing_material' | 'report' | 'removal_request';
export type TimetableStatus = 'pending' | 'active' | 'superseded' | 'rejected';
export type AssignmentStatus = 'draft' | 'published' | 'archived';
export type AssignmentDeadline = 'upcoming' | 'past' | 'all';

export type NotificationKind =
  | 'material_approved'
  | 'material_rejected'
  | 'material_new'
  | 'question_answered'
  | 'assignment_new'
  | 'timetable_published'
  | 'request_updated';

export interface Actor {
  id: string;
  indexNumber: string;
  displayName: string | null;
  role: Role;
  accountStatus: AccountStatus;
  registrationStatus: RegistrationStatus;
  rejectionReason: string | null;
  mustChangePassword: boolean;
}

export interface Course {
  id: string;
  courseCode: string | null;
  courseName: string;
  academicYear: string;
  semester: number;
  description: string | null;
  lecturerName: string | null;
  status: CourseStatus;
  materialCount?: number;
}

/**
 * A course as it appears in the signed-in learner's "My Courses" view.
 *
 * Representative names are populated only when the existing RLS policies let
 * the caller read the assignment rows. Students intentionally receive an empty
 * list rather than a name inferred from another table.
 */
export interface CourseOverview extends Course {
  representativeNames: string[];
}

export interface Material {
  id: string;
  title: string;
  topic: string | null;
  description: string | null;
  lecturerName: string | null;
  courseId: string;
  courseName: string;
  courseCode: string | null;
  academicYear: string;
  semester: number;
  storagePath: string;
  originalFilename: string;
  fileType: string;
  fileSize: number;
  uploadedBy: string;
  uploaderName: string | null;
  uploaderRole: Role | null;
  status: MaterialStatus;
  moderationFeedback: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  bookmarked?: boolean;
}

export interface Timetable {
  id: string;
  title: string;
  description: string | null;
  academicYear: string;
  semester: number;
  storagePath: string;
  originalFilename: string;
  fileType: string;
  fileSize: number;
  uploadedBy: string;
  uploaderName: string | null;
  uploaderRole: Role | null;
  status: TimetableStatus;
  replacesId: string | null;
  moderationFeedback: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type PersonalTimetableUploadStatus =
  | 'uploaded'
  | 'processing'
  | 'review_required'
  | 'saved'
  | 'failed';

export interface PersonalTimetableEntry {
  id: string;
  profileId: string;
  uploadId: string | null;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  courseCode: string | null;
  courseTitle: string;
  venue: string | null;
  lecturer: string | null;
  uncertain: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ExtractedTimetableEntry {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  courseCode: string | null;
  courseTitle: string;
  venue: string | null;
  lecturer: string | null;
  uncertain: boolean;
  confidence: number;
}

export interface PersonalTimetableUpload {
  id: string;
  profileId: string;
  storagePath: string;
  originalFilename: string;
  fileType: string;
  fileSize: number;
  status: PersonalTimetableUploadStatus;
  extractedEntries: ExtractedTimetableEntry[];
  warnings: string[];
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MaterialAnswer {
  id: string;
  questionId: string;
  authorId: string;
  authorName: string | null;
  authorRole: Role | null;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface MaterialQuestion {
  id: string;
  materialId: string;
  authorId: string;
  authorName: string | null;
  authorRole: Role | null;
  body: string;
  isResolved: boolean;
  resolvedBy: string | null;
  resolvedByName: string | null;
  resolvedByRole: Role | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  answers: MaterialAnswer[];
}

export interface MaterialRequest {
  id: string;
  kind: RequestKind;
  status: RequestStatus;
  requesterId: string;
  requesterName: string | null;
  courseId: string | null;
  courseName: string | null;
  academicYear: string | null;
  semester: number | null;
  title: string;
  notes: string | null;
  materialId: string | null;
  handledBy: string | null;
  handledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuditEntry {
  id: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: Role | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  details: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export interface ApprovedStudent {
  id: string;
  indexNumber: string;
  fullName: string | null;
  approved: boolean;
  claimedAt: string | null;
  createdAt: string;
  registeredProfileId: string | null;
  registeredName: string | null;
}

export interface ProfileSummary {
  id: string;
  indexNumber: string;
  displayName: string | null;
  email: string | null;
  programme: string | null;
  level: string | null;
  role: Role;
  accountStatus: AccountStatus;
  registrationStatus: RegistrationStatus;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
  lastActiveAt: string | null;
  assignedCourses: Array<{ id: string; courseName: string; courseCode: string | null }>;
}

export interface RegistrationSummary {
  id: string;
  indexNumber: string;
  displayName: string | null;
  email: string | null;
  programme: string | null;
  level: string | null;
  role: Role;
  registrationStatus: RegistrationStatus;
  rejectionReason: string | null;
  requestedAt: string;
  reviewedAt: string | null;
  reviewerName: string | null;
}

export interface AssignmentAttachment {
  id: string;
  assignmentId: string;
  originalFilename: string;
  fileType: string;
  fileSize: number;
  uploadedBy: string;
  uploaderName: string | null;
  createdAt: string;
}

export interface Assignment {
  id: string;
  title: string;
  instructions: string;
  courseId: string;
  courseName: string;
  courseCode: string | null;
  academicYear: string;
  semester: number;
  assignedOn: string;
  dueOn: string;
  status: AssignmentStatus;
  createdBy: string;
  /** Only the creator's title is shown; their name stays private. */
  creatorRole: Role | null;
  publishedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  isOverdue: boolean;
  attachmentCount: number;
  attachments: AssignmentAttachment[];
}

export interface CourseRepresentative {
  id: string;
  profileId: string;
  displayName: string | null;
  indexNumber: string;
  courseId: string;
  courseName: string;
  courseCode: string | null;
  assignedAt: string;
  assignedByName: string | null;
  revokedAt: string | null;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

/** One in-app notification. Rows are private to the recipient. */
export interface AppNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  href: string | null;
  actorId: string | null;
  courseId: string | null;
  materialId: string | null;
  assignmentId: string | null;
  timetableId: string | null;
  questionId: string | null;
  requestId: string | null;
  readAt: string | null;
  createdAt: string;
}

/** A folder in a course, derived from the topics of the material inside it. */
export interface FolderNode {
  /** Canonical slash-separated path, e.g. "Week 1/Lectures". */
  path: string;
  /** The final segment, used as the visible folder name. */
  name: string;
  description: string | null;
  /** Files filed directly in this folder. */
  fileCount: number;
  /** Files anywhere below this folder. */
  totalFileCount: number;
  /** Immediate child folders. */
  subfolderCount: number;
  parentPath: string | null;
}

export interface FolderTree {
  folders: FolderNode[];
  /** Every folder path, for destination pickers. */
  paths: string[];
  /** Material that has never been filed in a folder. */
  unfiledCount: number;
}

/* -------------------------------------------------------------------------- */
/* Attendance                                                                  */
/* -------------------------------------------------------------------------- */

export type AttendanceSessionStatus = 'draft' | 'finalized';
export type AttendanceRecordStatus = 'pending' | 'present' | 'absent' | 'late';
export type AttendanceVerificationStatus = 'not_required' | 'verified' | 'flagged';

export interface AttendanceSession {
  id: string;
  courseId: string;
  courseName: string;
  courseCode: string | null;
  academicYear: string;
  semester: number;
  sessionDate: string;
  startTime: string;
  topic: string | null;
  status: AttendanceSessionStatus;
  hasAttendanceCode: boolean;
  /** True when the session has an official classroom location and geofence. */
  locationEnabled: boolean;
  /** Fixed at 50 metres for geofenced sessions; null for legacy sessions. */
  permittedRadiusMeters: number | null;
  createdBy: string;
  creatorName: string | null;
  creatorRole: Role | null;
  createdAt: string;
  updatedAt: string;
  studentCount: number;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  pendingCount: number;
}

export interface AttendanceRecord {
  id: string;
  sessionId: string;
  studentId: string;
  studentName: string | null;
  indexNumber: string;
  status: AttendanceRecordStatus;
  markedBy: string | null;
  markedByName: string | null;
  markedAt: string | null;
  updatedAt: string;
  /** Server-computed geofence verification metadata. Never includes coordinates. */
  verificationStatus: AttendanceVerificationStatus;
  /** How the attendance was submitted: 'QR' or 'CODE'. */
  verificationMethod: 'QR' | 'CODE' | null;
  distanceFromSessionMeters: number | null;
  reportedAccuracyMeters: number | null;
  locationVerifiedAt: string | null;
}

export interface AttendanceSessionWithRecords extends AttendanceSession {
  records: AttendanceRecord[];
}

export interface StudentAttendanceStat {
  totalFinalizedSessions: number;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  attendancePercentage: number | null;
}

export interface StudentAttendanceHistoryItem {
  id: string;
  sessionId: string;
  sessionDate: string;
  startTime: string;
  courseId: string;
  courseName: string;
  courseCode: string | null;
  topic: string | null;
  status: AttendanceRecordStatus;
  sessionStatus: AttendanceSessionStatus;
  markedAt: string | null;
}

export interface CourseRepAttendanceSummary {
  assignedCourses: Course[];
  totalStudents: number;
  totalSessions: number;
  latestSession: AttendanceSession | null;
  recentSessions: AttendanceSession[];
}

export interface AdminAttendanceOverview {
  totalSessions: number;
  finalizedSessions: number;
  draftSessions: number;
  totalRecordsMarked: number;
  overallAttendanceRate: number;
  courses: Array<{
    courseId: string;
    courseName: string;
    courseCode: string | null;
    sessionCount: number;
    finalizedCount: number;
    presentCount: number;
    totalRecords: number;
    attendancePercentage: number;
  }>;
  recentSessions: AttendanceSession[];
}
