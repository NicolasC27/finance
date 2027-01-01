import type { CategoryId } from './types';
import type { SankeyDetail, SankeyFlows } from './sankey';
import type { Island, IslandId, Point, Rect } from './mapCanvas';

/**
 * Money flows drawn on the « Carte » plane (#233): the month's Sankey (sankey.ts, the Rapport's
 * « Flux du mois ») becomes ribbons between islands, the month in the middle. Pure module: the
 * links from the Sankey nodes, then their routes in world coordinates. Every ribbon connects the
 * month island to one other island, either straight across the gap they share, or along the
 * free channel beside the month (the column or the row left between the islands) when the other
 * island sits diagonally. A ribbon never crosses an island it does not connect, and the ribbons
 * of one channel nest without crossing each other.
 */

export type FlowKind = 'income' | 'refund' | 'spend' | 'reversal' | 'savings' | 'draw' | 'schedule';

export interface FlowLink {
	id: string;
	from: IslandId;
	to: IslandId;
	kind: FlowKind;
	label: string;
	/** Euros, strictly positive. */
	amount: number;
	/** CSS colour: a theme token. */
	color: string;
	/** Category colour shown when the ribbon is hovered (spending and refund links). */
	hover?: string;
	/** Spending past the envelope: the one amber ribbon. */
	over: boolean;
	/** Money still to come (dashed): outside the month's balance. */
	projected: boolean;
	details: SankeyDetail[];
	categoryId?: CategoryId;
	/** Number of operations behind the link (0 for computed ones). */
	count: number;
}

export interface FlowOptions {
	/** Envelopes spent past their budget this month. */
	over: ReadonlySet<CategoryId>;
	/** Deadlines within 30 days, as the schedule island shows them. */
	schedule: { total: number; count: number };
	/** Islands on the plane: a link to a missing island is dropped (a salary falls back to the bank). */
	enabled: ReadonlySet<IslandId>;
}

/** The hub every ribbon connects to. */
export const HUB: IslandId = 'month';

const INCOME_COLOR = 'var(--accent)';
const NEUTRAL_COLOR = 'var(--debit)';
const AMBER_COLOR = 'var(--amber)';

/** A salary or a computed portage entry: it comes from the Portage island when there is one. */
function fromPortage(nodeId: string, subId: string | undefined): boolean {
	return nodeId.startsWith('src:p:') || subId === 'salaire';
}

/** Links of a month from its Sankey nodes; [] without flows. */
export function flowsFor(flows: SankeyFlows | null, opts: FlowOptions): FlowLink[] {
	const links: FlowLink[] = [];
	const has = (id: IslandId) => opts.enabled.has(id);
	if (flows) {
		for (const n of flows.left) {
			if (n.value <= 0) continue;
			if (n.kind === 'source') {
				const from: IslandId = has('portage') && fromPortage(n.id, n.subId) ? 'portage' : 'transactions';
				if (!has(from)) continue;
				links.push({ id: n.id, from, to: HUB, kind: 'income', label: n.label, amount: n.value, color: INCOME_COLOR, over: false, projected: false, details: n.details, categoryId: n.categoryId, count: n.count });
			} else if (n.kind === 'refund') {
				if (!has('budget')) continue;
				links.push({ id: n.id, from: 'budget', to: HUB, kind: 'refund', label: n.label, amount: n.value, color: INCOME_COLOR, hover: n.color, over: false, projected: false, details: n.details, categoryId: n.categoryId, count: n.count });
			} else if (n.kind === 'draw') {
				if (!has('wealth')) continue;
				links.push({ id: n.id, from: 'wealth', to: HUB, kind: 'draw', label: n.label, amount: n.value, color: AMBER_COLOR, over: false, projected: false, details: [], count: 0 });
			}
		}
		for (const n of flows.right) {
			if (n.value <= 0) continue;
			if (n.kind === 'category' || n.kind === 'others') {
				if (!has('budget')) continue;
				const over = n.categoryId !== undefined && opts.over.has(n.categoryId);
				links.push({ id: n.id, from: HUB, to: 'budget', kind: 'spend', label: n.label, amount: n.value, color: over ? AMBER_COLOR : NEUTRAL_COLOR, ...(n.kind === 'category' ? { hover: n.color } : {}), over, projected: false, details: n.details, categoryId: n.categoryId, count: n.count });
			} else if (n.kind === 'reversal') {
				if (!has('transactions')) continue;
				links.push({ id: n.id, from: HUB, to: 'transactions', kind: 'reversal', label: n.label, amount: n.value, color: NEUTRAL_COLOR, over: false, projected: false, details: n.details, categoryId: n.categoryId, count: n.count });
			} else if (n.kind === 'savings') {
				if (!has('wealth')) continue;
				links.push({ id: n.id, from: HUB, to: 'wealth', kind: 'savings', label: n.label, amount: n.value, color: INCOME_COLOR, over: false, projected: false, details: [], count: 0 });
			}
		}
	}
	if (opts.schedule.total > 0 && has('schedule')) {
		links.push({ id: 'schedule:30', from: HUB, to: 'schedule', kind: 'schedule', label: 'À venir sous 30 jours', amount: opts.schedule.total, color: NEUTRAL_COLOR, over: false, projected: true, details: [], count: opts.schedule.count });
	}
	return links;
}

/* ---------------- Routing ---------------- */

export const RIBBON_MIN = 2;
export const RIBBON_MAX = 24;
/** Free space kept between two ribbons on an edge or in a channel. */
export const RIBBON_GAP = 6;
/** Margin kept from the corners of an island edge. */
const EDGE_MARGIN = 12;
/** Margin kept from the walls of a channel. */
const CHANNEL_MARGIN = 4;
const CORNER = 14;

type Side = 'left' | 'right' | 'top' | 'bottom';

export interface PlacedFlow {
	link: FlowLink;
	/** SVG path of the centre line (world px), from the link's `from` island to its `to` island. */
	d: string;
	/** Stroke width (world px). */
	width: number;
	/** Corners of the centre line, in the path's order: two for a straight ribbon, four along a channel. */
	points: Point[];
	/** Where the label goes: the middle of the gap, or of the channel run. */
	mid: Point;
	/** Axis the labels of the group line up on: across straight ribbons, along a channel run. */
	stackAxis: 'x' | 'y';
	/** Ribbons whose labels compete for the same room. */
	labelGroup: string;
	/** Room (world px) this ribbon offers its group's labels along the stacking axis. */
	labelRoom: number;
	/** Runs along a spine (the phone ribbon): a thread in the margin, no label (the tooltip has the amount). */
	spine: boolean;
}

interface Route {
	/** Side of the hub the ribbon attaches to. */
	hubSide: Side;
	/** Side of the other island it attaches to. */
	otherSide: Side;
	/** Straight across a shared gap, or along the channel beside the hub. */
	route: 'straight' | 'channel';
}

interface Attachment extends Route {
	link: FlowLink;
	width: number;
	/** Island the ribbon leaves the hub for (or arrives from). */
	other: Island;
}

const overlapOf = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);
const right = (i: Island) => i.x + i.w;
const bottom = (i: Island) => i.y + i.h;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r1 = (n: number) => Math.round(n * 10) / 10;
const isVertical = (side: Side) => side === 'left' || side === 'right';

/** Width of a ribbon: proportional to the amount, the biggest one RIBBON_MAX wide. */
export function ribbonWidth(amount: number, max: number): number {
	if (max <= 0) return RIBBON_MIN;
	return r1(clamp((amount / max) * RIBBON_MAX, RIBBON_MIN, RIBBON_MAX));
}

/** Ways an island can be reached from the hub, the straight gap first, then the two channels for a diagonal island. */
function relations(other: Island, hub: Island): Route[] {
	const xOver = overlapOf(other.x, right(other), hub.x, right(hub)) > 0;
	const yOver = overlapOf(other.y, bottom(other), hub.y, bottom(hub)) > 0;
	const beside = (hubSide: Side, otherSide: Side): Route[] => {
		if (yOver) return [{ hubSide, otherSide, route: 'straight' }];
		const row: Side = other.y >= bottom(hub) ? 'bottom' : 'top';
		return [
			{ hubSide, otherSide, route: 'channel' },
			{ hubSide: row, otherSide: row === 'bottom' ? 'top' : 'bottom', route: 'channel' }
		];
	};
	if (other.x >= right(hub)) return beside('right', 'left');
	if (right(other) <= hub.x) return beside('left', 'right');
	if (xOver && bottom(other) <= hub.y) return [{ hubSide: 'top', otherSide: 'bottom', route: 'straight' }, ...SPINES];
	if (xOver && other.y >= bottom(hub)) return [{ hubSide: 'bottom', otherSide: 'top', route: 'straight' }, ...SPINES];
	return [];
}

/**
 * Spines: an island in the hub's own column but not next to it (the phone ribbon, #234) is reached
 * along the margin outside the column, down the left side first, else the right one.
 */
const SPINES: readonly Route[] = [
	{ hubSide: 'left', otherSide: 'left', route: 'channel' },
	{ hubSide: 'right', otherSide: 'right', route: 'channel' }
];

/** A channel whose two sides are one line (a spine) runs outside it, away from the islands. */
const outward = (side: Side) => (side === 'left' || side === 'top' ? -1 : 1);

/** World room the ribbons of one spine share, outside the column (the phone's gutter). */
export const SPINE_ROOM = 12;
const SPINE_GAP = 0.6;
const SPINE_MIN = 0.6;

const isSpine = (a: Attachment, hub: Island) => a.route === 'channel' && edge(hub, a.hubSide) === edge(a.other, a.otherSide);

/** Coordinate of an island's side on its own axis. */
function edge(i: Island, side: Side): number {
	return side === 'left' ? i.x : side === 'right' ? right(i) : side === 'top' ? i.y : bottom(i);
}

/** Extent of an island along a side: its y range for a vertical side, its x range for a horizontal one. */
function span(i: Island, side: Side): [number, number] {
	return isVertical(side) ? [i.y, bottom(i)] : [i.x, right(i)];
}

/** Centre of an island along a side's axis. */
function centreAlong(i: Island, side: Side): number {
	return isVertical(side) ? i.y + i.h / 2 : i.x + i.w / 2;
}

/** Legs of a centre line as the rectangles the ribbon covers, its width included. */
function legRects(points: Point[], width: number): Rect[] {
	const rects: Rect[] = [];
	const half = width / 2;
	for (let k = 1; k < points.length; k++) {
		const a = points[k - 1]!;
		const b = points[k]!;
		rects.push({ x: Math.min(a.x, b.x) - half, y: Math.min(a.y, b.y) - half, w: Math.abs(b.x - a.x) + width, h: Math.abs(b.y - a.y) + width });
	}
	return rects;
}

function hits(r: Rect, i: Island): boolean {
	return r.x < right(i) && i.x < r.x + r.w && r.y < bottom(i) && i.y < r.y + r.h;
}

/** Whether a ribbon on this centre line crosses an island other than its two ends. */
export function crossesIsland(points: Point[], width: number, ends: readonly IslandId[], islands: readonly Island[]): boolean {
	const rects = legRects(points, width);
	return islands.some((i) => !ends.includes(i.id) && rects.some((r) => hits(r, i)));
}

/**
 * Centre line as an SVG path: a segment for two points; right-angled corners rounded for a channel
 * route, the radius shrinking with the shortest leg.
 */
export function roundedPath(points: Point[]): string {
	if (points.length < 2) return '';
	let d = `M ${r1(points[0]!.x)} ${r1(points[0]!.y)}`;
	for (let k = 1; k < points.length; k++) {
		const p = points[k]!;
		const prev = points[k - 1]!;
		const next = points[k + 1];
		if (!next) {
			d += ` L ${r1(p.x)} ${r1(p.y)}`;
			continue;
		}
		const inLen = Math.hypot(p.x - prev.x, p.y - prev.y);
		const outLen = Math.hypot(next.x - p.x, next.y - p.y);
		const r = Math.min(CORNER, inLen / 2, outLen / 2);
		const ux = inLen > 0 ? (p.x - prev.x) / inLen : 0;
		const uy = inLen > 0 ? (p.y - prev.y) / inLen : 0;
		const vx = outLen > 0 ? (next.x - p.x) / outLen : 0;
		const vy = outLen > 0 ? (next.y - p.y) / outLen : 0;
		d += ` L ${r1(p.x - ux * r)} ${r1(p.y - uy * r)} Q ${r1(p.x)} ${r1(p.y)} ${r1(p.x + vx * r)} ${r1(p.y + vy * r)}`;
	}
	return d;
}

interface Offsets {
	/** Position along the hub side. */
	hub: number;
	/** Position along the other island's side. */
	other: number;
	/** Offset of the channel run from the middle of the channel (0: the middle). */
	run: number;
}

/**
 * Centre line from the hub to the other island: two points straight across the gap, four along
 * a channel (out of the hub, along the channel, into the island).
 */
function centreLine(a: Route & { other: Island }, hub: Island, at: Offsets): Point[] {
	const hubEdge = edge(hub, a.hubSide);
	const otherEdge = edge(a.other, a.otherSide);
	if (a.route === 'straight') {
		return isVertical(a.hubSide) ? [{ x: hubEdge, y: at.hub }, { x: otherEdge, y: at.hub }] : [{ x: at.hub, y: hubEdge }, { x: at.hub, y: otherEdge }];
	}
	const run = (hubEdge + otherEdge) / 2 + at.run;
	if (isVertical(a.hubSide)) return [{ x: hubEdge, y: at.hub }, { x: run, y: at.hub }, { x: run, y: at.other }, { x: otherEdge, y: at.other }];
	return [{ x: at.hub, y: hubEdge }, { x: at.hub, y: run }, { x: at.other, y: run }, { x: at.other, y: otherEdge }];
}

/** Attachment points a route would use before any stacking: the islands' centres, kept within the edges. */
function probeOffsets(r: Route, other: Island, hub: Island): Offsets {
	const [hlo, hhi] = span(hub, r.hubSide);
	const [olo, ohi] = span(other, r.otherSide);
	if (r.route === 'straight') {
		const c = clamp(centreAlong(other, r.hubSide), Math.max(hlo, olo) + EDGE_MARGIN, Math.min(hhi, ohi) - EDGE_MARGIN);
		return { hub: c, other: c, run: 0 };
	}
	const spine = edge(hub, r.hubSide) === edge(other, r.otherSide);
	return { hub: clamp(centreAlong(other, r.hubSide), hlo + EDGE_MARGIN, hhi - EDGE_MARGIN), other: clamp(centreAlong(hub, r.otherSide), olo + EDGE_MARGIN, ohi - EDGE_MARGIN), run: spine ? outward(r.hubSide) * (CHANNEL_MARGIN + RIBBON_MAX / 2) : 0 };
}

interface Block {
	key: string;
	items: Attachment[];
	/** Where the block would like to sit along the side. */
	desired: number;
	lo: number;
	hi: number;
	/** Position of each item's centre, filled by stackSide. */
	at: number[];
}

/**
 * Positions of the ribbons attached to one side: each block (one island, one route) is contiguous,
 * centred where it wants to be within its bounds, and blocks are pushed apart in order.
 */
function stackSide(blocks: Block[]): void {
	for (const b of blocks) {
		const total = b.items.reduce((s, it) => s + it.width, 0) + RIBBON_GAP * (b.items.length - 1);
		const lo = b.lo + EDGE_MARGIN;
		const hi = b.hi - EDGE_MARGIN;
		const start = hi - lo >= total ? clamp(b.desired - total / 2, lo, hi - total) : b.lo + (b.hi - b.lo - total) / 2;
		let cursor = start;
		b.at = b.items.map((it) => {
			const c = cursor + it.width / 2;
			cursor += it.width + RIBBON_GAP;
			return c;
		});
	}
	blocks.sort((a, b) => (a.at[0] ?? 0) - (b.at[0] ?? 0));
	for (let k = 1; k < blocks.length; k++) {
		const prev = blocks[k - 1]!;
		const cur = blocks[k]!;
		const prevEnd = prev.at[prev.at.length - 1]! + prev.items[prev.items.length - 1]!.width / 2;
		const curStart = cur.at[0]! - cur.items[0]!.width / 2;
		const shift = prevEnd + RIBBON_GAP - curStart;
		if (shift > 0) cur.at = cur.at.map((v) => v + shift);
	}
}

/**
 * Runs of the ribbons sharing a channel: side by side, the whole group centred in the channel,
 * shrunk when the channel is too narrow. The ribbon attached first along the direction of travel
 * (from the other island towards the hub) runs innermost, closest to the hub, so the ribbons nest
 * without crossing.
 */
function channelRuns(items: Attachment[], hub: Island): { runs: number[]; widths: number[]; width: number } {
	const a = items[0]!;
	const hubEdge = edge(hub, a.hubSide);
	const otherEdge = edge(a.other, a.otherSide);
	const width = Math.abs(otherEdge - hubEdge);
	const gaps = RIBBON_GAP * (items.length - 1);
	const usable = width - CHANNEL_MARGIN * 2;
	const raw = items.reduce((s, it) => s + it.width, 0);
	const factor = raw + gaps > usable ? Math.max(0, usable - gaps) / raw : 1;
	const widths = items.map((it) => r1(Math.max(1, it.width * factor)));
	const total = widths.reduce((s, w) => s + w, 0) + gaps;
	const towardsHub = otherEdge > hubEdge ? -1 : 1;
	const travelIncreasing = centreAlong(hub, a.hubSide) > centreAlong(a.other, a.hubSide);
	const order = items.map((_, k) => k);
	if (!travelIncreasing) order.reverse();
	const runs = new Array<number>(items.length);
	let cursor = 0;
	for (const k of order) {
		runs[k] = r1((total / 2 - cursor - widths[k]! / 2) * towardsHub);
		cursor += widths[k]! + RIBBON_GAP;
	}
	return { runs, widths, width };
}

/**
 * Ribbons along the spines (#234): the islands reached by a spine go to the left and the right
 * margins in turn, nearest first; every ribbon of one side shares SPINE_ROOM, narrowed to fit; the
 * ribbon to the nearest island runs innermost and leaves the hub lowest on its edge, the farther
 * ones outside and higher, so none crosses another. Sides and widths are set in place, before the
 * islands' edges are stacked.
 */
function spineLayout(attachments: Attachment[], hub: Island): Map<Attachment, { run: number; hub: number }> {
	const out = new Map<Attachment, { run: number; hub: number }>();
	const reached = attachments.filter((a) => isSpine(a, hub));
	const targets = [...new Set(reached.map((a) => a.other))].sort((a, b) => Math.abs(a.y - hub.y) - Math.abs(b.y - hub.y));
	for (const a of reached) {
		const side: Side = targets.indexOf(a.other) % 2 === 0 ? 'left' : 'right';
		a.hubSide = side;
		a.otherSide = side;
	}
	for (const side of ['left', 'right'] as const) {
		const items = attachments.filter((a) => a.hubSide === side && isSpine(a, hub));
		if (items.length === 0) continue;
		const far = (a: Attachment) => Math.abs(centreAlong(a.other, side) - centreAlong(hub, side));
		items.sort((a, b) => far(a) - far(b));
		const gaps = SPINE_GAP * (items.length - 1);
		const raw = items.reduce((sum, a) => sum + a.width, 0);
		const avail = Math.max(0, SPINE_ROOM - CHANNEL_MARGIN - gaps);
		const fits = raw <= avail;
		const spare = Math.max(0, avail - SPINE_MIN * items.length);
		let cursor = CHANNEL_MARGIN;
		let along = bottom(hub) - EDGE_MARGIN;
		for (const a of items) {
			a.width = fits ? a.width : Math.floor((SPINE_MIN + (spare * a.width) / raw) * 10) / 10;
			out.set(a, { run: r1(outward(side) * (cursor + a.width / 2)), hub: r1(along - a.width / 2) });
			cursor += a.width + SPINE_GAP;
			along -= a.width + SPINE_GAP;
		}
	}
	return out;
}

/** Middle of the free run of a centre line: the gap for a straight ribbon, the channel leg for a routed one. */
function labelPoint(points: Point[]): Point {
	const [a, b] = points.length === 4 ? [points[1]!, points[2]!] : [points[0]!, points[1]!];
	return { x: r1((a.x + b.x) / 2), y: r1((a.y + b.y) / 2) };
}

/**
 * Routes of the links on the plane. A link to an island that is not there, or that no free route
 * reaches, is left out. Every ribbon keeps its width in proportion to its amount (the biggest
 * settled flow RIBBON_MAX wide; what is still to come is capped there), except inside a channel
 * too narrow for its group, where the group shrinks.
 */
export function flowPaths(links: readonly FlowLink[], islands: readonly Island[]): PlacedFlow[] {
	const hub = islands.find((i) => i.id === HUB);
	if (!hub || links.length === 0) return [];
	const byId = new Map(islands.map((i) => [i.id, i]));
	const settled = links.filter((l) => !l.projected);
	const max = Math.max(...(settled.length > 0 ? settled : links).map((l) => l.amount));
	const attachments: Attachment[] = [];
	for (const link of [...links].sort((a, b) => b.amount - a.amount)) {
		const otherId = link.from === HUB ? link.to : link.from;
		const other = byId.get(otherId);
		if (!other || otherId === HUB) continue;
		const width = ribbonWidth(link.amount, max);
		const route = relations(other, hub).find((r) => !crossesIsland(centreLine({ ...r, other }, hub, probeOffsets(r, other, hub)), width, [HUB, otherId], islands));
		if (route) attachments.push({ ...route, link, width, other });
	}

	const spines = spineLayout(attachments, hub);
	const hubBlocks = new Map<string, Block>();
	const otherBlocks = new Map<string, Block>();
	for (const a of attachments) {
		const key = `${a.other.id}:${a.hubSide}:${a.route}`;
		const [hlo, hhi] = span(hub, a.hubSide);
		const [olo, ohi] = span(a.other, a.otherSide);
		let hb = hubBlocks.get(key);
		if (!hb) {
			const lo = a.route === 'straight' ? Math.max(hlo, olo) : hlo;
			const hi = a.route === 'straight' ? Math.min(hhi, ohi) : hhi;
			hb = { key, items: [], desired: clamp(centreAlong(a.other, a.hubSide), lo, hi), lo, hi, at: [] };
			hubBlocks.set(key, hb);
		}
		hb.items.push(a);
		if (a.route === 'channel') {
			let ob = otherBlocks.get(key);
			if (!ob) {
				ob = { key, items: [], desired: clamp(centreAlong(hub, a.otherSide), olo, ohi), lo: olo, hi: ohi, at: [] };
				otherBlocks.set(key, ob);
			}
			ob.items.push(a);
		}
	}
	for (const side of ['left', 'right', 'top', 'bottom'] as const) stackSide([...hubBlocks.values()].filter((b) => b.items[0]!.hubSide === side));
	for (const ob of otherBlocks.values()) stackSide([ob]);

	const placed: PlacedFlow[] = [];
	for (const hb of hubBlocks.values()) {
		const ob = otherBlocks.get(hb.key);
		const spine = isSpine(hb.items[0]!, hub);
		const channel = hb.items[0]!.route === 'channel' && !spine ? channelRuns(hb.items, hub) : null;
		hb.items.forEach((a, k) => {
			const hubAt = spine ? spines.get(a)!.hub : hb.at[k]!;
			const otherAt = ob ? ob.at[k]! : hubAt;
			const points = centreLine(a, hub, { hub: hubAt, other: otherAt, run: spine ? spines.get(a)!.run : channel ? channel.runs[k]! : 0 });
			const line = a.link.from === HUB ? points : [...points].reverse();
			const axis = isVertical(a.hubSide) ? 'y' : 'x';
			placed.push({
				link: a.link,
				d: roundedPath(line),
				width: channel ? channel.widths[k]! : a.width,
				points: line,
				mid: labelPoint(points),
				stackAxis: axis,
				labelGroup: hb.key,
				labelRoom: channel ? Math.abs(points[2]![axis] - points[1]![axis]) : hb.hi - hb.lo,
				spine
			});
		});
	}
	return placed;
}

export interface FlowLabel {
	flow: PlacedFlow;
	x: number;
	y: number;
}

/**
 * Labels of the ribbons, kept legible: within a group they keep the ribbons' order with the
 * spacing of their axis between them, centred on their ribbons (across straight ribbons, along the
 * run of a channel); when the group's room cannot hold them all, the thinnest ribbons lose their
 * label first.
 */
export function placeLabels(flows: readonly PlacedFlow[], spacing: { x: number; y: number }): FlowLabel[] {
	const groups = new Map<string, PlacedFlow[]>();
	for (const f of flows) {
		const g = groups.get(f.labelGroup) ?? [];
		g.push(f);
		groups.set(f.labelGroup, g);
	}
	const labels: FlowLabel[] = [];
	for (const group of groups.values()) {
		const axis = group[0]!.stackAxis;
		const step = spacing[axis];
		const room = Math.min(...group.map((f) => f.labelRoom));
		const along = (f: PlacedFlow) => (axis === 'x' ? f.mid.x : f.mid.y);
		const kept = [...group]
			.sort((a, b) => b.width - a.width)
			.slice(0, Math.max(1, Math.floor(room / step)))
			.sort((a, b) => along(a) - along(b));
		const values = spread(kept.map(along), step);
		kept.forEach((f, k) => labels.push({ flow: f, x: axis === 'x' ? values[k]! : f.mid.x, y: axis === 'y' ? values[k]! : f.mid.y }));
	}
	return labels;
}

/** Values kept in order at least `spacing` apart, the whole set centred on its original mean. */
export function spread(values: readonly number[], spacing: number): number[] {
	if (values.length === 0) return [];
	const out = [values[0]!];
	for (let k = 1; k < values.length; k++) out.push(Math.max(values[k]!, out[k - 1]! + spacing));
	const mean = values.reduce((s, v) => s + v, 0) / values.length;
	const outMean = out.reduce((s, v) => s + v, 0) / out.length;
	return out.map((v) => r1(v - outMean + mean));
}
