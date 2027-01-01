import { test } from 'node:test';
import assert from 'node:assert/strict';
import { perksReview, perkYears } from '../src/lib/perksReview';
import type { Payslip, VoucherCostRatio } from '../src/lib/portage';
import type { ClaimView } from '../src/lib/wawashi';

const RATIO: VoucherCostRatio = { month: '2026-10', beforeTax: 0.5, afterTax: 0.45, taxRate: 10 };
const slip = (mois: string, nombre: number, part: number) => ({ mois, netPaye: 3000, rembFrais: 0, titresRestaurant: { nombre, partSalariale: part, partPatronale: part } }) as unknown as Payslip;
const paidClaim = (id: string, amount: number, paidOn: string): ClaimView => ({ id, date: '2026-09-10', createdAt: '', updatedAt: '', name: 'Aide', amount, status: 'ACCEPTED', advantage: 'HELP', step: 'paid', paidOn });

const INPUT = {
	year: '2026',
	payslips: [slip('2026-09', 20, 100), slip('2026-10', 10, 50), slip('2025-12', 5, 25)],
	cultureCredits: [{ date: '2026-10-13', montant: 500 }, { date: '2025-11-01', montant: 300 }],
	resaleLoss: [{ date: '2026-10-25', amount: 30 }],
	wawashi: [paidClaim('a', 100, '2026-10-22'), paidClaim('b', 40, '2025-12-20'), { ...paidClaim('c', 70, ''), step: 'accepted' as const }],
	ratio: RATIO
};

test('meal vouchers: the employee part costs 1 € for 1 €, only the employer part gains', () => {
	const tr = perksReview(INPUT)!.lines.find((l) => l.kind === 'tr')!;
	assert.deepEqual([tr.value, tr.fromNet, tr.turnover, tr.cost, tr.gain, tr.gainBeforeTax], [300, 150, 150, 217.5, 82.5, 75]);
});

test('culture vouchers: the resale discount lowers the value, the yearly fee adds to the cost', () => {
	const c = perksReview(INPUT)!.lines.find((l) => l.kind === 'culture')!;
	assert.deepEqual([c.value, c.turnover, c.cost, c.gain], [470, 512, 230.4, 239.6]);
});

test('Wawashi: claims paid back that year only, plus 5 % and the yearly fee', () => {
	const w = perksReview(INPUT)!.lines.find((l) => l.kind === 'wawashi')!;
	assert.deepEqual([w.value, w.turnover, w.cost, w.gain], [100, 165, 74.25, 25.75]);
});

test('total, years with something, nothing without a ratio or without benefits', () => {
	const r = perksReview(INPUT)!;
	assert.equal(r.gain, 347.85);
	assert.equal(r.value, 870);
	assert.deepEqual(perkYears(INPUT), ['2026', '2025']);
	assert.equal(perksReview({ ...INPUT, ratio: null }), null);
	assert.equal(perksReview({ ...INPUT, year: '2024' }), null);
});
