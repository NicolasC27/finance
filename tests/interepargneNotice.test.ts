import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interepargneNotice, interepargneSituation } from '../src/lib/interepargneNotice';

const eur = (value: number) => ({ value, currencyCode: 'EUR' });
const fund = (label: string, nav: number, parts: { date?: string; available?: boolean; units: number; amount: number }[], perf = 2.5) => ({
	id: label,
	type: 'FUND',
	label,
	levelOfRisk: 3,
	percentagePerformance1year: perf,
	lastValue: { date: '2026-11-06', amount: eur(nav) },
	units: parts.reduce((s, p) => s + p.units, 0),
	amount: eur(parts.reduce((s, p) => s + p.amount, 0)),
	availabilities: parts.map((p) => ({ ...(p.date ? { availabilityDate: p.date } : {}), available: p.available ?? false, units: p.units, amount: eur(p.amount), gainsOrLossesAmount: eur(1), origins: [] }))
});

const ANSWER = {
	items: [
		{
			family: 'PER',
			code: 'PERCOI',
			displayableProductCode: 'PERCOL',
			amount: eur(1500),
			compartments: [
				{ type: 'EMPLOYEE_SAVINGS', amount: eur(1000), investmentOptions: [fund('SELECTION DORVAL GLOBAL CONVICTIONS I', 100, [{ units: 6, amount: 600 }]), fund('CAP ISR MONETAIRE R', 10, [{ units: 40, amount: 400 }])] },
				{ type: 'VOLUNTARY_INVESTMENT', amount: eur(500), subCompartments: [{ type: 'PER_INVESTMENTS', amount: eur(500), investmentOptions: [fund('CAP ISR MONETAIRE R', 10, [{ units: 50, amount: 500 }])] }] }
			]
		},
		{
			family: 'PEE',
			code: 'PEI',
			displayableProductCode: 'PEI',
			amount: eur(2500),
			compartments: [
				{
					type: 'EMPLOYEE_SAVINGS',
					amount: eur(2000),
					investmentOptions: [
						fund('CAP ISR RENDEMENT R', 20, [
							{ date: '2029-06-01', units: 50, amount: 1000 },
							{ date: '2031-06-01', units: 25, amount: 500 }
						]),
						fund('CAP ISR ACTIONS EUROPE R', 50, [{ available: true, units: 10, amount: 500 }], -4)
					]
				},
				{ type: 'VOLUNTARY_INVESTMENT', amount: eur(500), subCompartments: [{ type: 'PEE_INVESTMENTS', amount: eur(500), investmentOptions: [fund('CAP ISR RENDEMENT R', 20, [{ date: '2029-06-01', units: 25, amount: 500 }])] }] }
			]
		}
	],
	additionalInformation: { date: '2026-11-09', amount: eur(4000), gainsOrLossesAmount: eur(350), lockedInAmount: eur(3500), availableAmount: eur(500) }
};

test('interepargne: the savings answer becomes the notice of the card', () => {
	const notice = interepargneNotice(ANSWER)!;
	assert.equal(notice.total, 4000);
	assert.equal(notice.totalPei, 2500);
	assert.equal(notice.totalPercol, 1500);
	assert.equal(notice.valuedAt, '2026-11-09');
	assert.deepEqual(
		notice.holdings.map((h) => [h.plan, h.fund, h.availableAt, h.shares, h.amount]),
		[
			['PEI', 'CAP ISR ACTIONS EUROPE R', '2026-11-09', 10, 500],
			['PEI', 'CAP ISR RENDEMENT R', '2029-06-01', 75, 1500],
			['PEI', 'CAP ISR RENDEMENT R', '2031-06-01', 25, 500],
			['PERCOL', 'CAP ISR MONETAIRE R', 'retraite', 90, 900],
			['PERCOL', 'SELECTION DORVAL GLOBAL CONVICTIONS (PART I)', 'retraite', 6, 600]
		],
		'one holding per fund and date; the same fund under two compartments is added up; the Dorval label is the notices’ one'
	);
	assert.equal(notice.holdings.reduce((s, h) => s + h.amount, 0), 4000, 'nothing counted twice');
	assert.equal(notice.holdings[0]!.perfY, -4);
	assert.equal(notice.holdings[1]!.shareValue, 20);
	assert.equal(notice.holdings[1]!.valuedAt, '2026-11-06');
	assert.deepEqual(notice.stats, { candidates: 5, matched: 5 });
});

test('interepargne: the situation is the total and what was paid in', () => {
	assert.deepEqual(interepargneSituation(ANSWER), { date: '2026-11-09', total: 4000, invested: 3650 });
	assert.equal(interepargneSituation({ additionalInformation: { date: '2026-11-09', amount: eur(10) } }), null, 'no gains given: nothing guessed');
});

test('interepargne: an answer that is not one gives nothing', () => {
	assert.equal(interepargneNotice(null), null);
	assert.equal(interepargneNotice({ items: [] }), null);
	assert.equal(interepargneNotice({ items: [], additionalInformation: { date: '2026-11-09', amount: eur(0) } }), null);
	assert.equal(interepargneNotice({ items: [{ family: 'PEE', amount: eur(5), compartments: [{ investmentOptions: [{ label: 'X', availabilities: [{ units: 1 }] }] }] }], additionalInformation: { date: '2026-11-09' } }), null, 'a part without an amount is skipped');
	const unknown = interepargneNotice({ items: [{ family: 'PEE', amount: eur(5), compartments: [{ investmentOptions: [{ label: 'Fonds Nouveau', availabilities: [{ units: 1, amount: eur(5) }] }] }] }], additionalInformation: { date: '2026-11-09' } })!;
	assert.deepEqual([unknown.holdings[0]!.fund, unknown.holdings[0]!.availableAt, unknown.total], ['FONDS NOUVEAU', 'inconnue', 5]);
});
