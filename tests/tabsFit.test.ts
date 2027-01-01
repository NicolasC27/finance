import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleTabs, type BarTab } from '../src/lib/tabsFit.ts';

const tab = (score = 0, group = 'a', width = 100): BarTab => ({ width, group, score });
const ids = (s: Set<number>) => [...s].sort((a, b) => a - b);

test('every tab stays when all fit', () => {
	assert.deepEqual(ids(visibleTabs([tab(), tab(), tab()], 300, 60, 21)), [0, 1, 2]);
});

test('without history the first tabs stay', () => {
	assert.deepEqual(ids(visibleTabs([tab(), tab(), tab(), tab()], 299, 60, 21)), [0, 1]);
});

test('the most used tabs stay, in bar order', () => {
	assert.deepEqual(ids(visibleTabs([tab(1), tab(0), tab(9), tab(5)], 299, 60, 21)), [2, 3]);
});

test('a rule between groups takes room', () => {
	assert.deepEqual(ids(visibleTabs([tab(0, 'a'), tab(0, 'b')], 210, 0, 21)), [0]);
	assert.deepEqual(ids(visibleTabs([tab(0, 'a'), tab(0, 'b')], 221, 0, 21)), [0, 1]);
});

test('nothing measured yet shows every tab', () => {
	assert.deepEqual(ids(visibleTabs([tab(), tab()], 0, 60, 21)), [0, 1]);
});
