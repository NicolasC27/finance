import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entryId, fusionPhrase, isTestBuild, newEntries, ticketsOf } from '../src/lib/testBuild';
import type { Release } from '../src/lib/changelog';

const build = (branch: string | null, space = 'principale') => ({ branch, space, mainChangelog: null, tickets: [] });

test('a test app: another branch, or another database; never main on the real data', () => {
	assert.equal(isTestBuild(build('main')), false);
	assert.equal(isTestBuild(build('feat/x')), true);
	assert.equal(isTestBuild(build('main', 'demo')), true);
	assert.equal(isTestBuild(build(null)), false);
});

test('tickets closed by the commits, once each, in order', () => {
	assert.deepEqual(ticketsOf('feat: a (closes #267)\n\nfix: b (Closes #266)\nMerge (closes #266, fixes #12)\nRefs #99'), [12, 266, 267]);
	assert.deepEqual(ticketsOf(''), []);
});

const CHANGELOG: Release[] = [
	{ version: 'v2', date: '2026-11-04', title: 'b', entries: [{ text: 'Nouveau : l’ardoise relie le virement.', route: '/portage' }, { text: 'Déjà là : « Il m\'a rendu ».' }] },
	{ version: 'v1', date: '2026-11-01', title: 'a', entries: [{ text: 'Ancienne ligne' }] }
];

test('lines added on the branch: those main does not have, quotes escaped or not', () => {
	const main = "{ text: 'Déjà là : « Il m\\'a rendu ».' }, { text: 'Ancienne ligne' }";
	assert.deepEqual(newEntries(CHANGELOG, main).map((e) => [e.version, e.entry.text]), [['v2', 'Nouveau : l’ardoise relie le virement.']]);
	assert.equal(newEntries(CHANGELOG, null).length, 3, 'main unknown: everything');
});

test('the phrase to send and stable ids', () => {
	assert.equal(fusionPhrase([266, 267]), 'ok fusion 266 267');
	assert.equal(fusionPhrase([]), 'ok fusion');
	assert.equal(entryId('abc'), entryId('abc'));
	assert.notEqual(entryId('abc'), entryId('abd'));
});
