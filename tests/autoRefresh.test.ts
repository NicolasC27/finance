import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	BANK_PACE_MS,
	bankReadAllowed,
	CYCLE_MS,
	DEFAULT_PREFS,
	SOURCE_IDS,
	documentLabels,
	dueSources,
	failuresOf,
	hasNews,
	lastRunText,
	luccaKnown,
	luccaNews,
	mergeOutcomes,
	newsOf,
	nextDelay,
	notificationOf,
	parsePrefs,
	parseRunMemory,
	readSources,
	runWhen,
	shortNews,
	summaryOf,
	swileKnown,
	swileNews,
	toldAfter,
	wawashiCredits,
	wawashiKnown,
	type Marks,
	type SourceId,
	type SourceOutcome
} from '../src/lib/autoRefresh';
import { emptyPortage, type ExpenseReport, type PortageData } from '../src/lib/portage';

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = new Date(2026, 10, 12, 14, 32).getTime();
const allAt = (at: number): Marks => Object.fromEntries(SOURCE_IDS.map((id) => [id, at]));
const plain = (text: string) => text.replace(/[  ]/g, ' ');

/** A scheduler on fake sources: looks at what is due at each wake-up, as the app side does. */
function simulate(wakeUps: readonly number[], marks: Marks = {}): { at: number; looked: SourceId[] }[] {
	const runs: { at: number; looked: SourceId[] }[] = [];
	for (const at of wakeUps) {
		const looked = dueSources(marks, at);
		if (!looked.length) continue;
		for (const id of looked) marks[id] = at;
		runs.push({ at, looked });
	}
	return runs;
}

test('every source is due the first time, none right after a run', () => {
	assert.deepEqual(dueSources({}, NOW), [...SOURCE_IDS]);
	assert.deepEqual(dueSources(allAt(NOW), NOW + 5 * MIN), []);
});

test('after 30 minutes every source is looked at again', () => {
	assert.deepEqual(dueSources(allAt(NOW), NOW + CYCLE_MS - MIN), []);
	assert.deepEqual(dueSources(allAt(NOW), NOW + CYCLE_MS), [...SOURCE_IDS]);
	assert.deepEqual(dueSources({ ...allAt(NOW), swile: NOW - CYCLE_MS }, NOW + MIN), ['swile']);
});

test('the bank is read once per 6 hours whatever the cycle: 4 times at most over a day', () => {
	assert.ok(bankReadAllowed(undefined, NOW));
	assert.ok(!bankReadAllowed(NOW, NOW + BANK_PACE_MS - MIN));
	assert.ok(bankReadAllowed(NOW, NOW + BANK_PACE_MS));
	assert.ok(bankReadAllowed(NOW + HOUR, NOW));
	let lastRead: number | undefined;
	let reads = 0;
	for (const run of simulate(Array.from({ length: 24 * 6 }, (_, i) => NOW + i * 10 * MIN))) {
		if (!run.looked.includes('bank') || !bankReadAllowed(lastRead, run.at)) continue;
		lastRead = run.at;
		reads++;
	}
	assert.equal(reads, 4);
});

test('a mark dated in the future (clock set back) does not hold a source back', () => {
	assert.ok(dueSources({ ...allAt(NOW), swile: NOW + 3 * HOUR }, NOW + MIN).includes('swile'));
	assert.equal(nextDelay({ ...allAt(NOW), swile: NOW + 3 * HOUR }, NOW + MIN, MIN), MIN);
});

test('a long sleep is caught up in one run, not one per missed cycle', () => {
	const marks = allAt(NOW);
	const wake = NOW + 9 * HOUR;
	const runs = simulate([wake, wake + 1000, wake + 2 * MIN, wake + 10 * MIN], marks);
	assert.equal(runs.length, 1);
	assert.deepEqual(runs[0]!.looked, [...SOURCE_IDS]);
	assert.equal(nextDelay(marks, wake + 10 * MIN, MIN), CYCLE_MS - 10 * MIN);
});

test('the next look waits for the first due source, between the minimum and one cycle', () => {
	assert.equal(nextDelay({}, NOW, MIN), MIN);
	assert.equal(nextDelay(allAt(NOW), NOW, MIN), CYCLE_MS);
	assert.equal(nextDelay(allAt(NOW), NOW + 20 * MIN, MIN), 10 * MIN);
	assert.equal(nextDelay(allAt(NOW), NOW + CYCLE_MS - 1000, MIN), MIN);
	assert.equal(nextDelay(allAt(NOW), NOW + 5 * HOUR, MIN), MIN);
});

test('preferences default to updates on and notifications off, whatever is stored', () => {
	assert.deepEqual(parsePrefs(null), DEFAULT_PREFS);
	assert.deepEqual(parsePrefs('oui'), { enabled: true, notify: false });
	assert.deepEqual(parsePrefs({ enabled: false }), { enabled: false, notify: false });
	assert.deepEqual(parsePrefs({ enabled: 'non', notify: true }), { enabled: true, notify: true });
});

test('the stored run memory survives garbage and keeps only what it knows', () => {
	assert.deepEqual(parseRunMemory(undefined), { checked: {}, signIn: [], last: null });
	assert.deepEqual(parseRunMemory({ checked: [1, 2], bankReadAt: 'midi', signIn: 'swile', last: { at: 'hier' } }), { checked: {}, signIn: [], last: null });
	assert.equal(parseRunMemory({ bankReadAt: NOW }).bankReadAt, NOW);
	const m = parseRunMemory({
		checked: { bank: NOW, swile: -4, other: NOW },
		signIn: ['lucca', 'fax'],
		last: { at: NOW, outcomes: [{ source: 'swile', state: 'ok', operations: 2, credits: [{ label: 'Chèques culture crédités', amount: 100 }, { label: 3 }] }, { source: 'fax', state: 'ok' }, { source: 'lucca', state: 'failed', signIn: true, error: 'session expirée' }] }
	});
	assert.deepEqual(m.checked, { bank: NOW });
	assert.deepEqual(m.signIn, ['lucca']);
	assert.deepEqual(m.last, {
		at: NOW,
		outcomes: [
			{ source: 'swile', state: 'ok', operations: 2, credits: [{ label: 'Chèques culture crédités', amount: 100 }] },
			{ source: 'lucca', state: 'failed', signIn: true, error: 'session expirée' }
		]
	});
});

const portage = (over: Partial<PortageData>): PortageData => ({ ...emptyPortage(), ...over });
const swileRead = (over: Partial<PortageData> = {}): PortageData => portage({ swileSync: { at: '2026-11-01T08:00:00.000Z', from: '2026-01-01', wallets: [] }, ...over });

test('a Swile read names the culture vouchers and the meal vouchers it credited', () => {
	const before = swileRead({ cheques: { credits: [{ id: 'sw:a', date: '2026-06-02', montant: 80, libelle: 'Culture' }], depenses: [] } });
	const after = swileRead({
		cheques: { credits: [...before.cheques.credits, { id: 'sw:b', date: '2026-11-10', montant: 100, libelle: 'Culture' }], depenses: [] },
		swileSync: { ...before.swileSync!, credits: [{ date: '2026-11-05', amount: 198 }] }
	});
	const news = swileNews(swileKnown(before), after, 3);
	assert.deepEqual(news.credits, [
		{ label: 'Chèques culture crédités', amount: 100 },
		{ label: 'Titres-restaurant crédités', amount: 198 }
	]);
	assert.equal(news.operations, 2);
	assert.deepEqual(swileNews(swileKnown(after), after, 0), { operations: 0, credits: [] });
});

test('a first Swile read tells nothing: there is nothing to compare with', () => {
	const first = swileRead({ cheques: { credits: [{ id: 'sw:a', date: '2026-06-02', montant: 80, libelle: 'Culture' }], depenses: [] } });
	assert.equal(swileKnown(portage({})), null);
	assert.deepEqual(swileNews(null, first, 40), { operations: 0, credits: [] });
});

test('a Wawashi read tells the refund transfers that were not there', () => {
	const w = (id: string, amount: number) => ({ id, createdAt: '2026-11-10T09:00:00Z', updatedAt: '2026-11-10T09:00:00Z', amount, status: 'DONE' });
	const before = portage({ wawashi: { at: '2026-11-01T08:00:00.000Z', claims: [], withdrawals: [w('1', 60)] } });
	const after = portage({ wawashi: { at: '2026-11-12T08:00:00.000Z', claims: [], withdrawals: [w('1', 60), w('2', 145.5)] } });
	assert.deepEqual(wawashiCredits(wawashiKnown(before), after), [{ label: 'Remboursement Wawashi envoyé', amount: 145.5 }]);
	assert.deepEqual(wawashiCredits(wawashiKnown(portage({})), after), []);
});

test('a Lucca read counts the new claims and names the ones just paid', () => {
	const claim = (numero: string, mois: string, etat: string, total: number): ExpenseReport => ({ numero, mois, etat, total, lignes: [] });
	const before = portage({ luccaAt: '2026-11-01T08:00:00.000Z', notes: [claim('NDF-12', '2026-08', 'Payée', 90), claim('lucca:7', '2026-09', 'Lucca · Payée', 120), claim('lucca:8', '2026-10', 'Lucca · Approuvée', 310.4)] });
	const after = portage({ luccaAt: '2026-11-12T08:00:00.000Z', notes: [claim('NDF-12', '2026-08', 'Payée', 90), claim('lucca:7', '2026-09', 'Lucca · Payée', 120), claim('lucca:8', '2026-10', 'Lucca · Payée', 310.4), claim('lucca:9', '2026-11', 'Lucca · Créée', 45)] });
	assert.deepEqual(luccaNews(luccaKnown(before), after), { reports: 1, credits: [{ label: 'Note de frais d’octobre payée', amount: 310.4 }] });
	assert.deepEqual(luccaNews(luccaKnown(portage({})), after), { reports: 0, credits: [] });
});

test('imported documents are named without their figures, failures and repeats left out', () => {
	assert.deepEqual(
		documentLabels(['Fiche de paie octobre 2026 : 2 345,67 € net', 'Note de frais octobre 2026 : 4 ligne(s), 310,4 €', 'Fiche de paie : déjà là, gardée telle quelle', "Compte d'activité octobre 2026 : rien de nouveau", 'paie-2026-10.pdf : lecture impossible (PDF illisible)']),
		['Fiche de paie octobre 2026', 'Note de frais octobre 2026']
	);
});

const bank = (over: Partial<SourceOutcome> = {}): SourceOutcome => ({ source: 'bank', state: 'ok', ...over });
const swile = (over: Partial<SourceOutcome> = {}): SourceOutcome => ({ source: 'swile', state: 'ok', ...over });

test('a run that brings nothing is not worth a notification', () => {
	const quiet = [bank({ operations: 0, credits: [] }), swile(), { source: 'crypto', state: 'failed', error: 'Kraken ne répond pas' } satisfies SourceOutcome];
	assert.deepEqual(newsOf(quiet, []), []);
	assert.equal(notificationOf(quiet, false), null);
	assert.equal(summaryOf([bank(), swile()], false), 'rien de nouveau');
	assert.equal(summaryOf(quiet, false), 'lecture impossible : Kraken');
	assert.equal(failuresOf(quiet), 'Kraken : Kraken ne répond pas');
});

test('one grouped notification: the credit first, the counts below, a click going to its page', () => {
	const run = [bank({ operations: 3 }), swile({ operations: 1, credits: [{ label: 'Chèques culture crédités', amount: 100 }] }), { source: 'lucca', state: 'ok', reports: 2 } satisfies SourceOutcome, { source: 'infoportage', state: 'ok', documents: ['Fiche de paie octobre 2026'] } satisfies SourceOutcome];
	const n = notificationOf(newsOf(run, []), false)!;
	assert.equal(plain(n.title), 'Chèques culture crédités : 100,00 €');
	assert.deepEqual(n.body.split('\n'), ['3 opérations bancaires à valider', '1 opération Swile', '2 nouvelles notes de frais', 'et 1 autre nouveauté']);
	assert.deepEqual(n.target, { source: 'swile', signIn: false });
	assert.equal(n.more, 4);
	assert.equal(plain(shortNews(run, false)!), 'Chèques culture crédités : 100,00 € · +4');
	assert.equal(shortNews(run, true), 'Chèques culture crédités · +4');
	assert.equal(shortNews([bank({ operations: 1 })], false), '1 opération bancaire à valider');
	assert.equal(shortNews([bank()], false), null);
	assert.equal(plain(summaryOf(run, false)), 'Chèques culture crédités : 100,00 € · 3 opérations bancaires à valider · 1 opération Swile · 2 nouvelles notes de frais · InfoPortage : Fiche de paie octobre 2026');
});

test('in privacy mode the text carries no amount', () => {
	const run = [bank({ operations: 1, credits: [{ label: 'Crédit reçu · Acme Portage', amount: 2345.67 }] }), swile({ credits: [{ label: 'Titres-restaurant crédités', amount: 198 }] })];
	const n = notificationOf(run, true)!;
	const text = `${n.title}\n${n.body}\n${summaryOf(run, true)}`;
	assert.doesNotMatch(text, /€|2345|2 345|198/);
	assert.equal(n.title, 'Crédit reçu · Acme Portage');
	assert.match(plain(notificationOf(run, false)!.title), /2 345,67 €/);
});

test('the largest credits are named, the others counted', () => {
	const credits = [10, 400, 25, 90].map((amount) => ({ label: `Crédit reçu · ${amount}`, amount }));
	const n = notificationOf([bank({ operations: 4, credits })], true)!;
	assert.equal(n.title, 'Crédit reçu · 400');
	assert.deepEqual(n.body.split('\n'), ['Crédit reçu · 90', '2 autres crédits', '4 opérations bancaires à valider']);
});

test('an account to sign in again comes first, is told once, and again only after it read fine', () => {
	const lost: SourceOutcome = { source: 'swile', state: 'failed', signIn: true, error: 'session expirée' };
	const first = newsOf([lost, bank({ operations: 2 })], []);
	const n = notificationOf(first, false)!;
	assert.equal(n.title, 'Swile à reconnecter');
	assert.deepEqual(n.target, { source: 'swile', signIn: true });
	let told = toldAfter([], ['swile', 'bank'], [lost]);
	assert.deepEqual(told, ['swile']);
	assert.deepEqual(newsOf([lost], told), []);
	assert.equal(summaryOf([lost], false), 'Swile à reconnecter');
	told = toldAfter(told, ['crypto'], []);
	assert.deepEqual(told, ['swile']);
	told = toldAfter(told, ['swile'], [swile()]);
	assert.deepEqual(told, []);
	assert.equal(newsOf([lost], told).length, 1);
});

test('several accounts to sign in again share one line, a bank or a meter by its name', () => {
	const run: SourceOutcome[] = [bank({ state: 'failed', signIn: true, who: 'Crédit Mutuel' }), { source: 'lucca', state: 'failed', signIn: true }, { source: 'energy', state: 'failed', signIn: true, who: 'Enedis' }];
	assert.equal(notificationOf(run, false)!.title, 'Crédit Mutuel, Lucca et Enedis à reconnecter');
});

test('runs nobody saw merge into one piece of news per source', () => {
	const morning = [bank({ operations: 2, credits: [{ label: 'Crédit reçu · A', amount: 50 }] }), swile({ operations: 1 })];
	const noon = [bank({ operations: 1 }), { source: 'lucca', state: 'ok', reports: 1 } satisfies SourceOutcome, { source: 'infoportage', state: 'ok', documents: ['Fiche de paie octobre 2026'] } satisfies SourceOutcome];
	const evening = [{ source: 'infoportage', state: 'ok', documents: ['Fiche de paie octobre 2026', 'Note de frais octobre 2026'] } satisfies SourceOutcome, { source: 'swile', state: 'failed', signIn: true } satisfies SourceOutcome];
	const merged = mergeOutcomes(mergeOutcomes(morning, noon), evening);
	assert.deepEqual(merged.map((o) => o.source), ['bank', 'swile', 'lucca', 'infoportage']);
	assert.deepEqual(merged[0], { source: 'bank', state: 'ok', operations: 3, credits: [{ label: 'Crédit reçu · A', amount: 50 }] });
	assert.deepEqual(merged[1], { source: 'swile', state: 'failed', operations: 1, signIn: true });
	assert.deepEqual(merged[3]!.documents, ['Fiche de paie octobre 2026', 'Note de frais octobre 2026']);
	assert.ok(merged.every(hasNews));
	assert.equal(notificationOf(merged, true)!.title, 'Swile à reconnecter');
});

test('a failing source does not hide what the others brought', () => {
	const run: SourceOutcome[] = [{ source: 'wawashi', state: 'failed', error: 'serveur local injoignable' }, bank({ operations: 5 })];
	assert.equal(notificationOf(newsOf(run, []), false)!.title, '5 opérations bancaires à valider');
	assert.equal(summaryOf(run, false), '5 opérations bancaires à valider · lecture impossible : Wawashi');
});

test('fake sources: one that throws is told as failed, the others are read, the silent ones left out', async () => {
	const asked: SourceId[] = [];
	const fakes: Partial<Record<SourceId, () => Promise<SourceOutcome | null>>> = {
		bank: async () => bank({ operations: 2 }),
		swile: async () => {
			throw new Error('Swile ne répond pas');
		},
		wawashi: async () => null,
		lucca: () => Promise.reject(new TypeError('fetch failed')),
		crypto: async () => ({ source: 'crypto', state: 'ok' })
	};
	const read = (id: SourceId) => {
		asked.push(id);
		return fakes[id]?.() ?? Promise.resolve(null);
	};
	const outcomes = await readSources(['bank', 'swile', 'wawashi', 'lucca', 'crypto'], read, (e) => (e instanceof TypeError ? 'serveur local injoignable' : (e as Error).message));
	assert.deepEqual(asked, ['bank', 'swile', 'wawashi', 'lucca', 'crypto']);
	assert.deepEqual(outcomes, [
		{ source: 'bank', state: 'ok', operations: 2 },
		{ source: 'swile', state: 'failed', error: 'Swile ne répond pas' },
		{ source: 'lucca', state: 'failed', error: 'serveur local injoignable' },
		{ source: 'crypto', state: 'ok' }
	]);
	assert.equal(summaryOf(outcomes, false), '2 opérations bancaires à valider · lecture impossible : Swile, Lucca');
	assert.equal(notificationOf(newsOf(outcomes, []), false)!.title, '2 opérations bancaires à valider');
});

test('fake sources over a day: each run reads only what is due, and a run with nothing due reads nothing', async () => {
	const marks: Marks = {};
	const reads: Record<string, number> = {};
	const read = async (id: SourceId): Promise<SourceOutcome | null> => {
		reads[id] = (reads[id] ?? 0) + 1;
		return { source: id, state: 'ok' };
	};
	for (let at = NOW; at < NOW + 24 * HOUR; at += 10 * MIN) {
		const due = dueSources(marks, at);
		await readSources(due, read);
		for (const id of due) marks[id] = at;
	}
	assert.equal(reads.bank, 48);
	assert.equal(reads.swile, 48);
	assert.equal(reads.infoportage, 48);
});

test('the last run reads as the end of a sentence, with its day when it is not today', () => {
	assert.equal(runWhen(NOW, NOW + HOUR), 'à 14:32');
	assert.equal(runWhen(NOW, NOW + 20 * HOUR), 'hier à 14:32');
	assert.equal(runWhen(NOW, NOW + 5 * 24 * HOUR), 'le 12/11 à 14:32');
	assert.equal(lastRunText({ at: NOW, outcomes: [] }, NOW + MIN, false), 'à 14:32 — rien de nouveau');
	assert.equal(lastRunText({ at: NOW, outcomes: [bank({ operations: 1 })] }, NOW + MIN, false), 'à 14:32 — 1 opération bancaire à valider');
});
