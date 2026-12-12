'use client';

import { useEffect, useState } from 'react';
import { cn } from '@gk/ui';

interface QrDrawing {
  value: string;
  viewBox: string;
  path: string;
  side: number;
}

/**
 * QR code of a link. Always dark modules on a white tile, whatever the skin: scanners expect
 * that, and a dark skin must not turn the code around. The generator is loaded only when a code
 * is shown.
 */
export function QrCode({ value, label, className, testId }: { value: string; label: string; className?: string; testId?: string }) {
  const [drawing, setDrawing] = useState<QrDrawing | null>(null);

  useEffect(() => {
    let alive = true;
    void import('@gk/tv-remote/qr').then(
      ({ qrMatrix, qrSvgPath }) => {
        if (alive) setDrawing({ value, ...qrSvgPath(qrMatrix(value)) });
      },
      () => undefined, // The code to type is shown next to it; nothing else to do here.
    );
    return () => {
      alive = false;
    };
  }, [value]);

  const ready = drawing !== null && drawing.value === value;
  return (
    <span className={cn('block aspect-square shrink-0 overflow-hidden rounded-skin-md bg-white', className)} data-testid={testId} data-ready={ready}>
      {ready ? (
        <svg viewBox={drawing.viewBox} role="img" aria-label={label} shapeRendering="crispEdges" className="block h-full w-full">
          <rect width={drawing.side} height={drawing.side} fill="#ffffff" />
          <path d={drawing.path} fill="#000000" />
        </svg>
      ) : null}
    </span>
  );
}
