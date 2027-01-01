'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { solvePose, type Pose } from '@gk/dance-coach';
import { CHARACTER_MODEL_VERSION, CharacterStage, createCanvas2dRenderer, createThreeRenderer, supportsWebGl, type CharacterSpec, type Lightness, type StageEnvironment, type StageId, type StageNotice, type StageSpeed, type Tier } from '@gk/dance-characters';
import { cn } from '@gk/ui';
import { reportError } from '@/lib/report-error';

/** D-215: a character on the same stage as the coach. */
export interface StagePartner {
  spec: CharacterSpec;
  x: number;
  z: number;
}

/** How a chosen stage is doing: being built, on screen, or not possible on this device. */
export type StageState = 'pending' | 'on' | 'off';

/** The level this device came down to, for as long as the page is open: it is not tried out again for each song. */
let reached: Tier | 'none' | null = null;
/** D-247: how much the picture of everybody was made lighter, kept in the same way. */
let lightened: Lightness = 0;
/** The visitor chose a stage (again): start over. */
export function forgetStageLevel(): void {
  reached = null;
  lightened = 0;
}

/**
 * D-247: how fast a TV draws, for the operator's list of errors and the report (D-182). Nobody can
 * look into a TV from outside. Technical values only; a few lines for each visit.
 */
function tellSpeed({ typical, worst, own, then, drawn }: StageSpeed): void {
  const browser = /Tizen [\d.]+|Web0S|Android [\d.]+/.exec(navigator.userAgent)?.[0] ?? 'other';
  const engine = /Chrome\/\d+/.exec(navigator.userAgent)?.[0] ?? '';
  reportError(`TV dance ${then}: ${Math.round(typical)} ms a picture (slowest tenth ${Math.round(worst)}, own work ${own.toFixed(1)}) · ${drawn} · ${browser} ${engine} · ${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}`, {
    module: 'M13',
    code: 'DANCE_SPEED',
    level: 'warn',
  });
}

const NO_PARTNERS: readonly StagePartner[] = [];

export interface DanceStageProps {
  spec: CharacterSpec;
  /** Show the coach as in a mirror (work order §14.3). */
  mirror: boolean;
  prefer3d: boolean;
  /** The pose to draw now, and a number that changes when it does. */
  frame: () => { pose: Pose; stamp: number };
  /** Recreates the view (its outline color comes from the skin). */
  skinId: string;
  onNotice: (notice: StageNotice) => void;
  label: string;
  /** D-108: a character dancing beside the coach — decoration only, its name is not read out. */
  backup?: boolean;
  /** D-215: what stands round the dancer (null: the plain stage), and who dances there too. */
  scenery?: StageId | null;
  place?: { x: number; z: number };
  partners?: readonly StagePartner[];
  /** D-247: the partners are in this picture also without a stage round them, and the speed is noted (the TV). */
  together?: boolean;
  /** The 3D or the 2D view is on screen. */
  onView?: (view: '3d' | '2d') => void;
  /** Beats of the song now; null when they are not known. */
  songBeat?: () => number | null;
  onScenery?: (state: StageState) => void;
  className?: string;
  style?: CSSProperties;
}

/**
 * M13 — the canvas a character dances on. The 3D view is tried first; without it (or when it
 * fails or is too slow) the same character is painted in 2D (work order §20). The canvas itself
 * is decoration for assistive technology: the move is named in text next to it.
 */
export function DanceStage({ spec, mirror, prefer3d, frame, skinId, onNotice, label, backup = false, scenery = null, place, partners = NO_PARTNERS, together = false, onView, songBeat, onScenery, className, style }: DanceStageProps) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<CharacterStage | null>(null);
  const [shown, setShown] = useState<{ view: '3d' | '2d'; characterId: string } | null>(null);
  const [tier, setTier] = useState<Tier | 'none'>('none');
  const live = useRef({ spec, mirror, frame, onNotice, onView, place, partners, songBeat, onScenery });
  live.current = { spec, mirror, frame, onNotice, onView, place, partners, songBeat, onScenery };
  const dirty = useRef(true);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let disposed = false;
    let raf = 0;
    let observer: ResizeObserver | null = null;
    const wanted = scenery && prefer3d && reached !== 'none' ? scenery : null;
    let onStage = false;
    const tell = (state: StageState) => {
      onStage = state === 'on';
      live.current.onScenery?.(state);
    };
    setTier('none');
    if (scenery) tell(wanted ? 'pending' : 'off');
    const env: StageEnvironment = {
      createCanvas() {
        element.querySelector('canvas')?.remove();
        const canvas = document.createElement('canvas');
        canvas.className = 'gk-dance-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        element.appendChild(canvas);
        return canvas;
      },
      supports3d: supportsWebGl,
      create3d: (canvas, hooks) => createThreeRenderer(canvas, { ...hooks, modelUrl: (id) => `/dance/models/${id}.glb?v=${CHARACTER_MODEL_VERSION}`,
          lightness: together ? lightened : 0,
          onLightness: (next) => {
            if (together) lightened = next;
            if (!disposed) element.dataset.lightness = String(next);
          },
          scenery: wanted
            ? {
                stage: wanted,
                tier: reached && reached !== 'none' ? reached : undefined,
                calm: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
                beat: () => live.current.songBeat?.() ?? null,
                onTier: (next) => {
                  if (disposed) return;
                  reached = next;
                  setTier(next);
                  tell(next === 'none' ? 'off' : 'on');
                  stage.current?.restartFrames();
                  dirty.current = true;
                },
              }
            : undefined,
        }),
      create2d: createCanvas2dRenderer,
    };
    const fit = (created: CharacterStage) => {
      const box = element.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) created.resize(box.width, box.height, window.devicePixelRatio || 1);
      dirty.current = true;
    };
    void CharacterStage.create(env, {
      prefer3d,
      // The outline follows the text color of the skin: light on dark skins, dark on light ones.
      colors: { outlineColor: getComputedStyle(element).color },
      onNotice: (notice) => live.current.onNotice(notice),
      onSpeed: together ? tellSpeed : undefined,
      onChange: (state) => {
        if (disposed) return;
        setShown(state);
        live.current.onView?.(state.view);
        if (state.view === '2d' && wanted) {
          reached = 'none';
          setTier('none');
          tell('off');
        }
        dirty.current = true;
        // A new canvas (3D gave way to 2D) starts at the default size.
        if (stage.current) fit(stage.current);
      },
    }).then((created) => {
      if (disposed) {
        created.dispose();
        return;
      }
      stage.current = created;
      fit(created);
      created.setCharacter(live.current.spec);
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => fit(created));
        observer.observe(element);
      }
      let lastStamp = Number.NaN;
      let frameCount = 0;
      let lastTime = 0;
      let moved = false;
      const loop = (time: number) => {
        raf = requestAnimationFrame(loop);
        const passed = time - lastTime;
        const first = lastTime === 0;
        lastTime = time;
        if (document.hidden) return;
        // Only frames of a moving dance say something about the speed of the device. D-247: also the
        // ones a character beside the coach leaves out, which used to count as one of twice the length.
        if (moved && !first) created.reportFrame(passed);
        // A character beside the coach is drawn every other frame (it is small and behind).
        frameCount += 1;
        if (backup && frameCount % 2 === 0 && !dirty.current) return;
        const next = live.current.frame();
        const changed = next.stamp !== lastStamp;
        if (!dirty.current && !changed) {
          moved = false;
          return;
        }
        const { place: at, partners: others } = live.current;
        created.draw(
          solvePose(next.pose, live.current.spec.proportions),
          live.current.mirror,
          onStage || together ? at : undefined,
          onStage || together ? others.map((one) => ({ characterId: one.spec.id, proportions: one.spec.proportions, rig: solvePose(next.pose, one.spec.proportions), x: one.x, z: one.z })) : undefined,
        );
        // D-173: in a jump the whole body is above the floor.
        const offFloor = String(next.pose.rootY > 0.02);
        if (element.dataset.offFloor !== offFloor) element.dataset.offFloor = offFloor;
        moved = changed;
        lastStamp = next.stamp;
        dirty.current = false;
      };
      raf = requestAnimationFrame(loop);
    });
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      observer?.disconnect();
      stage.current?.dispose();
      stage.current = null;
      element.querySelector('canvas')?.remove();
    };
  }, [prefer3d, skinId, backup, scenery, together]);

  useEffect(() => {
    stage.current?.setCharacter(spec);
    dirty.current = true;
  }, [spec]);
  useEffect(() => {
    dirty.current = true;
  }, [mirror, place, partners]);

  return (
    <div
      ref={host}
      role={backup ? undefined : 'img'}
      aria-label={backup ? undefined : label}
      aria-hidden={backup ? true : undefined}
      className={cn(backup ? 'gk-dance-backup' : 'gk-dance-stage', className)}
      style={style}
      data-testid={backup ? 'dance-stage-backup' : 'dance-stage'}
      data-renderer={shown?.view ?? 'none'}
      data-character={shown?.characterId ?? ''}
      data-mirror={mirror}
      data-scenery={tier === 'none' ? 'none' : scenery}
      data-tier={tier}
      data-partners={tier !== 'none' || (together && shown?.view === '3d') ? partners.length : 0}
    />
  );
}
