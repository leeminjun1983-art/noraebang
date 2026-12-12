/** Paths written by the QA run itself (not part of the fingerprint). */
export const GENERATED_PATHS: string[];
/** Hash over every repository file that can change a test result (see fingerprint.mjs). */
export function sourceFingerprint(rootDir: string): { fingerprint: string; files: number };
/** Repository-relative paths of the fingerprinted files, sorted. */
export function fingerprintFiles(rootDir: string): string[];
