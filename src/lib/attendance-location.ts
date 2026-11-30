/** Shared geofencing rules and user-facing messages. Safe for client and server. */

export const ATTENDANCE_RADIUS_METERS = 50;
export const MAX_GPS_ACCURACY_METERS = 30;

/**
 * Exact messages required by the attendance flow. Client-side browser errors
 * and server-side validation both use these strings so students always get
 * the same guidance.
 */
export const LOCATION_MESSAGES = {
  success: 'Attendance marked successfully.',
  outsideRange: 'You are outside the permitted attendance area.',
  unavailable: 'Unable to determine your location.',
  permissionDenied: 'Enable location permission to mark attendance.',
  poorAccuracy: 'Your GPS accuracy is insufficient. Please retry.',
  sessionClosed: 'Attendance is no longer available.',
  alreadyMarked: 'You have already marked attendance for this session.',
  notEnrolled: 'You are not enrolled in this course.',
} as const;

export interface AttendanceLocation {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
}

export function isValidAttendanceCoordinates(location: AttendanceLocation): boolean {
  return (
    Number.isFinite(location.latitude)
    && Number.isFinite(location.longitude)
    && Number.isFinite(location.accuracyMeters)
    && location.latitude >= -90
    && location.latitude <= 90
    && location.longitude >= -180
    && location.longitude <= 180
    && location.accuracyMeters >= 0
  );
}
