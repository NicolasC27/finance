import { formatEUR } from './format';

/**
 * Breakdown of a total for its tooltip (#318): the largest parts first, one per line, the rest summed
 * on a last line, so a figure always says what it is made of. Pure; the app-wide tooltip shows the
 * first line as its heading and the others as its detail.
 */
export function breakdownLines(parts: readonly { label: string; amount: number }[], max = 6, fmt: (n: number) => string = formatEUR): string[] {
	const kept = parts.filter((p) => Math.abs(p.amount) >= 0.005).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
	const shown = kept.length > max + 1 ? kept.slice(0, max) : kept;
	const rest = kept.slice(shown.length);
	const lines = shown.map((p) => `${p.label} · ${fmt(p.amount)}`);
	if (rest.length) lines.push(`${rest.length} autre${rest.length > 1 ? 's' : ''} · ${fmt(rest.reduce((a, p) => a + p.amount, 0))}`);
	return lines;
}

/** Heading + breakdown as one tooltip text. */
export const withBreakdown = (heading: string, parts: readonly { label: string; amount: number }[], max = 6, fmt?: (n: number) => string): string => [heading, ...breakdownLines(parts, max, fmt)].join('\n');
