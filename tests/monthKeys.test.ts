import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MONTH_KEYS, isBindable, isDefaultMonthKeys, keyLabel, parseMonthKeys, rebind, stepOfKey } from '../src/lib/monthKeys';

test('month keys: arrows by default, letters case-insensitive', () => {
	assert.equal(stepOfKey('ArrowLeft', DEFAULT_MONTH_KEYS), -1);
	assert.equal(stepOfKey('ArrowRight', DEFAULT_MONTH_KEYS), 1);
	assert.equal(stepOfKey('ArrowUp', DEFAULT_MONTH_KEYS), 0);
	const letters = { prev: 'q', next: 'd' };
	assert.equal(stepOfKey('Q', letters), -1);
	assert.equal(stepOfKey('d', letters), 1);
});

test('bindable keys: arrows, Page up/down and free characters; the app’s own shortcuts and digits refused', () => {
	for (const k of ['ArrowLeft', 'PageDown', 'q', '[', ',']) assert.ok(isBindable(k), k);
	for (const k of ['h', 'G', '?', '+', '5', ' ', 'j', 'Enter', 'Escape', 'ArrowUp', 'Tab']) assert.ok(!isBindable(k), k);
});

test('rebind: one side changes, taking the other side’s key swaps them, a refused key gives null', () => {
	assert.deepEqual(rebind(DEFAULT_MONTH_KEYS, 'prev', 'q'), { prev: 'q', next: 'ArrowRight' });
	assert.deepEqual(rebind(DEFAULT_MONTH_KEYS, 'prev', 'ArrowRight'), { prev: 'ArrowRight', next: 'ArrowLeft' });
	assert.equal(rebind(DEFAULT_MONTH_KEYS, 'next', 'h'), null);
});

test('stored binding: read back, or the default when unusable', () => {
	assert.deepEqual(parseMonthKeys({ prev: 'PageUp', next: 'PageDown' }), { prev: 'PageUp', next: 'PageDown' });
	assert.deepEqual(parseMonthKeys({ prev: 'q', next: 'Q' }), DEFAULT_MONTH_KEYS);
	assert.deepEqual(parseMonthKeys({ prev: 'h', next: 'l' }), DEFAULT_MONTH_KEYS);
	assert.deepEqual(parseMonthKeys('nope'), DEFAULT_MONTH_KEYS);
	assert.ok(isDefaultMonthKeys(parseMonthKeys(null)));
	assert.equal(keyLabel('ArrowLeft'), '←');
	assert.equal(keyLabel('q'), 'Q');
});
