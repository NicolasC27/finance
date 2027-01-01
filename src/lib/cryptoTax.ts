import type { KrakenLedgerEntry } from './csvKraken';
import { isFiat, toEur } from './fiat';
import { displaySymbol } from './kraken';

/**
 * Taxation of digital assets (French CGI art. 150 VH bis, form 2086) — pure
 * module, testable with tsx.
 *
 * Applied rules:
 * - Taxable disposal = crypto → euro sale (trade / spend-receive with a
 *   positive EUR leg) and crypto → euro conversion for the card
 *   (kardconversion). Crypto ↔ crypto swaps are not taxable.
 * - Gain of a disposal = PC − PTA × PC / VG
 *   PC  = disposal price (euros received before fees; fees are deducted apart)
 *   VG  = global portfolio value (all cryptos) ON the disposal day
 *   PTA = remaining total acquisition price of the portfolio (euro purchases +
 *         valued crypto received), minus the « initial capital fractions »
 *         already consumed by previous disposals (PTA × PC / VG).
 * - Per calendar year: if Σ PC ≤ 305 €, exempt; otherwise the net gain (gains
 *   − losses of the year) is taxed at the PFU (12.8 % income tax + social
 *   levies: 30 % up to 2024 income, 31.4 % since, see pfuRate). A net loss is not
 *   carried forward.
 *
 * Honest limits: VG depends on prices at the date (daily close, otherwise
 * weekly); assets without a price are left out of VG (reported).
 */

export interface TaxCession {
	date: string;
	asset: string;
	qty: number;
	/** Gross disposal price (euros received before fees). */
	proceeds: number;
	fees: number;
	/** Global portfolio value on the disposal day. */
	portfolioValue: number;
	/** Remaining PTA before this disposal. */
	acquisitionCost: number;
	/** Initial capital fraction consumed: PTA × PC / VG. */
	fractionUsed: number;
	gain: number;
	/** Portfolio assets without a price at that date (VG underestimated). */
	unpricedAssets: string[];
	/** Disposal currency when not the euro (amounts converted at the yearly average rate). */
	currency?: string;
}

export interface TaxYear {
	year: number;
	cessions: TaxCession[];
	totalProceeds: number;
	netGain: number;
	exempt: boolean;
	/** Year's PFU (pfuRate) on the net gain (0 when exempt or at a loss). */
	taxEstimate: number;
	/** Applied PFU rate (0.30 = 30 %). */
	rate: number;
}

export interface TaxReport {
	years: TaxYear[];
	/** Disposals whose VG could not be computed for lack of prices: check by hand. */
	warnings: string[];
	/** PTA left after every row: what the next disposal is measured against. */
	remainingCost: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Kraken technical credits (free fees): neither an asset nor a value. */
const NOT_AN_ASSET = new Set(['KFEE']);
/** PFU up to 2024 gains: 12.8 % income tax + 17.2 % social levies; later years in PFU_BY_YEAR. */
export const PFU_RATE = 0.3;
export const EXEMPTION_THRESHOLD = 305;
/** Below this quantity a deposit without a price is dust (under 1 € for any asset below 1 M€): not worth a warning. */
const DUST_QTY = 1e-6;

const formatQty = (q: number) => q.toLocaleString('fr-FR', { maximumFractionDigits: 8 });

/**
 * PFU rate per disposal year (12.8 % income tax + social levies). A table per
 * year so a change in the law only affects the years concerned.
 * The 2026 social security budget law raised the CSG on capital income to 10.6 %
 * (social levies 18.6 %, PFU 31.4 %), digital asset gains included. As income from
 * assets it reaches 2025 gains too (taxed by the 2026 notice), which sources do
 * not all state: 2025 stays « à confirmer » against the notice.
 */
export const PFU_BY_YEAR: Readonly<Record<number, number>> = { 2025: 0.314, 2026: 0.314, 2027: 0.314 };
/** Years whose rate is still provisional (shown as « à confirmer »). */
export const PFU_TO_CONFIRM: ReadonlySet<number> = new Set([2025]);

/** PFU of a year; a year not listed yet takes the last one known, never the rate of before 2025. */
export function pfuRate(year: number): number {
	const last = Math.max(...Object.keys(PFU_BY_YEAR).map(Number));
	return PFU_BY_YEAR[Math.min(year, last)] ?? PFU_RATE;
}

/** Price of an asset at an ISO date; undefined when unknown. */
export type PriceAt = (asset: string, date: string) => number | undefined;

/** Running balance of a row: its symbol plus the Kraken variant (« DOT.S » staked, « EUR.HOLD »…), so one symbol held in several places adds up. */
function balanceKey(e: KrakenLedgerEntry): string {
	const variant = e.code ? /\.[A-Z]+$/.exec(e.code)?.[0] : undefined;
	return variant ? `${e.asset}${variant}` : e.asset;
}

function isExchange(e: KrakenLedgerEntry): boolean {
	return e.type === 'trade' || e.type === 'spend' || e.type === 'receive' || e.subtype === 'kardconversion';
}

/**
 * Builds the yearly tax report from the Kraken ledger.
 * - Running balances per symbol and Kraken variant (balance column = balance
 *   AFTER the row; « DOT » and « DOT.S » are two balances of one symbol) feed VG; `acquisitionCost` is the remaining total acquisition price (PTA).
 * - Exchange groups (by refid) are processed chronologically; other rows feed
 *   the balances and the PTA (crypto deposits from outside enter the PTA at
 *   their value of the day).
 * - An internal spot ↔ earn move (« autoallocation » +X then −X, same second)
 *   doesn't change the held quantity: its 2nd row (balance 0) used to make the
 *   asset vanish from VG until the next row, so it is skipped.
 * - VG is taken BEFORE the disposal; fiat legs are converted to euros (USD,
 *   GBP… at the yearly average rate). A euro purchase raises the PTA by the
 *   amount spent, fees included.
 * - Disposal: gain pro rata of the portfolio. The quantity of the sold asset
 *   BEFORE the sale comes from the row itself (balance after − amount + fee):
 *   several orders in the same second make the row order uncertain, so the
 *   running balance would not be reliable. The sold asset is valued at ITS
 *   exact sale price, the others at the day's prices.
 * - Balances then move forward with every leg.
 */
export function computeTaxReport(entries: KrakenLedgerEntry[], priceAt: PriceAt): TaxReport {
	const sorted = [...entries].sort((a, b) => a.at.localeCompare(b.at));
	const warnings: string[] = [];

	const balances = new Map<string, number>();
	const portfolioValue = (date: string, override?: Map<string, number>): { value: number; unpriced: string[] } => {
		let value = 0;
		const unpriced: string[] = [];
		for (const [code, qty] of balances) {
			const asset = displaySymbol(code);
			if (isFiat(asset) || qty <= 1e-9 || NOT_AN_ASSET.has(asset)) continue;
			const p = override?.get(asset) ?? priceAt(asset, date);
			if (p === undefined) unpriced.push(asset);
			else value += qty * p;
		}
		return { value: r2(value), unpriced: [...new Set(unpriced)] };
	};

	let acquisitionCost = 0;
	const cessions: TaxCession[] = [];

	const groups = new Map<string, KrakenLedgerEntry[]>();
	const timeline: { at: string; kind: 'line' | 'group'; line?: KrakenLedgerEntry; group?: KrakenLedgerEntry[] }[] = [];
	for (const e of sorted) {
		if (isExchange(e)) {
			let g = groups.get(e.refid);
			if (!g) {
				g = [];
				groups.set(e.refid, g);
				timeline.push({ at: e.at, kind: 'group', group: g });
			}
			g.push(e);
		} else timeline.push({ at: e.at, kind: 'line', line: e });
	}

	for (const step of timeline) {
		if (step.kind === 'line') {
			const e = step.line!;
			if (e.type === 'transfer' && e.subtype === 'autoallocation') continue;
			balances.set(balanceKey(e), e.balance);
			if (!isFiat(e.asset) && !NOT_AN_ASSET.has(e.asset) && e.type === 'deposit' && e.amount > 0) {
				const p = priceAt(e.asset, e.date);
				if (p !== undefined) acquisitionCost = r2(acquisitionCost + e.amount * p);
				else if (e.amount >= DUST_QTY) warnings.push(`${e.date} : dépôt de ${formatQty(e.amount)} ${e.asset} sans cours connu (non ajouté au prix d'acquisition)`);
			}
			continue;
		}
		const g = step.group!;
		const eurLegs = g.filter((e) => isFiat(e.asset));
		const cryptoLegs = g.filter((e) => !isFiat(e.asset));
		const date = g[0]!.date;
		if (eurLegs.length > 0 && cryptoLegs.length > 0) {
			const currency = eurLegs[0]!.asset;
			const eurGross = eurLegs.reduce((s, e) => s + (toEur(e.amount, e.asset, e.date) ?? 0), 0);
			const fees = eurLegs.reduce((s, e) => s + Math.abs(toEur(e.fee, e.asset, e.date) ?? 0), 0);
			if (eurGross < 0) {
				acquisitionCost = r2(acquisitionCost + Math.abs(eurGross) + fees);
			} else {
				const saved = new Map(balances);
				for (const leg of cryptoLegs) balances.set(balanceKey(leg), leg.balance - leg.amount + Math.abs(leg.fee));
				const soldPrices = new Map<string, number>();
				for (const leg of cryptoLegs) {
					const q = Math.abs(leg.amount);
					if (q > 0) soldPrices.set(leg.asset, eurGross / q);
				}
				const { value: totalValue, unpriced } = portfolioValue(date, soldPrices);
				balances.clear();
				for (const [k, v] of saved) balances.set(k, v);
				const proceeds = r2(eurGross);
				const leg = cryptoLegs[0]!;
				if (totalValue <= 0) {
					warnings.push(`${date} : cession de ${formatQty(Math.abs(leg.amount))} ${leg.asset} — valeur du portefeuille inconnue (cours manquants), plus-value non calculée`);
				} else {
					const fraction = r2((acquisitionCost * proceeds) / totalValue);
					const gain = r2(proceeds - fees - fraction);
					cessions.push({ date, asset: leg.asset, qty: Math.abs(leg.amount), proceeds, fees: r2(fees), portfolioValue: totalValue, acquisitionCost: r2(acquisitionCost), fractionUsed: fraction, gain, unpricedAssets: unpriced, ...(currency !== 'EUR' ? { currency } : {}) });
					acquisitionCost = r2(Math.max(0, acquisitionCost - fraction));
				}
			}
		}
		for (const e of g) balances.set(balanceKey(e), e.balance);
	}

	const byYear = new Map<number, TaxCession[]>();
	for (const c of cessions) {
		const y = Number(c.date.slice(0, 4));
		byYear.set(y, [...(byYear.get(y) ?? []), c]);
	}
	const years: TaxYear[] = [...byYear.entries()]
		.sort((a, b) => b[0] - a[0])
		.map(([year, list]) => {
			const totalProceeds = r2(list.reduce((s, c) => s + c.proceeds, 0));
			const netGain = r2(list.reduce((s, c) => s + c.gain, 0));
			const exempt = totalProceeds <= EXEMPTION_THRESHOLD;
			const rate = pfuRate(year);
			return { year, cessions: list, totalProceeds, netGain, exempt, rate, taxEstimate: exempt || netGain <= 0 ? 0 : r2(netGain * rate) };
		});
	return { years, warnings, remainingCost: acquisitionCost };
}

export interface SaleSimulation {
	/** Sale price taken (capped at the portfolio value). */
	proceeds: number;
	/** Initial capital fraction the sale uses: PTA × PC / VG. */
	fraction: number;
	/** Plus- or moins-value of the sale (fees left out). */
	gain: number;
	/** Disposals of the year with this sale. */
	yearProceeds: number;
	exempt: boolean;
	/** Tax of the year without and with the sale; `extraTax` is what the sale adds. */
	taxBefore: number;
	taxAfter: number;
	extraTax: number;
	rate: number;
	/** What could still be sold this year before the 305 € threshold, before this sale. */
	headroom: number;
}

/**
 * « Si je vends aujourd'hui » : the 150 VH bis outcome of selling `amount` € now, with the same
 * formula as a real disposal — gain = PC − PTA × PC / VG, VG being today's portfolio value and PTA
 * the acquisition cost still left (`report.remainingCost`). The year's disposals so far decide the
 * 305 € exemption and the tax: crossing the threshold taxes the year's earlier gains too, so the
 * tax added is the year's tax with the sale minus the tax without it. Null when the portfolio has
 * no value or the amount is not positive.
 */
export function simulateSale(report: TaxReport, portfolioValue: number, amount: number, year: number): SaleSimulation | null {
	if (!(portfolioValue > 0) || !(amount > 0)) return null;
	const proceeds = r2(Math.min(amount, portfolioValue));
	const fraction = r2((report.remainingCost * proceeds) / portfolioValue);
	const gain = r2(proceeds - fraction);
	const current = report.years.find((y) => y.year === year);
	const soldBefore = current?.totalProceeds ?? 0;
	const netBefore = current?.netGain ?? 0;
	const rate = pfuRate(year);
	const taxOf = (sold: number, net: number) => (sold <= EXEMPTION_THRESHOLD || net <= 0 ? 0 : r2(net * rate));
	const yearProceeds = r2(soldBefore + proceeds);
	const taxBefore = taxOf(soldBefore, netBefore);
	const taxAfter = taxOf(yearProceeds, r2(netBefore + gain));
	return {
		proceeds,
		fraction,
		gain,
		yearProceeds,
		exempt: yearProceeds <= EXEMPTION_THRESHOLD,
		taxBefore,
		taxAfter,
		extraTax: r2(taxAfter - taxBefore),
		rate,
		headroom: r2(Math.max(0, EXEMPTION_THRESHOLD - soldBefore))
	};
}

/** Income tax share of the PFU; the rest of pfuRate is social levies. */
export const PFU_INCOME_TAX = 0.128;

export interface CryptoIncomeTax {
	year: number;
	disposals: number;
	proceeds: number;
	/** Net gain of the year (negative = loss, form 2086 box 3BN). */
	gain: number;
	exempt: boolean;
	rate: number;
	incomeTax: number;
	socialLevies: number;
	total: number;
	toConfirm: boolean;
}

/** The flat tax of one income year split in income tax (12.8 %) and social levies, for the Impôt page; null without disposal that year. */
export function cryptoIncomeTax(report: TaxReport | null, year: number): CryptoIncomeTax | null {
	const y = report?.years.find((t) => t.year === year);
	if (!y || y.cessions.length === 0) return null;
	const base = y.exempt || y.netGain <= 0 ? 0 : y.netGain;
	const incomeTax = r2(base * PFU_INCOME_TAX);
	return { year, disposals: y.cessions.length, proceeds: y.totalProceeds, gain: y.netGain, exempt: y.exempt, rate: y.rate, incomeTax, socialLevies: r2(y.taxEstimate - incomeTax), total: y.taxEstimate, toConfirm: PFU_TO_CONFIRM.has(year) };
}
