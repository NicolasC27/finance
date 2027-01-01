import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxDistance, grownTop, hasMoved, isApproaching, placeTip, splitTip, tipDelay } from '../src/lib/globalTip';

test('placeTip centres the tip above its anchor', () => {
	assert.deepEqual(placeTip({ left: 100, right: 140, top: 200, bottom: 220 }, 80, 30, 1000, 800), { left: 80, top: 162, below: false });
});

test('placeTip flips below when there is no room above and stays inside the viewport', () => {
	assert.deepEqual(placeTip({ left: 0, right: 20, top: 10, bottom: 30 }, 120, 30, 1000, 800), { left: 8, top: 38, below: true });
	assert.equal(placeTip({ left: 980, right: 1000, top: 400, bottom: 420 }, 120, 30, 1000, 800).left, 872);
});

test('splitTip separates a heading from its detail', () => {
	assert.deepEqual(splitTip('Gaz\nchauffage et eau chaude'), { label: 'Gaz', detail: 'chauffage et eau chaude' });
	assert.deepEqual(splitTip('élec. ≈ 41 € · 3 nov. — estimé d’après les relevés'), { label: 'élec. ≈ 41 € · 3 nov.', detail: 'estimé d’après les relevés' });
	assert.deepEqual(splitTip('Ce qui part du compte d’ici 30 jours'), { label: 'Ce qui part du compte d’ici 30 jours' });
});

test('splitTip keeps an unmarked title whole up to 90 characters', () => {
	const title = 'Du 8 nov. 2025 au 7 nov. 2026, coût estimé ≈ 741 €, soit 72 % de la mensualité';
	assert.deepEqual(splitTip(title), { label: title });
});

test('splitTip cuts a long unmarked title on a word, the whole text as detail', () => {
	const long = 'Sorties du compte : retraits vers la banque, virements vers la carte et cryptos envoyées ailleurs, frais compris';
	const cut = splitTip(long);
	assert.equal(cut.whole, true);
	assert.equal(cut.detail, long);
	assert.ok(cut.label.endsWith('…') && cut.label.length <= 62);
	assert.equal(cut.label, 'Sorties du compte : retraits vers la banque, virements vers…');
});

test('reaching the card: distance to its box, and getting closer renews the wait', () => {
	const card = { left: 100, right: 300, top: 50, bottom: 80 };
	assert.equal(boxDistance(150, 60, card), 0);
	assert.equal(boxDistance(150, 100, card), 20);
	assert.equal(boxDistance(330, 120, card), 50);
	assert.ok(isApproaching(20, 12));
	assert.ok(!isApproaching(20, 19.5), 'a jitter of under a pixel is not a move towards it');
	assert.ok(!isApproaching(12, 20));
});

test('an opening card grows away from its element and stays under the mouse', () => {
	assert.equal(grownTop({ top: 200, bottom: 240 }, 100, false, 900), 140, 'above: the bottom stays');
	assert.equal(grownTop({ top: 46, bottom: 94 }, 120, false, 900), 46, 'no room above: grows down from its top');
	assert.equal(grownTop({ top: 300, bottom: 340 }, 100, true, 900), 300, 'below: the top stays');
	assert.equal(grownTop({ top: 800, bottom: 840 }, 100, true, 900), 792, 'kept inside the viewport');
});

test('a card waits longer from nothing than right after another card', () => {
	assert.ok(tipDelay(false) >= 700);
	assert.ok(tipDelay(true) > 0 && tipDelay(true) < tipDelay(false));
});

test('a tiny jitter does not restart the wait, a real move does', () => {
	const from = { x: 100, y: 100 };
	assert.equal(hasMoved(from, 102, 101), false);
	assert.equal(hasMoved(from, 110, 100), true);
});
