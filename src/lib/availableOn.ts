import { shiftMonth } from './rangeCalendar';

/** Money with the day it can be taken out: an ISO date, 'retraite', or anything else when the date is unknown. */
export interface DatedPart {
	amount: number;
	availableAt: string;
}

/** A notch of the scale where money unlocks. */
export interface UnlockMark {
	index: number;
	/** Month key ('2029-06') or 'retraite'. */
	notch: string;
	amount: number;
}

/**
 * The scale of a « reachable on… » cursor: one notch for today, one per month up to the last
 * dated unlock and a little beyond (to the next January, three months at least, so the last step
 * has a landing), then a last notch 'retraite' when some money waits for it.
 */
export interface UnlockScale {
	/** Notch 0 is today's month; the others are month keys, the last one possibly 'retraite'. */
	notches: string[];
	/** Amount reachable at each notch, cumulated (reach[0] = already reachable today). */
	reach: number[];
	marks: UnlockMark[];
	/** Money without a readable date: counted at no notch. */
	unknown: number;
}

export const RETIREMENT = 'retraite';

const MIN_LANDING = 3;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const r2 = (n: number) => Math.round(n * 100) / 100;

function monthsApart(from: string, to: string): number {
	const [fy, fm] = from.split('-').map(Number) as [number, number];
	const [ty, tm] = to.split('-').map(Number) as [number, number];
	return (ty - fy) * 12 + (tm - fm);
}

/**
 * Builds the scale from dated parts. A part whose day is today or earlier counts from notch 0;
 * a later day counts from its month, never before notch 1 (a day later this month is not today).
 */
export function unlockScale(parts: readonly DatedPart[], today: string): UnlockScale {
	const month = today.slice(0, 7);
	const byIndex = new Map<number, number>();
	let now = 0;
	let retirement = 0;
	let unknown = 0;
	for (const part of parts) {
		if (!(part.amount > 0)) continue;
		if (part.availableAt === RETIREMENT) retirement += part.amount;
		else if (!ISO_DAY.test(part.availableAt)) unknown += part.amount;
		else if (part.availableAt <= today) now += part.amount;
		else {
			const index = Math.max(1, monthsApart(month, part.availableAt.slice(0, 7)));
			byIndex.set(index, (byIndex.get(index) ?? 0) + part.amount);
		}
	}
	const lastUnlock = Math.max(0, ...byIndex.keys());
	const last = lastUnlock === 0 ? 0 : lastUnlock + Math.max(MIN_LANDING, 13 - Number(shiftMonth(month, lastUnlock).slice(5)));
	const notches = Array.from({ length: last + 1 }, (_, i) => shiftMonth(month, i));
	const reach: number[] = [];
	const marks: UnlockMark[] = [];
	let sum = now;
	for (let i = 0; i <= last; i++) {
		const added = byIndex.get(i) ?? 0;
		sum += added;
		reach.push(r2(sum));
		if (added > 0) marks.push({ index: i, notch: notches[i]!, amount: r2(added) });
	}
	if (retirement > 0) {
		notches.push(RETIREMENT);
		reach.push(r2(sum + retirement));
		marks.push({ index: notches.length - 1, notch: RETIREMENT, amount: r2(retirement) });
	}
	return { notches, reach, marks, unknown: r2(unknown) };
}

/** The notches worth a stop when stepping through the scale: today, then every notch where money unlocks. */
export function unlockStops(marks: readonly UnlockMark[]): number[] {
	return [...new Set([0, ...marks.map((m) => m.index)])].sort((a, b) => a - b);
}

/** The stop after (`by` 1) or before (`by` −1) a notch, null past either end. */
export function neighbourStop(stops: readonly number[], at: number, by: 1 | -1): number | null {
	const found = by > 0 ? stops.find((s) => s > at) : stops.findLast((s) => s < at);
	return found ?? null;
}

/** A point of a rising staircase with the room its label needs, in pixels (y grows downwards). */
export interface LabelledPoint {
	x: number;
	y: number;
	/** Level of the tread that reaches the point from the left: a label on that side stays above it. */
	floor: number;
	/** Width of the label text. */
	width: number;
	/** The heaviest points are given their label first. */
	weight: number;
}

/** Where the label of a point goes (top-left corner); `shown` false when it fits nowhere and waits for the pointer. */
export interface LabelSpot {
	left: number;
	top: number;
	shown: boolean;
	/** For a label that waits: the shown labels it would cover, to put away while it is up. */
	hides: number[];
}

const LABEL_HEIGHT = 10;
const LABEL_GAP = 8;
const DOT_RADIUS = 5;
const CLEARANCE = 3;

interface Rect {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

const touches = (a: Rect, b: Rect) => a.left < b.right + CLEARANCE && b.left < a.right + CLEARANCE && a.top < b.bottom + CLEARANCE && b.top < a.bottom + CLEARANCE;

/**
 * Lays one label beside each point of a staircase so that no label touches another label, another
 * point or a riser, and none leaves the plot. A label goes to the left of its point, above the
 * tread that leads to it, or else to the right, above its own tread. The heaviest points choose
 * first; a label with no free side is placed anyway (inside the plot) but marked not shown.
 */
export function placeLabels(points: readonly LabelledPoint[], plotWidth: number): LabelSpot[] {
	const taken: Rect[] = points.flatMap((p) => [
		{ left: p.x - DOT_RADIUS, right: p.x + DOT_RADIUS, top: p.y - DOT_RADIUS, bottom: p.y + DOT_RADIUS },
		{ left: p.x, right: p.x, top: p.y, bottom: Math.max(p.y, p.floor) }
	]);
	const spots: LabelSpot[] = points.map(() => ({ left: 0, top: 0, shown: false, hides: [] }));
	const boxOf = (k: number): Rect => ({ left: spots[k]!.left, right: spots[k]!.left + points[k]!.width, top: spots[k]!.top, bottom: spots[k]!.top + LABEL_HEIGHT });
	const order = points.map((_, k) => k).sort((a, b) => points[b]!.weight - points[a]!.weight || a - b);
	for (const k of order) {
		const p = points[k]!;
		const own = (r: Rect) => r === taken[k * 2] || r === taken[k * 2 + 1];
		const sides = [
			{ left: p.x - LABEL_GAP - p.width, top: Math.min(p.y - 8, p.floor - LABEL_HEIGHT - CLEARANCE) },
			{ left: p.x + LABEL_GAP, top: p.y - LABEL_HEIGHT - 5 }
		];
		const inside = sides.filter((s) => s.left >= 0 && s.left + p.width <= plotWidth);
		const free = inside.find((s) => {
			const box = { left: s.left, right: s.left + p.width, top: s.top, bottom: s.top + LABEL_HEIGHT };
			return !taken.some((r) => !own(r) && touches(box, r));
		});
		const spot = free ?? inside[0] ?? { left: Math.max(0, Math.min(plotWidth - p.width, sides[0]!.left)), top: sides[0]!.top };
		spots[k] = { left: spot.left, top: spot.top, shown: !!free, hides: [] };
		if (free) taken.push(boxOf(k));
	}
	for (const [k, spot] of spots.entries()) {
		if (!spot.shown) spot.hides = spots.flatMap((other, j) => (other.shown && touches(boxOf(k), boxOf(j)) ? [j] : []));
	}
	return spots;
}
