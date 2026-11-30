import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCATION_MESSAGES } from '@/lib/attendance-location';
import { requestAttendanceLocation } from '@/lib/geolocation';

type Position = { coords: { latitude: number; longitude: number; accuracy: number } };
type Success = (position: Position) => void;
type Failure = (error: { code: number }) => void;

function installGeolocation() {
  let success: Success | null = null;
  let failure: Failure | null = null;

  const watchPosition = vi.fn((onSuccess: Success, onError: Failure) => {
    success = onSuccess;
    failure = onError;
    return 42;
  });
  const clearWatch = vi.fn();

  vi.stubGlobal('navigator', { geolocation: { watchPosition, clearWatch } });
  vi.stubGlobal('window', { isSecureContext: true });

  return {
    watchPosition,
    clearWatch,
    fix(accuracy: number) {
      success?.({ coords: { latitude: 5.6, longitude: 0.2, accuracy } });
    },
    deny() {
      failure?.({ code: 1 });
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('attendance GPS fix', () => {
  it('waits for an accurate fix and then stops watching', async () => {
    const geo = installGeolocation();
    const promise = requestAttendanceLocation();

    geo.fix(65);
    geo.fix(12);

    const result = await promise;
    expect(result.accuracyMeters).toBe(12);
    expect(geo.clearWatch).toHaveBeenCalledWith(42);
  });

  it('reports the best accuracy when no fix meets the limit', async () => {
    vi.useFakeTimers();
    const geo = installGeolocation();
    const promise = requestAttendanceLocation();
    const rejected = expect(promise).rejects.toThrow(/Best fix was ±55m/);

    geo.fix(75);
    geo.fix(55);
    await vi.advanceTimersByTimeAsync(15_000);

    await rejected;
    expect(geo.clearWatch).toHaveBeenCalledWith(42);
  });

  it('fails immediately when permission is denied', async () => {
    const geo = installGeolocation();
    const promise = requestAttendanceLocation();

    geo.deny();

    await expect(promise).rejects.toThrow(LOCATION_MESSAGES.permissionDenied);
    expect(geo.clearWatch).toHaveBeenCalledWith(42);
  });
});
