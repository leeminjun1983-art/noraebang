/**
 * D-148 — an address may say what to open on a screen: `#/dance-videos/check/<song>`. The first part
 * is the section; the rest is read once by that section when it opens.
 */
const parts = (hash: string): string[] =>
  hash
    .replace(/^#\/?/, '')
    .split('/')
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return '';
      }
    });

/** The address of a section, with what to open on it. */
export const hashTo = (...to: readonly string[]): string => `#/${to.map(encodeURIComponent).join('/')}`;

export const hashSection = (hash: string): string => parts(hash)[0] ?? '';
/** What to open on `section`; [] when the address names another one, or nothing. */
export function hashFocus(section?: string): string[] {
  if (typeof window === 'undefined') return [];
  const [id, ...rest] = parts(window.location.hash);
  return section === undefined || id === section ? rest : [];
}
