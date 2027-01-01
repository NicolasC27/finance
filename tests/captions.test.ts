import { test } from 'node:test';
import assert from 'node:assert/strict';
import { biggestSpend, cryptoCaption, cryptoDayCaption, envelopesCaption, listCaption, monthCaption, monthSavingsCaption, projectionCaption, savingsCaption, scheduleCaption, spentTeaser } from '../src/lib/captions';
import { carCaption } from '../src/lib/captions';
import { maskAmounts, setPrivacySource } from '../src/lib/format';
import { listLabel } from '../src/lib/merchantSearch';
import type { Transaction } from '../src/lib/types';

/** Magazine captions (#229): sentences built from the figures only, clauses dropped without data. */

const nbsp = (s: string) => s.replace(/ | /g, ' ');

test('monthCaption names the month, the top category, the biggest expense and the comparison at the same day', () => {
	const text = monthCaption({
		monthName: 'octobre',
		closed: false,
		cutoffDay: 3,
		spent: 178.33,
		previousSpent: 76.8,
		previousMonthName: 'septembre',
		topCategory: { label: 'Alimentation', amount: 63.23 },
		biggest: { label: 'Lyon LIDL', amount: 63.23 }
	});
	assert.equal(nbsp(text!), 'Tu as dépensé 178 € au 3 octobre, surtout en Alimentation (63 €) ; la plus grosse dépense : Lyon LIDL, 63,23 € ; 132 % de plus qu’au 3 septembre.');
});

test('monthCaption on a closed month without history keeps one clause, and nothing without spending', () => {
	assert.equal(nbsp(monthCaption({ monthName: 'mars', closed: true, cutoffDay: null, spent: 1200, previousSpent: null, previousMonthName: null, topCategory: null, biggest: null })!), 'Tu as dépensé 1 200 € en mars.');
	assert.equal(monthCaption({ monthName: 'mars', closed: true, cutoffDay: null, spent: 0, previousSpent: 50, previousMonthName: 'février', topCategory: null, biggest: null }), null);
});

test('monthCaption says « moins » when spending went down and « autant » when equal', () => {
	const base = { monthName: 'avril', closed: true, cutoffDay: null, topCategory: null, biggest: null, previousMonthName: 'mars' };
	assert.match(monthCaption({ ...base, spent: 50, previousSpent: 100 })!, /50 % de moins qu’en mars/);
	assert.match(monthCaption({ ...base, spent: 100, previousSpent: 100 })!, /autant qu’en mars/);
});

test('envelopesCaption gives what is left for the days to come, or the overrun', () => {
	assert.equal(nbsp(envelopesCaption({ spent: 178, budgeted: 2860, over: ['Alimentation'], daysLeft: 28 })!), '178 € dépensés sur 2 860 € d’enveloppes ; il reste 2 682 € pour 28 jours ; Alimentation est dépassée.');
	assert.equal(nbsp(envelopesCaption({ spent: 3000, budgeted: 2860, over: ['Loisirs', 'Shopping'], daysLeft: null })!), '3 000 € dépensés sur 2 860 € d’enveloppes ; le mois dépasse les enveloppes de 140 € ; 2 enveloppes sont dépassées (Loisirs, Shopping).');
	assert.equal(envelopesCaption({ spent: 10, budgeted: 0, over: [], daysLeft: 3 }), null);
});

test('savingsCaption reads the average, the rate and the best month', () => {
	assert.equal(nbsp(savingsCaption({ months: 6, average: 410, rate: 18.4, best: { monthName: 'juin', amount: 980 } })!), 'Sur 6 mois, tu gardes en moyenne 410 € par mois, soit 18 % des revenus ; le meilleur mois : juin (980 €).');
	assert.equal(nbsp(savingsCaption({ months: 3, average: -120, rate: -5, best: null })!), 'Sur 3 mois, il manque en moyenne 120 € par mois.');
	assert.equal(savingsCaption({ months: 1, average: 10, rate: null, best: null }), null);
});

test('scheduleCaption elides before a vowel and counts the late ones', () => {
	assert.equal(nbsp(scheduleCaption({ monthName: 'octobre', charges: 1240, left: 1196, count: 11, overdue: 1, payShare: 41 })!), 'Tes charges fixes font 1 240 € par mois, 41 % de la paie ; il reste 11 prélèvements d’ici la fin d’octobre, 1 196 € en tout ; 1 en retard.');
	assert.equal(nbsp(scheduleCaption({ monthName: 'mars', charges: 0, left: 80, count: 1, overdue: 0, payShare: null })!), 'Il reste 1 prélèvement d’ici la fin de mars, 80 € en tout.');
	assert.equal(scheduleCaption({ monthName: 'mars', charges: 0, left: 0, count: 0, overdue: 0, payShare: null }), null);
});

const tx = (date: string, amount: number, label: string): Transaction => ({
	transaction_amount: { amount: String(Math.abs(amount)), currency: 'EUR' },
	booking_date: date,
	value_date: date,
	remittance_information: [label],
	credit_debit_indicator: amount < 0 ? 'DBIT' : 'CRDT'
});

test('biggestSpend names the merchant as the lists do, not with the raw bank label', () => {
	const txs = [tx('2026-10-03', -63.23, 'PAIEMENT CB 0210 LYON LIDL CARTE 1234'), tx('2026-10-02', -40, 'PAIEMENT CB 0110 LYON CARTE 1234'), tx('2026-09-28', -300, 'PAIEMENT CB 2709 LYON FNAC CARTE 1234'), tx('2026-10-01', 3878.35, 'VIR INFOPORTAGE SALAIRE')];
	const biggest = biggestSpend(txs, '2026-10', () => 'alimentation', listLabel);
	assert.deepEqual(biggest, { label: 'Lyon LIDL', amount: 63.23 });
	assert.equal(biggestSpend(txs, '2026-10', () => 'alimentation', (t) => t.remittance_information[0]!)!.label, 'PAIEMENT CB 0210 LYON LIDL CARTE 1234');
	assert.equal(biggestSpend(txs, '2026-10', () => 'epargne', listLabel), null);
	assert.equal(biggestSpend(txs, '2026-08', () => 'alimentation', listLabel), null);
});

test('spentTeaser names the month shown unless it is the calendar month', () => {
	assert.equal(spentTeaser({ amount: '178 €', monthName: 'octobre', current: false }), '178 € dépensés en octobre');
	assert.equal(spentTeaser({ amount: '0 €', monthName: 'novembre', current: true }), '0 € dépensés ce mois');
});

test('listCaption distinguishes a filtered list from the whole register', () => {
	assert.equal(nbsp(listCaption({ shown: 143, total: 612, credit: 3210, debit: 2980, filtered: true })!), '143 opérations affichées sur 612 ; 3 210 € reçus, 2 980 € dépensés sur la sélection.');
	assert.equal(nbsp(listCaption({ shown: 612, total: 612, credit: 3210, debit: 2980, filtered: false })!), '612 opérations ; 3 210 € reçus, 2 980 € dépensés.');
	assert.equal(listCaption({ shown: 0, total: 0, credit: 0, debit: 0, filtered: false }), null);
});

test('monthSavingsCaption reads one month: what is kept and its rate, a shortfall, a partial statement', () => {
	assert.equal(nbsp(monthSavingsCaption({ monthName: 'juillet 2026', savings: 1750, rate: 54.2, partial: false })), 'En juillet 2026, tu gardes 1 750 €, soit 54 % des revenus du mois.');
	assert.equal(nbsp(monthSavingsCaption({ monthName: 'mars 2026', savings: -320, rate: -9, partial: false })), 'En mars 2026, il manque 320 €.');
	assert.equal(nbsp(monthSavingsCaption({ monthName: 'novembre 2026', savings: 90, rate: null, partial: true })), 'En novembre 2026, tu gardes 90 € ; relevé partiel.');
});

test('projectionCaption reads a horizon: the savings behind it, or the gap a scenario opens', () => {
	assert.equal(nbsp(projectionCaption({ years: 20, value: 286681, gap: 0, savings: 910 })), '286 681 € de patrimoine dans 20 ans ; à 910 € d’épargne par mois.');
	assert.equal(nbsp(projectionCaption({ years: 1, value: 50000, gap: -1200.4, savings: 910 })), '50 000 € de patrimoine dans 1 an ; 1 200 € de moins que sans le scénario.');
	assert.equal(nbsp(projectionCaption({ years: 10, value: 180000, gap: 15000, savings: null })), '180 000 € de patrimoine dans 10 ans ; 15 000 € de plus que sans le scénario.');
	assert.equal(nbsp(projectionCaption({ years: 0, value: 39978, gap: 0, savings: 910 })), '39 978 € de patrimoine aujourd’hui.');
	assert.equal(nbsp(projectionCaption({ years: 5, value: 20000, gap: 0, savings: -120 })), '20 000 € de patrimoine dans 5 ans.');
});

test('cryptoCaption states the gain against the deposits, then today; the value alone without a ledger', () => {
	assert.equal(nbsp(cryptoCaption({ value: 11843.9, gain: 3835.51, invested: 8008.39, gainPct: 47.9, day: 133.42 })!), '3 836 € gagnés pour 8 008 € d’apports (+48 %) ; +133 € aujourd’hui.');
	assert.equal(nbsp(cryptoCaption({ value: 5000, gain: -1200.4, invested: 6200.4, gainPct: -19.4, day: -40.2 })!), '1 200 € perdus pour 6 200 € d’apports (−19 %) ; −40 € aujourd’hui.');
	assert.equal(nbsp(cryptoCaption({ value: 5000, gain: null, invested: null, gainPct: null, day: null })!), '5 000 € en crypto.');
	assert.equal(nbsp(cryptoCaption({ value: 5000, gain: 10, invested: 4990, gainPct: 0.2, day: 0.3 })!), '10 € gagnés pour 4 990 € d’apports.');
	assert.equal(cryptoCaption({ value: 0, gain: null, invested: null, gainPct: null, day: null }), null);
});

test('cryptoDayCaption compares a past day of the curve with today', () => {
	assert.equal(nbsp(cryptoDayCaption({ dateLabel: '21 avr. 2026', value: 11124.37, today: 11843.9 })), 'Le 21 avr. 2026, le portefeuille valait 11 124 € ; 720 € de moins qu’aujourd’hui.');
	assert.equal(nbsp(cryptoDayCaption({ dateLabel: '3 janv. 2026', value: 12500, today: 11843.9 })), 'Le 3 janv. 2026, le portefeuille valait 12 500 € ; 656 € de plus qu’aujourd’hui.');
	assert.equal(nbsp(cryptoDayCaption({ dateLabel: '10 nov. 2026', value: 11844.2, today: 11843.9 })), 'Le 10 nov. 2026, le portefeuille valait 11 844 € ; autant qu’aujourd’hui.');
});

test('carCaption gives the cost per month and per kilometre, then the first cost item', () => {
	assert.equal(nbsp(carCaption({ perMonth: 364.54, perKm: 0.2763, countsLoss: false, top: { label: 'Mensualités du crédit', amount: 170.95 } })!), 'Ta voiture te coûte 365 € par mois, environ 0,28 € par kilomètre ; premier poste : mensualités du crédit, 171 €.');
	assert.equal(nbsp(carCaption({ perMonth: 520, perKm: null, countsLoss: true, top: null })!), 'Ta voiture te coûte 520 € par mois, perte de valeur comprise.');
	assert.equal(carCaption({ perMonth: 0, perKm: 0.2, countsLoss: false, top: null }), null);
});

test('carCaption leaves no amount readable once the page header masks it in privacy mode', () => {
	const text = carCaption({ perMonth: 364.54, perKm: 0.2763, countsLoss: false, top: { label: 'Mensualités du crédit', amount: 170.95 } })!;
	setPrivacySource(() => true);
	try {
		assert.equal(nbsp(maskAmounts(text)), 'Ta voiture te coûte •••• € par mois, environ •••• € par kilomètre ; premier poste : mensualités du crédit, •••• €.');
	} finally {
		setPrivacySource(() => false);
	}
});
