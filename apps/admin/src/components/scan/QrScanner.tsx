'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { readQrCodes, type StopReading } from '@/lib/scan/detector';
import { bo } from '@/lib/text';

type CameraState = 'starting' | 'running' | 'denied' | 'unavailable';

/**
 * The back camera, reading QR codes until one is found. The first code read is handed
 * over once; the parent unmounts the scanner to stop the camera.
 */
export function QrScanner({
  onCode,
  read = readQrCodes,
}: {
  onCode: (text: string) => void;
  read?: typeof readQrCodes;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<CameraState>('starting');
  const [attempt, setAttempt] = useState(0);
  const handed = useRef(false);
  const latest = useRef(onCode);
  useEffect(() => {
    latest.current = onCode;
  }, [onCode]);

  const found = useCallback((text: string) => {
    if (handed.current) return;
    handed.current = true;
    latest.current(text);
  }, []);

  useEffect(() => {
    let stream: MediaStream | undefined;
    let stop: StopReading | undefined;
    let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setState('unavailable');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
      } catch (error) {
        setState(
          (error as { name?: string }).name === 'NotAllowedError' ? 'denied' : 'unavailable',
        );
        return;
      }
      const element = video.current;
      if (cancelled || !element) return;
      element.srcObject = stream;
      await element.play().catch(() => undefined);
      setState('running');
      stop = await read(element, found);
      if (cancelled) stop();
    })();
    return () => {
      cancelled = true;
      stop?.();
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [attempt, found, read]);

  const problem =
    state === 'denied'
      ? bo.scan.cameraDenied
      : state === 'unavailable'
        ? bo.scan.cameraUnavailable
        : null;
  return (
    <div className="flex w-full max-w-md flex-col gap-3">
      <video
        ref={video}
        aria-label={bo.scan.video}
        muted
        playsInline
        className="aspect-square w-full rounded-lg bg-black object-cover"
      />
      {problem ? (
        <>
          <p role="alert" className="text-sm text-[#e57368]">
            {problem}
          </p>
          <button
            type="button"
            onClick={() => {
              setState('starting');
              setAttempt((n) => n + 1);
            }}
            className="cursor-pointer rounded bg-gold px-4 py-2 font-semibold text-black"
          >
            {bo.scan.start}
          </button>
        </>
      ) : (
        <p className="text-sm text-cream/80">{bo.scan.looking}</p>
      )}
    </div>
  );
}
