/** Hash over every source file that can change a test result (see fingerprint.mjs). */
export function sourceFingerprint(rootDir: string): { fingerprint: string; files: number };
