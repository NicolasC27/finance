import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUB, RIBBON_MAX, RIBBON_MIN, SPINE_ROOM, crossesIsland, flowPaths, flowsFor, placeLabels, ribbonWidth, roundedPath, spread, type FlowLink, type PlacedFlow } from '../src/lib/mapFlows';
import { ISLANDS, ribbonLayout, type Island, type IslandId, type Point } from '../src/lib/mapCanvas';
import type { SankeyFlows, SankeyNode } from '../src/lib/sankey';

/** « Carte » money flows (#233): links from the month's Sankey, routes between islands, labels. */

const node = (p: Pick<SankeyNode, 'id' | 'label' | 'value' | 'kind' | 'side'> & Partial<SankeyNode>): SankeyNode => ({ color: '#888', count: 1, details: [], ...p });

const flows: SankeyFlows = {
	monthKey: '2026-10',
	months: ['2026-10'],
	income: 4398.35,
	expenses: 178.23,
	net: 4220.12,
	left: [
		node({ id: 'src:sub:salaire', label: 'Salaire', value: 3878.35, kind: 'source', side: 'left', subId: 'salaire', categoryId: 'revenus', details: [{ label: 'Infoportage Salaire', value: 3878.35 }] }),
		node({ id: 'src:p:Titres-restaurant Swile', label: 'Titres-restaurant Swile', value: 220, kind: 'source', side: 'left', categoryId: 'revenus' }),
		node({ id: 'src:m:cpam', label: 'Cpam', value: 300, kind: 'source', side: 'left', categoryId: 'revenus' })
	],
	right: [
		node({ id: 'cat:alimentation', label: 'Alimentation', value: 63.23, kind: 'category', side: 'right', categoryId: 'alimentation', color: '#e67e22', details: [{ label: 'Courses', value: 63.23 }] }),
		node({ id: 'cat:autre', label: 'Autre', value: 47.5, kind: 'category', side: 'right', categoryId: 'autre', color: '#999' }),
		node({ id: 'cat:loisirs', label: 'Loisirs', value: 45.9, kind: 'category', side: 'right', categoryId: 'loisirs', color: '#c0392b' }),
		node({ id: 'cat:abonnements', label: 'Abonnements', value: 21.6, kind: 'category', side: 'right', categoryId: 'abonnements', color: '#8e44ad' }),
		node({ id: 'epargne-nette', label: 'Épargne nette', value: 4220.12, kind: 'savings', side: 'right', count: 0 })
	],
	total: 4398.35
};

const all = new Set<IslandId>(ISLANDS.map((i) => i.id));
const options = { over: new Set<'autre'>(['autre']), schedule: { total: 1203.59, count: 12 }, enabled: all };
const sum = (links: readonly FlowLink[], pick: (l: FlowLink) => boolean) => links.filter(pick).reduce((s, l) => s + l.amount, 0);

test('flowsFor: what comes into the month equals what goes out, the schedule aside', () => {
	const links = flowsFor(flows, options);
	const incoming = sum(links, (l) => l.to === HUB);
	const outgoing = sum(links, (l) => l.from === HUB && !l.projected);
	assert.ok(Math.abs(incoming - outgoing) < 0.005, `${incoming} vs ${outgoing}`);
	assert.equal(incoming, flows.income);
	const schedule = links.find((l) => l.kind === 'schedule')!;
	assert.equal(schedule.projected, true);
	assert.deepEqual([schedule.from, schedule.to, schedule.amount], [HUB, 'schedule', 1203.59]);
});

test('flowsFor: the salary and the portage entries come from Portage, other income from the bank', () => {
	const links = flowsFor(flows, options);
	assert.equal(links.find((l) => l.id === 'src:sub:salaire')!.from, 'portage');
	assert.equal(links.find((l) => l.id === 'src:p:Titres-restaurant Swile')!.from, 'portage');
	assert.equal(links.find((l) => l.id === 'src:m:cpam')!.from, 'transactions');
	const without = flowsFor(flows, { ...options, enabled: new Set<IslandId>([...all].filter((id) => id !== 'portage')) });
	assert.ok(without.filter((l) => l.kind === 'income').every((l) => l.from === 'transactions'));
});

test('flowsFor: the over-budget envelope is the one amber spending ribbon; a missing island drops its link', () => {
	const links = flowsFor(flows, options);
	const spend = links.filter((l) => l.kind === 'spend');
	assert.equal(spend.length, 4);
	assert.deepEqual(spend.filter((l) => l.over).map((l) => l.id), ['cat:autre']);
	assert.ok(spend.filter((l) => !l.over).every((l) => l.color === 'var(--debit)'));
	assert.equal(links.find((l) => l.kind === 'savings')!.to, 'wealth');
	const noWealth = flowsFor(flows, { ...options, enabled: new Set<IslandId>([...all].filter((id) => id !== 'wealth')) });
	assert.equal(noWealth.some((l) => l.kind === 'savings'), false);
	assert.deepEqual(flowsFor(null, { ...options, schedule: { total: 0, count: 0 } }), []);
});

test('ribbon widths follow the amount within the bounds', () => {
	assert.equal(ribbonWidth(3878.35, 3878.35), RIBBON_MAX);
	assert.equal(ribbonWidth(1, 3878.35), RIBBON_MIN);
	assert.equal(ribbonWidth(1939.175, 3878.35), 12);
	assert.equal(ribbonWidth(5, 0), RIBBON_MIN);
});

const byId = new Map(ISLANDS.map((i) => [i.id, i]));
const onEdge = (p: Point, i: Island) => {
	const inY = p.y >= i.y && p.y <= i.y + i.h;
	const inX = p.x >= i.x && p.x <= i.x + i.w;
	return ((p.x === i.x || p.x === i.x + i.w) && inY) || ((p.y === i.y || p.y === i.y + i.h) && inX);
};

test('every ribbon starts on its source island and ends on its target, crossing no other island', () => {
	const placed = flowPaths(flowsFor(flows, options), ISLANDS);
	assert.equal(placed.length, 9);
	for (const f of placed) {
		const from = byId.get(f.link.from)!;
		const to = byId.get(f.link.to)!;
		assert.ok(onEdge(f.points[0]!, from), `${f.link.id} starts off ${from.id}`);
		assert.ok(onEdge(f.points[f.points.length - 1]!, to), `${f.link.id} ends off ${to.id}`);
		assert.equal(crossesIsland(f.points, f.width, [f.link.from, f.link.to], ISLANDS), false, `${f.link.id} crosses an island`);
		assert.ok(f.width >= RIBBON_MIN && f.width <= RIBBON_MAX);
		assert.ok(f.d.startsWith('M '));
	}
	assert.equal(placed.find((f) => f.link.id === 'epargne-nette')!.width, RIBBON_MAX, 'the biggest flow of the month is the widest');
	assert.equal(placed.find((f) => f.link.id === 'src:sub:salaire')!.width, 22.1);
	assert.ok(placed.filter((f) => f.link.kind === 'spend').every((f) => f.points.length === 2), 'envelopes face the month: straight ribbons');
	assert.equal(placed.find((f) => f.link.id === 'src:sub:salaire')!.points.length, 4, 'Portage sits diagonally: a routed ribbon');
	assert.equal(placed.find((f) => f.link.id === 'src:m:cpam')!.points.length, 4);
});

/** Rectangles a ribbon covers, leg by leg. */
function covered(f: PlacedFlow): { x: number; y: number; w: number; h: number }[] {
	const half = f.width / 2;
	return f.points.slice(1).map((b, k) => {
		const a = f.points[k]!;
		return { x: Math.min(a.x, b.x) - half, y: Math.min(a.y, b.y) - half, w: Math.abs(b.x - a.x) + f.width, h: Math.abs(b.y - a.y) + f.width };
	});
}

test('ribbons sharing a channel nest without touching each other', () => {
	const placed = flowPaths(flowsFor(flows, options), ISLANDS);
	const routed = placed.filter((f) => f.points.length === 4);
	assert.ok(routed.length >= 3);
	for (const a of routed) {
		for (const b of routed) {
			if (a === b) continue;
			for (const ra of covered(a)) {
				for (const rb of covered(b)) {
					const apart = ra.x + ra.w <= rb.x || rb.x + rb.w <= ra.x || ra.y + ra.h <= rb.y || rb.y + rb.h <= ra.y;
					assert.ok(apart, `${a.link.id} touches ${b.link.id}`);
				}
			}
		}
	}
});

test('a plane without the month, or without links, draws nothing', () => {
	assert.deepEqual(flowPaths(flowsFor(flows, options), ISLANDS.filter((i) => i.id !== HUB)), []);
	assert.deepEqual(flowPaths([], ISLANDS), []);
});

test('roundedPath: a segment for two points, rounded corners for four', () => {
	assert.equal(roundedPath([{ x: 0, y: 10 }, { x: 40, y: 10 }]), 'M 0 10 L 40 10');
	const d = roundedPath([{ x: 0, y: 12 }, { x: -30, y: 12 }, { x: -30, y: -52 }, { x: -60, y: -52 }]);
	assert.equal((d.match(/Q/g) ?? []).length, 2);
	assert.ok(d.endsWith('L -60 -52'));
	assert.equal(roundedPath([{ x: 1, y: 1 }]), '');
});

test('labels keep their order, stay apart and give way when the room is short', () => {
	assert.deepEqual(spread([10, 12, 14], 10), [-8, 2, 12].map((v) => v + 10));
	assert.deepEqual(spread([], 10), []);
	const placed = flowPaths(flowsFor(flows, options), ISLANDS);
	const labels = placeLabels(placed, { x: 46, y: 14 });
	const spend = labels.filter((l) => l.flow.link.kind === 'spend').sort((a, b) => a.y - b.y);
	assert.equal(spend.length, 4);
	for (let k = 1; k < spend.length; k++) assert.ok(spend[k]!.y - spend[k - 1]!.y >= 14 - 0.1);
	const portage = labels.filter((l) => l.flow.link.from === 'portage').sort((a, b) => a.x - b.x);
	assert.equal(portage.length, 2, 'labels of a row channel spread along the run');
	assert.ok(portage[1]!.x - portage[0]!.x >= 46 - 0.1);
	const cramped = placeLabels(placed.filter((f) => f.link.from === 'portage'), { x: 400, y: 14 });
	assert.deepEqual(cramped.map((l) => l.flow.link.id), ['src:sub:salaire'], 'no room for two: the salary keeps its label');
});

test('on the phone ribbon, islands below their neighbour are reached along a spine in the gutter, threads without labels', () => {
	const ribbon = ribbonLayout(ISLANDS, 390);
	const placed = flowPaths(flowsFor(flows, options), ribbon);
	const spines = placed.filter((f) => f.spine);
	assert.ok(spines.length > 0, 'some ribbons run along a spine');
	assert.ok(placed.some((f) => f.link.to === 'budget' || f.link.from === 'budget'), 'envelopes stay reachable');
	for (const f of placed) assert.equal(crossesIsland(f.points, f.width, [f.link.from, f.link.to], ribbon), false, `${f.link.id} crosses an island`);
	const column = ribbon[0]!.w;
	const outside = spines.map((f) => (f.points[1]!.x < 0 ? -f.points[1]!.x : f.points[1]!.x - column) + f.width / 2);
	assert.ok(Math.max(...outside) <= SPINE_ROOM + 1e-6, 'the spines fit in the gutters');
	assert.ok(spines.some((f) => f.points[1]!.x < 0) && spines.some((f) => f.points[1]!.x > column), 'both margins are used');
	assert.equal(placeLabels(placed.filter((f) => !f.spine), { x: 40, y: 14 }).some((l) => l.flow.spine), false);
});
