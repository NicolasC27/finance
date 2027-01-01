import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSplit, projectSplit, reviewBudget, type ReturnAssumptions, type ReviewInput } from '../src/lib/budgetReview.ts';
import { numbersIn, parseReviewAiRequest, plainEuros, readReviewAiAnswer, reviewAiPrompt, reviewFacts, type ReviewAiRequest } from '../src/lib/budgetReviewAi.ts';

const money = (n: number) => `${Math.round(n)} €`;
const base: ReviewInput = {
	months: 12,
	income: 3000,
	expenses: 2400,
	categories: [
		{ label: 'Logement', monthly: 900, recent: 900 },
		{ label: 'Restaurants', monthly: 200, recent: 290 },
		{ label: 'Courses', monthly: 400, recent: 410 }
	],
	cash: 3000,
	savings: 6000,
	crypto: 1000,
	locked: 2000,
	debts: [],
	usualSpending: 2000,
	cushion: { min: 3, max: 6 },
	savingsRate: 1.7,
	inflation: 2
};
const ids = (input: ReviewInput) => reviewBudget(input, money).points.map((p) => p.id);

test('the review gives what is put aside and the months covered', () => {
	const review = reviewBudget(base, money);
	assert.equal(review.saved, 600);
	assert.equal(review.savedPct, 20);
	assert.equal(review.cushionMonths, 4.5);
	assert.deepEqual(ids(base), ['drift:Restaurants', 'solid-savings', 'cushion-ok']);
	assert.equal(review.top[0]!.label, 'Logement');
	assert.equal(review.top[0]!.sharePct, 30);
});

test('spending above the income is the first point, an alert', () => {
	const review = reviewBudget({ ...base, expenses: 3300 }, money);
	assert.equal(review.points[0]!.id, 'overspend');
	assert.equal(review.points[0]!.level, 'alert');
	assert.match(review.points[0]!.detail, /300 € de trop/);
});

test('a short cushion is an alert with what is missing, a long one a remark on the surplus', () => {
	const short = reviewBudget({ ...base, cash: 1000, savings: 2000 }, money).points.find((p) => p.id === 'cushion-short')!;
	assert.equal(short.level, 'alert');
	assert.match(short.detail, /Il manque 3000 €/);
	const long = reviewBudget({ ...base, savings: 20000 }, money).points.find((p) => p.id === 'cushion-over')!;
	assert.match(long.title, /^11000 €/);
});

test('cash beyond two months of spending on current accounts is called idle', () => {
	const point = reviewBudget({ ...base, cash: 9000 }, money).points.find((p) => p.id === 'idle-cash')!;
	assert.match(point.title, /^5000 €/);
	assert.match(point.detail, /100 € de pouvoir d’achat/);
	assert.ok(!ids({ ...base, cash: 4500 }).includes('idle-cash'));
});

test('only a loan dearer than the savings account is pointed at', () => {
	const debts = [
		{ label: 'Crédit A', owed: 5000, rate: 7.07, payment: 150 },
		{ label: 'Crédit B', owed: 9000, rate: 1.2, payment: 200 },
		{ label: 'Crédit C', owed: 2000, rate: null, payment: 90 }
	];
	assert.deepEqual(ids({ ...base, debts }).filter((id) => id.startsWith('debt:')), ['debt:Crédit A']);
});

test('a large crypto share and a drifting category are raised', () => {
	assert.ok(ids({ ...base, crypto: 6000 }).includes('crypto-share'));
	const review = reviewBudget(base, money);
	assert.deepEqual(review.drifts, [{ label: 'Restaurants', monthly: 200, recent: 290, changePct: 45 }]);
	assert.ok(review.points.some((p) => p.id === 'drift:Restaurants'));
});

test('a split is brought back to whole percents adding up to 100', () => {
	assert.deepEqual(normalizeSplit({ livret: 0, actions: 55.4, crypto: 5 }), { livret: 40, actions: 55, crypto: 5 });
	assert.deepEqual(normalizeSplit({ livret: 0, actions: 90, crypto: 40 }), { livret: 0, actions: 90, crypto: 10 });
	assert.deepEqual(normalizeSplit({ livret: 0, actions: Number.NaN, crypto: -3 }), { livret: 100, actions: 0, crypto: 0 });
});

const flat: ReturnAssumptions = { livret: { real: 0, spread: 0 }, actions: { real: 5, spread: 3 }, crypto: { real: 0, spread: 15 } };

test('without any return the path is the start plus the savings', () => {
	const path = projectSplit(10000, 0, 0, 500, { livret: 100, actions: 0, crypto: 0 }, flat, 120);
	assert.equal(path.central.length, 121);
	assert.equal(path.central[0], 10000);
	assert.equal(path.central[120], 70000);
	assert.deepEqual(path.low, path.central);
});

test('shares lift the central case and widen the range', () => {
	const safe = projectSplit(10000, 0, 0, 500, { livret: 100, actions: 0, crypto: 0 }, flat, 120);
	const bold = projectSplit(10000, 0, 0, 500, { livret: 20, actions: 80, crypto: 0 }, flat, 120);
	assert.equal(bold.real, 4);
	assert.equal(bold.spread, 2.4);
	assert.ok(bold.central[120]! > safe.central[120]!);
	assert.ok(bold.low[120]! < bold.central[120]! && bold.central[120]! < bold.high[120]!);
});

const request = (): ReviewAiRequest => {
	const review = reviewBudget(base, plainEuros);
	return {
		aujourdhui: '2026-11-11',
		faits: reviewFacts(base, review, 12000),
		points: review.points.map((p) => `${p.title}. ${p.detail}`),
		hypotheses: ['Actions : 5 % par an après inflation, à 3 points près.'],
		scenarios: [{ id: 'prudent', label: 'Prudent', livret: 70, actions: 30, crypto: 0, central: 91234, bas: 80111, haut: 104555 }]
	};
};

test('numbers are read with their thousands separators', () => {
	assert.deepEqual(numbersIn('3 845 € sur 12 mois, puis 20 000 € en 2036'), [3845, 12, 20000, 2036]);
});

test('the request goes through its own check and the prompt carries every figure', () => {
	const parsed = parseReviewAiRequest(JSON.stringify(request()));
	assert.ok(typeof parsed !== 'string');
	const prompt = reviewAiPrompt(parsed as ReviewAiRequest);
	assert.match(prompt, /91234 € dans 10 ans, entre 80111 € et 104555 €/);
	assert.match(prompt, /Revenus moyens : 3[\s  ]000 €/);
	assert.equal(parseReviewAiRequest('{"aujourdhui":"2026-11-11","faits":[]}'), 'Aucun chiffre à lire.');
});

test('a sentence quoting an amount that was not sent is dropped', () => {
	const r = request();
	const answer = readReviewAiAnswer(
		JSON.stringify({
			resume: 'Tu mets de côté 600 € par mois, soit 20 % de tes revenus.',
			depenses: ['Le logement pèse 900 € par mois.', 'Tu pourrais économiser 4 321 € par an.'],
			epargne: ['Ton coussin couvre 4,5 mois.'],
			placements: ['Prudent : 91 234 € dans 10 ans, en 2036.'],
			attention: [],
			priorites: ['Un', 'Deux', 'Trois', 'Quatre'],
			scenario: 'prudent'
		}),
		r
	)!;
	assert.deepEqual(answer.depenses, ['Le logement pèse 900 € par mois.']);
	assert.equal(answer.placements.length, 1);
	assert.equal(answer.priorites.length, 3);
	assert.equal(answer.scenario, 'prudent');
});

test('an unknown scenario is ignored and an invented summary refuses the answer', () => {
	const r = request();
	assert.equal(readReviewAiAnswer('{"resume":"Tout va bien.","scenario":"audacieux"}', r)!.scenario, null);
	assert.equal(readReviewAiAnswer('{"resume":"Tu auras 999 999 € dans 10 ans."}', r), null);
	assert.equal(readReviewAiAnswer('pas du JSON', r), null);
});
