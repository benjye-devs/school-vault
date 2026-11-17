/**
 * Role-aware navigation.
 *
 * Each role sees exactly the sections it may use. The list is only ever a
 * convenience — every page and every API route performs its own server-side
 * authorisation check.
 */
import type { Role } from '@/lib/types';

export interface NavItem {
  href: string;
  label: string;
  description: string;
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

export const ROLE_NAV: Record<Role, NavSection[]> = {
  student: [
    {
      title: 'Library',
      items: [
        { href: '/dashboard', label: 'Dashboard', description: 'Your recent activity' },
        { href: '/notifications', label: 'Notifications', description: 'Approvals and updates about your courses' },
        { href: '/attendance', label: 'Attendance', description: 'Your attendance records and statistics' },
        { href: '/assignments', label: 'Assignments', description: 'Notices and deadlines for your courses' },
        { href: '/timetable', label: 'Timetable', description: 'The published class timetable' },
        { href: '/search', label: 'Search', description: 'Find materials and courses quickly' },
        { href: '/materials', label: 'Browse materials', description: 'Everything shared with the class' },
        { href: '/courses', label: 'Courses', description: 'Courses by year and semester' },
        { href: '/bookmarks', label: 'Bookmarks', description: 'Material you saved for later' },
      ],
    },
    {
      title: 'Contribute',
      items: [
        { href: '/requests', label: 'Request material', description: 'Ask for missing slides' },
        { href: '/account', label: 'My account', description: 'Password and profile' },
      ],
    },
  ],
  course_rep: [
    {
      title: 'Library',
      items: [
        { href: '/dashboard', label: 'Dashboard', description: 'Your recent activity' },
        { href: '/notifications', label: 'Notifications', description: 'Approvals and updates about your courses' },
        { href: '/attendance', label: 'Attendance', description: 'Your attendance records and statistics' },
        { href: '/attendance/analytics', label: 'Attendance analytics', description: 'Course trends and attendance reports' },
        { href: '/assignments', label: 'Assignments', description: 'Notices and deadlines for your courses' },
        { href: '/timetable', label: 'Timetable', description: 'The published class timetable' },
        { href: '/search', label: 'Search', description: 'Find materials and courses quickly' },
        { href: '/materials', label: 'Browse materials', description: 'Everything shared with the class' },
        { href: '/courses', label: 'Courses', description: 'Courses by year and semester' },
        { href: '/bookmarks', label: 'Bookmarks', description: 'Material you saved for later' },
      ],
    },
    {
      title: 'Contribute',
      items: [
        { href: '/upload', label: 'Upload material', description: 'Add slides for your courses' },
        { href: '/submissions', label: 'My submissions', description: 'Track what you have uploaded' },
        { href: '/assignments/manage', label: 'Manage assignments', description: 'Set work for your courses' },
        { href: '/requests', label: 'Requests', description: 'Material students have asked for' },
        { href: '/account', label: 'My account', description: 'Password and profile' },
      ],
    },
  ],
  admin: [
    {
      title: 'Library',
      items: [
        { href: '/dashboard', label: 'Dashboard', description: 'Your recent activity' },
        { href: '/attendance/analytics', label: 'Attendance analytics', description: 'Course trends and attendance reports' },
        { href: '/notifications', label: 'Notifications', description: 'Approvals and updates across courses' },
        { href: '/assignments', label: 'Assignments', description: 'Notices and deadlines across courses' },
        { href: '/timetable', label: 'Timetable', description: 'The published class timetable' },
        { href: '/search', label: 'Search', description: 'Find anything in the library' },
        { href: '/materials', label: 'Browse materials', description: 'Everything shared with the class' },
        { href: '/courses', label: 'Courses', description: 'Courses by year and semester' },
        { href: '/bookmarks', label: 'Bookmarks', description: 'Material you saved for later' },
      ],
    },
    {
      title: 'Contribute',
      items: [
        { href: '/upload', label: 'Upload material', description: 'Add slides for any course' },
        { href: '/submissions', label: 'My submissions', description: 'Track what you have uploaded' },
        { href: '/assignments/manage', label: 'Manage assignments', description: 'Set work for any course' },
        { href: '/requests', label: 'Requests', description: 'Material students have asked for' },
        { href: '/account', label: 'My account', description: 'Password and profile' },
      ],
    },
    {
      title: 'Administration',
      items: [
        { href: '/admin', label: 'Admin overview', description: 'Activity and health at a glance' },
        {
          href: '/attendance',
          label: 'Attendance & check-in',
          description: 'Manage sessions and student code check-in across all courses',
        },
        { href: '/admin/registrations', label: 'Registrations', description: 'Approve new student accounts' },
        { href: '/admin/students', label: 'Manage students', description: 'Approve index numbers' },
        { href: '/admin/courses', label: 'Manage courses', description: 'Create and archive courses' },
        { href: '/admin/uploads', label: 'Review uploads', description: 'Approve or reject submissions' },
        { href: '/admin/representatives', label: 'Manage representatives', description: 'Assign courses to reps' },
        { href: '/admin/materials', label: 'Manage materials', description: 'Every material in the library' },
        { href: '/admin/requests', label: 'Manage requests', description: 'Student requests' },
        { href: '/admin/password-resets', label: 'Password resets', description: 'Assist with account recovery' },
        { href: '/admin/audit-logs', label: 'Activity log', description: 'Who did what, and when' },
        { href: '/admin/settings', label: 'Settings', description: 'Moderation and site options' },
      ],
    },
  ],
};
