import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entryToTransaction, krakenKnown, krakenParisDay, parseKrakenLedgerText } from '../src/lib/csvKraken';

test('Kraken UTC times become Paris days (winter and summer time)', () => {
	assert.equal(krakenParisDay('2026-10-31 23:30:00'), '2026-11-01');
	assert.equal(krakenParisDay('2026-07-01 22:30:00'), '2026-07-02');
	assert.equal(krakenParisDay('2026-07-01 21:30:00'), '2026-07-01');
	assert.equal(krakenParisDay('nope'), null);
});

test('a ledger row stored on its UTC day is not imported again on its Paris day', () => {
	const text = 'txid,refid,time,type,subtype,aclass,wallet,asset,wallet2,amount,fee,balance\nLX1,R1,2026-10-31 23:30:00,krakcard,spend,currency,spot,EUR,,-12.50,0,100\n';
	const r = parseKrakenLedgerText(text);
	const tx = r.transactions[0]!;
	assert.equal(tx.booking_date, '2026-11-01');
	const storedUtc = { ...entryToTransaction(r.entries[0]!)!, booking_date: '2026-10-31', value_date: '2026-10-31' };
	assert.deepEqual(krakenKnown([tx], [storedUtc]), { kept: [], skipped: 1 });
	assert.equal(krakenKnown([tx], []).kept.length, 1);
});
