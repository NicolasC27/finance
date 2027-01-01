/**
 * The « Bilan » of the Analyse IA page (pure, testable): what the statements say about spending
 * and saving, the points to watch, and where the net worth would stand in ten years for a given
 * split of the monthly savings.
 *
 * Everything here is computed by the app. The points come from fixed, stated thresholds; the
 * ten-year paths come from return assumptions that are shown with the curve — assumptions, not
 * forecasts. The AI only reads these figures afterwards (budgetReviewAi.ts).
 */

export interface ReviewCategory {
	label: string;
	/** Average monthly spending over the months of the review. */
	monthly: number;
	/** Average monthly spending over the last three of them. */
	recent: number;
}

export interface ReviewDebt {
	label: string;
	/** What is still owed (> 0). */
	owed: number;
	/** Yearly rate (%), null when unknown. */
	rate: number | null;
	payment: number;
}

export interface ReviewInput {
	/** Complete months behind the averages. */
	months: number;
	income: number;
	expenses: number;
	categories: ReviewCategory[];
	/** Current accounts, savings accounts, crypto, employee savings. */
	cash: number;
	savings: number;
	crypto: number;
	locked: number;
	debts: ReviewDebt[];
	/** Usual monthly spending, one-off months capped (emergencyFund.ts). */
	usualSpending: number;
	/** Months of spending the emergency fund should cover. */
	cushion: { min: number; max: number };
	/** Nominal yearly rate of the regulated savings account (%). */
	savingsRate: number;
	inflation: number;
}

export type ReviewLevel = 'alert' | 'watch' | 'good';

export interface ReviewPoint {
	id: string;
	level: ReviewLevel;
	title: string;
	detail: string;
}

export interface ReviewDrift {
	label: string;
	monthly: number;
	recent: number;
	changePct: number;
}

export interface Review {
	/** Income minus spending, per month. */
	saved: number;
	/** Share of the income put aside (%), null without income. */
	savedPct: number | null;
	/** Months of usual spending the accounts would cover, null without a reference. */
	cushionMonths: number | null;
	/** Biggest spending categories, with their share of the income (%). */
	top: (ReviewCategory & { sharePct: number | null })[];
	drifts: ReviewDrift[];
	points: ReviewPoint[];
}

/** Below this share of the income put aside, the review says savings are thin; from the other one, that they are solid. */
export const THIN_SAVINGS_PCT = 10;
export const SOLID_SAVINGS_PCT = 20;
/** Months of spending kept on current accounts before the rest is called idle. */
export const IDLE_CASH_MONTHS = 2;
/** Share of what is owned held in crypto from which the review points at it (%). */
export const CRYPTO_SHARE_PCT = 20;
/** A category drifts when its last three months exceed its usual level by this much, in % and in euros a month. */
export const DRIFT_PCT = 25;
export const DRIFT_EUROS = 30;

const r0 = (n: number) => Math.round(n);
const r1 = (n: number) => Math.round(n * 10) / 10;
const pct = (n: number) => String(r1(n)).replace('.', ',');
const ORDER: Record<ReviewLevel, number> = { alert: 0, watch: 1, good: 2 };

/**
 * Reads the statements. `money` formats an amount for display (the app passes its own formatter so
 * hidden amounts stay hidden).
 */
export function reviewBudget(input: ReviewInput, money: (n: number) => string): Review {
	const saved = r0(input.income - input.expenses);
	const savedPct = input.income > 0 ? r1((saved / input.income) * 100) : null;
	const reachable = input.cash + input.savings;
	const cushionMonths = input.usualSpending > 0 ? r1(reachable / input.usualSpending) : null;
	const points: ReviewPoint[] = [];

	if (input.income > 0 && saved < 0) {
		points.push({ id: 'overspend', level: 'alert', title: 'Tu dépenses plus que tu ne gagnes', detail: `${money(input.expenses)} dépensés par mois pour ${money(input.income)} gagnés, en moyenne sur ${input.months} mois : ${money(-saved)} de trop chaque mois.` });
	} else if (savedPct !== null && savedPct < THIN_SAVINGS_PCT) {
		points.push({ id: 'thin-savings', level: 'watch', title: `Épargne mince : ${pct(savedPct)} % de tes revenus`, detail: `${money(saved)} mis de côté par mois. Le repère courant est ${SOLID_SAVINGS_PCT} % des revenus, soit ${money((input.income * SOLID_SAVINGS_PCT) / 100)} par mois.` });
	} else if (savedPct !== null && savedPct >= SOLID_SAVINGS_PCT) {
		points.push({ id: 'solid-savings', level: 'good', title: `Tu mets de côté ${pct(savedPct)} % de tes revenus`, detail: `${money(saved)} par mois en moyenne sur ${input.months} mois, au-dessus du repère courant de ${SOLID_SAVINGS_PCT} %.` });
	}

	if (cushionMonths !== null) {
		if (cushionMonths < input.cushion.min) {
			points.push({ id: 'cushion-short', level: 'alert', title: `Coussin de sécurité trop court : ${pct(cushionMonths)} mois`, detail: `Comptes et livrets couvrent ${pct(cushionMonths)} mois de dépenses. Il manque ${money(input.cushion.min * input.usualSpending - reachable)} pour atteindre ${input.cushion.min} mois, à constituer avant tout placement risqué.` });
		} else if (cushionMonths > input.cushion.max) {
			points.push({ id: 'cushion-over', level: 'watch', title: `${money(reachable - input.cushion.max * input.usualSpending)} au-delà du coussin de sécurité`, detail: `Comptes et livrets couvrent ${pct(cushionMonths)} mois de dépenses, pour un coussin de ${input.cushion.min} à ${input.cushion.max} mois. Le surplus peut viser plus loin que le livret.` });
		} else {
			points.push({ id: 'cushion-ok', level: 'good', title: `Coussin de sécurité en place : ${pct(cushionMonths)} mois`, detail: `Comptes et livrets couvrent ${pct(cushionMonths)} mois de dépenses, dans la cible de ${input.cushion.min} à ${input.cushion.max} mois.` });
		}
	}

	const idle = input.cash - IDLE_CASH_MONTHS * input.usualSpending;
	if (input.usualSpending > 0 && idle > 0 && idle >= input.usualSpending / 2) {
		points.push({ id: 'idle-cash', level: 'watch', title: `${money(idle)} dorment sur les comptes courants`, detail: `Au-delà de ${IDLE_CASH_MONTHS} mois de dépenses, cet argent ne rapporte rien : avec ${pct(input.inflation)} % d’inflation il perd environ ${money((idle * input.inflation) / 100)} de pouvoir d’achat par an.` });
	}

	for (const debt of input.debts) {
		if (debt.rate === null || debt.rate <= input.savingsRate || debt.owed <= 0) continue;
		points.push({ id: `debt:${debt.label}`, level: 'watch', title: `${debt.label} à ${pct(debt.rate)} % : le rembourser rapporte plus que le livret`, detail: `Chaque euro remboursé en avance évite ${pct(debt.rate)} % d’intérêts, sans risque, contre ${pct(input.savingsRate)} % sur le livret. Reste dû : ${money(debt.owed)}. Vérifie les frais de remboursement anticipé du contrat.` });
	}

	const owned = input.cash + input.savings + input.crypto + input.locked;
	const cryptoShare = owned > 0 ? (input.crypto / owned) * 100 : 0;
	if (cryptoShare >= CRYPTO_SHARE_PCT) {
		points.push({ id: 'crypto-share', level: 'watch', title: `${pct(cryptoShare)} % de ce que tu possèdes est en crypto`, detail: `${money(input.crypto)} sur ${money(owned)}. Cette part a déjà perdu plus de la moitié de sa valeur en quelques mois par le passé : ne compte pas dessus pour un besoin daté.` });
	}

	const drifts = input.categories
		.filter((c) => c.monthly > 0 && c.recent - c.monthly >= DRIFT_EUROS && (c.recent / c.monthly - 1) * 100 >= DRIFT_PCT)
		.map((c) => ({ label: c.label, monthly: r0(c.monthly), recent: r0(c.recent), changePct: r0((c.recent / c.monthly - 1) * 100) }))
		.sort((a, b) => b.recent - b.monthly - (a.recent - a.monthly))
		.slice(0, 3);
	for (const d of drifts.slice(0, 2)) {
		points.push({ id: `drift:${d.label}`, level: 'watch', title: `${d.label} : +${d.changePct} % sur 3 mois`, detail: `${money(d.recent)} par mois sur les 3 derniers mois, contre ${money(d.monthly)} d’habitude.` });
	}

	const top = [...input.categories]
		.filter((c) => c.monthly > 0)
		.sort((a, b) => b.monthly - a.monthly)
		.slice(0, 5)
		.map((c) => ({ ...c, monthly: r0(c.monthly), recent: r0(c.recent), sharePct: input.income > 0 ? r1((c.monthly / input.income) * 100) : null }));

	return { saved, savedPct, cushionMonths, top, drifts, points: points.sort((a, b) => ORDER[a.level] - ORDER[b.level]) };
}

// ---------- Ten-year paths ----------

/** Where the monthly savings go, in % (they add up to 100). */
export interface SavingsSplit {
	livret: number;
	actions: number;
	crypto: number;
}

/** A return assumption after inflation (%/year) and how far it may be off on either side. */
export interface ReturnAssumption {
	real: number;
	spread: number;
}

export type ReturnAssumptions = Record<keyof SavingsSplit, ReturnAssumption>;

/**
 * Stock markets: about 5 % a year after inflation for world equities over the very long run
 * (before fees and tax), three points either way over ten years. Crypto: no long history to lean
 * on, so no gain is counted and the range is very wide. The savings account takes its regulated
 * rate, given by the caller.
 */
export const EQUITY_ASSUMPTION: ReturnAssumption = { real: 5, spread: 3 };
export const CRYPTO_ASSUMPTION: ReturnAssumption = { real: 0, spread: 15 };
export const SAVINGS_SPREAD = 1;

export const SPLIT_PRESETS: { id: string; label: string; split: SavingsSplit }[] = [
	{ id: 'livret', label: 'Tout sur livret', split: { livret: 100, actions: 0, crypto: 0 } },
	{ id: 'prudent', label: 'Prudent', split: { livret: 70, actions: 30, crypto: 0 } },
	{ id: 'equilibre', label: 'Équilibré', split: { livret: 40, actions: 55, crypto: 5 } },
	{ id: 'dynamique', label: 'Dynamique', split: { livret: 10, actions: 80, crypto: 10 } }
];

export interface ReviewPath {
	/** Net worth month by month in today's euros, index 0 = today. */
	central: number[];
	low: number[];
	high: number[];
	/** Blended return of the monthly savings after inflation (%/year), and its range. */
	real: number;
	spread: number;
}

/** Brings a split back to whole percents that add up to 100 (the savings account takes the remainder). */
export function normalizeSplit(split: SavingsSplit): SavingsSplit {
	const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(Number.isFinite(n) ? n : 0)));
	const actions = clamp(split.actions);
	const crypto = Math.min(clamp(split.crypto), 100 - actions);
	return { livret: 100 - actions - crypto, actions, crypto };
}

function grow(start: number, startRate: number, monthly: number, rate: number, months: number): number[] {
	const stock = Math.pow(1 + startRate / 100, 1 / 12);
	const flow = Math.pow(1 + rate / 100, 1 / 12);
	const out = [r0(start)];
	let held = start;
	let added = 0;
	for (let m = 1; m <= months; m++) {
		held *= stock;
		added = added * flow + monthly;
		out.push(r0(held + added));
	}
	return out;
}

/**
 * Net worth over `months` months in today's euros: what is owned today keeps the real return of
 * its current mix (`startRate`, ± `startSpread`), and each month's savings follow the split.
 */
export function projectSplit(start: number, startRate: number, startSpread: number, monthly: number, split: SavingsSplit, assumptions: ReturnAssumptions, months = 120): ReviewPath {
	const s = normalizeSplit(split);
	const keys = ['livret', 'actions', 'crypto'] as const;
	const real = keys.reduce((sum, k) => sum + (s[k] / 100) * assumptions[k].real, 0);
	const spread = keys.reduce((sum, k) => sum + (s[k] / 100) * assumptions[k].spread, 0);
	return {
		central: grow(start, startRate, monthly, real, months),
		low: grow(start, startRate - startSpread, monthly, real - spread, months),
		high: grow(start, startRate + startSpread, monthly, real + spread, months),
		real: r1(real),
		spread: r1(spread)
	};
}
