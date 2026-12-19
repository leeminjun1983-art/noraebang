'use client';

import './intro.css';
import { useEffect, useState } from 'react';
import { Icon } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';

/** Set on <html> by the boot script before the first paint when the app is opened afresh (D-099). */
export const INTRO_ATTRIBUTE = 'data-intro';
const INTRO_MS = 2400;
const INTRO_CALM_MS = 1500;

function introOn(): boolean {
  return typeof document !== 'undefined' && document.documentElement.hasAttribute(INTRO_ATTRIBUTE);
}

export function endIntro(): void {
  document.documentElement.removeAttribute(INTRO_ATTRIBUTE);
}

/**
 * The app's intro (D-099): a launch from the icon (or a new tab) opens with 2.4 seconds of the
 * app's picture, its name and what it is for — singing, dancing, playing together — then home.
 * A tap or any key skips it. Reduced motion shows the finished picture, still, for a moment.
 *
 * Whether it shows is decided before the first paint by the boot script (a fresh tab on the start
 * screen: not a reload, a language change, a room, the TV or the car screens), so neither the
 * intro nor home ever flashes. CSS alone ends it too, should the script never run.
 */
export function AppIntro() {
  const t = useT();
  const [on, setOn] = useState(false);

  useEffect(() => {
    if (!introOn()) return;
    setOn(true);
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const finish = () => {
      endIntro();
      setOn(false);
    };
    const timer = window.setTimeout(finish, calm ? INTRO_CALM_MS : INTRO_MS);
    window.addEventListener('keydown', finish, { once: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', finish);
    };
  }, []);

  return (
    // Decoration only: the page under it is the same for assistive technology, with or without it.
    <div
      className="gk-intro-layer"
      aria-hidden="true"
      data-testid="app-intro"
      data-on={on || undefined}
      onClick={() => {
        endIntro();
        setOn(false);
      }}
    >
      <div className="gk-intro-scene gk-intro-motion">
          <svg className="gk-intro-stars" aria-hidden="true" width="100%" height="100%">
              <defs>
                <pattern id="gk-intro-dust" patternUnits="userSpaceOnUse" width="367" height="421">
                  <g fill="none" strokeLinecap="round">
                    <path stroke="#7893fe" strokeWidth="1.15" opacity=".48" d="M0 409h.01M17 129h.01M86 254h.01M181 412h.01M0 226h.01M119 222h.01M15 350h.01M305 31h.01M209 171h.01M117 228h.01M46 167h.01M79 131h.01M310 390h.01M320 276h.01M17 68h.01M90 166h.01M333 217h.01M4 166h.01M194 37h.01M192 152h.01M34 31h.01M110 390h.01M194 358h.01M174 374h.01M166 54h.01M229 134h.01M220 239h.01M15 347h.01M288 242h.01M69 88h.01M347 311h.01M133 382h.01M107 76h.01M38 340h.01M84 382h.01M197 151h.01M251 182h.01M28 259h.01M320 275h.01M132 345h.01M320 271h.01M308 205h.01M6 154h.01M7 188h.01M356 39h.01M131 98h.01M221 85h.01M120 352h.01M308 252h.01M100 6h.01M175 336h.01M81 190h.01M54 125h.01M193 316h.01M119 176h.01M232 277h.01M144 88h.01M42 264h.01M171 116h.01M322 384h.01M301 232h.01M58 403h.01M155 261h.01M260 301h.01"/>
                    <path stroke="#c6dfff" strokeWidth="1.55" opacity=".67" d="M215 349h.01M3 235h.01M355 46h.01M164 231h.01M178 344h.01M44 343h.01M101 268h.01M174 358h.01M42 279h.01M189 395h.01M133 375h.01M217 394h.01M249 247h.01M337 147h.01M262 217h.01M347 236h.01M49 105h.01M232 325h.01M184 332h.01M221 221h.01M79 314h.01"/>
                    <path stroke="#fff3c0" strokeWidth="1.9" opacity=".85" d="M349 395h.01M324 251h.01M281 152h.01M151 67h.01M186 55h.01M192 409h.01"/>
                  </g>
                  <path fill="#bcdfff" d="M42 148q.5 4.5 4 5-3.5.5-4 5-.5-4.5-4-5 3.5-.5 4-5M293 355q.4 3.5 3.5 4-3.1.5-3.5 4-.4-3.5-3.5-4 3.1-.5 3.5-4"/>
                  <path fill="#ffe29a" d="M224 57q.4 3.5 3.5 4-3.1.5-3.5 4-.4-3.5-3.5-4 3.1-.5 3.5-4"/>
                </pattern>
                <linearGradient id="gk-intro-comet">
                  <stop stopColor="#c9e8ff"/><stop offset="1" stopColor="#6d5ef0" stopOpacity="0"/>
                </linearGradient>
              </defs>
              <rect width="100%" height="100%" fill="url(#gk-intro-dust)"/>
              <svg x="74%" y="5%" width="92" height="65" viewBox="0 0 92 65" opacity=".78">
                <path fill="url(#gk-intro-comet)" d="M5 57Q6 54 90 1L9 56Z"/>
                <circle cx="6" cy="56" r="4" fill="#4da3ff" opacity=".2"/>
                <circle cx="6" cy="56" r="1.35" fill="#ebfaff"/>
              </svg>
              <svg x="10%" y="13%" width="47" height="33" viewBox="0 0 92 65" opacity=".58">
                <path fill="url(#gk-intro-comet)" d="M5 57Q6 54 90 1L9 56Z"/>
                <circle cx="6" cy="56" r="1.7" fill="#ebfaff"/>
              </svg>
            </svg>
            <svg className="gk-intro-lake" aria-hidden="true" viewBox="0 0 600 230" preserveAspectRatio="none">
              <defs>
                <radialGradient id="gk-intro-dusk" cx=".5" cy="1" r=".5" gradientTransform="translate(0 .22) scale(1 .78)">
                  <stop stopColor="#ffbe86" stopOpacity=".78"/>
                  <stop offset=".28" stopColor="#e186e8" stopOpacity=".48"/>
                  <stop offset=".58" stopColor="#6d5ef0" stopOpacity=".43"/>
                  <stop offset="1" stopColor="#6d5ef0" stopOpacity="0"/>
                </radialGradient>
                <linearGradient id="gk-intro-shore" x2="0" y2="1">
                  <stop stopColor="#322b7b"/><stop offset="1" stopColor="#121740"/>
                </linearGradient>
                <linearGradient id="gk-intro-depth" x2="0" y2="1">
                  <stop stopColor="#414093"/><stop offset=".13" stopColor="#20245f"/>
                  <stop offset=".5" stopColor="#0b1033"/><stop offset="1" stopColor="#05071c"/>
                </linearGradient>
                <radialGradient id="gk-intro-mirror" cx=".5" cy="0" r=".5">
                  <stop stopColor="#ffc796" stopOpacity=".9"/>
                  <stop offset=".28" stopColor="#be81fb" stopOpacity=".65"/>
                  <stop offset=".74" stopColor="#4f69ff" stopOpacity=".25"/>
                  <stop offset="1" stopColor="#4f69ff" stopOpacity="0"/>
                </radialGradient>
                <linearGradient id="gk-intro-glint" x2="0" y2="1">
                  <stop stopColor="#fff3bc"/><stop offset=".32" stopColor="#ffc5cb" stopOpacity=".75"/>
                  <stop offset="1" stopColor="#9ccaff" stopOpacity="0"/>
                </linearGradient>
              </defs>
              <path fill="url(#gk-intro-dusk)" d="M0 0h600v75H0z"/>
              <path fill="#6662c6" opacity=".66" d="M0 36L136 47 174 37 219 53 233 51 255 57 276 65 291 66 319 70 360 56 376 53 413 41 490 30 600 19V76H0Z"/>
              <path fill="url(#gk-intro-shore)" d="M0 22L66 28 87 35 115 29 150 43 161 43 189 54 214 57 246 68 277 73H327L359 63 367 63 406 49 417 47 449 36 486 30 524 38 600 14V77H0Z"/>
              <path fill="#111337" d="M0 17L60 33 89 48 117 51 140 58 159 60 181 68 216 73H381L403 68 419 64 432 64 465 55 502 36 551 32 600 15V77H0Z"/>
              <path stroke="#ffd894" strokeWidth="1.2" strokeLinecap="round" opacity=".84" d="M247 71h1M404 70h0.1M114 71h0.1M487 70h1M241 71h0.1M369 71h0.1M236 71h1M427 69h0.1M111 71h0.1M415 70h1M158 71h0.1M387 70h0.1M176 71h1M440 71h0.1M208 71h0.1M370 70h1M166 69h0.1M385 70h0.1M133 71h1M479 70h0.1M143 71h0.1M467 70h1M240 70h0.1M396 70h0.1M164 70h1M435 70h0.1M237 71h0.1M474 69h1M179 70h0.1M487 69h0.1M114 69h1M358 71h0.1M169 69h0.1M396 71h1M178 71h0.1M428 70h0.1M214 70h1M359 70h0.1"/>
              <path fill="url(#gk-intro-depth)" d="M0 74h600v156H0z"/>
              <path fill="url(#gk-intro-mirror)" d="M32 74h536v156H32z"/>
              <g fill="none" strokeLinecap="round">
                <path stroke="#8caaff" opacity=".4" d="M115 80h49m9 0h21m-12 7h46m-83 7h41m11 0h5m-83 8h51m23 16h30m-85 7h24m40-22h34m12 13h13m-34-33h34m-51-6h56m83 1h73m-17 4h47m-120 7h35m13 0h13m-17 12h54m-37 4h27m15-11h27m-47 29h17m-48-8h26m-88 25h51"/>
                <path stroke="#ffc48f" opacity=".4" d="M191 76h8m30 0h36m70 0h20m14 0h42m-177 5h7m131 1h13"/>
              </g>
              <path fill="url(#gk-intro-glint)" d="M272 77q24 -1.3 48 0q-28 2.6 -48 0M281 77q15 -1.3 31 0q-18 1.4 -31 0M284 78q2 -1.3 5 0q-3 1.4 -5 0M298 79q8 -1.3 16 0q-9 1.4 -16 0M290 80q25 -1.3 50 0q-30 2.6 -50 0M270 82q21 -1.3 42 0q-25 1.4 -42 0M296 83q3 -1.3 7 0q-4 1.4 -7 0M291 85q11 -1.3 23 0q-13 1.4 -23 0M304 87q8 -1.3 17 0q-10 2.6 -17 0M268 88q13 -1.3 27 0q-16 1.4 -27 0M297 90q9 -1.3 18 0q-10 1.4 -18 0M284 92q4 -1.3 9 0q-5 1.4 -9 0M270 94q12 -1.3 25 0q-15 2.6 -25 0M322 96q12 -1.3 24 0q-14 1.4 -24 0M283 98q13 -1.3 27 0q-16 1.4 -27 0M306 101q8 -1.3 17 0q-10 1.4 -17 0M334 103q3 -1.3 7 0q-4 2.6 -7 0M285 105q10 -1.3 21 0q-12 1.4 -21 0M246 108q8 -1.3 16 0q-9 1.4 -16 0M311 110q20 -1.3 41 0q-24 1.4 -41 0M283 113q12 -1.3 25 0q-15 2.6 -25 0M326 116q17 -1.3 34 0q-20 1.4 -34 0M253 118q9 -1.3 18 0q-10 1.4 -18 0M297 121q12 -1.3 25 0q-15 1.4 -25 0M245 124q17 -1.3 35 0q-21 2.6 -35 0M269 127q16 -1.3 33 0q-19 1.4 -33 0M276 130q16 -1.3 33 0q-19 1.4 -33 0M308 132q9 -1.3 18 0q-10 1.4 -18 0M258 136q14 -1.3 28 0q-16 2.6 -28 0M261 139q13 -1.3 27 0q-16 1.4 -27 0M320 142q14 -1.3 28 0q-16 1.4 -28 0M253 145q7 -1.3 15 0q-9 1.4 -15 0"/>
              <path fill="#050923" opacity=".76" d="M0 45Q41 55 65 68L94 73 102 76 164 86 74 90 119 95 0 130ZM600 44L522 70 468 81 443 85 500 88 473 94 600 114Z"/>
            </svg>
            <div className="gk-intro-stage">
              <div className="gk-intro-hero gk-intro-motion" aria-hidden="true">
                <div className="gk-intro-halo gk-intro-motion"></div>
                <svg className="gk-intro-score gk-intro-motion" viewBox="0 0 540 334" fill="none">
                  <defs>
                    <linearGradient id="gk-intro-song">
                      <stop stopColor="#6d5ef0" stopOpacity="0"/>
                      <stop offset=".26" stopColor="#897aff"/>
                      <stop offset=".39" stopColor="#85ecff"/>
                      <stop offset=".66" stopColor="#90eaff"/>
                      <stop offset=".84" stopColor="#4da3ff"/>
                      <stop offset="1" stopColor="#6d5ef0" stopOpacity="0"/>
                    </linearGradient>
                  </defs>
                  <g stroke="url(#gk-intro-song)">
                    <path opacity=".24" d="M0 144C164 354 370 14 540 166"/>
                    <path opacity=".57" d="M0 160C150 349 368 35 540 176"/>
                    <path opacity=".38" d="M0 176C138 344 366 56 540 186"/>
                    <path opacity=".29" d="M0 192C126 339 364 77 540 196"/>
                    <path opacity=".16" d="M0 208C114 334 362 98 540 206"/>
                  </g>
                  <path fill="url(#gk-intro-song)" opacity=".16" d="M0 133C161 404 377 19 540 180C372 68 159 347 0 133Z"/>
                  <path fill="url(#gk-intro-song)" opacity=".54" d="M0 186C164 327 322 86 540 143C334 96 165 333 0 186Z"/>
                  <g strokeLinecap="round" strokeWidth="2.3">
                    <path stroke="#ffd166" d="M182 82l-8-9m148-13 4-10M135 178l-12-3"/>
                    <path stroke="#91eaff" d="M202 58l-5-10m167 35 7-8M388 238l10 5"/>
                    <path stroke="#9180ff" d="M358 248l6 8M166 125l-11-5M268 41V26"/>
                  </g>
                </svg>
                <div className="gk-intro-icon"><img src="/icon.svg" alt="" width={240} height={240} decoding="async" /></div>
                <svg className="gk-intro-notes" viewBox="0 0 540 334">
                  <defs>
                    <linearGradient id="gk-intro-accent" x2=".25" y2="1">
                      <stop stopColor="#fff8ad"/><stop offset=".54" stopColor="#ffd166"/><stop offset="1" stopColor="#ff9826"/>
                    </linearGradient>
                    <linearGradient id="gk-intro-aqua" x2="0" y2="1">
                      <stop stopColor="#ccffff"/><stop offset=".45" stopColor="#59e8ff"/><stop offset="1" stopColor="#4da3ff"/>
                    </linearGradient>
                    <linearGradient id="gk-intro-lilac" x2=".22" y2="1">
                      <stop stopColor="#efd4ff"/><stop offset=".5" stopColor="#b196ff"/><stop offset="1" stopColor="#765bff"/>
                    </linearGradient>
                    <path id="gk-intro-spark" d="M0-12Q1-1 9 0 1 1 0 12-1 1-9 0-1-1 0-12Z"/>
                    <path id="gk-intro-quaver" d="M-3-17C-1-13 12-12 10-1Q7-6 1-6V8C1 16-13 18-13 11Q-13 5-3 5Z"/>
                  </defs>
                  <g transform="translate(140 119) rotate(-17)" fill="url(#gk-intro-accent)">
                    <g className="gk-intro-chord gk-intro-motion">
                      <path d="M-8-15 14-19Q16-19 16-17V7C16 15 3 17 3 10Q3 5 12 5V-10L-5-7V11C-5 19-19 21-19 14Q-19 9-9 9V-13Q-9-15-8-15Z"/>
                    </g>
                  </g>
                  <g transform="translate(398 89) rotate(16) scale(.95)" fill="url(#gk-intro-aqua)">
                    <g className="gk-intro-chord gk-intro-motion"><use href="#gk-intro-quaver"/></g>
                  </g>
                  <g transform="translate(409 202) rotate(14) scale(.83)" fill="url(#gk-intro-lilac)">
                    <g className="gk-intro-chord gk-intro-motion">
                      <path d="M-8-15 14-19Q16-19 16-17V7C16 15 3 17 3 10Q3 5 12 5V-10L-5-7V11C-5 19-19 21-19 14Q-19 9-9 9V-13Q-9-15-8-15Z"/>
                    </g>
                  </g>
                  <g transform="translate(159 252) rotate(-14) scale(.65)" fill="url(#gk-intro-aqua)">
                    <g className="gk-intro-chord gk-intro-motion"><use href="#gk-intro-quaver"/></g>
                  </g>
                  <g fill="#fff3a4">
                    <g transform="translate(345 92)"><g className="gk-intro-flare gk-intro-motion"><use href="#gk-intro-spark"/></g></g>
                    <g transform="translate(126 228) scale(.67)"><g className="gk-intro-flare gk-intro-motion"><use href="#gk-intro-spark"/></g></g>
                    <use href="#gk-intro-spark" transform="translate(437 147) scale(.45)"/>
                    <use href="#gk-intro-spark" transform="translate(231 47) scale(.5)"/>
                    <circle cx="361" cy="211" r="2.3"/><circle cx="113" cy="91" r="2"/>
                    <circle cx="184" cy="214" r="1.45"/><circle cx="383" cy="115" r="1.6"/>
                  </g>
                  <g fill="#ddfaff">
                    <g transform="translate(189 145) scale(.8)"><g className="gk-intro-flare gk-intro-motion"><use href="#gk-intro-spark"/></g></g>
                    <g transform="translate(371 178) scale(.62)"><g className="gk-intro-flare gk-intro-motion"><use href="#gk-intro-spark"/></g></g>
                    <use href="#gk-intro-spark" transform="translate(293 63) scale(.47)"/>
                    <use href="#gk-intro-spark" transform="translate(102 157) scale(.38)"/>
                    <circle cx="215" cy="80" r="1.6"/><circle cx="170" cy="188" r="2.4"/>
                    <circle cx="421" cy="167" r="1.5"/><circle cx="324" cy="251" r="1.6"/>
                  </g>
                </svg>
              </div>
          <div className="gk-intro-copy">
            <p className="gk-intro-title gk-intro-motion">{t('app.name')}</p>
            <div className="gk-intro-trio">
              <span className="gk-intro-pick gk-intro-sing gk-intro-motion">
                <span className="gk-intro-badge">
                  <Icon name="mic" size={24} />
                </span>
                <span className="gk-intro-pick-label">{t('intro.sing')}</span>
              </span>
              <span className="gk-intro-pick gk-intro-dance gk-intro-motion">
                <span className="gk-intro-badge">
                  <Icon name="dance" size={24} />
                </span>
                <span className="gk-intro-pick-label">{t('intro.dance')}</span>
              </span>
              <span className="gk-intro-pick gk-intro-group gk-intro-motion">
                <span className="gk-intro-badge">
                  <Icon name="users" size={24} />
                </span>
                <span className="gk-intro-pick-label">{t('intro.together')}</span>
              </span>
            </div>
            <p className="gk-intro-tagline gk-intro-motion">{t('intro.tagline')}</p>
          </div>
        </div>
      </div>
      <p className="gk-intro-skip gk-intro-motion">{t('intro.skip')}</p>
    </div>
  );
}
