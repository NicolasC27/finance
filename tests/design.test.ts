import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_DESIGN, DESIGNS, designMeta, hasOwnPalette, isInstrument, isMagazine, isMap, parseDesign } from '../src/lib/design';

/** Design switch (#226, #229, #230): stored values, the Instrument variants, Magazine, Carte and the default. */

test('parseDesign accepts the known designs only', () => {
	assert.equal(parseDesign('editorial'), 'editorial');
	assert.equal(parseDesign('instrument'), 'instrument');
	assert.equal(parseDesign('instrument-craie'), 'instrument-craie');
	assert.equal(parseDesign('magazine'), 'magazine');
	assert.equal(parseDesign('map'), 'map');
	assert.equal(parseDesign('porcelaine'), null);
	assert.equal(parseDesign(null), null);
});

test('Instrument has a dark and a light variant, the editorial look is light by its themes', () => {
	assert.equal(isInstrument('editorial'), false);
	assert.equal(isInstrument('instrument'), true);
	assert.equal(designMeta('instrument').light, false);
	assert.equal(designMeta('instrument-craie').light, true);
	assert.equal(DESIGNS.length, 5);
});

test('Magazine is light, has its own palette and is not an Instrument variant', () => {
	assert.equal(isMagazine('magazine'), true);
	assert.equal(isMagazine('instrument'), false);
	assert.equal(isInstrument('magazine'), false);
	assert.equal(hasOwnPalette('magazine'), true);
	assert.equal(hasOwnPalette('editorial'), false);
	assert.equal(designMeta('magazine').light, true);
});

test('Carte is neither editorial nor Instrument: the theme keeps its palette', () => {
	assert.equal(isMap('map'), true);
	assert.equal(isInstrument('map'), false);
	assert.equal(isMap('instrument'), false);
	assert.equal(hasOwnPalette('map'), false);
});

test('the app opens on the editorial look', () => {
	assert.equal(DEFAULT_DESIGN, 'editorial');
});
