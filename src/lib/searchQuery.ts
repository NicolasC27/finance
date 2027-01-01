/**
 * Search in everyday words (« lidl > 30 septembre », « alimentation mois dernier », « débits
 * 2025 », « 20-50 € hier »): amounts, periods, a category and a direction are read out of the
 * query, the rest is the searched text. Shared by the Transactions search box and the palette.
 */

import type { CategoryId } from './types';

export interface SearchQuery {
	/** What is left to search in the labels. */
	text: string;
	min?: number;
	max?: number;
	from?: string;
	to?: string;
	categoryId?: CategoryId;
	type?: 'CRDT' | 'DBIT';
	/** One readable chip per criterion, in the order of the filters. */
	chips: string[];
}

/** Lower case without accents (« Échéancier » → « echeancier »). */
export function fold(s: string): string {
	return s
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[’‘]/g, "'")
		.toLowerCase();
}

const MONTHS: [RegExp, number][] = [
	[/^janv?(ier)?\.?$/, 1],
	[/^fevr?(ier)?\.?$/, 2],
	[/^mars$/, 3],
	[/^avr(il)?\.?$/, 4],
	[/^mai$/, 5],
	[/^juin$/, 6],
	[/^juil(let)?\.?$/, 7],
	[/^aout$/, 8],
	[/^sept?(embre)?\.?$/, 9],
	[/^oct(obre)?\.?$/, 10],
	[/^nov(embre)?\.?$/, 11],
	[/^dec(embre)?\.?$/, 12]
];

/** Category words (folded, singular): the label, its first word, a few everyday synonyms. */
const CATEGORY_WORDS: Readonly<Record<string, CategoryId>> = {
	alimentation: 'alimentation',
	courses: 'alimentation',
	course: 'alimentation',
	logement: 'logement',
	energie: 'energie',
	transport: 'transport',
	voiture: 'voiture',
	abonnement: 'abonnements',
	loisir: 'loisirs',
	sante: 'sante',
	revenu: 'revenus',
	vacance: 'vacances',
	impot: 'impots',
	epargne: 'epargne'
};

/** Words the reader understands (folded): what a typo is fixed towards. */
export const SEARCH_WORDS: readonly string[] = [
	...Object.keys(CATEGORY_WORDS),
	'courses',
	'janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre',
	'mois', 'dernier', 'derniere', 'precedent', 'precedente', 'passe', 'passee', 'annee', 'semaine', 'jours', 'hier', "aujourd'hui", 'cette',
	'comparaison', 'comparer', 'compare', 'comparatif', 'evolution', 'ecart', 'difference', 'versus', 'contre', 'rapport', 'entre', 'avec',
	'debits', 'depenses', 'sorties', 'entrees', 'recettes', 'plus', 'moins', 'superieur', 'inferieur', 'euro', 'euros', 'autre',
	'cours', "l'an", "l'annee", "d'annee", 'jour', 'precedents', 'derniers', 'dernieres', 'classer', 'mettre', 'ranger', 'deplacer', 'dans', 'combien', 'depuis'
];

const AMOUNT = String.raw`\d+(?:[.,]\d+)?`;

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const num = (s: string) => Number(s.replace(',', '.'));

function shiftDays(day: string, n: number): string {
	const d = new Date(`${day}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

const MONTH_NAMES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** Euros for a chip (« 30 € », « 12,5 € »). */
function euros(n: number): string {
	return `${String(n).replace('.', ',')} €`;
}

/** A category word with one letter wrong (« alimantation »), for words long enough not to be a merchant's. */
function misspelledCategory(word: string): CategoryId | undefined {
	if (word.length < 7) return undefined;
	const hit = Object.keys(CATEGORY_WORDS).find((k) => k.length >= 7 && distance(word.replace(/s$/, ''), k) <= 1);
	return hit ? CATEGORY_WORDS[hit] : undefined;
}

/**
 * Reads a query; null when it holds nothing but text (a plain search). `today` is « AAAA-MM-JJ »;
 * a month without a year is its latest occurrence (« novembre » in October is last November).
 */
export function parseSearch(
	raw: string,
	today: string,
	categoryLabel: (id: CategoryId) => string = (id) => id,
	learnedWords: Readonly<Record<string, CategoryId>> = {}
): SearchQuery | null {
	let q = ` ${fold(raw).replace(/\s+/g, ' ').trim()} `;
	const [ty, tm] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
	const out: Omit<SearchQuery, 'chips' | 'text'> = {};
	let period = '';
	const take = (re: RegExp, fn: (m: RegExpExecArray) => void) => {
		const m = re.exec(q);
		if (!m) return;
		fn(m);
		q = q.replace(m[0], ' ');
	};
	const setPeriod = (from: string, to: string, label: string) => {
		if (period) return;
		out.from = from;
		out.to = to;
		period = label;
	};

	take(/ (ce|du) mois( ci)? /, () => setPeriod(iso(ty, tm, 1), iso(ty, tm, lastDay(ty, tm)), 'ce mois'));
	take(/ (le )?mois (dernier|precedent) /, () => {
		const [y, m] = tm === 1 ? [ty - 1, 12] : [ty, tm - 1];
		setPeriod(iso(y, m, 1), iso(y, m, lastDay(y, m)), 'mois dernier');
	});
	take(/ (l'?an|l'?annee|annee) (dernier|derniere|passee?) /, () => setPeriod(iso(ty - 1, 1, 1), iso(ty - 1, 12, 31), String(ty - 1)));
	take(/ (cette|de l'?|l'?) ?annee( en cours)? /, () => setPeriod(iso(ty, 1, 1), iso(ty, 12, 31), 'cette année'));
	take(/ aujourd'?hui /, () => setPeriod(today, today, 'aujourd’hui'));
	take(/ hier /, () => {
		const d = shiftDays(today, -1);
		setPeriod(d, d, 'hier');
	});
	take(/ (cette semaine|7 ?j(ours)?) /, () => setPeriod(shiftDays(today, -6), today, '7 jours'));
	take(/ 30 ?j(ours)? /, () => setPeriod(shiftDays(today, -29), today, '30 jours'));

	take(new RegExp(` (${AMOUNT}) ?(?:-|\\.\\.|a) ?(${AMOUNT}) ?(?:€|e|eur|euros?)? `), (m) => {
		const [a, b] = [num(m[1]!), num(m[2]!)].sort((x, y) => x - y);
		out.min = a;
		out.max = b;
	});
	take(new RegExp(` (?:>=?|plus de|sup(?:erieur)? a|au moins) ?(${AMOUNT}) ?(?:€|e|eur|euros?)? `), (m) => (out.min = num(m[1]!)));
	take(new RegExp(` (?:<=?|moins de|inf(?:erieur)? a|au plus) ?(${AMOUNT}) ?(?:€|e|eur|euros?)? `), (m) => (out.max = num(m[1]!)));
	take(new RegExp(` =? ?(${AMOUNT}) ?(?:€|e|eur|euros?) `), (m) => {
		out.min = num(m[1]!);
		out.max = num(m[1]!);
	});

	const words = q.trim().split(' ').filter(Boolean);
	const originals = raw.trim().split(/\s+/).filter(Boolean);
	const text: string[] = [];
	let month: number | undefined;
	let year: number | undefined;
	for (const w of words) {
		if (/^(19|20)\d{2}$/.test(w) && year === undefined) {
			year = Number(w);
			continue;
		}
		const mo = MONTHS.find(([re]) => re.test(w));
		if (mo && month === undefined) {
			month = mo[1];
			continue;
		}
		if (/^(entrees?|recettes?)$/.test(w) && !out.type) {
			out.type = 'CRDT';
			continue;
		}
		if (/^(debits?|sorties?|depenses?)$/.test(w) && !out.type) {
			out.type = 'DBIT';
			continue;
		}
		const bare = w.replace(/^#/, '');
		const cat = CATEGORY_WORDS[bare] ?? CATEGORY_WORDS[bare.replace(/s$/, '')] ?? learnedWords[bare] ?? (w === '#autre' ? 'autre' : undefined) ?? misspelledCategory(bare);
		if (cat && !out.categoryId) {
			out.categoryId = cat;
			continue;
		}
		const at = originals.findIndex((o) => fold(o) === w);
		text.push(at >= 0 ? originals.splice(at, 1)[0]! : w);
	}
	if (month !== undefined) {
		const y = year ?? (month > tm ? ty - 1 : ty);
		setPeriod(iso(y, month, 1), iso(y, month, lastDay(y, month)), `${MONTH_NAMES[month - 1]} ${y}`);
	} else if (year !== undefined) setPeriod(iso(year, 1, 1), iso(year, 12, 31), String(year));

	const structured = out.min !== undefined || out.max !== undefined || period || out.categoryId || out.type;
	if (!structured) return null;
	const chips: string[] = [];
	const joined = text.join(' ');
	if (joined) chips.push(`« ${joined} »`);
	if (out.categoryId) chips.push(categoryLabel(out.categoryId));
	if (out.type) chips.push(out.type === 'CRDT' ? 'entrées' : 'sorties');
	if (out.min !== undefined && out.min === out.max) chips.push(euros(out.min));
	else if (out.min !== undefined && out.max !== undefined) chips.push(`${euros(out.min)} à ${euros(out.max)}`);
	else if (out.min !== undefined) chips.push(`≥ ${euros(out.min)}`);
	else if (out.max !== undefined) chips.push(`≤ ${euros(out.max)}`);
	if (period) chips.push(period);
	return { ...out, text: joined, chips };
}

/** Edit distance (insertions, deletions, substitutions, swaps of two neighbours). */
function distance(a: string, b: string): number {
	const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
	for (let j = 1; j <= b.length; j++) d[0]![j] = j;
	for (let i = 1; i <= a.length; i++) {
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
		}
	}
	return d[a.length]![b.length]!;
}

/**
 * Name closest to a mistyped search (« lidle » → « Lidl », « boulangeire » → « Boulangerie du
 * Parc »): a whole name or one of its words within one typo per four letters; the most frequent
 * name wins a tie. null when nothing is close or the query already matches.
 */
export function closestName(query: string, names: ReadonlyMap<string, number>): string | null {
	const q = fold(query.trim());
	if (q.length < 3) return null;
	const limit = Math.max(1, Math.floor(q.length / 4));
	let best: { name: string; d: number; n: number } | null = null;
	for (const [name, n] of names) {
		const f = fold(name);
		if (f.includes(q)) return null;
		const d = Math.min(distance(q, f), ...f.split(/[^a-z0-9]+/).filter((w) => w.length >= 3).map((w) => distance(q, w)));
		if (d > limit) continue;
		if (!best || d < best.d || (d === best.d && n > best.n)) best = { name, d, n };
	}
	return best?.name ?? null;
}

/** A text cut around the places a search matches (case and accents ignored), for highlighting. */
export function highlightParts(text: string, query: string): { text: string; hit: boolean }[] {
	const q = fold(query.trim());
	const t = fold(text);
	if (!q || t.length !== text.length) return [{ text, hit: false }];
	const out: { text: string; hit: boolean }[] = [];
	let from = 0;
	for (let at = t.indexOf(q); at >= 0; at = t.indexOf(q, at + q.length)) {
		if (at > from) out.push({ text: text.slice(from, at), hit: false });
		out.push({ text: text.slice(at, at + q.length), hit: true });
		from = at + q.length;
	}
	if (from < text.length) out.push({ text: text.slice(from), hit: false });
	return out;
}

export interface Comparison {
	left: SearchQuery;
	right: SearchQuery;
	/** What the right side changes, in words (« mois dernier », « « auchan » »). */
	rightChips: string[];
}

const VERSUS = /\s(?:vs\.?|versus|contre|par rapport (?:à|a|au|aux)|compar[ée]e?s? (?:à|a|au|aux|avec))\s/i;
const COMPARE_WORD = /(?:^|\s)(?:compar\S*|[ée]volution|[ée]cart|diff[ée]rence)(?=\s|$)/gi;
const FILLER = /(?:^|\s)(?:de|des|du|d'|d’|mes|entre)(?=\s|$)/gi;
const AND = /\s(?:et|ou|avec)\s/i;

type Span = { kind: 'month' | 'year' | 'days'; from: string; to: string; days: number };

const dayCount = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000) + 1;

function spanOf(from: string, to: string): Span {
	const [y, m] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
	if (from.endsWith('-01-01') && to === iso(y, 12, 31)) return { kind: 'year', from, to, days: dayCount(from, to) };
	if (from.endsWith('-01') && to === iso(y, m, lastDay(y, m))) return { kind: 'month', from, to, days: dayCount(from, to) };
	return { kind: 'days', from, to, days: dayCount(from, to) };
}

/** A whole month or year in words, relative to today when it is this one or the one before. */
function periodLabel(span: Span, today: string): string {
	const [ty, tm] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
	const [y, m] = [Number(span.from.slice(0, 4)), Number(span.from.slice(5, 7))];
	if (span.kind === 'year') return y === ty ? 'cette année' : String(y);
	if (span.kind === 'month') {
		if (y === ty && m === tm) return 'ce mois';
		if (y * 12 + m === ty * 12 + tm - 1) return 'mois dernier';
		return `${MONTH_NAMES[m - 1]} ${y}`;
	}
	if (span.to === today) return span.days === 1 ? 'aujourd’hui' : `${span.days} jours`;
	if (span.days === 1 && span.to === shiftDays(today, -1)) return 'hier';
	return `${span.days} jours d’avant`;
}

/** The same kind of period just before (the month, the year, as many days). */
function previousSpan(span: Span): Span {
	const [y, m] = [Number(span.from.slice(0, 4)), Number(span.from.slice(5, 7))];
	if (span.kind === 'year') return spanOf(iso(y - 1, 1, 1), iso(y - 1, 12, 31));
	if (span.kind === 'month') {
		const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
		return spanOf(iso(py, pm, 1), iso(py, pm, lastDay(py, pm)));
	}
	return spanOf(shiftDays(span.from, -span.days), shiftDays(span.from, -1));
}

/** The same kind of period holding today (this month, this year, as many days up to today). */
function currentSpan(span: Span, today: string): Span {
	const [ty, tm] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
	if (span.kind === 'year') return spanOf(iso(ty, 1, 1), iso(ty, 12, 31));
	if (span.kind === 'month') return spanOf(iso(ty, tm, 1), iso(ty, tm, lastDay(ty, tm)));
	return spanOf(shiftDays(today, -(span.days - 1)), today);
}

/** The query with another period (its chip replaced, or added last). */
function withSpan(q: SearchQuery, span: Span, today: string): SearchQuery {
	const chips = q.from ? q.chips.slice(0, -1) : [...q.chips];
	return { ...q, from: span.from, to: span.to, chips: [...chips, periodLabel(span, today)] };
}

type Reader = (s: string) => SearchQuery;

function pair(left: SearchQuery, own: SearchQuery, today: string): Comparison | null {
	if (!left.from && own.from) left = withSpan(left, currentSpan(spanOf(own.from, own.to!), today), today);
	const right: SearchQuery = {
		text: own.text || left.text,
		categoryId: own.categoryId ?? left.categoryId,
		type: own.type ?? left.type,
		min: own.min ?? left.min,
		max: own.max ?? left.max,
		from: own.from ?? left.from,
		to: own.to ?? left.to,
		chips: own.chips
	};
	const same = (a: SearchQuery, b: SearchQuery) =>
		fold(a.text) === fold(b.text) && a.categoryId === b.categoryId && a.type === b.type && a.min === b.min && a.max === b.max && a.from === b.from && a.to === b.to;
	if (same(left, right)) return null;
	const rightChips = [...own.chips];
	if (left.from && left.to && left.from <= today && today < left.to && right.from && right.to && right.to < left.from) {
		const span = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${left.from}T12:00:00Z`)) / 86_400_000);
		const end = shiftDays(right.from, span);
		const wholeYear = left.to.slice(5) === '12-31' && left.from.slice(5) === '01-01';
		left.to = today;
		right.to = end < right.to ? end : right.to;
		const at = `au ${Number(today.slice(8, 10))}${wholeYear ? ` ${MONTH_NAMES[Number(today.slice(5, 7)) - 1]}` : ''}`;
		left.chips = [...left.chips.slice(0, -1), `${left.chips.at(-1)} ${at}`];
		if (rightChips.length) rightChips[rightChips.length - 1] += ` ${at}`;
	}
	return { left, right, rightChips };
}

/**
 * Two searches compared in one sentence: « resto 2026 vs 2025 », « courses ce mois vs mois
 * dernier », « lidl vs auchan ». The right side keeps every criterion of the left one it does not
 * set itself (its period, its text…); a left side without a period takes the one holding today
 * (« courses vs mois dernier » = this month against last month). A period still running is
 * compared at the same point of the earlier one (1st–15th against 1st–15th).
 *
 * Without « vs », a comparison word is enough: « comparaison courses mois dernier » (this month
 * against last month), « évolution resto 2025 » (2025 against 2024), « comparer lidl et auchan »,
 * « écart courses » (this month against last month). null otherwise, or when both sides are the
 * same.
 */
export function parseComparison(
	raw: string,
	today: string,
	categoryLabel: (id: CategoryId) => string = (id) => id,
	words: Readonly<Record<string, CategoryId>> = {}
): Comparison | null {
	const read: Reader = (s) => parseSearch(s, today, categoryLabel, words) ?? { text: s.trim(), chips: [`« ${s.trim()} »`] };
	const parts = raw.split(VERSUS);
	if (parts.length === 2 && parts[0]!.trim() && parts[1]!.trim()) return pair(read(parts[0]!), read(parts[1]!), today);
	if (parts.length !== 1 || !raw.match(COMPARE_WORD)) return null;
	const rest = raw.replace(COMPARE_WORD, ' ').replace(FILLER, ' ').replace(/\s+/g, ' ').trim();
	if (!rest) return null;
	const sides = rest.split(AND);
	if (sides.length === 2 && sides[0]!.trim() && sides[1]!.trim()) return pair(read(sides[0]!), read(sides[1]!), today);
	const q = read(rest);
	const named = q.from ? spanOf(q.from, q.to!) : currentSpan(spanOf('2000-01-01', '2000-01-31'), today);
	const relative = /\b(?:dernier|derniere|precedent|precedente|passee?|hier)\b/.test(fold(rest));
	const [a, b] = relative ? [currentSpan(named, today), named] : [named, previousSpan(named)];
	const left = withSpan(q, a, today);
	const own: SearchQuery = { text: '', from: b.from, to: b.to, chips: [periodLabel(b, today)] };
	return pair(left, own, today);
}

/** Category named by a word (« alimentation », « courses », « #autre », plural and accents ignored). */
function categoryWord(word: string): CategoryId | undefined {
	const w = fold(word.trim()).replace(/^#/, '');
	if (w === 'autre' || w === 'autres') return 'autre';
	return CATEGORY_WORDS[w] ?? CATEGORY_WORDS[w.replace(/s$/, '')] ?? CATEGORY_WORDS[w.split(/\s+/)[0] ?? ''];
}

/**
 * « lidl → alimentation » (also « -> », « => »), or with a verb « classer lidl en alimentation »
 * (« mettre », « ranger », « déplacer », then « en » / « dans »): every operation holding the text
 * goes to the category, a rule keeps it for the next imports. A bare « en » stays a search
 * (« resto en vacances »). null when the right side names no category.
 */
export function parseRecategorise(raw: string): { text: string; categoryId: CategoryId } | null {
	const t = raw.trim();
	const m = /^(.+?)\s*(?:→|->|=>)\s*(.+)$/.exec(t) ?? /^(?:classer|mettre|ranger|d[ée]placer)\s+(.+?)\s+(?:en|dans)\s+(.+)$/i.exec(t);
	if (!m || !m[1]!.trim()) return null;
	const categoryId = categoryWord(m[2]!);
	return categoryId ? { text: m[1]!.trim(), categoryId } : null;
}
