import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayEndBalances, foldedRows, keyHash, merchantFolds, merchantTable, monthChanges, pairId, searchDigest, shiftMonth, suspectDuplicates, unseenKeys } from '../src/lib/txInsights';
import type { Transaction } from '../src/lib/types';
import { paymentMethod } from '../src/lib/paymentMethod';
import { amazonParts, biggestPart, expandSplit, restOf, validParts } from '../src/lib/splits';
import { pairPaypal, shopLabel } from '../src/lib/paypal';
import { railMarks } from '../src/lib/dateRail';
import { highlightTerm, matchesText, parseTextQuery } from '../src/lib/searchText';
import { cardTowns, shortLabel } from '../src/lib/readableLabel';
import { txKey } from '../src/lib/categories';

const op = (date: string, amount: number, label = 'X', account = 'cm-1'): Transaction => ({ transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' }, booking_date: date, value_date: date, remittance_information: [label], credit_debit_indicator: amount < 0 ? 'DBIT' : 'CRDT', source: 'cm-csv', account });
const counted = () => true;
const keyOf = (tx: Transaction) => tx.remittance_information[0]!;

test('end-of-day balance: current balance minus what was booked after each day', () => {
	const txs = [op('2026-11-05', -20), op('2026-11-05', -10), op('2026-11-03', 500), op('2026-11-01', -40), op('2026-11-04', -99, 'X', 'other'), { ...op('', -5), value_date: '' }];
	const b = dayEndBalances(txs, 'cm-1', 1000);
	assert.equal(b.get('2026-11-05'), 1000);
	assert.equal(b.get('2026-11-03'), 1030);
	assert.equal(b.get('2026-11-01'), 530);
	assert.equal(b.has('2026-11-04'), false);
});

test('folds: a merchant seen 3 times folds into its latest row, refunds and rare ones stay', () => {
	const rows = [op('2026-11-05', -30, 'CARREFOUR'), op('2026-11-04', -5, 'CAFE'), op('2026-11-03', -20, 'CARREFOUR'), op('2026-11-02', 12, 'CARREFOUR'), op('2026-11-01', -10, 'CARREFOUR'), op('2026-11-01', -4, 'CAFE')];
	const byTx = merchantFolds(rows, keyOf, (tx) => tx.credit_debit_indicator === 'DBIT');
	const fold = byTx.get(rows[0]!)!;
	assert.equal(fold.count, 3);
	assert.equal(fold.total, -60);
	assert.equal(fold.rep, rows[0]);
	assert.equal(byTx.has(rows[1]!), false);
	assert.deepEqual(foldedRows(rows, byTx, new Set()).map((t) => t.booking_date), ['2026-11-05', '2026-11-04', '2026-11-02', '2026-11-01']);
	assert.equal(foldedRows(rows, byTx, new Set(['CARREFOUR'])).length, 6);
});

test('search digest: net, spend per month over the span, biggest and last', () => {
	const d = searchDigest([op('2026-09-10', -30), op('2026-11-02', -60), op('2026-11-04', 10)], counted);
	assert.equal(d.count, 3);
	assert.equal(d.net, -80);
	assert.equal(d.spend, 90);
	assert.equal(d.months, 3);
	assert.equal(d.perMonth, 30);
	assert.deepEqual(d.biggest, { amount: 60, date: '2026-11-02' });
	assert.equal(d.last, '2026-11-04');
});

test('unseen keys: none on the first visit, the new ones after', () => {
	assert.equal(unseenKeys(['a', 'b'], null).size, 0);
	assert.deepEqual([...unseenKeys(['a', 'b'], new Set([keyHash('a')]))], ['b']);
	assert.notEqual(keyHash('a'), keyHash('b'));
});

test('month changes: new, up and gone merchants, the current month up to today', () => {
	assert.equal(shiftMonth('2026-01', -1), '2025-12');
	const txs = [
		op('2026-08-15', -10, 'NETFLIX'), op('2026-09-15', -10, 'NETFLIX'), op('2026-10-15', -10, 'NETFLIX'),
		op('2026-08-02', -9, 'DEEZER'), op('2026-09-02', -9, 'DEEZER'),
		op('2026-10-03', -40, 'UBER'), op('2026-11-04', -120, 'UBER'), op('2026-10-20', -200, 'UBER'),
		op('2026-11-03', -55, 'NOUVEAU'), op('2026-05-01', -5, 'ANCIEN'), op('2026-11-02', -5, 'ANCIEN')
	];
	const c = monthChanges(txs, '2026-11', '2026-11-06', keyOf, counted);
	assert.equal(c.upTo, 6);
	assert.deepEqual(c.fresh.map((x) => x.key), ['NOUVEAU']);
	assert.deepEqual(c.up.map((x) => [x.key, x.amount, x.previous]), [['UBER', 120, 40]]);
	assert.deepEqual(c.gone.map((x) => x.key), ['DEEZER']);
	const later = monthChanges(txs, '2026-11', '2026-11-25', keyOf, counted);
	assert.deepEqual(later.gone.map((x) => x.key).sort(), ['DEEZER', 'NETFLIX']);
	assert.equal(later.up.length, 0);
});


test('payment method from real label shapes', () => {
	const m = (label: string, extra: Partial<Transaction> = {}) => paymentMethod({ ...op('2026-11-01', -10, label), ...extra });
	assert.deepEqual(m('PAIEMENT CB 0101 12,00 USD MIDJOURNEY INC. CA'), { method: 'carte' });
	assert.deepEqual(m('PAIEMENT PSC 0302 LYON MONOPRIX'), { method: 'carte', detail: 'sans contact' });
	assert.deepEqual(m('PAIEMENT MOB 0302 LYON'), { method: 'carte', detail: 'paiement mobile' });
	assert.equal(m('CARTE 2345 0110 UBER___*EATS')?.method, 'carte');
	assert.equal(m('PRLV SEPA ALTERNA CATP PRE000000123')?.method, 'prelevement');
	assert.equal(m('ECH PRET CONSO 00001')?.method, 'prelevement');
	assert.deepEqual(m('VIR INST M DUPONT'), { method: 'virement', detail: 'instantané' });
	assert.equal(m('RETRAIT DAB 0107 POITIERS')?.method, 'retrait');
	assert.equal(m('REM CHQ REF15589-16518 00')?.method, 'cheque');
	assert.equal(m('Ubisoft', { account: 'krak-card', source: 'krak-pdf' })?.method, 'carte');
	assert.equal(m('Riot Games Limited', { account: 'paypal-12345678901', source: 'bank-api' })?.method, 'paypal');
	assert.equal(m('KRAKEN DEPOSIT', { source: 'kraken-csv', account: 'kraken' }), null);
	assert.equal(m('HAMEAUX CENTRE'), null);
});

test('split: parts add up to the amount, the last takes the rest, budget lines told apart', () => {
	const tx = op('2026-11-02', -85, 'CARREFOUR');
	const parts = [{ amount: 60, category: 'alimentation' as const }, { amount: 25, category: 'loisirs' as const }];
	assert.equal(validParts(parts, -85), true);
	assert.equal(validParts([parts[0]!], -85), false);
	assert.equal(validParts([{ amount: 60, category: 'alimentation' }, { amount: 20, category: 'loisirs' }], -85), false);
	assert.equal(restOf(85, [60.1]), 24.9);
	assert.equal(biggestPart(parts).category, 'alimentation');
	const lines = expandSplit(tx, parts);
	assert.deepEqual(lines.map((l) => [l.transaction_amount.amount, l.virtual_category, l.credit_debit_indicator]), [['60.00', 'alimentation', 'DBIT'], ['25.00', 'loisirs', 'DBIT']]);
	assert.notEqual(txKey(lines[0]!), txKey(lines[1]!));
	assert.notEqual(txKey(lines[0]!), txKey(tx));
});

test('paypal: a purchase pairs with the card debit of the same amount 1 day before to 5 after', () => {
	const pp = (date: string, amount: number, shop: string) => ({ ...op(date, amount, shop, 'paypal-00012345678'), source: 'bank-api' as const });
	const purchases = [pp('2026-08-20', -14.99, 'Google Payment Ireland Ltd.'), pp('2026-08-23', -17.99, 'Google Payment Ireland Limited'), pp('2026-07-16', -30, 'Riot Games Limited')];
	const krak = [op('2026-08-22', -14.99, 'CARTE KRAK PayPal PAY5TEV', 'krak-card'), op('2026-08-25', -17.99, 'CARTE KRAK PayPal PAYCIBD', 'krak-card'), op('2026-08-10', -14.99, 'CARTE KRAK PayPal PAYOLD', 'krak-card')];
	const { purchaseOf, mirrors } = pairPaypal([...purchases, ...krak]);
	assert.equal(purchaseOf.get(krak[0]!), purchases[0]);
	assert.equal(purchaseOf.get(krak[1]!), purchases[1]);
	assert.equal(purchaseOf.has(krak[2]!), false);
	assert.equal(mirrors.has(purchases[2]!), false);
	assert.equal(mirrors.size, 2);
	assert.equal(shopLabel(purchases[0]!), 'Google Payment');
	assert.equal(shopLabel(purchases[2]!), 'Riot Games');
});

test('date rail: month starts with the year at January, big spends', () => {
	const r = railMarks([{ date: '2026-02-03', amount: -20 }, { date: '2026-01-20', amount: -250 }, { date: '2026-01-02', amount: -10 }, { date: '2025-12-30', amount: 40 }]);
	assert.deepEqual(r.months, [{ index: 0, label: 'févr.', year: false }, { index: 1, label: '2026', year: true }, { index: 3, label: 'déc.', year: false }]);
	assert.deepEqual(r.big, [{ index: 1 }]);
});

test('duplicates: same account, merchant and amount within 2 days; dismissed pairs and small ones left out', () => {
	const a = op('2026-10-01', -42.5, 'UBER'), b = op('2026-10-02', -42.5, 'UBER'), c = op('2026-10-09', -42.5, 'UBER');
	const small = [op('2026-10-01', -2.5, 'CAFE'), op('2026-10-01', -2.5, 'CAFE')];
	const other = op('2026-10-02', -42.5, 'UBER', 'cm-2');
	const id = (t: Transaction) => t.booking_date + t.account;
	const d = suspectDuplicates([a, b, c, other, ...small], keyOf, id, new Set());
	assert.equal(d.get(a), b);
	assert.equal(d.get(b), a);
	assert.equal(d.has(c), false);
	assert.equal(d.has(other), false);
	assert.equal(d.has(small[0]!), false);
	assert.equal(suspectDuplicates([a, b], keyOf, id, new Set([pairId(id(b), id(a))])).size, 0);
});

test('merchant table: spending net of refunds, count, average, 12 months, biggest first', () => {
	const hist = [op('2026-11-02', -30, 'LIDL'), op('2026-11-05', -50, 'LIDL'), op('2026-11-06', 10, 'LIDL'), op('2026-10-10', -40, 'LIDL'), op('2026-11-03', -100, 'FNAC'), op('2026-11-04', 2000, 'SALAIRE'), op('2025-10-01', -5, 'LIDL')];
	const period = hist.filter((t) => t.booking_date >= '2026-11-01');
	const rows = merchantTable(period, hist, keyOf, counted, '2026-11-06');
	assert.deepEqual(rows.map((r) => [r.key, r.spend, r.count, r.average, r.last]), [['FNAC', 100, 1, 100, '2026-11-03'], ['LIDL', 70, 2, 35, '2026-11-06']]);
	assert.deepEqual(rows[1]!.months.slice(-2), [40, 70]);
	assert.equal(rows[1]!.months[0], 0);
});

test('amazon parts: one per category in proportion, the last takes the rest', () => {
	const classify = (n: string) => (/cable/i.test(n) ? ('logement' as const) : /livre/i.test(n) ? ('loisirs' as const) : null);
	assert.deepEqual(amazonParts([{ name: 'Cable USB', amount: 20 }, { name: 'Livre', amount: 100 }], -114, classify, 'loisirs'), [{ category: 'loisirs', amount: 95 }, { category: 'logement', amount: 19 }]);
	assert.equal(amazonParts([{ name: 'Livre A', amount: 10 }, { name: 'Livre B', amount: 12 }], -22, classify, 'loisirs'), null);
});

test('search text: amounts, exclusion, alternatives and phrases', () => {
	const q = (s: string) => parseTextQuery(s)!;
	assert.equal(matchesText('lyon lidl', 63.23, q('63,23')), true);
	assert.equal(matchesText('lyon lidl', 63.24, q('63,23')), false);
	assert.equal(matchesText('lyon lidl', 63.9, q('63')), true);
	assert.equal(matchesText('carte 2345 uber', 12, q('2345')), true);
	assert.equal(matchesText('uber eats', 20, q('-uber')), false);
	assert.equal(matchesText('lyon lidl', 20, q('lidl | carrefour')), true);
	assert.equal(matchesText('lyon carrefour', 20, q('lidl ou carrefour')), true);
	assert.equal(matchesText('lyon monoprix', 20, q('lidl|carrefour')), false);
	assert.equal(matchesText('lyon lidl', 20, q('lidl | carrefour -lyon')), false);
	assert.equal(matchesText('lyon carrefour', 20, q('lidl | carrefour -2025')), true);
	assert.equal(matchesText('remise 2025', 20, q('-2025')), false);
	assert.equal(matchesText('bistrot du coin', 9, q('"bistrot du coin"')), true);
	assert.equal(matchesText('bistrot coin du', 9, q('"bistrot du coin"')), false);
	assert.deepEqual(q('Où'), { alternatives: [[{ text: 'ou' }]], exclude: [] });
	assert.equal(highlightTerm(q('63 lidl')), 'lidl');
	assert.equal(parseTextQuery('  '), null);
});

test('short labels: towns read from card labels, legal forms dropped, brands kept', () => {
	const towns = cardTowns(['PAIEMENT CB 0302 LYON MONOPRIX CARTE 1234', 'PAIEMENT PSC 0402 LYON LIDL CARTE 1234', 'PAIEMENT CB 0502 PARIS AMAZON EU SARL', 'PAIEMENT CB 0602 PARIS SNCF CONNECT', 'PAIEMENT CB 0702 SAN FRANCISCO ANTHROPIC', 'PAIEMENT CB 0802 SAN FRANCISCO OPENAI', 'PAIEMENT CB 0902 AMAZON PRIME', 'PRLV SEPA FREE MOBILE']);
	assert.deepEqual([...towns].sort(), ['LYON', 'PARIS', 'SAN FRANCISCO']);
	assert.equal(shortLabel('Lyon LIDL', towns), 'LIDL');
	assert.equal(shortLabel('Paris Amazon Eu SARL', towns), 'Amazon');
	assert.equal(shortLabel('San Francisco Anthropic Claude', towns), 'Anthropic Claude');
	assert.equal(shortLabel('Singapore Ai Tools Pte', towns), 'Singapore Ai Tools');
	assert.equal(shortLabel('Lyon', towns), 'Lyon');
	assert.equal(shortLabel('Free Mobile', towns), 'Free Mobile');
});
