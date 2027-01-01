import { persistRaw } from './storage';

/** Page visits (`budget:nav-usage`), local to the app: what the top bar keeps in view (#364). */
const KEY = 'budget:nav-usage';

export interface NavUsage {
	month: string;
	counts: Record<string, number>;
}

/** One more visit; a new month halves what came before, so habits that changed fade out. */
export function bumpUsage(usage: NavUsage | null, path: string, month: string): NavUsage {
	const counts: Record<string, number> = {};
	for (const [page, n] of Object.entries(usage?.counts ?? {})) {
		const kept = usage?.month === month ? n : Math.floor(n / 2);
		if (kept > 0) counts[page] = kept;
	}
	counts[path] = (counts[path] ?? 0) + 1;
	return { month, counts };
}

function read(): NavUsage | null {
	try {
		const parsed = JSON.parse(localStorage.getItem(KEY) ?? 'null') as NavUsage | null;
		return parsed && typeof parsed.month === 'string' && typeof parsed.counts === 'object' ? parsed : null;
	} catch {
		return null;
	}
}

/** Frozen at load: the bar never reshuffles under the pointer during a session. */
export const usageAtLoad: Readonly<Record<string, number>> = read()?.counts ?? {};

export function recordVisit(path: string, month: string): void {
	persistRaw(KEY, JSON.stringify(bumpUsage(read(), path, month)));
}
