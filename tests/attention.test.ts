import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ATTENTION_ORDER, attentionNote, attentionTone, attentionTop, rankAttention, type AttentionInput } from '../src/lib/attention';

/** One alert at a time: the attention queue (#225). */

const none: AttentionInput = { overdue: 0, forecast: null, portage: false, anomaly: 0, envelopes: 0, refunds: 0, sort: 0, dueSoon: 0, stale: false, cash: false, report: false };

test('rankAttention keeps the priority order and drops absent kinds', () => {
	const items = rankAttention({ ...none, sort: 3, dueSoon: 2, stale: true, report: true });
	assert.deepEqual(
		items.map((i) => [i.kind, i.count]),
		[
			['sort', 3],
			['dueSoon', 2],
			['freshness', 1],
			['report', 1]
		]
	);
	assert.deepEqual(rankAttention(none), []);
});

test('an overdue debit outranks everything, a portage alert comes next', () => {
	const items = rankAttention({ ...none, overdue: 1, portage: true, envelopes: 2, sort: 9 });
	assert.deepEqual(
		items.map((i) => i.kind),
		['overdue', 'portage', 'envelopes', 'sort']
	);
	assert.equal(ATTENTION_ORDER[0], 'overdue');
});

test('only the first thing to do is amber, the rest neutral', () => {
	const items = rankAttention({ ...none, sort: 3, dueSoon: 2, cash: true });
	assert.equal(attentionTop(items)?.kind, 'sort');
	assert.equal(attentionTone(items, 'sort'), 'amber');
	assert.equal(attentionTone(items, 'dueSoon'), 'neutral');
	assert.equal(attentionTone(items, 'cash'), 'neutral');
	assert.equal(attentionTone(items, 'overdue'), null);
});

test('the next item takes the amber once the first is handled', () => {
	const before = rankAttention({ ...none, sort: 3, dueSoon: 2 });
	const after = rankAttention({ ...none, sort: 0, dueSoon: 2 });
	assert.equal(attentionTone(before, 'dueSoon'), 'neutral');
	assert.equal(attentionTone(after, 'dueSoon'), 'amber');
});

test('a report to read is accent and never the amber item', () => {
	const items = rankAttention({ ...none, report: true });
	assert.equal(attentionTop(items), null);
	assert.equal(attentionTone(items, 'report'), 'accent');
	assert.equal(attentionNote(items, 'report'), null);
	const mixed = rankAttention({ ...none, report: true, dueSoon: 1 });
	assert.equal(attentionTop(mixed)?.kind, 'dueSoon');
});

test('attentionNote says why the first comes first and where the others stand', () => {
	const items = rankAttention({ ...none, envelopes: 1, sort: 4, stale: true });
	assert.match(attentionNote(items, 'envelopes')!, /^En premier : une enveloppe est dépassée/);
	assert.match(attentionNote(items, 'sort')!, /^2e dans la file, après « une enveloppe est dépassée ce mois »/);
	assert.match(attentionNote(items, 'freshness')!, /^3e dans la file/);
	assert.equal(attentionNote(items, 'cash'), null);
});

test('a projected overdraft comes right after a late debit, an unusual amount after the portage alert', () => {
	const items = rankAttention({ ...none, overdue: 1, forecast: '2026-11-27', portage: true, anomaly: 2, envelopes: 1 });
	assert.deepEqual(
		items.map((i) => [i.kind, i.count]),
		[
			['overdue', 1],
			['forecast', 1],
			['portage', 1],
			['anomaly', 2],
			['envelopes', 1]
		]
	);
	const alone = rankAttention({ ...none, forecast: '2026-11-27', sort: 3 });
	assert.equal(attentionTone(alone, 'forecast'), 'amber');
	assert.equal(attentionTone(alone, 'sort'), 'neutral');
	assert.match(attentionNote(alone, 'forecast')!, /^En premier : le solde prévu passe sous zéro/);
	assert.equal(attentionTone(rankAttention({ ...none, forecast: null, anomaly: 0 }), 'anomaly'), null);
});
