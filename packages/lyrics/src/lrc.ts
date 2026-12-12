import { LYRICS_LIMITS, type LyricLine } from './types';

/**
 * LRC — the plain-text lyrics format with time tags:
 *
 *   [ti:Arirang]
 *   [00:12.50]아리랑 아리랑 아라리요
 *   [00:18.20][01:02.00]아리랑 고개로 넘어간다      (one line sung twice)
 *
 * Text without any time tag is accepted as lyrics without timing.
 */
export interface ParsedLrc {
  lines: LyricLine[];
  synced: boolean;
  meta: { title?: string; artist?: string; album?: string; language?: string };
  /** Problems that did not stop parsing (shown to the operator). */
  warnings: string[];
}

export type LrcResult = { ok: true; value: ParsedLrc } | { ok: false; error: string };

const TIME_TAG = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
const META_TAG = /^\[([a-zA-Z#]+):(.*)\]$/;
/** Word-level time tags of "enhanced LRC" are dropped: lines are the unit here. */
const WORD_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

function toMs(minutes: string, seconds: string, fraction: string | undefined): number | null {
  const sec = Number(seconds);
  if (sec >= 60) return null;
  const frac = fraction === undefined ? 0 : Number(fraction.padEnd(3, '0'));
  return Number(minutes) * 60_000 + sec * 1000 + frac;
}

export function parseLrc(input: string): LrcResult {
  if (input.length > LYRICS_LIMITS.maxTextLength) return { ok: false, error: `The text is longer than ${LYRICS_LIMITS.maxTextLength} characters` };
  const meta: ParsedLrc['meta'] = {};
  const warnings: string[] = [];
  const timed: LyricLine[] = [];
  const plain: string[] = [];
  let offsetMs = 0;

  const rows = input.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  rows.forEach((row, index) => {
    let rest = row.trim();
    const times: number[] = [];
    for (let match = TIME_TAG.exec(rest); match; match = TIME_TAG.exec(rest)) {
      const ms = toMs(match[1]!, match[2]!, match[3]);
      if (ms === null) warnings.push(`Line ${index + 1}: "${match[0]}" is not a valid time`);
      else times.push(ms);
      rest = rest.slice(match[0].length).trimStart();
    }
    if (times.length === 0) {
      const tag = META_TAG.exec(rest);
      if (tag) {
        const key = tag[1]!.toLowerCase();
        const value = tag[2]!.trim();
        if (key === 'ti') meta.title = value;
        else if (key === 'ar') meta.artist = value;
        else if (key === 'al') meta.album = value;
        else if (key === 'la' || key === 'lang' || key === 'language') meta.language = value;
        else if (key === 'offset') {
          const parsed = Number(value);
          if (Number.isFinite(parsed)) offsetMs = Math.trunc(parsed);
          else warnings.push(`Line ${index + 1}: the offset "${value}" is not a number`);
        }
        return;
      }
      plain.push(rest.replace(WORD_TAG, '').trim());
      return;
    }
    const text = rest.replace(WORD_TAG, '').trim();
    for (const ms of times) timed.push({ timeMs: ms, text });
  });

  let lines: LyricLine[];
  const synced = timed.length > 0;
  if (synced) {
    const stray = plain.filter((text) => text !== '').length;
    if (stray > 0) warnings.push(`${stray} line(s) without a time were left out`);
    // A positive offset makes the lyrics appear earlier (LRC convention).
    lines = timed.map((line) => ({ timeMs: Math.max(0, (line.timeMs ?? 0) - offsetMs), text: line.text })).sort((a, b) => (a.timeMs ?? 0) - (b.timeMs ?? 0));
  } else {
    // Without timing, blank rows separate verses; rows at the start and end are dropped.
    const trimmed = [...plain];
    while (trimmed.length > 0 && trimmed[0] === '') trimmed.shift();
    while (trimmed.length > 0 && trimmed[trimmed.length - 1] === '') trimmed.pop();
    lines = trimmed.filter((text, index) => text !== '' || trimmed[index - 1] !== '').map((text) => ({ timeMs: null, text }));
  }

  if (!lines.some((line) => line.text !== '')) return { ok: false, error: 'There are no lyrics in this text' };
  if (lines.length > LYRICS_LIMITS.maxLines) return { ok: false, error: `More than ${LYRICS_LIMITS.maxLines} lines` };
  const tooLong = lines.findIndex((line) => line.text.length > LYRICS_LIMITS.maxLineLength);
  if (tooLong >= 0) return { ok: false, error: `A line is longer than ${LYRICS_LIMITS.maxLineLength} characters: "${lines[tooLong]!.text.slice(0, 30)}…"` };
  return { ok: true, value: { lines, synced, meta, warnings } };
}

function formatTime(ms: number): string {
  const total = Math.max(0, Math.round(ms / 10));
  const minutes = Math.floor(total / 6000);
  const seconds = Math.floor((total % 6000) / 100);
  const hundredths = total % 100;
  return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}]`;
}

export function serializeLrc(document: { title?: string; artist?: string; language?: string; lines: readonly LyricLine[] }): string {
  const head: string[] = [];
  if (document.title) head.push(`[ti:${document.title}]`);
  if (document.artist) head.push(`[ar:${document.artist}]`);
  if (document.language) head.push(`[la:${document.language}]`);
  const body = document.lines.map((line) => (line.timeMs === null ? line.text : `${formatTime(line.timeMs)}${line.text}`));
  return [...head, ...body].join('\n');
}
