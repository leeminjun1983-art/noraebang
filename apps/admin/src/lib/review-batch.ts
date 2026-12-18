/** One answer of the review queue (only what choosing a batch needs). */
export interface QueuePage<T extends { videoId: string }> {
  total: number;
  videos: T[];
}

/**
 * The next batch of a country's review queue, leaving out the videos this run already passed over
 * ("no verdict"). They are left out by id, not by counting from the top: new uploads join the list
 * at its top, so "skip the first n" would play a passed-over video again and pass over a new one.
 */
export async function nextBatch<T extends { videoId: string }, P extends QueuePage<T>>(fetchPage: (offset: number, limit: number) => Promise<P>, leaveOut: ReadonlySet<string>, batch: number, pageSize: number): Promise<P> {
  if (leaveOut.size === 0) return fetchPage(0, batch);
  const kept: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = await fetchPage(offset, pageSize);
    kept.push(...page.videos.filter((video) => !leaveOut.has(video.videoId)));
    if (kept.length >= batch || page.videos.length < pageSize || offset + pageSize >= page.total) return { ...page, videos: kept.slice(0, batch) };
  }
}
