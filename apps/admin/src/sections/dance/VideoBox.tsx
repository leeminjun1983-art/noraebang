'use client';

import { useEffect, useRef } from 'react';
import { createPlayerController, type PlayerController } from '@gk/youtube-player';
import { useAdminLang } from '@/lib/tx';

/** D-122 — one official player (uncovered, at least 200×200) for a video being reviewed; it starts only on its own play button. */
export function VideoBox({ videoId, testId }: { videoId: string; testId: string }) {
  const { lang } = useAdminLang();
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<PlayerController | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const created = createPlayerController({ container: box.current, locale: lang, autoplay: false });
    player.current = created;
    return () => {
      player.current = null;
      created.destroy();
    };
  }, [lang]);
  useEffect(() => {
    player.current?.load(videoId);
  }, [videoId, lang]);
  return <div ref={box} className="aspect-video min-h-[200px] w-full overflow-hidden rounded-skin-sm bg-canvas" data-testid={testId} data-video-id={videoId} />;
}

export const youtubeUrl = (videoId: string): string => `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
