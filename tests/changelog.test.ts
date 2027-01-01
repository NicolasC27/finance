import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHANGELOG, changedRoutes, currentVersion, newRoutes, routeDotsFor, unseenReleases, versionNumber, type Release } from '../src/lib/changelog';

/** « Nouveautés » (#242): the running version, unread releases and the « nouveau » page dots. */

const log: Release[] = [
	{ version: 'v3', date: '2026-03-01', title: 'C', entries: [{ text: 'a', route: '/budget' }, { text: 'b' }] },
	{ version: 'v2', date: '2026-02-01', title: 'B', entries: [{ text: 'c', route: '/energie' }] },
	{ version: 'v1', date: '2026-01-01', title: 'A', entries: [{ text: 'd', route: '/' }] }
];

test('the running version is the newest release', () => {
	assert.equal(currentVersion(log), 'v3');
	assert.equal(currentVersion([]), '');
	assert.equal(versionNumber('v26'), 26);
	assert.ok(Number.isNaN(versionNumber('2.0')));
});

test('unread releases: newer than the one seen, the running one alone on a first run', () => {
	assert.deepEqual(unseenReleases(log, 'v1').map((r) => r.version), ['v3', 'v2']);
	assert.deepEqual(unseenReleases(log, 'v3'), []);
	assert.deepEqual(unseenReleases(log, null).map((r) => r.version), ['v3']);
	assert.deepEqual(unseenReleases(log, 'nonsense').map((r) => r.version), ['v3']);
});

test('pages changed since the base lose their dot once visited', () => {
	assert.deepEqual([...changedRoutes(log)].sort(), ['/', '/budget', '/energie']);
	assert.deepEqual([...newRoutes(log, 'v1', [])].sort(), ['/budget', '/energie']);
	assert.deepEqual([...newRoutes(log, 'v1', ['/budget'])], ['/energie']);
	assert.equal(newRoutes(log, 'v3', []).size, 0);
});

test('the dots state resets on a new version and keeps the version seen before as its base', () => {
	const stored = { version: 'v2', base: 'v1', visited: ['/energie'] };
	assert.equal(routeDotsFor(stored, 'v2', 'v2'), stored);
	assert.deepEqual(routeDotsFor(stored, 'v3', 'v2'), { version: 'v3', base: 'v2', visited: [] });
	assert.deepEqual(routeDotsFor(null, 'v3', null), { version: 'v3', base: null, visited: [] });
});

test('the changelog is ordered newest first, dated, and written without real figures', () => {
	const numbers = CHANGELOG.map((r) => versionNumber(r.version));
	assert.ok(numbers.every((n, i) => !Number.isNaN(n) && (i === 0 || n < numbers[i - 1]!)));
	for (const r of CHANGELOG) {
		assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
		assert.ok(r.entries.length > 0);
		for (const e of r.entries) assert.doesNotMatch(e.text, /\d[\d\s]*,\d{2}\s?€|\d+\s?€(?!\/)/);
	}
});
