import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoryTone, hexToHsl, hslToHex } from '../src/lib/color';
import { CATEGORIES, getCategory, setCategoryPalette } from '../src/lib/categories';

/** Category colours toned per theme (#222). */

test('hex ↔ hsl round-trips', () => {
	for (const hex of ['#c77f3e', '#0081b1', '#8a857a', '#000000', '#ffffff']) {
		const [h, s, l] = hexToHsl(hex)!;
		assert.equal(hslToHex(h, s, l), hex);
	}
	assert.equal(hexToHsl('nope'), null);
});

test('categoryTone keeps the hue, lowers the chroma on paper and lifts the lightness on ink', () => {
	const base = '#c77f3e';
	const [h, s, l] = hexToHsl(base)!;
	const light = hexToHsl(categoryTone(base, 'light'))!;
	const dark = hexToHsl(categoryTone(base, 'dark'))!;
	assert.ok(Math.abs(light[0] - h) < 2 && Math.abs(dark[0] - h) < 2);
	assert.ok(light[1] < s && dark[1] < s);
	assert.ok(light[2] <= l && dark[2] > l);
	assert.match(categoryTone(base, 'light'), /^#[0-9a-f]{6}$/);
	assert.equal(categoryTone('nope', 'light'), 'nope');
});

test('a grey stays grey and the base palette comes back', () => {
	const grey = getCategory('autre').color;
	assert.equal(hexToHsl(categoryTone(grey, 'dark'))![1] < 0.1, true);
	const base = CATEGORIES.map((c) => c.color);
	setCategoryPalette('dark');
	assert.notDeepEqual(CATEGORIES.map((c) => c.color), base);
	assert.equal(getCategory('alimentation').color, CATEGORIES.find((c) => c.id === 'alimentation')!.color);
	setCategoryPalette('base');
	assert.deepEqual(CATEGORIES.map((c) => c.color), base);
});
