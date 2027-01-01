import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assetColor, assetInk } from '../src/lib/assetColors';

/** Crypto asset colours (#466): one stable hue per symbol, from one small palette. */

test('the main assets each keep a hue of their own', () => {
	const main = ['BTC', 'ETH', 'SOL', 'DOT', 'ADA', 'ATOM', 'LINK', 'XRP'].map(assetColor);
	assert.equal(new Set(main).size, main.length);
	assert.equal(assetColor('btc'), assetColor(' BTC '));
});

test('any other symbol always gets the same hue of the palette', () => {
	const palette = new Set(['BTC', 'ETH', 'SOL', 'DOT', 'ADA', 'ATOM', 'LINK', 'XRP'].map(assetColor));
	for (const symbol of ['DOGE', 'PEPE', 'MATIC', 'USDT', 'X', '']) {
		assert.ok(palette.has(assetColor(symbol)), symbol);
		assert.equal(assetColor(symbol), assetColor(symbol));
	}
});

test('the ink of an asset mixes its hue with the text colour of the theme', () => {
	assert.equal(assetInk('BTC'), `color-mix(in oklab, ${assetColor('BTC')} 80%, var(--text))`);
});
