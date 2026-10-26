/** Domain-level types shared by the server, the API layer and the UI. */

export type Role = 'student' | 'course_rep' | 'admin';
export type AccountStatus = 'active' | 'suspended' | 'disabled';
export type MaterialStatus = 'pending' | 'approved' | 'rejected';
export type CourseStatus = 'active' | 'archived';
export type RequestStatus = 'open' | 'in_progress' | 'fulfilled' | 'rejected';
export type RequestKind = 'missing_material' | 'report' | 'removal_request';
export type TimetableStatus = 'pending' | 'active' | 'superseded' | 'rejected';

export interface Actor {
  id: string;
  indexNumber: string;
  displayName: string | null;
  role: Role;
  accountStatus: AccountStatus;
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
  role: Role;
  accountStatus: AccountStatus;
  createdAt: string;
  updatedAt: string;
  lastActiveAt: string | null;
  assignedCourses: Array<{ id: string; courseName: string; courseCode: string | null }>;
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
