import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	defaultViewName,
	dueWithin,
	envelopesLeft,
	baselineRanges,
	gapToAverage,
	MAX_VIEWS,
	NAV_GROUPS,
	NAV_LINKS,
	nextCardMode,
	periodLabel,
	periodOf,
	pinView,
	resolvePeriod,
	sanitizeViews,
	shownCardMode,
	unreadReport,
	visibleGroups,
	type PinnedView
} from '../src/lib/sidebarNav';
import { NAV_ORDER } from '../src/lib/navOrder';

/** Sidebar model: groups, pinned views, bottom card, badges. */

test('nav groups: every link once, a unique G shortcut each, all known to the page order', () => {
	const hrefs = NAV_LINKS.map((l) => l.href);
	assert.equal(new Set(hrefs).size, hrefs.length);
	const keys = NAV_LINKS.map((l) => l.key);
	assert.equal(new Set(keys).size, keys.length);
	for (const href of hrefs) assert.ok(NAV_ORDER.includes(href), href);
	assert.deepEqual(
		NAV_GROUPS.map((g) => g.label),
		['Au quotidien', 'Comprendre', "Ce que j'ai"]
	);
});

test('nav groups: disabled links leave, an empty group goes', () => {
	const groups = visibleGroups((href) => !['/bilan', '/analyse', '/rapport', '/simulateur', '/ia'].includes(href));
	assert.deepEqual(
		groups.map((g) => g.id),
		['daily', 'owned']
	);
	assert.ok(!groups.flatMap((g) => g.links).some((l) => l.href === '/analyse'));
});

test('periods: relative ones follow today, matching dates read back as relative', () => {
	const today = '2026-03-15';
	assert.deepEqual(resolvePeriod({ kind: 'month' }, today), { from: '2026-03-01', to: '2026-03-31' });
	assert.deepEqual(resolvePeriod({ kind: 'last-month' }, '2026-01-10'), { from: '2025-12-01', to: '2025-12-31' });
	assert.deepEqual(resolvePeriod({ kind: 'year' }, today), { from: '2026-01-01', to: '2026-12-31' });
	assert.deepEqual(resolvePeriod({ kind: '30d' }, today), { from: '2026-02-14', to: '2026-03-15' });
	assert.deepEqual(periodOf('2026-03-01', '2026-03-31', today), { kind: 'month' });
	assert.deepEqual(periodOf('2026-02-01', '2026-02-28', today), { kind: 'last-month' });
	assert.deepEqual(periodOf('', '', today), { kind: 'all' });
	assert.deepEqual(periodOf('2026-01-05', '', today), { kind: 'range', from: '2026-01-05', to: '' });
	assert.deepEqual(resolvePeriod(periodOf('2026-03-01', '2026-03-31', today), '2026-04-02'), { from: '2026-04-01', to: '2026-04-30' });
});

test('view name: what it filters on, else its period', () => {
	assert.equal(defaultViewName({ category: 'Alimentation' }, 'ce mois'), 'Alimentation');
	assert.equal(defaultViewName({ category: 'Loisirs', sub: 'Cinéma' }, ''), 'Loisirs › Cinéma');
	assert.equal(defaultViewName({ search: 'boulangerie', account: 'Compte joint' }, 'cette année'), '« boulangerie » · Compte joint');
	assert.equal(defaultViewName({}, 'ce mois'), 'Ce mois');
	assert.equal(defaultViewName({}, ''), 'Toutes les opérations');
	assert.equal(periodLabel({ kind: 'range', from: '2026-01-05', to: '' }, (d) => d.slice(5)), 'depuis 01-05');
});

const isCategory = (id: string) => ['alimentation', 'loisirs'].includes(id);

test('stored views: invalid entries, duplicates and empty views dropped', () => {
	const raw = [
		{ id: 'a', name: ' Courses ', filters: { categoryId: 'alimentation', search: '  ' }, period: { kind: 'month' } },
		{ id: 'a', name: 'Doublon', filters: {}, period: { kind: 'year' } },
		{ id: 'b', name: 'Rien', filters: {}, period: { kind: 'all' } },
		{ id: 'c', name: 'Inconnue', filters: { categoryId: 'nope' }, period: { kind: 'all' } },
		{ id: 'd', name: 'Dates', filters: {}, period: { kind: 'range', from: 'bad', to: '' } },
		{ id: 'e', name: 'Montant', filters: { minAmount: 57.7, type: 'DBIT' }, period: { kind: 'all' } },
		'junk'
	];
	assert.deepEqual(sanitizeViews(raw, isCategory), [
		{ id: 'a', name: 'Courses', filters: { categoryId: 'alimentation' }, period: { kind: 'month' } },
		{ id: 'e', name: 'Montant', filters: { type: 'DBIT', minAmount: 57.7 }, period: { kind: 'all' } }
	]);
	assert.deepEqual(sanitizeViews(null, isCategory), []);
	assert.deepEqual(sanitizeViews({}, isCategory), []);
});

test('pinning: the same view again keeps the one there (and its name), the oldest makes room past the limit', () => {
	const v = (id: string, cat: string): PinnedView => ({ id, name: id, filters: { categoryId: cat as never }, period: { kind: 'month' } });
	const views = [{ ...v('a', 'alimentation'), name: 'Courses' }, v('b', 'loisirs')];
	const again = pinView(views, v('new', 'alimentation'));
	assert.deepEqual(
		again.map((x) => [x.id, x.name]),
		[
			['a', 'Courses'],
			['b', 'b']
		]
	);
	let many: PinnedView[] = [];
	for (let i = 0; i < MAX_VIEWS + 2; i++) many = pinView(many, { id: `v${i}`, name: `v${i}`, filters: { search: `q${i}` }, period: { kind: 'all' } });
	assert.equal(many.length, MAX_VIEWS);
	assert.equal(many[0]!.id, 'v2');
});

test('bottom card: cycles through the available modes, falls back when one goes', () => {
	assert.equal(nextCardMode('patrimoine', ['patrimoine', 'reste', 'depense']), 'reste');
	assert.equal(nextCardMode('depense', ['patrimoine', 'reste', 'depense']), 'patrimoine');
	assert.equal(nextCardMode('reste', ['depense']), 'depense');
	assert.equal(shownCardMode('patrimoine', ['reste', 'depense']), 'reste');
	assert.equal(shownCardMode('depense', ['reste', 'depense']), 'depense');
	assert.equal(shownCardMode('depense', []), null);
});

test('envelopes left: an envelope past its budget counts as 0, refunds never add room', () => {
	const spent = new Map([
		['alimentation', 141.2],
		['loisirs', 19.8],
		['transport', -16.3]
	]);
	assert.deepEqual(envelopesLeft({ alimentation: 123.4, loisirs: 86.6, transport: 31.9, sante: 0 }, spent), { left: 98.7, total: 241.9 });
	assert.equal(envelopesLeft({}, spent), null);
	assert.equal(envelopesLeft({ alimentation: 0 }, spent), null);
});

test('badges: deadlines of the next days, unread report of the closed month', () => {
	const items = [{ date: '2026-03-14' }, { date: '2026-03-15' }, { date: '2026-03-18' }, { date: '2026-03-19' }];
	assert.deepEqual(dueWithin(items, '2026-03-15', 3), [{ date: '2026-03-15' }, { date: '2026-03-18' }]);
	const months = new Set(['2026-02', '2026-03']);
	assert.equal(unreadReport('2026-03-15', '', months), '2026-02');
	assert.equal(unreadReport('2026-03-15', '2026-02', months), null);
	assert.equal(unreadReport('2026-04-02', '2026-02', months), '2026-03');
	assert.equal(unreadReport('2026-05-02', '2026-02', months), null);
});

test('usual average: six months before, « ce mois » cut at the same day, at least three months', () => {
	const r = baselineRanges({ kind: 'month' }, '2026-03-15')!;
	assert.equal(r.length, 6);
	assert.deepEqual(r[0], { month: '2026-02', from: '2026-02-01', to: '2026-02-15' });
	assert.deepEqual(r[5], { month: '2025-09', from: '2025-09-01', to: '2025-09-15' });
	assert.equal(baselineRanges({ kind: 'last-month' }, '2026-03-15')![0]!.to, '2026-01-31');
	assert.equal(baselineRanges({ kind: 'year' }, '2026-03-15'), null);
	assert.equal(gapToAverage(137.5, [112.4, 87.6, 112.4, 87.6]), 0.375);
	assert.equal(gapToAverage(137.5, [112.4, 87.6]), null);
	assert.equal(gapToAverage(41.5, [0, 0, 0]), null);
});
