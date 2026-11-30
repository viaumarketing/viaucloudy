import { useMemo } from 'react';
import { qrPath } from './qr';

/** A QR code drawn as one SVG path (dark modules on white, with a quiet zone), sharp at any scale. */
export function QRCode({ value, size, label }: { value: string; size: number; label?: string }) {
  const { path, size: modules } = useMemo(() => qrPath(value, 2), [value]);
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${modules} ${modules}`}
      role="img"
      aria-label={label ?? 'QR code'}
      shapeRendering="crispEdges"
      style={{ display: 'block', borderRadius: 16, background: '#ffffff' }}
    >
      <path d={path} fill="#07090F" />
    </svg>
  );
}
