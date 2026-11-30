'use client';

import {
  LOCATION_MESSAGES,
  MAX_GPS_ACCURACY_METERS,
  isValidAttendanceCoordinates,
  type AttendanceLocation,
} from '@/lib/attendance-location';

/**
 * One-shot, user-initiated location request. There is no watchPosition call
 * and no background tracking: the browser is asked only when the student or
 * session creator explicitly taps the location button.
 */
export function requestAttendanceLocation(): Promise<AttendanceLocation> {
  if (
    typeof navigator === 'undefined'
    || typeof window === 'undefined'
    || !window.isSecureContext
    || !navigator.geolocation
  ) {
    return Promise.reject(new Error(LOCATION_MESSAGES.unavailable));
  }

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const location: AttendanceLocation = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyMeters: position.coords.accuracy,
        };
        if (!isValidAttendanceCoordinates(location)) {
          reject(new Error(LOCATION_MESSAGES.unavailable));
          return;
        }
        if (location.accuracyMeters > MAX_GPS_ACCURACY_METERS) {
          reject(new Error(LOCATION_MESSAGES.poorAccuracy));
          return;
        }
        resolve(location);
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) {
          reject(new Error(LOCATION_MESSAGES.permissionDenied));
          return;
        }
        reject(new Error(LOCATION_MESSAGES.unavailable));
      },
      {
        enableHighAccuracy: true,
        timeout: 12_000,
        maximumAge: 0,
      },
    );
  });
}
