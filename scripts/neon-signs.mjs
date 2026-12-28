/**
 * Paints the sign sheet of the neon street (packages/dance-characters/src/scenery/stages/street/sheet.ts).
 *
 *   node scripts/neon-signs.mjs <folder with the fonts>
 *
 * Fonts (SIL Open Font License, github.com/google/fonts, folder ofl/): BlackHanSans-Regular.ttf,
 * DoHyeon-Regular.ttf, Jua-Regular.ttf, Gugi-Regular.ttf, EastSeaDokdo-Regular.ttf. Only the
 * picture is shipped, never the fonts. Every text is a plain word or a phrase of ours: no names of
 * real shops. The cells are those of signs.ts beside it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const folder = process.argv[2];
if (!folder) throw new Error('usage: node scripts/neon-signs.mjs <font folder>');
const fonts = { Black: 'BlackHanSans', Do: 'DoHyeon', Jua: 'Jua', Gugi: 'Gugi', Brush: 'EastSeaDokdo' };
const css = Object.entries(fonts)
  .map(([name, file]) => `@font-face{font-family:${name};src:url(data:font/ttf;base64,${readFileSync(join(folder, `${file}-Regular.ttf`)).toString('base64')})}`)
  .join('');

/** [text, font, look, colour, second colour]. box: a lit box with painted letters; tube: bent glass on a dark board. */
const TALL = [
  ['심야국수', 'Black', 'box', '#fff1d6', '#c4261d'],
  ['춤연습실', 'Do', 'tube', '#ff4f8b', '#ffd0df'],
  ['오락실', 'Gugi', 'tube', '#3ff0d0', '#ffe45c'],
  ['레코드', 'Do', 'box', '#1e46c8', '#ffffff'],
  ['꽃과차', 'Jua', 'box', '#0f7a55', '#fff3c4'],
  ['만두', 'Black', 'box', '#e8371f', '#fff4dc'],
  ['노래', 'Black', 'tube', '#ffd23f', '#ff5a5a'],
  ['사진', 'Do', 'box', '#f6f7ff', '#1b1d3a'],
  ['밤참', 'Black', 'tube', '#ff7a3c', '#ffe0b8'],
  ['책방', 'Jua', 'box', '#ffd84a', '#3a2412'],
  ['약국', 'Black', 'box', '#f3fff6', '#0a9a4a'],
  ['기타교습', 'Do', 'box', '#7a2bd0', '#fff0ff'],
  ['빙수', 'Jua', 'tube', '#66c8ff', '#ffffff'],
  ['파전', 'Brush', 'box', '#f7e2b0', '#5b2a10'],
  ['우산수리', 'Do', 'tube', '#9d7bff', '#6df0ff'],
  ['만화', 'Gugi', 'box', '#ff8fb4', '#4a1030'],
];
const WIDE = [
  ['한 곡 더!', 'Black', 'tube', '#ff4f6d', '#ffd23f'],
  ['비 오는 날엔 파전', 'Jua', 'box', '#fff0cf', '#7c2d12'],
  ['춤추는 골목', 'Gugi', 'tube', '#45f0e0', '#ff6fb1'],
  ['새벽 두 시 라면', 'Do', 'box', '#d92c20', '#ffe9b0'],
  ['앙코르', 'Gugi', 'tube', '#ffc23a', '#fff0c0'],
  ['우리 동네 음악사', 'Do', 'box', '#173a8f', '#f4f7ff'],
  ['마이크 고칩니다', 'Do', 'box', '#ffd84a', '#26201a'],
  ['달 뜨는 찻집', 'Jua', 'tube', '#c79bff', '#fff2a8'],
  ['박자 맞춤 전문', 'Black', 'box', '#0c8a63', '#f6fff2'],
  ['김 모락모락 만두', 'Jua', 'box', '#ff8a2a', '#fffbe9'],
  ['오늘도 수고했어요', 'Jua', 'tube', '#ff86a8', '#ffe1ea'],
  ['24시 빨래', 'Black', 'box', '#dff4ff', '#0c5fa8'],
  ['별 보는 옥상', 'Gugi', 'tube', '#74b8ff', '#ffe45c'],
  ['꽃 한 다발', 'Jua', 'box', '#ffd9e6', '#a01850'],
];
const MARKS = ['mic', 'note', 'umbrella', 'bowl', 'moon', 'heart', 'arrow', 'star', 'disc', 'cat', 'cup', 'open'];

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(`<style>${css}</style>`);
const data = await page.evaluate(
  async ({ TALL, WIDE, MARKS, names }) => {
    await Promise.all(names.map((name) => document.fonts.load(`80px ${name}`, '한')));
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 1024;
    const c = canvas.getContext('2d');
    c.fillStyle = '#07080f';
    c.fillRect(0, 0, 2048, 1024);
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.lineJoin = c.lineCap = 'round';

    const board = (x, y, w, h, look, a, b) => {
      c.save();
      c.beginPath();
      c.rect(x, y, w, h);
      c.clip();
      if (look === 'box') {
        c.fillStyle = a;
        c.fillRect(x, y, w, h);
        // The lamps inside: brighter in the middle than at the rim.
        const glow = c.createRadialGradient(x + w / 2, y + h / 2, 10, x + w / 2, y + h / 2, Math.max(w, h) * 0.6);
        glow.addColorStop(0, 'rgba(255,255,255,.28)');
        glow.addColorStop(0.6, 'rgba(255,255,255,0)');
        glow.addColorStop(1, 'rgba(0,0,0,.34)');
        c.fillStyle = glow;
        c.fillRect(x, y, w, h);
        c.strokeStyle = '#14151f';
        c.lineWidth = 9;
        c.strokeRect(x, y, w, h);
        c.strokeStyle = b;
        c.globalAlpha = 0.85;
        c.lineWidth = 3;
        c.strokeRect(x + 12, y + 12, w - 24, h - 24);
      } else {
        c.fillStyle = '#0c0d18';
        c.fillRect(x, y, w, h);
        glass(b, 4, () => {
          c.beginPath();
          c.roundRect(x + 13, y + 13, w - 26, h - 26, 16);
          c.stroke();
        });
      }
      c.restore();
    };
    /** Bent glass: a wide coloured glow, the coloured tube and its pale middle. */
    const glass = (color, width, path) => {
      c.save();
      c.strokeStyle = color;
      c.shadowColor = color;
      c.shadowBlur = 22;
      c.lineWidth = width + 2;
      path();
      path();
      c.shadowBlur = 0;
      c.strokeStyle = 'rgba(255,255,255,.72)';
      c.lineWidth = width * 0.42;
      path();
      c.restore();
    };
    const letters = (text, x, y, size, font, look, a, b, room) => {
      c.save();
      c.font = `${size}px ${font}`;
      const m = c.measureText(text);
      const wide = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
      const tall = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
      const fit = Math.min(room[0] / wide, room[1] / tall, 1.5);
      c.translate(x, y);
      c.scale(fit, fit);
      c.translate((m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
      if (look === 'box') {
        c.fillStyle = b;
        c.fillText(text, 0, 0);
      } else {
        c.shadowColor = a;
        c.shadowBlur = 24;
        c.fillStyle = a;
        c.fillText(text, 0, 0);
        c.fillText(text, 0, 0);
        c.shadowBlur = 0;
        // The pale middle of the glass: the letter again, thinner.
        c.save();
        c.fillStyle = 'rgba(255,255,255,.6)';
        c.fillText(text, 0, 0);
        c.globalCompositeOperation = 'source-over';
        c.strokeStyle = a;
        c.lineWidth = size * 0.055;
        c.strokeText(text, 0, 0);
        c.restore();
      }
      c.restore();
    };

    TALL.forEach(([text, font, look, a, b], i) => {
      const x = (i % 8) * 128;
      const y = Math.floor(i / 8) * 448;
      board(x, y, 128, 448, look, a, b);
      const step = (448 - 56) / text.length;
      [...text].forEach((ch, k) => letters(ch, x + 64, y + 28 + step * (k + 0.5), 92, font, look, a, b, [84, Math.min(step - 12, 112)]));
    });
    WIDE.forEach(([text, font, look, a, b], i) => {
      const x = 1024 + (i % 2) * 512;
      const y = Math.floor(i / 2) * 128;
      board(x, y, 512, 128, look, a, b);
      letters(text, x + 256, y + 64, 74, font, look, a, b, [440, 74]);
    });
    const S = {
      mic: ['#ff5a8a', (p) => { p.roundRect(-15, -44, 30, 52, 15); p.moveTo(-28, -8); p.arc(0, -8, 28, Math.PI, 0, true); p.moveTo(0, 20); p.lineTo(0, 42); p.moveTo(-18, 42); p.lineTo(18, 42); }],
      note: ['#4ff0d8', (p) => { p.moveTo(-14, 28); p.lineTo(-14, -34); p.lineTo(30, -42); p.lineTo(30, 18); p.moveTo(-14, 28); p.arc(-25, 28, 11, 0, 7); p.moveTo(30, 18); p.arc(19, 18, 11, 0, 7); }],
      umbrella: ['#9d8bff', (p) => { p.moveTo(-42, 2); p.arc(0, 2, 42, Math.PI, 0); p.quadraticCurveTo(28, -10, 14, 2); p.quadraticCurveTo(0, -10, -14, 2); p.quadraticCurveTo(-28, -10, -42, 2); p.moveTo(0, -2); p.lineTo(0, 34); p.arc(-9, 34, 9, 0, Math.PI); }],
      bowl: ['#ffb03a', (p) => { p.moveTo(-40, 0); p.lineTo(40, 0); p.arc(0, 0, 40, 0, Math.PI); for (const x of [-18, 0, 18]) { p.moveTo(x, -12); p.bezierCurveTo(x - 10, -22, x + 10, -30, x, -42); } }],
      moon: ['#ffe27a', (p) => { p.moveTo(14, -40); p.arc(0, 0, 42, -1.25, 1.25, true); p.quadraticCurveTo(-18, 0, 14, -40); }],
      heart: ['#ff4f6d', (p) => { p.moveTo(0, 36); p.bezierCurveTo(-62, -6, -30, -52, 0, -18); p.bezierCurveTo(30, -52, 62, -6, 0, 36); }],
      arrow: ['#ffd23f', (p) => { p.moveTo(-34, -34); p.quadraticCurveTo(-34, 14, 30, 14); p.moveTo(10, -8); p.lineTo(34, 14); p.lineTo(10, 38); }],
      star: ['#66c8ff', (p) => { for (let i = 0; i <= 10; i += 1) { const r = i % 2 ? 18 : 44; const t = (i * Math.PI) / 5 - Math.PI / 2; p[i ? 'lineTo' : 'moveTo'](Math.cos(t) * r, Math.sin(t) * r); } }],
      disc: ['#ff7ad0', (p) => { p.arc(0, 0, 42, 0, 7); p.moveTo(14, 0); p.arc(0, 0, 14, 0, 7); p.moveTo(24, -14); p.arc(0, 0, 28, -0.52, 0.3); }],
      cat: ['#ffb46b', (p) => { p.moveTo(-34, 6); p.lineTo(-32, -40); p.lineTo(-12, -24); p.lineTo(12, -24); p.lineTo(32, -40); p.lineTo(34, 6); p.arc(0, 6, 34, 0, Math.PI); p.moveTo(-14, 0); p.lineTo(-14, 6); p.moveTo(14, 0); p.lineTo(14, 6); p.moveTo(-7, 18); p.quadraticCurveTo(0, 26, 7, 18); }],
      cup: ['#7dffb0', (p) => { p.moveTo(-32, -14); p.lineTo(22, -14); p.lineTo(16, 34); p.lineTo(-26, 34); p.closePath(); p.moveTo(21, -4); p.arc(24, 8, 13, -1.6, 1.6); p.moveTo(-10, -24); p.bezierCurveTo(-18, -32, -2, -36, -10, -44); }],
      open: ['#ff5a4a', (p) => { p.arc(0, 0, 44, 0, 7); }],
    };
    MARKS.forEach((mark, i) => {
      const x = i * 128;
      c.save();
      c.beginPath();
      c.rect(x, 896, 128, 128);
      c.clip();
      c.fillStyle = '#0c0d18';
      c.fillRect(x, 896, 128, 128);
      const [color, draw] = S[mark];
      c.translate(x + 64, 960);
      glass(color, 7, () => {
        c.beginPath();
        draw(c);
        c.stroke();
      });
      c.restore();
      if (mark === 'open') letters('영업중', x + 64, 960, 30, 'Do', 'tube', '#ffd9c0', '', [66, 26]);
    });
    return canvas.toDataURL('image/webp', 0.86);
  },
  { TALL, WIDE, MARKS, names: Object.keys(fonts) },
);
await browser.close();
const base64 = data.split(',')[1];
// Kept as text inside the code of the stage: it is downloaded with the stage and with nothing else.
writeFileSync(
  new URL('../packages/dance-characters/src/scenery/stages/street/sheet.ts', import.meta.url),
  `/** The sign sheet (WebP, 2048 × 1024). Made by scripts/neon-signs.mjs: do not edit. */\nexport const SIGN_SHEET =\n  '${base64}';\n`,
);
console.log(`sheet.ts ${Math.round(base64.length / 1024)} KB`);
