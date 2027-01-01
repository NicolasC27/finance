/** The read of one connected account, as its card shows it. */
export interface ReadResult {
	state: 'run' | 'ok' | 'error';
	text: string;
}

export interface ReadsSummary {
	text: string;
	/** At least one account could not be read. */
	failed: boolean;
}

/** Several reads on one line, for a toast: « Swile : rien de nouveau · Wawashi : lecture impossible ». */
export function readsSummary(reads: readonly { name: string; result: ReadResult }[]): ReadsSummary {
	return { text: reads.map((r) => `${r.name} : ${r.result.text}`).join(' · '), failed: reads.some((r) => r.result.state === 'error') };
}

/** The oldest of the last reads (ms); null when there is none or one account was never read. */
export function oldestRead(times: readonly (number | null)[]): number | null {
	if (!times.length || times.some((t) => t === null)) return null;
	return Math.min(...(times as number[]));
}
