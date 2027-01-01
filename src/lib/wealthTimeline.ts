/**
 * Wealth page (#398), pure part: the days of the timeline split into layers, the steps of the curve
 * that one transaction explains, and the staircase of when the money can be reached.
 */

export interface TimelineDay {
	iso: string;
	total: number;
	bank: number;
	savings: number;
	crypto: number;
	tax: number;
}

export interface TimelineTx {
	iso: string;
	amount: number;
	label: string;
}

export interface TimelineJump {
	iso: string;
	delta: number;
	label: string;
}

export type PastRange = '6m' | '1a' | 'all';

export const LAYER_COLORS = { bank: '#5d94da', savings: '#297613', crypto: '#c77f3e', tax: '#c2410c' } as const;

const MIN_JUMP = 500;
const JUMP_SHARE_OF_MAX = 0.05;
const EXPLAINED_SHARE = 0.8;
const RECURRING_AT = 3;
const DAY_MS = 86_400_000;

export const dayNumber = (iso: string): number => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY_MS;

const round2 = (v: number): number => Math.round(v * 100) / 100;

export function shiftIsoMonths(iso: string, months: number): string {
	const y = Number(iso.slice(0, 4));
	const m = Number(iso.slice(5, 7)) - 1 + months;
	const d = Number(iso.slice(8, 10));
	const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
	const date = new Date(Date.UTC(y, m, Math.min(d, last)));
	return date.toISOString().slice(0, 10);
}

/** The days of the chosen range; at least two when the history has them. */
export function pastWindow(days: readonly TimelineDay[], range: PastRange): TimelineDay[] {
	if (range === 'all' || days.length < 2) return [...days];
	const from = shiftIsoMonths(days[days.length - 1]!.iso, range === '6m' ? -6 : -12);
	const kept = days.filter((d) => d.iso >= from);
	return kept.length >= 2 ? kept : days.slice(-2);
}

/**
 * The largest unusual steps of the curve, only those a single transaction of that day explains:
 * without one a label would be a guess, and a pay that comes back every month teaches nothing.
 */
export function notableJumps(days: readonly TimelineDay[], txs: readonly TimelineTx[], count = 3): TimelineJump[] {
	if (days.length < 2) return [];
	const threshold = Math.max(MIN_JUMP, JUMP_SHARE_OF_MAX * Math.max(...days.map((d) => Math.abs(d.total))));
	const found: TimelineJump[] = [];
	for (let k = 1; k < days.length; k++) {
		const delta = round2(days[k]!.total - days[k - 1]!.total);
		if (Math.abs(delta) < threshold) continue;
		const candidates = txs.filter((t) => t.iso === days[k]!.iso && Math.sign(t.amount) === Math.sign(delta) && Math.abs(t.amount) >= EXPLAINED_SHARE * Math.abs(delta));
		const biggest = candidates.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))[0];
		const recurring = biggest && txs.filter((t) => t.label === biggest.label && Math.sign(t.amount) === Math.sign(biggest.amount)).length >= RECURRING_AT;
		if (biggest && !recurring) found.push({ iso: days[k]!.iso, delta, label: biggest.label });
	}
	return found
		.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
		.slice(0, count)
		.sort((a, b) => a.iso.localeCompare(b.iso));
}

/** Index of the value closest to `x` in an ascending list. */
export function nearestIndex(xs: readonly number[], x: number): number {
	let best = 0;
	for (let k = 1; k < xs.length; k++) if (Math.abs(xs[k]! - x) < Math.abs(xs[best]! - x)) best = k;
	return best;
}

/** Round values for an axis, from `min` to `max` in about `count` steps. */
export function axisTicks(min: number, max: number, count = 3): number[] {
	const raw = (max - min || 1) / count;
	const power = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
	const ratio = raw / power;
	const step = (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10) * power;
	const ticks: number[] = [];
	for (let v = Math.ceil(min / step) * step; v <= max + 1e-6; v += step) ticks.push(Math.round(v));
	return ticks;
}

export type RungTone = 'now' | 'soon' | 'locked' | 'debt';

export interface LadderRung {
	id: string;
	label: string;
	hint: string;
	amount: number;
	tone: RungTone;
	from: number;
	to: number;
}

export interface LadderInput {
	netWorth: number;
	debts: number;
	taxProvision: number;
	crypto: number;
	employeeSavings: number;
	natixisCash: number;
	availability: readonly { label: string; key: number; amount: number }[];
}

const RETIREMENT_KEY = 9999;
const UNKNOWN_KEY = 9998;

/**
 * From what can be used today to what is locked longest, then what has to be taken off. Each rung
 * starts where the previous one stopped, and the last one stops exactly on the net worth: the part
 * available now is what remains once everything else is placed.
 */
export function liquidityLadder(input: LadderInput): LadderRung[] {
	const { netWorth, debts, taxProvision, crypto, employeeSavings, natixisCash } = input;
	const segments = [...input.availability].filter((s) => s.amount > 0).sort((a, b) => a.key - b.key);
	const listed = segments.reduce((sum, s) => sum + s.amount, 0);
	const unlisted = round2(Math.max(0, employeeSavings - listed) + natixisCash);
	const debt = Math.abs(debts);
	const now = round2(netWorth + debt + taxProvision - crypto - natixisCash - Math.max(employeeSavings, listed));
	const steps: Omit<LadderRung, 'from' | 'to'>[] = [{ id: 'now', label: 'Maintenant', hint: 'Comptes, livrets et liquide', amount: now, tone: 'now' }];
	if (crypto > 0) steps.push({ id: 'crypto', label: 'Quelques jours', hint: 'Crypto : le temps de vendre et de virer, au prix du moment', amount: round2(crypto), tone: 'soon' });
	for (const s of segments) {
		if (s.key === UNKNOWN_KEY) continue;
		steps.push({ id: `year-${s.key}`, label: s.label, hint: s.key === RETIREMENT_KEY ? 'Épargne salariale bloquée jusqu’à la retraite' : `Épargne salariale disponible en ${s.label}`, amount: round2(s.amount), tone: 'locked' });
	}
	const unknown = round2(unlisted + segments.filter((s) => s.key === UNKNOWN_KEY).reduce((sum, s) => sum + s.amount, 0));
	if (unknown > 0) steps.push({ id: 'unknown', label: 'Non précisé', hint: 'Épargne salariale sans date de disponibilité connue', amount: unknown, tone: 'locked' });
	if (debt > 0) steps.push({ id: 'debts', label: 'Crédits', hint: 'Ce qu’il reste à rembourser', amount: round2(-debt), tone: 'debt' });
	if (taxProvision > 0) steps.push({ id: 'tax', label: 'Impôt à venir', hint: 'Provision déjà déduite du patrimoine net', amount: round2(-taxProvision), tone: 'debt' });
	let cumulative = 0;
	return steps
		.filter((s) => s.amount !== 0)
		.map((s) => {
			const from = round2(cumulative);
			cumulative = round2(cumulative + s.amount);
			return { ...s, from, to: cumulative };
		});
}
