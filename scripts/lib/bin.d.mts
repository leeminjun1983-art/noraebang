export function packageBin(fromDir: string, pkg: string, bin?: string): string;
export function describeFailure(result: { error?: Error & { code?: string }; signal?: string | null; status?: number | null }): string;
