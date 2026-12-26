'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { CheckCircle2, Crosshair, MapPin, Phone, RefreshCw, X } from 'lucide-react';
import type { AttendanceLocation } from '@/lib/attendance-location';
import { requestAttendanceLocation } from '@/lib/geolocation';
import { Notice } from '@/components/ui';

type ScanStatus = 'idle' | 'scanning' | 'success' | 'error' | 'unsupported';

interface QRScannerProps {
  location?: AttendanceLocation | null;
  onScanned: (qrToken: string, location: AttendanceLocation) => void;
  onCancel: () => void;
}

export function QRScanner({
  location,
  onScanned,
  onCancel,
}: QRScannerProps) {
  const [status, setStatus] = useState<ScanStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const readerRef = useRef<BrowserMultiFormatReader | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const [deviceId, setDeviceId] = useState<string | undefined>(undefined);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [selectedDevice, setSelectedDevice] = useState<string | null>(null);

  const stopScanner = useCallback(() => {
    try {
      controlsRef.current?.stop();
    } catch {
      // The camera may already have been released by the browser.
    }
    controlsRef.current = null;
    readerRef.current = null;
    setStatus('idle');
    setError(null);
  }, []);

  useEffect(() => {
    return stopScanner;
  }, [stopScanner]);

  const loadDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    setLoadingDevices(true);
    try {
      const deviceList = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = deviceList.filter(
        (d) => d.kind === 'videoinput',
      );
      setDevices(videoDevices);
      if (videoDevices.length > 0 && !selectedDevice) {
        setSelectedDevice(videoDevices[0].deviceId);
      }
    } catch {
      setCameraError('Unable to list cameras. Please grant camera access.');
    } finally {
      setLoadingDevices(false);
    }
  }, [selectedDevice]);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  const startScanning = useCallback(async () => {
    if (!window.isSecureContext || typeof window === 'undefined') {
      setStatus('unsupported');
      setError('HTTPS is required to use the camera scanner.');
      return;
    }
    stopScanner();
    setError(null);
    setCameraError(null);
    setStatus('scanning');

    try {
      const reader = new BrowserMultiFormatReader();
      readerRef.current = reader;

      const controls = await reader.decodeFromVideoDevice(
        deviceId || undefined,
        document.getElementById('qr-scanner-video') as HTMLVideoElement,
        (result, error) => {
          if (result) {
            stopScanner();
            const token = result.getText().trim();
            if (!token) {
              setError('The QR code did not contain a valid check-in token.');
              setStatus('error');
              return;
            }
            setStatus('success');
            if (location) {
              void onScanned(token, location);
            } else {
              setError('Location verification is required before scanning.');
              setStatus('error');
            }
          } else if (error && error.name !== 'NotFoundException') {
            // Decoding is continuous; a frame without a QR code is normal.
          }
        },
      );
      controlsRef.current = controls;
    } catch (err) {
      setStatus('error');
      const message = err instanceof DOMException
        && (err.name === 'NotAllowedError' || err.name === 'SecurityError')
        ? 'Camera permission was denied. Allow camera access in your browser settings, or use the attendance code instead.'
        : err instanceof Error
          ? err.message
          : 'Unable to start the camera.';
      setCameraError(message);
      setError(message);
    }
  }, [deviceId, stopScanner, location, onScanned]);

  useEffect(() => {
    void startScanning();
    return stopScanner;
  }, [startScanning, stopScanner]);

  const switchCamera = useCallback(async () => {
    const currentIndex = devices.findIndex((d) => d.deviceId === deviceId);
    const nextIndex = (currentIndex + 1) % devices.length;
    setDeviceId(devices[nextIndex]?.deviceId);
  }, [devices, deviceId]);

  if (status === 'unsupported') {
    return (
      <section className="cv-card p-5 rounded-lg border border-line text-center">
        <Phone size={32} className="mx-auto text-muted" />
        <h3 className="mt-2 text-sm font-semibold text-navy">Camera not available</h3>
        <p className="mt-1 text-xs text-muted">
          {error || 'QR scanning requires a secure page (HTTPS) and a compatible camera.'}
        </p>
        <button
          type="button"
          onClick={onCancel}
          className="cv-btn cv-btn-secondary mt-4"
        >
          Use attendance code instead
        </button>
      </section>
    );
  }

  return (
    <section className="cv-card p-4 sm:p-5 rounded-lg border border-line max-w-2xl mx-auto">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold text-navy">Scan QR Code</h2>
        <button
          type="button"
          onClick={onCancel}
          className="text-xs text-muted hover:text-navy"
        >
          <X size={16} /> Use attendance code
        </button>
      </div>

      <p className="text-xs text-muted mb-4">
        Point your camera at the session QR code displayed by your representative. ClassVault
        will verify your location before recording your attendance.
      </p>

      {error ? <Notice tone="danger">{error}</Notice> : null}

      <div className="aspect-video rounded-lg border border-line bg-black overflow-hidden relative min-h-[300px] sm:min-h-[400px]">
        <video
          id="qr-scanner-video"
          autoPlay
          muted
          playsInline
          className="w-full h-full object-cover"
        />
        {status === 'scanning' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-4">
            <div className="relative w-full max-w-xs sm:max-w-md h-auto aspect-square border-2 border-accent rounded-full flex items-center justify-center shadow-lg">
              <Crosshair size={40} className="text-accent" />
            </div>
            <p className="mt-4 text-xs text-muted">Position the QR code inside the frame</p>
            {devices.length > 1 && (
              <button
                type="button"
                onClick={switchCamera}
                disabled={loadingDevices}
                className="mt-2 cv-btn cv-btn-secondary text-xs"
              >
                Switch camera
              </button>
            )}
          </div>
        )}
        {status === 'success' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-green-500/90">
            <span className="cv-pop mb-2 inline-flex">
              <CheckCircle2 size={56} className="text-white" />
            </span>
            <p className="text-white text-sm font-medium">QR code scanned</p>
          </div>
        )}
        {status === 'error' && cameraError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-danger-500/90 p-4 text-center">
            <Phone size={32} className="text-white mb-2" />
            <p className="text-white text-sm">{cameraError}</p>
            <button
              type="button"
              onClick={startScanning}
              className="mt-3 cv-btn cv-btn-secondary text-xs"
            >
              <RefreshCw size={16} /> Retry
            </button>
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-col sm:flex-row gap-3 justify-end">
        <button
          type="button"
          onClick={stopScanner}
          className="cv-btn cv-btn-secondary text-xs"
        >
          Stop scanning
        </button>
        {status === 'scanning' && !loadingDevices && devices.length > 1 ? (
          <button
            type="button"
            onClick={switchCamera}
            disabled={loadingDevices}
            className="cv-btn cv-btn-secondary text-xs"
          >
            Switch camera
          </button>
        ) : null}
        <button
          type="button"
          disabled={status === 'scanning'}
          onClick={() => {
            stopScanner();
            onCancel();
          }}
          className="cv-btn cv-btn-outline text-xs"
        >
          Use attendance code instead
        </button>
      </div>
    </section>
  );
}
