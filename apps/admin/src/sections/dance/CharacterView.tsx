'use client';

import { useEffect, useRef } from 'react';
import { CHARACTERS, CharacterStage, createCanvas2dRenderer, type StageEnvironment } from '@gk/dance-characters';
import { solvePose, type Pose } from '@gk/dance-coach';

const DRAW_MS = 50;

/** The coach's character (2D: light enough beside a player) dancing the pose of the moment. */
export function CharacterView({ pose, label, className }: { pose: () => Pose | null; label: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const now = useRef(pose);
  now.current = pose;
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let disposed = false;
    let stage: CharacterStage | null = null;
    let sizes: ResizeObserver | null = null;
    let raf = 0;
    const env: StageEnvironment = {
      createCanvas() {
        element.querySelector('canvas')?.remove();
        const canvas = document.createElement('canvas');
        canvas.className = 'h-full w-full';
        canvas.setAttribute('aria-hidden', 'true');
        element.appendChild(canvas);
        return canvas;
      },
      supports3d: () => false,
      create3d: () => Promise.reject(new Error('2D only')),
      create2d: createCanvas2dRenderer,
    };
    const spec = CHARACTERS[0]!;
    void CharacterStage.create(env, { prefer3d: false, colors: { outlineColor: getComputedStyle(element).color } }).then((created) => {
      if (disposed) return created.dispose();
      stage = created;
      // The window may change its size: the canvas goes with its box instead of being stretched.
      sizes = new ResizeObserver(() => {
        const { width, height } = element.getBoundingClientRect();
        created.resize(Math.max(1, width), Math.max(1, height), window.devicePixelRatio || 1);
      });
      sizes.observe(element);
      created.setCharacter(spec);
      let last = 0;
      const loop = (at: number) => {
        raf = requestAnimationFrame(loop);
        if (document.hidden || at - last < DRAW_MS) return;
        last = at;
        const current = now.current();
        if (current) created.draw(solvePose(current, spec.proportions), false);
      };
      raf = requestAnimationFrame(loop);
    });
    return () => {
      disposed = true;
      sizes?.disconnect();
      cancelAnimationFrame(raf);
      stage?.dispose();
      element.querySelector('canvas')?.remove();
    };
  }, []);
  return <div ref={box} role="img" aria-label={label} className={className} data-testid="motion-character" />;
}
