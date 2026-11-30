import QR from 'qrcode';

/**
 * SVG path of the dark modules of a QR code (1 unit per module, run-length merged per row, with `margin`
 * quiet-zone modules around it). Copied from apps/tv. Pure, unit tested.
 */
export function qrPath(value: string, margin = 2): { path: string; size: number } {
  const qr = QR.create(value, { errorCorrectionLevel: 'M' });
  const count = qr.modules.size;
  const data = qr.modules.data;
  let path = '';
  for (let row = 0; row < count; row += 1) {
    let runStart = -1;
    for (let col = 0; col <= count; col += 1) {
      const dark = col < count && data[row * count + col] === 1;
      if (dark && runStart < 0) runStart = col;
      if (!dark && runStart >= 0) {
        path += `M${runStart + margin} ${row + margin}h${col - runStart}v1h-${col - runStart}z`;
        runStart = -1;
      }
    }
  }
  return { path, size: count + margin * 2 };
}
