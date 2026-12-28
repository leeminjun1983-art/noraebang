/**
 * The sign sheet of the neon street: one picture (2048 × 1024) that every sign takes its face
 * from. It is painted by `scripts/neon-signs.mjs`, which lists the texts. Plain words and phrases
 * of ours only: no name of a real shop.
 */

/** Where a face lies on the sheet (from the left, from the top, width, height; 0–1) and the light it throws. */
export interface SignCell {
  at: readonly [number, number, number, number];
  color: string;
  /** Bent glass tubes, which shine much brighter than a lit box. */
  tube: boolean;
}

const cell = (x: number, y: number, w: number, h: number, color: string, tube: boolean): SignCell => ({ at: [x / 2048, y / 1024, w / 2048, h / 1024], color, tube });
const TALL_TUBES = [1, 2, 6, 8, 12, 14];
const WIDE_TUBES = [0, 2, 4, 7, 10, 12];

/** Upright faces, 128 × 448. */
export const TALL_SIGNS: readonly SignCell[] = [
  '#ffd9b0', '#ff4f8b', '#3ff0d0', '#3a62f0', '#1f9a6c', '#f04a2c', '#ffc53f', '#dfe4ff',
  '#ff7a3c', '#ffd84a', '#c8ffdc', '#8a3ae0', '#66c8ff', '#f0d090', '#9d7bff', '#ff8fb4',
].map((color, i) => cell((i % 8) * 128, Math.floor(i / 8) * 448, 128, 448, color, TALL_TUBES.includes(i)));

/** Lying faces, 512 × 128. */
export const WIDE_SIGNS: readonly SignCell[] = [
  '#ff5a6d', '#ffe4bc', '#45f0e0', '#f03a28', '#ffc23a', '#3458c8', '#ffd84a',
  '#c79bff', '#1ea87c', '#ff8a2a', '#ff86a8', '#c8e8ff', '#74b8ff', '#ffbcd4',
].map((color, i) => cell(1024 + (i % 2) * 512, Math.floor(i / 2) * 128, 512, 128, color, WIDE_TUBES.includes(i)));

/** Square pictures, 128 × 128: microphone, note, umbrella, bowl, moon, heart, arrow, star, disc, cat, cup, "open". */
export const MARK_SIGNS: readonly SignCell[] = [
  '#ff5a8a', '#4ff0d8', '#9d8bff', '#ffb03a', '#ffe27a', '#ff4f6d', '#ffd23f', '#66c8ff', '#ff7ad0', '#ffb46b', '#7dffb0', '#ff5a4a',
].map((color, i) => cell(i * 128, 896, 128, 128, color, true));

/** The face over the gate: "춤추는 골목". */
export const GATE_SIGN = WIDE_SIGNS[2]!;
