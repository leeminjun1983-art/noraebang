import type { PathNote, SungSong } from '@gk/microphone';
import { tierOf } from '@/lib/score-show';

/**
 * D-254 — the picture of the score, drawn on a 1280×720 canvas. What was just sung runs by as a
 * path of light, the light gathers into a mirror ball, a light board rolls to the number, and the
 * measured parts follow. Words and skin colors are handed in; the party colors belong to the picture,
 * like the paint of a dance character. Nothing flashes more than three times a second.
 */
export const WIDTH = 1280;
export const HEIGHT = 720;
const MID = WIDTH / 2;
const TAU = Math.PI * 2;
const PARTY = ['#ff5fa2', '#ffd24a', '#5ad1ff', '#a98bff', '#7dffb2'] as const;
export const partyColor = (n: number): string => PARTY[((Math.floor(n) % PARTY.length) + PARTY.length) % PARTY.length]!;

export interface ShowWords {
  sung: string;
  drum: string;
  word: string;
  singer: string;
  none: string;
  noneHint: string;
  best: string;
  parts: { label: string; value: number }[];
  records: { label: string; value: string }[];
  others: string;
}
export interface ShowPicture {
  song: SungSong;
  words: ShowWords;
  hit: number;
  sheet: number;
  /** Family of the skin's display type. */
  font: string;
  rtl: boolean;
  /** 1 = everything; a slow television gets less of what is only decoration. */
  rich: number;
}

const clamp = (value: number, from = 0, to = 1): number => Math.min(to, Math.max(from, value));
const ease = (t: number): number => 1 - (1 - clamp(t)) ** 3;
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
/** The same "random" number for the same n, so that a frame can be drawn at any time. */
const chance = (n: number): number => {
  const s = Math.sin(n * 127.1 + 3.7) * 43758.5453;
  return s - Math.floor(s);
};

interface Scale {
  x(sec: number): number;
  y(note: number, bottom: number, height: number): number;
  hue(note: number): number;
}
export function scaleOf(path: readonly PathNote[]): Scale {
  const heights = path.map((note) => note[2]);
  const low = Math.min(...heights, 60);
  const high = Math.max(...heights, low + 12);
  const first = path[0]?.[0] ?? 0;
  const last = path.at(-1);
  const length = Math.max(1, (last ? last[0] + last[1] : 1) - first);
  const up = (note: number) => (note - low) / (high - low);
  return { x: (sec) => 90 + ((sec - first) / length) * 1100, y: (note, bottom, height) => bottom - up(note) * height, hue: (note) => 215 + up(note) * 130 };
}

export function createShowPainter(c: CanvasRenderingContext2D, picture: ShowPicture): (t: number) => void {
  const { song, words, hit, sheet, font, rtl } = picture;
  const path = song.path;
  const scale = scaleOf(path);
  const total = song.score?.total ?? null;
  const tier = tierOf(total);

  const text = (value: string, x: number, y: number, size: number, color = '#ffffff', align: CanvasTextAlign = 'center', widest = WIDTH - 120) => {
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.font = `800 ${size}px ${font}`;
    const wide = c.measureText(value).width;
    if (wide > widest) c.font = `800 ${Math.floor((size * widest) / wide)}px ${font}`;
    c.fillStyle = color;
    c.fillText(value, x, y);
  };
  const glow = (on: boolean) => (c.globalCompositeOperation = on ? 'lighter' : 'source-over');
  const disc = (x: number, y: number, r: number) => {
    c.beginPath();
    c.arc(x, y, r, 0, TAU);
    c.fill();
  };
  const box = (x: number, y: number, w: number, h: number, r: number) => {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
  };

  const drawPath = (bottom: number, height: number, wide: number, alpha: number, until = WIDTH) => {
    c.lineCap = 'round';
    c.lineWidth = wide;
    path.forEach(([at, seconds, note], n) => {
      const x = scale.x(at);
      if (x > until) return;
      c.strokeStyle = `hsla(${scale.hue(note)},95%,72%,${alpha})`;
      c.beginPath();
      c.moveTo(x, scale.y(note, bottom, height));
      c.lineTo(Math.max(x + 1, scale.x(at + seconds)), scale.y(note, bottom, height));
      const next = path[n + 1];
      if (next && scale.x(next[0]) - scale.x(at + seconds) < 40) c.lineTo(scale.x(next[0]), scale.y(next[2], bottom, height));
      c.stroke();
    });
  };

  const mirrorBall = (cx: number, cy: number, r: number, turn: number, power: number) => {
    for (let row = -8; row < 8; row += 1) {
      const [top, bottom] = [(row / 16) * Math.PI, ((row + 0.9) / 16) * Math.PI];
      const tiles = Math.max(6, Math.round(34 * Math.cos((top + bottom) / 2)));
      for (let k = 0; k < tiles; k += 1) {
        const from = ((k / tiles) * TAU + turn) % TAU;
        const to = from + (0.88 / tiles) * TAU;
        if (Math.cos((from + to) / 2) < 0) continue;
        const own = chance(row * 40 + k);
        const shine = Math.max(0, Math.sin(from * 5 + row * 1.7 + turn * 3.5)) ** 6;
        const light = clamp(36 + 30 * Math.cos(from) * Math.cos(top) + own * 16 + shine * 56 * power, 0, 97);
        c.fillStyle = shine > 0.55 && power > 1 ? partyColor(k + row + 20) : `hsl(${215 + own * 130},50%,${light}%)`;
        c.beginPath();
        for (const [a, p] of [[from, top], [to, top], [to, bottom], [from, bottom]] as const) c.lineTo(cx + r * Math.cos(p) * Math.sin(a), cy + r * Math.sin(p));
        c.fill();
      }
    }
  };

  // ---- the light board: its dark dots are drawn once --------------------------------------------
  const dots = { across: 66, down: 28, step: 11.6, left: MID - 33 * 11.6 + 5.8, top: 212 };
  const dark = document.createElement('canvas');
  dark.width = WIDTH;
  dark.height = HEIGHT;
  const paint = dark.getContext('2d')!;
  const wide = dots.across * dots.step;
  const tall = dots.down * dots.step;
  paint.fillStyle = '#7d1020';
  paint.beginPath();
  paint.roundRect(dots.left - 52, dots.top - 50, wide + 92, tall + 88, 18);
  paint.fill();
  paint.fillStyle = '#160806';
  paint.fillRect(dots.left - 16, dots.top - 14, wide + 20, tall + 16);
  paint.fillStyle = '#2a1210';
  for (let j = 0; j < dots.down; j += 1)
    for (let i = 0; i < dots.across; i += 1) {
      paint.beginPath();
      paint.arc(dots.left + i * dots.step, dots.top + j * dots.step, dots.step * 0.4, 0, TAU);
      paint.fill();
    }
  const bulbs: [number, number][] = [];
  {
    const [x, y, w, h, across, down] = [dots.left - 34, dots.top - 32, wide + 56, tall + 52, 25, 11];
    for (let i = 0; i < across; i += 1) bulbs.push([x + (w * i) / across, y]);
    for (let i = 0; i < down; i += 1) bulbs.push([x + w, y + (h * i) / down]);
    for (let i = 0; i < across; i += 1) bulbs.push([x + w - (w * i) / across, y + h]);
    for (let i = 0; i < down; i += 1) bulbs.push([x, y + h - (h * i) / down]);
  }
  const reel = document.createElement('canvas');
  reel.width = dots.across;
  reel.height = dots.down;
  const reels = reel.getContext('2d', { willReadFrequently: true })!;
  const board = (t: number, points: number) => {
    const done = t > hit;
    c.drawImage(dark, 0, 0);
    const speed = done ? 3 + tier : 6;
    bulbs.forEach(([x, y], n) => {
      const lit = ((Math.floor(n - t * speed) % 4) + 4) % 4 < 2;
      if (lit) {
        c.fillStyle = '#ffc64044';
        disc(x, y, 15);
      }
      c.fillStyle = lit ? '#ffe9a0' : '#8d5b2a';
      disc(x, y, 8);
    });
    const digits = [...String(points)];
    reels.clearRect(0, 0, reel.width, reel.height);
    reels.font = `900 ${digits.length > 2 ? 27 : 33}px ${font}`;
    reels.textAlign = 'center';
    reels.textBaseline = 'middle';
    reels.fillStyle = '#fff';
    const apart = digits.length > 2 ? 19 : 23;
    digits.forEach((digit, n) => {
      const left = Math.max(0, hit - (digits.length - 1 - n) * 1.2 - t);
      const at = Number(digit) - (left * left * 5 + left * 6);
      const whole = Math.floor(at);
      const x = reel.width / 2 + (n - (digits.length - 1) / 2) * apart;
      reels.fillText(String(((whole % 10) + 10) % 10), x, reel.height / 2 + 2 + (at - whole) * 32);
      reels.fillText(String((((whole + 1) % 10) + 10) % 10), x, reel.height / 2 + 2 - (1 - (at - whole)) * 32);
    });
    const seen = reels.getImageData(0, 0, reel.width, reel.height).data;
    c.fillStyle = done && t < hit + 1 && Math.floor((t - hit) * 5) % 2 ? '#fff3c0' : '#ffb21e';
    c.beginPath();
    for (let j = 0; j < dots.down; j += 1)
      for (let i = 0; i < dots.across; i += 1)
        if (seen[(j * dots.across + i) * 4 + 3]! > 110) {
          const [x, y] = [dots.left + i * dots.step, dots.top + j * dots.step];
          c.moveTo(x + dots.step * 0.42, y);
          c.arc(x, y, dots.step * 0.42, 0, TAU);
        }
    c.fill();
  };

  const fireworks = (since: number, rich: number) => {
    glow(true);
    const sparks = Math.round(44 * rich);
    for (let b = 0; b < tier * 3; b += 1) {
      const age = since - b * 0.33;
      if (age < 0 || age > 1.8) continue;
      const x = b % 2 ? 60 + chance(b * 3) * 190 : WIDTH - 60 - chance(b * 3) * 190;
      const y = 70 + chance(b * 5) * 380;
      c.fillStyle = `hsla(${215 + chance(b) * 200},95%,70%,${clamp(1 - age / 1.8)})`;
      for (let n = 0; n < sparks; n += 1) {
        const a = (n / sparks) * TAU;
        const far = (110 + 70 * chance(n)) * ease(age / 1.3);
        disc(x + Math.cos(a) * far, y + Math.sin(a) * far + 50 * age * age, 3.4);
      }
    }
    glow(false);
  };
  const paper = (since: number, rich: number) => {
    if (tier < 3) return;
    for (let n = 0; n < tier * 40 * rich; n += 1) {
      const age = since - chance(n) * 0.9;
      if (age < 0) continue;
      c.save();
      c.translate(chance(n + 9) * WIDTH + Math.sin(age * 3 + n) * 30, -20 + age * (150 + chance(n + 4) * 170));
      c.rotate(age * 4 + n);
      c.fillStyle = partyColor(n);
      const flip = Math.cos(age * 7 + n);
      c.fillRect(-7, -4 * flip, 14, 8 * flip);
      c.restore();
    }
  };

  const measured = (t: number) => {
    if (total === null) return;
    // Mirrored for languages written from right to left: labels begin at the right edge.
    const at = (x: number) => (rtl ? WIDTH - x : x);
    const start: CanvasTextAlign = rtl ? 'right' : 'left';
    const end: CanvasTextAlign = rtl ? 'left' : 'right';
    c.globalAlpha = clamp(t * 3);
    text(String(total), at(255), 200, 250, '#ffcf5c', 'center', 400);
    text(words.word, at(255), 365, 40, '#ffffff', 'center', 400);
    text(words.singer, at(255), 60, 30, '#d6d6e4', 'center', 400);
    words.parts.forEach(({ label, value }, n) => {
      const y = 95 + n * 76;
      const grown = ease((t - 0.2 - n * 0.15) / 0.8);
      text(label, at(530), y, 30, '#e4e4f0', start, 260);
      c.fillStyle = '#2b2945';
      box(at(rtl ? 1120 : 810), y - 12, 310, 24, 12);
      c.fill();
      c.fillStyle = partyColor([2, 3, 4, 0][n]!);
      const length = Math.max(24, (310 * value * grown) / 100);
      box(rtl ? at(810) - length : 810, y - 12, length, 24, 12);
      c.fill();
      text(String(Math.round(value * grown)), at(1215), y, 36, '#ffffff', end, 80);
    });
    words.records.forEach(({ label, value }, n) => {
      const x = at(60 + n * 400);
      c.globalAlpha = clamp((t - 0.9 - n * 0.35) * 3);
      text(label, x, 455, 26, '#b9b6d6', start, 370);
      text(value, x, 500, 40, '#ffffff', start, 370);
    });
    // Narrower than the picture: the button to go on has the other corner.
    c.save();
    c.translate(rtl ? WIDTH * 0.18 : 0, 0);
    c.scale(0.82, 1);
    c.globalAlpha = clamp((t - 0.3) * 2) * 0.45;
    drawPath(700, 90, 4, 1, 90 + 1100 * clamp((t - 0.3) / 1.5));
    if (song.best && t > 1.8) {
      c.globalAlpha = clamp((t - 1.8) * 3);
      const from = scale.x(song.best[0]) - 8;
      const width = Math.max(40, scale.x(song.best[1]) - from + 8);
      c.save();
      c.beginPath();
      c.rect(from, 590, width, 120);
      c.clip();
      drawPath(700, 90, 8, 1);
      c.restore();
      c.strokeStyle = '#ffcf5c';
      c.lineWidth = 3;
      box(from, 588, width, 122, 14);
      c.stroke();
      const right = from + width / 2 > MID;
      c.translate(right ? from + width : from, 566);
      c.scale(1 / 0.82, 1);
      text(words.best, 0, 0, 26, '#ffcf5c', right ? 'right' : 'left', 560);
    }
    c.restore();
    c.globalAlpha = 1;
    if (words.others) text(words.others, at(1215), 388, 26, '#d6d6e4', end, 690);
  };

  return (t) => {
    const rich = picture.rich;
    c.fillStyle = '#0b0a1c';
    c.fillRect(0, 0, WIDTH, HEIGHT);
    if (total !== null && t >= sheet) {
      measured(t - sheet);
      return;
    }
    for (let n = 0; n < 90 * rich; n += 1) {
      c.fillStyle = `rgba(200,195,255,${0.12 + (0.3 * chance(n + 0.5) * (1 + Math.sin(t * 2 + n))) / 2})`;
      c.fillRect(chance(n) * WIDTH, chance(n + 99) * HEIGHT, 2, 2);
    }
    if (total === null) {
      c.globalAlpha = clamp(t * 2);
      text(words.none, MID, 310, 76);
      text(words.noneHint, MID, 410, 36, '#c9c9da');
      c.globalAlpha = 1;
      return;
    }

    const done = t > hit;
    const sweep = 90 + 1100 * clamp(t / 2.1);
    const rise = ease((t - 3.2) / 0.7);
    const cy = mix(330, 92, rise);
    const r = mix(135, 74, rise);
    const made = clamp((t - 2.5) / 0.9);
    const turn = t * (done ? 1.1 : 0.7);

    if (t > 3.3) {
      const hush = t > hit - 0.35 && t < hit ? 0.15 : 1;
      const on = hush * clamp((t - 3.3) * 2);
      glow(true);
      const beams = done ? 4 + tier * 3 : 5;
      const spread = done ? 0.05 : 0.03;
      c.globalAlpha = on;
      for (let n = 0; n < beams; n += 1) {
        const a = turn * 0.5 + (n / beams) * TAU;
        c.fillStyle = partyColor(n) + (done ? '34' : '20');
        c.beginPath();
        c.moveTo(MID, cy);
        c.lineTo(MID + Math.cos(a - spread) * 1400, cy + Math.sin(a - spread) * 1400);
        c.lineTo(MID + Math.cos(a + spread) * 1400, cy + Math.sin(a + spread) * 1400);
        c.fill();
      }
      c.globalAlpha = on * (done ? 0.55 : 0.3);
      for (let n = 0; n < (30 + (done ? tier * 28 : 0)) * rich; n += 1) {
        const a = chance(n) * TAU + turn * 0.6;
        const far = 160 + chance(n + 50) * 820;
        c.fillStyle = partyColor(n);
        c.beginPath();
        c.ellipse(MID + Math.cos(a) * far, cy + Math.sin(a) * far * 0.75, 9 + far / 90, 5 + far / 150, a, 0, TAU);
        c.fill();
      }
      c.globalAlpha = 1;
      glow(false);
    }
    if (t > 3.2) {
      c.strokeStyle = '#77758c';
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(MID, 0);
      c.lineTo(MID, cy - r);
      c.stroke();
    }
    if (made > 0) {
      c.globalAlpha = made ** 2;
      mirrorBall(MID, cy, r, turn, done ? 1.3 : 0.6);
      c.globalAlpha = 1;
    }
    if (t < 2.7) drawPath(560, 400, 4, 0.8 * clamp(2.7 - t), sweep);
    if (t < 3.7 && path.length > 0) {
      glow(true);
      for (let n = 0; n < 420 * rich; n += 1) {
        const [at, seconds, note] = path[n % path.length]!;
        const k = chance(n);
        const fromX = scale.x(at + k * seconds);
        const born = clamp((sweep - fromX) / 100);
        if (!born) continue;
        const fromY = scale.y(note, 560, 400) + Math.sin(n * 9) * 6;
        const q = ease((t - 2.1 - k * 0.5) / 0.9);
        const a = chance(n + 5) * TAU;
        const inside = r * Math.sqrt(chance(n + 2));
        const arc = Math.sin(q * Math.PI);
        c.fillStyle = `hsla(${scale.hue(note)},95%,70%,${0.9 * born * clamp(3.7 - t)})`;
        disc(mix(fromX, MID + Math.cos(a) * inside, q) + arc * 150 * (chance(n + 7) - 0.5), mix(fromY, cy + Math.sin(a) * inside, q) - arc * 110 * chance(n + 3), 4);
      }
      glow(false);
    }
    if (t < 2.4) text(words.sung, MID, 655, 36, '#d6d6e4');
    if (done) fireworks(t - hit, rich);
    if (t > 3.5) {
      const bounce = done ? 1 + 0.1 * clamp(1 - (t - hit) / 0.35) : 1;
      c.save();
      c.globalAlpha = clamp((t - 3.5) * 3);
      c.translate(MID, 370);
      c.scale(bounce, bounce);
      c.translate(-MID, -370);
      board(t, total);
      c.restore();
    }
    if (done) {
      const since = t - hit;
      if (since < 0.9) {
        c.strokeStyle = `rgba(255,240,190,${1 - since / 0.9})`;
        c.lineWidth = 14 * (1 - since / 0.9) + 1;
        c.beginPath();
        c.arc(MID, 370, 120 + since * 1000, 0, TAU);
        c.stroke();
      }
      paper(since, rich);
      c.globalAlpha = clamp(since * 3);
      text(words.word, MID, 640, 62);
      c.globalAlpha = 1;
    } else if (t > 3.7) text(words.drum, MID, 640, 42, '#c9b6ff');
  };
}
