import { test } from 'node:test';
import assert from 'node:assert/strict';
import { krakLeftOut, matchesKrakActivitiesHeader, parseKrakActivitiesCsv } from '../src/lib/csvKrak';
import { detectFile } from '../src/lib/importDetection';
import { groupRowErrors } from '../src/lib/importMapper';

const HEAD = '"Date (UTC)","Type","Subtype","Asset","Asset Name","Wallet","Amount","Price (EUR)","Fee","Fee (EUR)","Value (EUR)","Counter party","Reference"';
const CSV = [
	HEAD,
	'"2026-09-30 23:58:36","Earn","Reward","BTC","Bitcoin","Everyday",0.0000000005,"73,685.9034",0,0,0.0000,"","E1"',
	'"2026-10-01 02:21:40","Krak Card","Card Payment","EUR","Euro","Everyday",-12.9900,1,0,0,-12.9900,"YouTube","PAY1"',
	'"2026-10-01 02:21:44","Krak Card","Cashback Reward","BTC","Bitcoin","Everyday",0.0000025791,"74,904.6153",0,0,0.1932,"YouTube","PAY2"',
	'"2026-10-04 10:47:57","Trade","Buy","ATOM","Cosmos","Everyday",-7.3,1.5571,0,0,-11.3938,"Le Trait","T1"',
	'"2026-10-09 10:04:28","Transfer","","MINA","Mina","Everyday","2,842.1202216854",0.0703,0,0,199.9349,"WMWS","T2"',
	'"2026-10-12 02:27:00","Krak Card","Refund","EUR","Euro","Everyday",5.5000,1,0,0,5.5000,"PayPal","PAY3"'
].join('\n');

test('only the EUR card payments and refunds become operations, on the Krak card', () => {
	const r = parseKrakActivitiesCsv(CSV);
	assert.equal(r.transactions.length, 2);
	assert.deepEqual(r.transactions.map((t) => [t.booking_date, t.credit_debit_indicator, t.transaction_amount.amount, t.account, t.source]), [['2026-10-01', 'DBIT', '12.99', 'krak-card', 'krak-pdf'], ['2026-10-12', 'CRDT', '5.50', 'krak-card', 'krak-pdf']]);
	assert.deepEqual(r.transactions[0]!.remittance_information, ['CARTE KRAK YouTube', 'PAY1']);
	assert.equal(r.month, '2026-10');
	assert.deepEqual(r.errors, []);
});

test('the left-out lines are named', () => {
	assert.match(krakLeftOut(parseKrakActivitiesCsv(CSV).activities), /^4 lignes .* 1 cashback, 1 conversions crypto, 1 gains Earn, 1 transferts/);
});

test('an unreadable row is reported with its file line', () => {
	assert.deepEqual(parseKrakActivitiesCsv(`${HEAD}\n"oops","Krak Card","Card Payment","EUR","Euro","Everyday",-1,1,0,0,-1,"X","R"`).errors, ['Ligne 2 : date ou valeur illisible']);
});

test('card operations over two months give no single month', () => {
	const csv = `${HEAD}\n"2026-09-30 10:00:00","Krak Card","Card Payment","EUR","Euro","Everyday",-1,1,0,0,-1,"X","R1"\n"2026-10-01 10:00:00","Krak Card","Card Payment","EUR","Euro","Everyday",-1,1,0,0,-1,"X","R2"`;
	assert.equal(parseKrakActivitiesCsv(csv).month, '');
});

test('the header is recognised, and so is the file', () => {
	assert.equal(matchesKrakActivitiesHeader(['Date', 'Libellé', 'Montant']), false);
	assert.deepEqual(detectFile('krak.csv', new TextEncoder().encode(CSV).buffer as ArrayBuffer), { famille: 'krak-csv', cible: 'transactions' });
});

test('refused rows are grouped by reason, quoted values left out', () => {
	const g = groupRowErrors(['Ligne 2 : libellé manquant, ligne ignorée', 'Ligne 9 : montant illisible (« abc »), ligne ignorée', 'Ligne 29 : libellé manquant, ligne ignorée', 'Autre chose']);
	assert.deepEqual(g.groups, [{ reason: 'Libellé manquant', lines: [2, 29] }, { reason: 'Montant illisible', lines: [9] }]);
	assert.deepEqual(g.other, ['Autre chose']);
});
