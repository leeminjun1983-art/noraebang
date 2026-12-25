import { decodeLearned, type LearnedDance } from '@gk/dance-coach';
import { API_BASE } from '@/lib/api';

/** The moves stored of a dance video (null: none). */
export const fetchLearned = async (danceVideoId: string): Promise<LearnedDance | null> => {
  const answer = (await fetch(`${API_BASE}/api/dance/learned?videoId=${encodeURIComponent(danceVideoId)}`, { cache: 'no-store' })).json() as Promise<unknown>;
  const dance = decodeLearned(await answer);
  // The answer falls back to a linked dance: only this video's own moves are looked at.
  return dance && dance.sourceVideoId === danceVideoId ? dance : null;
};
