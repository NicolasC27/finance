import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardCost, closeMove, dayContributions, portfolioMoves, positionsOnDay, replayTwin, saleSplit, topMoves } from '../src/lib/cryptoInsights.ts';
import { cardFundings, portfolioFlows } from '../src/lib/krakenPerf.ts';
import type { KrakenLedgerEntry } from '../src/lib/csvKraken.ts';

const row = (refid: string, date: string, type: string, subtype: string, asset: string, amount: number, fee = 0): KrakenLedgerEntry => ({ txid: `${refid}-${asset}-${amount}`, refid, at: `${date} 12:00:00`, date, type, subtype, asset, amount, fee, balance: 0 });
const days = ['2026-01-01', '2026-01-02', '2026-01-03'];

test('kept in euros, a twin never gains or loses', () => {
	const twin = replayTwin(days, [1000, 1500, 700], [{ date: '2026-01-01', eur: 1000 }, { date: '2026-01-03', eur: -300 }], { kind: 'flat' });
	assert.deepEqual(twin.values, [1000, 1000, 700]);
	assert.equal(twin.gain, 0);
});

test('a BTC twin buys at the price of each deposit', () => {
	const twin = replayTwin(days, [100, 100, 100], [{ date: '2026-01-01', eur: 100 }], { kind: 'units', prices: [10, 20, 40] });
	assert.deepEqual(twin.values, [100, 200, 400]);
	assert.equal(twin.gain, 300);
});

test('a deposit before the first known price waits as cash', () => {
	const twin = replayTwin(days, [100, 100, 100], [{ date: '2026-01-01', eur: 100 }], { kind: 'units', prices: [null, 20, 40] });
	assert.deepEqual(twin.values, [100, 100, 200]);
});

test('a withdrawal takes the same share as in the real portfolio', () => {
	const twin = replayTwin(days, [1000, 1000, 500], [{ date: '2026-01-01', eur: 1000 }, { date: '2026-01-03', eur: -500 }], { kind: 'units', prices: [10, 10, 20] });
	assert.equal(twin.final, 1000);
	assert.equal(twin.withdrawn, 1000);
	assert.equal(twin.gain, 1000);
});

test('a twin survives withdrawing more than was deposited', () => {
	const twin = replayTwin(days, [100, 900, 0], [{ date: '2026-01-01', eur: 100 }, { date: '2026-01-03', eur: -900 }], { kind: 'flat' });
	assert.equal(twin.final, 0);
	assert.equal(twin.gain, 0);
});

test('savings grow at the rate of each day', () => {
	const twin = replayTwin(days, [1000, 1000, 1000], [{ date: '2026-01-01', eur: 1000 }], { kind: 'rate', rateOf: () => 36.5 });
	assert.deepEqual(twin.values, [1000, 1001, 1002]);
});

test('flows follow the rows of the performance', () => {
	const flows = portfolioFlows([row('a', '2026-01-01', 'deposit', '', 'EUR', 1000), row('b', '2026-01-02', 'withdrawal', '', 'EUR', -200), row('c', '2026-01-03', 'transfer', 'useraccounttransfer', 'EUR', -50), row('d', '2026-01-04', 'deposit', '', 'BTC', 2), row('e', '2026-01-05', 'staking', '', 'ETH', 3)], () => 10);
	assert.deepEqual(flows.map((f) => f.eur), [1000, -200, -50, 20]);
});

test('today splits by asset and names the main contributor', () => {
	const day = dayContributions([{ symbol: 'BTC', eur: 110, change24h: 10 }, { symbol: 'ETH', eur: 90, change24h: -10 }, { symbol: 'SOL' }]);
	assert.equal(day.total, 0);
	assert.equal(dayContributions([{ symbol: 'BTC', eur: 110, change24h: 10 }, { symbol: 'ETH', eur: 95, change24h: -5 }]).top?.symbol, 'BTC');
	assert.deepEqual(dayContributions([]).top, null);
});

test('positions on a past day use that day balances, prices and cost', () => {
	const entries = [row('t', '2026-01-01', 'trade', 'tradespot', 'EUR', -100), row('t', '2026-01-01', 'trade', 'tradespot', 'BTC', 1), row('u', '2026-01-05', 'trade', 'tradespot', 'EUR', -900), row('u', '2026-01-05', 'trade', 'tradespot', 'BTC', 1)];
	const history = [{ date: '2026-01-01', asset: 'BTC', balance: 1 }, { date: '2026-01-05', asset: 'BTC', balance: 2 }, { date: '2026-01-01', asset: 'EUR', balance: 5 }];
	assert.deepEqual(positionsOnDay('2026-01-03', history, entries, () => 300), [{ symbol: 'BTC', qty: 1, eur: 300, gain: 200, part: 100 }]);
	assert.equal(positionsOnDay('2026-01-06', history, entries, () => 300)[0]!.qty, 2);
});

test('moves are grouped by day and kind, the largest kept', () => {
	const moves = portfolioMoves([row('t', '2026-01-01', 'trade', 'tradespot', 'EUR', -100), row('t', '2026-01-01', 'trade', 'tradespot', 'BTC', 1), row('u', '2026-01-01', 'spend', '', 'EUR', -50), row('u', '2026-01-01', 'receive', '', 'BTC', 1), row('d', '2026-01-02', 'deposit', '', 'EUR', 500), row('s', '2026-01-03', 'trade', 'tradespot', 'BTC', -1), row('s', '2026-01-03', 'trade', 'tradespot', 'EUR', 80)]);
	assert.deepEqual(moves, [{ iso: '2026-01-01', label: 'Achat BTC', eur: 150, asset: 'BTC' }, { iso: '2026-01-02', label: 'Dépôt', eur: 500 }, { iso: '2026-01-03', label: 'Vente BTC', eur: 80, asset: 'BTC' }]);
	assert.deepEqual(topMoves(moves, '2026-01-02', 1).map((m) => m.label), ['Dépôt']);
});

test('a sale in percent adds up and leaves a new split', () => {
	const split = saleSplit([{ symbol: 'BTC', eur: 600 }, { symbol: 'ETH', eur: 400 }], { BTC: 50 });
	assert.equal(split.total, 300);
	assert.deepEqual(split.rows.map((r) => [r.symbol, r.before, Math.round(r.after)]), [['BTC', 60, 43], ['ETH', 40, 57]]);
	assert.equal(saleSplit([{ symbol: 'BTC', eur: 600 }], { BTC: 100 }).rows[0]!.after, 0);
});

test('card funding keeps euros sent and coins converted apart', () => {
	const fundings = cardFundings([row('a', '2026-01-01', 'transfer', 'useraccounttransfer', 'EUR', -100), row('b', '2026-01-02', 'spend', 'kardconversion', 'BTC', -0.5), row('b', '2026-01-02', 'receive', 'kardconversion', 'EUR', 50)]);
	assert.deepEqual(fundings, [{ date: '2026-01-01', eur: 100 }, { date: '2026-01-02', eur: 50, asset: 'BTC', qty: 0.5 }]);
});

test('the card cost compares with today, euros as if bought in BTC', () => {
	const now = (a: string) => ({ BTC: 300, ETH: 10 })[a];
	const cost = cardCost([{ date: '2026-01-01', eur: 100 }, { date: '2026-01-02', eur: 50, asset: 'BTC', qty: 0.5 }], () => 100, now);
	assert.deepEqual(cost, { sent: 150, today: 450, count: 2, allConverted: false });
	assert.equal(cardCost([{ date: '2026-01-01', eur: 100 }], () => undefined, () => undefined), null);
});

test('the move of a day needs the daily close of that day and of the day before', () => {
	const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
	const series = [{ t: at('2026-01-01'), close: 100 }, { t: at('2026-01-02'), close: 110 }, { t: at('2026-01-05'), close: 99 }];
	assert.equal(Math.round(closeMove(series, '2026-01-02')! * 100) / 100, 10);
	assert.equal(closeMove(series, '2026-01-05'), null);
	assert.equal(closeMove(series, '2026-01-01'), null);
	assert.equal(closeMove(series, '2026-01-03'), null);
	assert.equal(closeMove(undefined, '2026-01-02'), null);
});
