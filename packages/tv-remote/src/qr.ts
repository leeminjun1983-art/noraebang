import { create } from 'qrcode';

export interface QrMatrix {
  /** Modules per side. */
  size: number;
  /** Row by row; true = dark. */
  dark: boolean[];
}

/** Encode text as a QR code (error correction level M: about 15 % of the code may be unreadable). */
export function qrMatrix(text: string): QrMatrix {
  const code = create(text, { errorCorrectionLevel: 'M' });
  const size = code.modules.size;
  const data = code.modules.data;
  const dark: boolean[] = new Array<boolean>(size * size);
  for (let index = 0; index < size * size; index += 1) dark[index] = data[index] === 1 || (data[index] as unknown) === true;
  return { size, dark };
}

/** Light margin around a QR code that scanners need, in modules. */
export const QR_QUIET_ZONE = 4;

/**
 * The QR code as an SVG path. Always dark modules on a light tile, whatever the skin: scanners
 * expect that, and a dark skin must not turn the code around.
 */
export function qrSvgPath(matrix: QrMatrix): { viewBox: string; path: string; side: number } {
  const side = matrix.size + QR_QUIET_ZONE * 2;
  let path = '';
  for (let y = 0; y < matrix.size; y += 1) {
    let x = 0;
    while (x < matrix.size) {
      if (!matrix.dark[y * matrix.size + x]) {
        x += 1;
        continue;
      }
      let run = 1;
      while (x + run < matrix.size && matrix.dark[y * matrix.size + x + run]) run += 1;
      path += `M${x + QR_QUIET_ZONE} ${y + QR_QUIET_ZONE}h${run}v1h-${run}z`;
      x += run;
    }
  }
  return { viewBox: `0 0 ${side} ${side}`, path, side };
}

/** A complete SVG document (for places without React). */
export function qrSvg(text: string): string {
  const { viewBox, path, side } = qrSvgPath(qrMatrix(text));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" shape-rendering="crispEdges"><rect width="${side}" height="${side}" fill="#ffffff"/><path d="${path}" fill="#000000"/></svg>`;
}
