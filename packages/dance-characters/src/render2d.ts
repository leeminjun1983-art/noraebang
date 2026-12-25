import type { RigState, Vec3 } from '@gk/dance-coach';
import { boxCorners, discRim, type Part } from './figure';
import type { CharacterRenderer, RenderOptions } from './renderer';

/**
 * M13 — the simple 2D view (work order §20: devices without 3D get a simple picture). The same
 * list of shapes as the 3D view, painted back to front on a plain canvas.
 */

/** The part of CanvasRenderingContext2D that is used — small enough to stand in for it in tests. */
export interface Canvas2dLike {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void;
  ellipse(x: number, y: number, radiusX: number, radiusY: number, rotation: number, startAngle: number, endAngle: number): void;
  fill(): void;
  stroke(): void;
}

/**
 * The slice of the world that is shown, the floor near the bottom. The body is about 1 high and
 * raised hands reach 1.25, so 1.34 keeps the dancer large without cutting off the hands (D-161).
 * The camera is far away and only just above the hips: from close by and above, the legs looked
 * short and the feet seemed to slide down the picture.
 */
export const VIEW = { width: 1.5, height: 1.34, floor: 0.06, tiltDeg: 3, distance: 4.6 } as const;

/** The height of the slice for a pose: the usual one, and more only while a jump goes above it. */
export function viewHeight(rig?: RigState): number {
  if (!rig) return VIEW.height;
  const { head, handL, handR } = rig.joints;
  return Math.max(VIEW.height, Math.max(head[1] + 0.12, handL[1] + 0.08, handR[1] + 0.08) + VIEW.floor);
}

interface Projected {
  x: number;
  y: number;
  /** Larger = nearer to the viewer. */
  depth: number;
  /** Pixels per world unit at that depth. */
  scale: number;
}

export interface Projection {
  project(point: Vec3): Projected;
}

export function createProjection(width: number, height: number, slice: number = VIEW.height): Projection {
  const base = Math.min(width / VIEW.width, height / slice);
  const tilt = (VIEW.tiltDeg * Math.PI) / 180;
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const floorY = height - VIEW.floor * base;
  return {
    project(point) {
      // Seen from a little above: what is nearer to the viewer sits a little lower.
      const up = point[1] * cos - point[2] * sin;
      const depth = point[2] * cos + point[1] * sin;
      const scale = (base * VIEW.distance) / (VIEW.distance - depth);
      return { x: width / 2 + point[0] * scale, y: floorY - up * scale, depth, scale };
    },
  };
}

function hull(points: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length < 3) return sorted;
  const turn = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Array<{ x: number; y: number }> = [];
  for (const p of sorted) {
    while (lower.length >= 2 && turn(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Array<{ x: number; y: number }> = [];
  for (const p of sorted.reverse()) {
    while (upper.length >= 2 && turn(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** A color a little lighter (nearer) or darker (further away), so that limbs can be told apart. */
export function shade(hex: string, depth: number): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) return hex;
  const factor = 1 + Math.max(-0.3, Math.min(0.3, depth)) * 0.55;
  const channel = (value: string) => Math.max(0, Math.min(255, Math.round(parseInt(value, 16) * factor)));
  return `rgb(${channel(match[1]!)}, ${channel(match[2]!)}, ${channel(match[3]!)})`;
}

const partDepth = (part: Part, projection: Projection): number => {
  if (part.kind === 'capsule') return (projection.project(part.a).depth + projection.project(part.b).depth) / 2;
  return projection.project(part.at).depth;
};

/** Paint a figure. `width` and `height` are CSS pixels; the context is scaled by `pixelRatio`. */
export function paintFigure(ctx: Canvas2dLike, parts: readonly Part[], size: { width: number; height: number; pixelRatio: number }, options: RenderOptions): void {
  const { width, height, pixelRatio } = size;
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const projection = createProjection(width, height, viewHeight(options.figure?.rig));
  const outlineWidth = Math.max(1.5, Math.min(width, height) / 220);

  if (options.shadow) {
    const at = projection.project([options.shadow.x, 0, options.shadow.z]);
    ctx.fillStyle = options.shadowColor;
    ctx.beginPath();
    ctx.ellipse(at.x, at.y, options.shadow.radius * at.scale, options.shadow.radius * at.scale * 0.28, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Back to front; shapes at the same depth keep the order of the list.
  const ordered = parts.map((part, index) => ({ part, index, depth: partDepth(part, projection) })).sort((a, b) => a.depth - b.depth || a.index - b.index);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const { part, depth } of ordered) {
    const color = shade(part.color, depth);
    if (part.kind === 'capsule') {
      const a = projection.project(part.a);
      const b = projection.project(part.b);
      const thickness = part.radius * (a.scale + b.scale);
      for (const [style, extra] of [[options.outlineColor, outlineWidth * 2], [color, 0]] as const) {
        ctx.strokeStyle = style;
        ctx.lineWidth = thickness + extra;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        // A rod seen end-on still needs a length to be painted as a dot.
        ctx.lineTo(b.x === a.x && b.y === a.y ? b.x + 0.01 : b.x, b.y);
        ctx.stroke();
      }
    } else if (part.kind === 'ball') {
      const at = projection.project(part.at);
      ctx.fillStyle = color;
      ctx.strokeStyle = options.outlineColor;
      ctx.lineWidth = outlineWidth;
      ctx.beginPath();
      ctx.arc(at.x, at.y, Math.max(0.5, part.radius * at.scale), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      const outline = hull((part.kind === 'box' ? boxCorners(part) : discRim(part)).map((point) => projection.project(point)));
      if (outline.length < 3) continue;
      ctx.fillStyle = color;
      ctx.strokeStyle = options.outlineColor;
      ctx.lineWidth = outlineWidth;
      ctx.beginPath();
      ctx.moveTo(outline[0]!.x, outline[0]!.y);
      for (let i = 1; i < outline.length; i += 1) ctx.lineTo(outline[i]!.x, outline[i]!.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
}

/** The 2D view on a canvas element. Throws when the browser gives no 2D context. */
export function createCanvas2dRenderer(canvas: HTMLCanvasElement): CharacterRenderer {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  let size = { width: canvas.clientWidth || 300, height: canvas.clientHeight || 300, pixelRatio: 1 };
  return {
    kind: '2d',
    render: (parts, options) => paintFigure(ctx, parts, size, options),
    resize(width, height, pixelRatio) {
      size = { width, height, pixelRatio };
      canvas.width = Math.max(1, Math.round(width * pixelRatio));
      canvas.height = Math.max(1, Math.round(height * pixelRatio));
    },
    dispose() {
      // Nothing to release: the canvas goes away with its element.
    },
  };
}
