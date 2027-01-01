/**
 * Typo fixing for searches in everyday words (« évolution coyrse septembre » → « course »): a
 * Damerau-Levenshtein distance where neighbouring AZERTY keys, swapped letters and doubled letters
 * cost half, against the reader's own words and the words of the operation labels. A word found in
 * a label is never touched; a fix the user kept wins over any other candidate.
 */

import { fold } from './searchQuery';

const ROWS: [string, number][] = [
	['azertyuiop', 0],
	['qsdfghjklm', 0.25],
	['wxcvbn', 0.75]
];

const KEYS = new Map<string, [number, number]>(ROWS.flatMap(([row, offset], r) => [...row].map((c, i): [string, [number, number]] => [c, [r, i + offset]])));

/** Two keys next to each other on an AZERTY keyboard. */
function neighbours(a: string, b: string): boolean {
	const [p, q] = [KEYS.get(a), KEYS.get(b)];
	return !!p && !!q && Math.hypot(p[0] - q[0], p[1] - q[1]) <= 1.3;
}

/**
 * Typing distance: insertions, deletions and substitutions cost 1; a neighbouring key, two swapped
 * letters or a doubled letter cost 0.5. Stops early (returns `max + 1`) past `max`.
 */
export function typoDistance(a: string, b: string, max = 3): number {
	if (Math.abs(a.length - b.length) > max) return max + 1;
	const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
	for (let j = 1; j <= b.length; j++) d[0]![j] = j;
	for (let i = 1; i <= a.length; i++) {
		let best = Infinity;
		for (let j = 1; j <= b.length; j++) {
			const [x, y] = [a[i - 1]!, b[j - 1]!];
			const sub = x === y ? 0 : neighbours(x, y) ? 0.5 : 1;
			const del = i > 1 && x === a[i - 2] ? 0.5 : 1;
			const ins = j > 1 && y === b[j - 2] ? 0.5 : 1;
			let v = Math.min(d[i - 1]![j]! + del, d[i]![j - 1]! + ins, d[i - 1]![j - 1]! + sub);
			if (i > 1 && j > 1 && x === b[j - 2] && a[i - 2] === y) v = Math.min(v, d[i - 2]![j - 2]! + 0.5);
			d[i]![j] = v;
			best = Math.min(best, v);
		}
		if (best > max) return max + 1;
	}
	return d[a.length]![b.length]!;
}

/** How far a word may be from the one meant: nothing under 4 letters, then a little more with length. */
function allowance(word: string): number {
	if (word.length < 4) return 0;
	if (word.length < 6) return 1;
	if (word.length < 9) return 1.5;
	return 2;
}

export interface Fix {
	from: string;
	to: string;
}

export interface Lexicon {
	/** Every folded word met in the operation labels: kept as typed. */
	known: ReadonlySet<string>;
	/** Words a typo may be fixed towards, with a weight (reader's words first, then frequent label words). */
	candidates: ReadonlyMap<string, number>;
}

/** Builds the lexicon from the reader's words and the labels' words (with how often each is met). */
export function buildLexicon(readerWords: readonly string[], labelWords: ReadonlyMap<string, number>): Lexicon {
	const candidates = new Map<string, number>();
	for (const [w, n] of labelWords) if (w.length >= 4 && /^[a-z']+$/.test(w)) candidates.set(w, n);
	for (const w of readerWords) candidates.set(w, 1_000_000);
	return { known: new Set([...labelWords.keys(), ...readerWords]), candidates };
}

/** Folded words of a text, as the lexicon counts them. */
export function wordsOf(text: string): string[] {
	return fold(text)
		.split(/[^a-z0-9']+/)
		.filter((w) => w.length >= 2);
}

/**
 * Fixes the words of a query that nobody wrote: kept fixes (`learned`) first, then the closest
 * candidate within the word's allowance (a tie goes to the heavier word). Numbers, amounts and
 * words of the labels stay as typed.
 */
export function correctQuery(raw: string, lexicon: Lexicon, learned: Readonly<Record<string, string>> = {}): { text: string; fixes: Fix[] } {
	const fixes: Fix[] = [];
	const text = raw.replace(/[\p{L}']+/gu, (token) => {
		const w = fold(token);
		const kept = learned[w];
		if (kept && kept !== w) {
			fixes.push({ from: token, to: kept });
			return kept;
		}
		if (lexicon.known.has(w) || lexicon.known.has(w.replace(/s$/, ''))) return token;
		const max = allowance(w);
		if (max === 0) return token;
		let best: { word: string; d: number; weight: number } | null = null;
		for (const [c, weight] of lexicon.candidates) {
			if (Math.abs(c.length - w.length) > max) continue;
			const d = typoDistance(w, c, max);
			if (d > max) continue;
			if (!best || d < best.d || (d === best.d && weight > best.weight)) best = { word: c, d, weight };
		}
		if (!best) return token;
		fixes.push({ from: token, to: best.word });
		return best.word;
	});
	return { text, fixes };
}
