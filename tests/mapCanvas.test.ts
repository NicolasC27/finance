import { test } from 'node:test';
import assert from 'node:assert/strict';
import { centreColumn, RIBBON_GUTTER, RIBBON_MIN_H, RIBBON_ORDER, MINIMAP_STRIP, homeView, isRibbon, layoutFor, minimapStrip, minimapStripRect, ribbonLayout, ribbonView, viewFromStrip, FIT_INSETS, FUTURE_MONTHS, ISLANDS, LOD_SCALE, MONTH_GAP, PAGE_SCALE, PAN_MARGIN, SUMMARY_SUB_PX, ZOOM_MAX, ZOOM_MIN, centerOn, centreX, clampOffset, clampPan, clampScale, defaultView, enabledIslands, fitView, intersects, isDetailed, islandAt, islandGroups, islandOfRoute, minimap, minimapRect, monthAtX, monthStrip, monthsBetween, offsetForMonth, pageIsland, pageView, parseView, planeWidth, returnView, serializeView, shortMonthLabel, summaryBoost, timeBounds, toScreen, toWorld, viewFromMinimap, worldBounds, wrapView, zoomAt } from '../src/lib/mapCanvas';

/** « Carte » geometry (#230, #231): islands, zoom, pan limits, fit, semantic zoom, minimap and stored view. */

const viewport = { w: 1440, h: 900 };

test('one island per page, none overlapping, the month at the origin', () => {
	const month = ISLANDS.find((i) => i.id === 'month')!;
	assert.deepEqual([month.x, month.y], [0, 0]);
	assert.equal(new Set(ISLANDS.map((i) => i.href)).size, ISLANDS.length, 'one island per page');
	for (const a of ISLANDS) {
		for (const b of ISLANDS) {
			if (a === b) continue;
			const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
			assert.ok(apart, `${a.id} overlaps ${b.id}`);
		}
	}
});

test('islands follow the sidebar groups and drop with their module', () => {
	const groups = islandGroups(ISLANDS);
	assert.deepEqual(groups.map((g) => g.id), ['daily', 'understand', 'owned']);
	assert.deepEqual(groups[0]!.islands.map((i) => i.id), ['month', 'schedule', 'budget', 'transactions', 'triage']);
	const few = enabledIslands((href) => href === '/' || href === '/budget' || href === '/impot');
	assert.deepEqual(few.map((i) => i.id), ['month', 'budget', 'tax']);
	assert.deepEqual(islandGroups(few).map((g) => g.id), ['daily', 'owned']);
	assert.equal(islandOfRoute('/crypto')!.id, 'crypto');
	assert.equal(islandOfRoute('/historique'), null);
	assert.equal(islandOfRoute('/crypto', few), null);
});

test('zoom is clamped and the level of detail switches at the threshold', () => {
	assert.equal(clampScale(0.1), ZOOM_MIN);
	assert.equal(clampScale(5), ZOOM_MAX);
	assert.equal(isDetailed(LOD_SCALE), true);
	assert.equal(isDetailed(LOD_SCALE - 0.01), false);
});

test('the summary typography grows as the plane zooms out, within bounds', () => {
	assert.equal(summaryBoost(1), 1);
	assert.equal(summaryBoost(LOD_SCALE), 1);
	assert.ok(summaryBoost(0.5) > 1 && summaryBoost(0.5) < 1.8);
	assert.equal(summaryBoost(0.1), 1.8);
});

test('zoomAt keeps the world point under the cursor in place', () => {
	const view = { x: 300, y: 200, scale: 1 };
	const before = toWorld(view, 700, 450);
	const zoomed = zoomAt(view, 1.5, 700, 450);
	const after = toWorld(zoomed, 700, 450);
	assert.equal(zoomed.scale, 1.5);
	assert.ok(Math.abs(before.x - after.x) < 1e-9 && Math.abs(before.y - after.y) < 1e-9);
	assert.equal(zoomAt(view, 100, 0, 0).scale, ZOOM_MAX);
});

test('fitView keeps the plane inside the insets', () => {
	const view = fitView(viewport);
	const b = worldBounds();
	const tl = toWorld(view, FIT_INSETS.left, FIT_INSETS.top);
	const br = toWorld(view, viewport.w - FIT_INSETS.right, viewport.h - FIT_INSETS.bottom);
	assert.ok(tl.x <= b.minX + 1e-6 && tl.y <= b.minY + 1e-6 && br.x >= b.maxX - 1e-6 && br.y >= b.maxY - 1e-6);
	assert.ok(view.scale >= ZOOM_MIN && view.scale <= ZOOM_MAX);
});

for (const size of [
	{ w: 1440, h: 900 },
	{ w: 1280, h: 800 }
]) {
	test(`the default view at ${size.w}×${size.h} shows every island whole, under the top bar, clear of the minimap, legibly`, () => {
		const view = defaultView(size);
		const mini = minimapRect(size);
		for (const island of ISLANDS) {
			const r = toScreen(view, island);
			assert.ok(r.y >= FIT_INSETS.top - 1e-6, `${island.id} under the top bar`);
			assert.ok(r.x >= 0 && r.x + r.w <= size.w + 1e-6 && r.y + r.h <= size.h + 1e-6, `${island.id} cut`);
			assert.ok(!intersects(r, mini), `${island.id} under the minimap`);
		}
		assert.ok(SUMMARY_SUB_PX * summaryBoost(view.scale) * view.scale >= 10.5, `summary line ${SUMMARY_SUB_PX * summaryBoost(view.scale) * view.scale}px on screen`);
	});
}

test('the default view backs off above the minimap when an island would sit under it', () => {
	const size = { w: 1440, h: 900 };
	const crowded = [...ISLANDS, { ...ISLANDS[0]!, id: 'house' as const, x: -1300, y: 700, w: 380, h: 300 }];
	const view = defaultView(size, crowded);
	const mini = minimapRect(size);
	for (const island of crowded) assert.ok(!intersects(toScreen(view, island), mini), island.id);
});

test('clampPan keeps the centre of the screen over the plane and lets an edge island be centred', () => {
	const far = clampPan({ x: 100000, y: -100000, scale: 1 }, viewport);
	const b = worldBounds();
	const centre = toWorld(far, viewport.w / 2, viewport.h / 2);
	assert.ok(centre.x >= b.minX - 120 && centre.x <= b.maxX + 120);
	assert.ok(centre.y >= b.minY - 120 && centre.y <= b.maxY + 120);
	const fine = { x: 400, y: 300, scale: 1 };
	assert.deepEqual(clampPan(fine, viewport), fine);
	for (const id of ['crypto', 'energy', 'car', 'house'] as const) {
		const island = ISLANDS.find((i) => i.id === id)!;
		assert.deepEqual(clampPan(centerOn(island, viewport, 1), viewport), centerOn(island, viewport, 1), `${id} can be centred`);
	}
});

test('centerOn puts the island in the middle of the screen', () => {
	const island = ISLANDS.find((i) => i.id === 'budget')!;
	const view = centerOn(island, viewport, 1);
	const centre = toWorld(view, viewport.w / 2, viewport.h / 2);
	assert.ok(Math.abs(centre.x - (island.x + island.w / 2)) < 1e-9);
	assert.ok(Math.abs(centre.y - (island.y + island.h / 2)) < 1e-9);
});

test('semantic zoom: past PAGE_SCALE the island under the focus is the page, nothing between islands or below', () => {
	const month = ISLANDS.find((i) => i.id === 'month')!;
	const wealth = ISLANDS.find((i) => i.id === 'wealth')!;
	const centred = centerOn(month, viewport, PAGE_SCALE);
	assert.equal(pageIsland(centred, viewport, ISLANDS)!.id, 'month');
	assert.equal(pageIsland(centerOn(month, viewport, PAGE_SCALE - 0.01), viewport, ISLANDS), null, 'below the threshold');
	const onWealth = toScreen(centred, wealth);
	assert.equal(pageIsland(centred, viewport, ISLANDS, { x: onWealth.x + 5, y: onWealth.y + 5 })!.id, 'wealth', 'the focus point picks the island');
	const gap = { x: onWealth.x + 5, y: onWealth.y - 10 };
	assert.equal(islandAt(centred, ISLANDS, gap.x, gap.y), null);
	assert.equal(pageIsland(centred, viewport, ISLANDS, gap), null, 'empty ground opens nothing');
	assert.equal(pageIsland(centred, viewport, [], undefined), null);
	assert.equal(pageView(month, viewport).scale, PAGE_SCALE);
});

test('after a page the plane returns below PAGE_SCALE, so the page never reopens by itself', () => {
	const month = ISLANDS.find((i) => i.id === 'month')!;
	const before = { x: 100, y: 50, scale: 1 };
	assert.deepEqual(returnView(month, viewport, before), before);
	const zoomed = returnView(month, viewport, centerOn(month, viewport, PAGE_SCALE))!;
	assert.ok(zoomed.scale < PAGE_SCALE);
	assert.equal(pageIsland(zoomed, viewport, ISLANDS), null);
	const deepLink = returnView(month, viewport, null)!;
	assert.equal(deepLink.scale, 1);
	assert.equal(returnView(null, viewport, null), null);
});

test('minimap fits every island in the frame and clips the viewport; a click recentres there', () => {
	const frame = { w: 160, h: 100 };
	const view = fitView(viewport);
	const m = minimap(view, viewport, frame);
	for (const r of m.islands) assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= frame.w + 1e-6 && r.y + r.h <= frame.h + 1e-6, r.id);
	assert.ok(m.viewport.w <= frame.w && m.viewport.h <= frame.h);
	const target = m.islands.find((r) => r.id === 'wealth')!;
	const moved = viewFromMinimap(view, viewport, frame, target.x + target.w / 2, target.y + target.h / 2);
	const island = ISLANDS.find((i) => i.id === 'wealth')!;
	const centre = toWorld(moved, viewport.w / 2, viewport.h / 2);
	assert.ok(Math.abs(centre.x - (island.x + island.w / 2)) < 0.5 && Math.abs(centre.y - (island.y + island.h / 2)) < 0.5);
});

test('the stored view round-trips and rejects garbage or an older plane', () => {
	const view = { x: 12.4, y: -300.6, scale: 1.2345 };
	assert.deepEqual(parseView(serializeView(view)), { x: 12, y: -301, scale: 1.235, month: null, ribbon: false });
	assert.equal(parseView('{"x":1}'), null);
	assert.equal(parseView('nope'), null);
	assert.equal(parseView(null), null);
	assert.equal(parseView('{"x":0,"y":0,"scale":9,"layout":3}')!.scale, ZOOM_MAX);
	assert.equal(parseView('{"x":0,"y":0,"scale":1}'), null, 'a view of an older plane is dropped');
	assert.equal(parseView('{"x":0,"y":0,"scale":1,"layout":2}'), null);
});

/* ---- Time axis (#235) ---- */

/** View whose centre sits on the centre of the base plane. */
function centredView(scale = 1) {
	const b = worldBounds();
	return { x: viewport.w / 2 - ((b.minX + b.maxX) / 2) * scale, y: viewport.h / 2 - ((b.minY + b.maxY) / 2) * scale, scale };
}

test('the band: strip width, month arithmetic and its bounds', () => {
	const b = worldBounds();
	assert.equal(planeWidth(b), b.maxX - b.minX + MONTH_GAP);
	assert.equal(monthsBetween('2026-10', '2026-11'), 1);
	assert.equal(monthsBetween('2026-10', '2025-12'), -10);
	assert.equal(monthsBetween('2026-01', '2026-01'), 0);
	assert.deepEqual(timeBounds('2026-10', '2025-04', '2026-11-02'), { min: -18, max: 1 + FUTURE_MONTHS });
	assert.deepEqual(timeBounds('2026-10', '2026-10', '2026-10-15'), { min: 0, max: FUTURE_MONTHS });
	assert.deepEqual(timeBounds('2026-10', '2026-12', '2026-09-01'), { min: 0, max: FUTURE_MONTHS - 1 }, 'a base after the band start or today never opens the bounds the wrong way');
	assert.equal(clampOffset(-30, { min: -18, max: 4 }), -18);
	assert.equal(clampOffset(9, { min: -18, max: 4 }), 4);
	assert.equal(clampOffset(-3, { min: -18, max: 4 }), -3);
});

test('monthAtX counts strips from the centre; offsetForMonth slides by whole strips', () => {
	const b = worldBounds();
	const w = planeWidth(b);
	for (const scale of [1, 0.5, 1.6]) {
		const view = centredView(scale);
		assert.equal(monthAtX(view, viewport, b), 0);
		assert.equal(monthAtX(offsetForMonth(view, 1, b), viewport, b), 1);
		assert.equal(monthAtX(offsetForMonth(view, -2, b), viewport, b), -2);
		assert.equal(monthAtX({ ...view, x: view.x - w * 0.49 * scale }, viewport, b), 0);
		assert.equal(monthAtX({ ...view, x: view.x - w * 0.51 * scale }, viewport, b), 1);
		assert.equal(monthAtX({ ...view, x: view.x + w * 0.51 * scale }, viewport, b), -1);
	}
});

test('wrapView brings the view back onto the base strip and moves the month, within the band', () => {
	const b = worldBounds();
	const time = { min: -3, max: 3 };
	const view = centredView(0.8);
	const slid = offsetForMonth(view, 1, b);
	const wrapped = wrapView(slid, viewport, 0, time, b);
	assert.equal(wrapped.offset, 1);
	assert.ok(Math.abs(wrapped.view.x - view.x) < 1e-9 && wrapped.view.y === view.y && wrapped.view.scale === view.scale, 'what is on screen does not move');
	const twoLeft = wrapView(offsetForMonth(view, -2, b), viewport, 0, time, b);
	assert.equal(twoLeft.offset, -2);
	assert.ok(Math.abs(twoLeft.view.x - view.x) < 1e-9);
	const atEnd = wrapView(slid, viewport, 3, time, b);
	assert.equal(atEnd.offset, 3, 'no month past the band');
	assert.deepEqual(atEnd.view, slid);
	const still = wrapView({ ...view, x: view.x - 10 }, viewport, 2, time, b);
	assert.equal(still.offset, 2);
});

test('clampPan lets the centre cross into a neighbour strip only where the band continues', () => {
	const b = worldBounds();
	const w = planeWidth(b);
	const far = { x: viewport.w / 2 - (b.maxX + w), y: viewport.h / 2, scale: 1 };
	assert.equal(centreX(clampPan(far, viewport, b), viewport), b.maxX + PAN_MARGIN);
	assert.equal(centreX(clampPan(far, viewport, b, { prev: false, next: true }), viewport), b.maxX + w);
	const farLeft = { x: viewport.w / 2 - (b.minX - w), y: viewport.h / 2, scale: 1 };
	assert.equal(centreX(clampPan(farLeft, viewport, b, { prev: false, next: true }), viewport), b.minX - PAN_MARGIN);
	assert.equal(centreX(clampPan(farLeft, viewport, b, { prev: true, next: false }), viewport), b.minX - w);
});

test('the stored view keeps its month; the time strip labels its neighbours', () => {
	assert.deepEqual(parseView(serializeView({ x: 12.4, y: -300.6, scale: 1.2345 }, '2026-09')), { x: 12, y: -301, scale: 1.235, month: '2026-09', ribbon: false });
	assert.equal(parseView('{"x":0,"y":0,"scale":1,"layout":3,"month":"nope"}')!.month, null);
	assert.equal(shortMonthLabel('2026-10', '2026'), 'oct.');
	assert.equal(shortMonthLabel('2025-12', '2026'), 'déc. 2025');
	assert.equal(shortMonthLabel('2026-02'), 'févr.');
	assert.deepEqual(monthStrip('2026-10', 0, { min: -1, max: 2 }), { prev: 'sept.', current: 'octobre', next: 'nov.' });
	assert.deepEqual(monthStrip('2026-10', -1, { min: -1, max: 2 }), { prev: null, current: 'septembre', next: 'oct.' });
	assert.deepEqual(monthStrip('2026-10', 2, { min: -1, max: 2 }), { prev: 'nov.', current: 'décembre', next: null });
	assert.equal(monthStrip('2026-01', 0, { min: -2, max: 1 }).prev, 'déc. 2025');
});

/* ---- Phone ribbon (#234) ---- */

const phone = { w: 390, h: 788 };

test('the ribbon lines the islands up in reading order, full width, none overlapping', () => {
	const ribbon = ribbonLayout(ISLANDS, phone.w);
	assert.deepEqual(ribbon.slice(0, RIBBON_ORDER.length).map((i) => i.id), [...RIBBON_ORDER]);
	const rest = ISLANDS.filter((i) => !RIBBON_ORDER.includes(i.id)).map((i) => i.id);
	assert.deepEqual(ribbon.slice(RIBBON_ORDER.length).map((i) => i.id), rest);
	for (const i of ribbon) {
		assert.equal(i.x, 0);
		assert.equal(i.w, phone.w - RIBBON_GUTTER * 2);
		assert.ok(i.h >= RIBBON_MIN_H, i.id);
	}
	for (let k = 1; k < ribbon.length; k++) assert.ok(ribbon[k]!.y >= ribbon[k - 1]!.y + ribbon[k - 1]!.h, `${ribbon[k]!.id} overlaps`);
	assert.equal(ribbon[0]!.h, ISLANDS.find((i) => i.id === 'month')!.h, 'an island keeps its height');
	assert.equal(ribbon.find((i) => i.id === 'report')!.h, RIBBON_MIN_H);
	assert.equal(ribbonLayout(ISLANDS.filter((i) => i.id !== 'schedule'), phone.w)[1]!.id, 'budget', 'a switched-off module leaves no hole');
});

test('the layout follows the viewport: the plane on a desktop, the ribbon on a phone', () => {
	assert.equal(isRibbon(phone), true);
	assert.equal(isRibbon(viewport), false);
	assert.deepEqual(layoutFor(viewport, ISLANDS), [...ISLANDS]);
	const ribbon = layoutFor(phone, ISLANDS);
	const b = worldBounds(ribbon);
	assert.deepEqual([b.minX, b.minY, b.maxX], [0, 0, phone.w - 32]);
	assert.deepEqual(homeView(phone, ribbon), ribbonView());
	assert.deepEqual(homeView(viewport, ISLANDS), defaultView(viewport));
	const first = toScreen(ribbonView(), ribbon[0]!);
	assert.equal(first.x, RIBBON_GUTTER);
	assert.equal(first.x + first.w, phone.w - RIBBON_GUTTER);
});

test('the minimap strip is a scrollbar of the ribbon; a click there scrolls the column', () => {
	const ribbon = ribbonLayout(ISLANDS, phone.w);
	const rect = minimapStripRect(phone);
	assert.equal(rect.w, MINIMAP_STRIP.w);
	assert.equal(rect.x + rect.w, phone.w - MINIMAP_STRIP.margin);
	const frame = { w: rect.w, h: rect.h };
	const m = minimapStrip(ribbonView(), phone, frame, ribbon);
	for (const r of m.islands) assert.ok(r.x === 0 && r.w === frame.w && r.y >= 0 && r.y + r.h <= frame.h + 1e-6, r.id);
	assert.ok(m.viewport.y >= 0 && m.viewport.h > 0 && m.viewport.y + m.viewport.h <= frame.h + 1e-6);
	const wealth = m.islands.find((r) => r.id === 'wealth')!;
	const moved = viewFromStrip(ribbonView(), phone, frame, wealth.y + wealth.h / 2, ribbon);
	assert.equal(moved.x, ribbonView().x);
	const island = ribbon.find((i) => i.id === 'wealth')!;
	assert.ok(Math.abs(toWorld(moved, 0, phone.h / 2).y - (island.y + island.h / 2)) < 0.5);
});

test('a zoom on the ribbon keeps the column centred', () => {
	const ribbon = ribbonLayout(ISLANDS, phone.w);
	const zoomed = centreColumn(zoomAt(ribbonView(), 0.5, 40, 300), phone, ribbon);
	const first = toScreen(zoomed, ribbon[0]!);
	assert.ok(Math.abs(first.x - (phone.w - first.w - first.x)) < 1e-6);
	assert.deepEqual(centreColumn(ribbonView(), phone, ribbon), ribbonView());
	assert.ok(toScreen(zoomed, ribbon[0]!).y <= ribbonView().y, 'the overview starts under the bar');
});

test('a ribbon view is stored as such', () => {
	const stored = parseView(serializeView({ x: 16, y: -400, scale: 1 }, '2026-10', true))!;
	assert.equal(stored.ribbon, true);
	assert.equal(parseView(serializeView({ x: 0, y: 0, scale: 1 }))!.ribbon, false);
});
