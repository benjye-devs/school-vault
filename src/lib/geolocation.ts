'use client';

import {
  LOCATION_MESSAGES,
  MAX_GPS_ACCURACY_METERS,
  isValidAttendanceCoordinates,
  type AttendanceLocation,
} from '@/lib/attendance-location';

const LOCATION_FIX_WINDOW_MS = 15_000;

type PositionLike = {
  coords: { latitude: number; longitude: number; accuracy: number };
};

function locationFrom(position: PositionLike): AttendanceLocation {
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracyMeters: position.coords.accuracy,
  };
}

function poorAccuracyError(location: AttendanceLocation): Error {
  return new Error(
    `${LOCATION_MESSAGES.poorAccuracy} Best fix was ±${Math.round(location.accuracyMeters)}m. `
    + 'Move outdoors or near a window and retry.',
  );
}

/**
 * User-initiated location request with a bounded settling window. The browser
 * is asked only when the student or session creator explicitly taps the
 * location button, and watching stops as soon as an acceptable fix arrives.
 * There is no background tracking after the promise settles.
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

  const geolocation = navigator.geolocation;
  const options: PositionOptions = {
    enableHighAccuracy: true,
    timeout: LOCATION_FIX_WINDOW_MS,
    maximumAge: 0,
  };

  return new Promise((resolve, reject) => {
    let watchId: number | null = null;
    let settled = false;
    let best: AttendanceLocation | null = null;

    const stopWatching = () => {
      if (watchId !== null) {
        geolocation.clearWatch(watchId);
        watchId = null;
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      stopWatching();
      const bestFix = best;
      if (bestFix) reject(poorAccuracyError(bestFix));
      else reject(new Error(LOCATION_MESSAGES.unavailable));
    }, LOCATION_FIX_WINDOW_MS);

    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stopWatching();
      callback();
    };

    const denied = (error: GeolocationPositionError) => (
      error.code === 1 || error.code === error.PERMISSION_DENIED
    );

    const onWatchError = (error: GeolocationPositionError) => {
      // A denied permission cannot improve with more time. Transient failures
      // are ignored so later fixes in the window can still win.
      if (denied(error)) {
        finish(() => reject(new Error(LOCATION_MESSAGES.permissionDenied)));
      }
    };

    // Older browsers and test doubles may only expose getCurrentPosition.
    if (typeof geolocation.watchPosition !== 'function') {
      try {
        geolocation.getCurrentPosition(
          (position) => {
            const location = locationFrom(position);
            if (!isValidAttendanceCoordinates(location)) {
              finish(() => reject(new Error(LOCATION_MESSAGES.unavailable)));
              return;
            }
            if (location.accuracyMeters > MAX_GPS_ACCURACY_METERS) {
              finish(() => reject(poorAccuracyError(location)));
              return;
            }
            finish(() => resolve(location));
          },
          (error) => {
            finish(() => reject(new Error(
              denied(error) ? LOCATION_MESSAGES.permissionDenied : LOCATION_MESSAGES.unavailable,
            )));
          },
          options,
        );
      } catch {
        finish(() => reject(new Error(LOCATION_MESSAGES.unavailable)));
      }
      return;
    }

    try {
      const id = geolocation.watchPosition(
        (position) => {
          const location = locationFrom(position);
          if (!isValidAttendanceCoordinates(location)) return;
          if (!best || location.accuracyMeters < best.accuracyMeters) best = location;
          if (location.accuracyMeters <= MAX_GPS_ACCURACY_METERS) {
            finish(() => resolve(location));
          }
        },
        onWatchError,
        options,
      );
      if (settled) geolocation.clearWatch(id);
      else watchId = id;
    } catch {
      finish(() => reject(new Error(LOCATION_MESSAGES.unavailable)));
    }
  });
}
