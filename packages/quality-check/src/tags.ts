/** Ids referenced in a test title: `[F-M04-02]`, `[S07]`, `[X-M02-01]`, `[D-M07-01]`. */
const TAG = /\[((?:F|X|D)-M\d\d-\d{2,3}|S\d\d)\]/g;
/** Module markers such as `[M04]` are only for readability and are not item ids. */
const ANY_BRACKET = /\[([A-Z][A-Z0-9-]{1,12})\]/g;

export function extractTags(title: string): string[] {
  return [...new Set([...title.matchAll(TAG)].map((match) => match[1]!))];
}

/** Bracketed upper-case tokens that look like ids but match no known pattern (probable typos). */
export function extractSuspiciousTags(title: string): string[] {
  const good = new Set(extractTags(title));
  return [...new Set([...title.matchAll(ANY_BRACKET)].map((match) => match[1]!))].filter((tag) => !good.has(tag) && !/^M\d\d$/.test(tag) && /\d/.test(tag));
}
