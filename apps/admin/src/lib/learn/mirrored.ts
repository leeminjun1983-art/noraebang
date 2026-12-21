import { adminApi } from '../api';

/** D-129: whether the dance video is mirrored ("거울모드"): what is learned from it is turned back. */
export async function isMirroredVideo(danceVideoId: string): Promise<boolean> {
  try {
    return (await adminApi<{ mirrored: boolean }>(`/dance/mirrored?videoId=${encodeURIComponent(danceVideoId)}`)).mirrored === true;
  } catch {
    return false;
  }
}
