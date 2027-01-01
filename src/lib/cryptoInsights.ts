import { isFiat, toEur } from './fiat';
import { TECHNICAL_ASSETS, applyPerfEntries, emptyPerf, type CardFunding, type PortfolioFlow } from './krakenPerf';
import type { KrakenLedgerEntry } from './csvKraken';

/**
 * Crypto page insights (#399–#403), pure: the twin of the portfolio, positions on a past day, the
 * largest moves, today's contributions, a sale split across assets and what the card really cost.
 */

const r2 = (v: number): number => Math.round(v * 100) / 100;

export type TwinGrowth = { kind: 'units'; prices: readonly (number | null)[] } | { kind: 'rate'; rateOf: (iso: string) => number } | { kind: 'flat' };

export interface TwinResult {
	values: number[];
	deposited: number;
	withdrawn: number;
	final: number;
	gain: number;
}

/**
 * The same money on the same dates, held another way. Deposits go in as they came. A withdrawal
 * takes the same share as it took of the real portfolio that day, so a twin can never owe money
 * when the real portfolio paid out gains it would not have had.
 */
export function replayTwin(days: readonly string[], real: readonly number[], flows: readonly PortfolioFlow[], growth: TwinGrowth): TwinResult {
	const byDay = new Map<string, number[]>();
	for (const f of flows) byDay.set(f.date, [...(byDay.get(f.date) ?? []), f.eur]);
	let cash = 0;
	let units = 0;
	let lastPrice: number | null = null;
	let deposited = 0;
	let withdrawn = 0;
	const values = days.map((iso, k) => {
		if (growth.kind === 'rate') cash *= 1 + growth.rateOf(iso) / 100 / 365;
		const price = growth.kind === 'units' ? (growth.prices[k] ?? lastPrice) : null;
		if (growth.kind === 'units' && price !== null) {
			if (cash > 0) {
				units += cash / price;
				cash = 0;
			}
			lastPrice = price;
		}
		const valueNow = () => cash + units * (price ?? 0);
		for (const eur of byDay.get(iso) ?? []) {
			if (eur > 0) {
				deposited += eur;
				if (growth.kind === 'units' && price !== null) units += eur / price;
				else cash += eur;
			} else {
				const share = Math.min(1, Math.abs(eur) / (Math.max(real[k] ?? 0, 0) + Math.abs(eur)));
				withdrawn += valueNow() * share;
				cash *= 1 - share;
				units *= 1 - share;
			}
		}
		return r2(valueNow());
	});
	const final = values[values.length - 1] ?? 0;
	return { values, deposited: r2(deposited), withdrawn: r2(withdrawn), final, gain: r2(final + withdrawn - deposited) };
}

export interface DayContribution {
	symbol: string;
	eur: number;
}

/** How much each position moved today, largest first; `top` is the main one moving the same way as the total. */
export function dayContributions(assets: readonly { symbol: string; eur?: number; change24h?: number }[]): { total: number; rows: DayContribution[]; top: DayContribution | null } {
	const rows = assets
		.filter((a) => a.eur !== undefined && a.change24h !== undefined)
		.map((a) => ({ symbol: a.symbol, eur: r2(a.eur! - a.eur! / (1 + a.change24h! / 100)) }))
		.filter((r) => r.eur !== 0)
		.sort((a, b) => Math.abs(b.eur) - Math.abs(a.eur));
	const total = r2(rows.reduce((sum, r) => sum + r.eur, 0));
	return { total, rows, top: rows.find((r) => Math.sign(r.eur) === Math.sign(total)) ?? null };
}

const DAY_MS = 86_400_000;

/**
 * Price move of a day in percent: its daily close against the close of the day before (UTC days,
 * like the candles). Null unless both closes exist, so a week-old candle never passes for a day.
 */
export function closeMove(series: readonly { t: number; close: number }[] | undefined, iso: string): number | null {
	const day = Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
	if (!series || Number.isNaN(day)) return null;
	let close: number | null = null;
	let previous: number | null = null;
	for (let k = series.length - 1; k >= 0; k--) {
		const at = Math.floor(series[k]!.t / DAY_MS);
		if (at === day) close = series[k]!.close;
		else if (at === day - 1) previous = series[k]!.close;
		if (at < day - 1) break;
	}
	return close === null || previous === null || previous <= 0 ? null : (close / previous - 1) * 100;
}

export interface PastPosition {
	symbol: string;
	qty: number;
	eur: number | null;
	part: number | null;
	gain: number | null;
}

/** Positions as they stood at the end of a day: last known balances at that day's prices, cost as of that day. */
export function positionsOnDay(iso: string, history: readonly { date: string; asset: string; balance: number }[], entries: readonly KrakenLedgerEntry[], priceAt: (asset: string, date: string) => number | undefined): PastPosition[] {
	const balances = new Map<string, number>();
	for (const h of history) if (h.date <= iso) balances.set(h.asset, h.balance);
	const basis = applyPerfEntries(emptyPerf(), entries.filter((e) => e.date <= iso)).costBasis;
	const rows = [...balances]
		.filter(([asset, qty]) => qty > 1e-9 && !isFiat(asset) && !TECHNICAL_ASSETS.has(asset))
		.map(([symbol, qty]) => {
			const price = priceAt(symbol, iso);
			const eur = price === undefined ? null : r2(qty * price);
			const known = basis[symbol];
			const gain = eur !== null && known && known.qty >= qty * 0.95 && known.qty > 0 ? r2(eur - (known.cost / known.qty) * qty) : null;
			return { symbol, qty, eur, gain };
		});
	const sum = rows.reduce((total, r) => total + (r.eur ?? 0), 0);
	return rows.map((r) => ({ ...r, part: r.eur !== null && sum > 0 ? (r.eur / sum) * 100 : null })).sort((a, b) => (b.eur ?? 0) - (a.eur ?? 0));
}

export interface PortfolioMove {
	iso: string;
	label: string;
	eur: number;
	/** The coin bought or sold; absent on a deposit or a withdrawal. */
	asset?: string;
}

/** Buys, sells, deposits and withdrawals, one line per day and kind. */
export function portfolioMoves(entries: readonly KrakenLedgerEntry[]): PortfolioMove[] {
	const sums = new Map<string, PortfolioMove>();
	const add = (iso: string, label: string, eur: number, asset?: string) => {
		const key = `${iso}|${label}`;
		const move = sums.get(key) ?? { iso, label, eur: 0, ...(asset ? { asset } : {}) };
		move.eur = r2(move.eur + eur);
		sums.set(key, move);
	};
	const groups = new Map<string, KrakenLedgerEntry[]>();
	for (const e of entries) {
		if (['trade', 'spend', 'receive'].includes(e.type)) groups.set(e.refid, [...(groups.get(e.refid) ?? []), e]);
		else if (isFiat(e.asset) && e.type === 'deposit' && e.amount > 0) add(e.date, 'Dépôt', toEur(e.amount, e.asset, e.date) ?? 0);
		else if (isFiat(e.asset) && e.type === 'withdrawal' && e.amount < 0) add(e.date, 'Retrait', Math.abs(toEur(e.amount, e.asset, e.date) ?? 0));
	}
	for (const group of groups.values()) {
		const fiat = group.filter((e) => isFiat(e.asset));
		const coin = group.find((e) => !isFiat(e.asset) && !TECHNICAL_ASSETS.has(e.asset));
		if (!coin || fiat.length === 0) continue;
		const eur = Math.abs(fiat.reduce((sum, e) => sum + (toEur(e.amount, e.asset, e.date) ?? 0), 0));
		if (eur > 0) add(coin.date, `${coin.amount > 0 ? 'Achat' : 'Vente'} ${coin.asset}`, eur, coin.asset);
	}
	return [...sums.values()].sort((a, b) => a.iso.localeCompare(b.iso));
}

/** The largest moves from a day on, in date order. */
export function topMoves(moves: readonly PortfolioMove[], from: string, count = 4): PortfolioMove[] {
	return moves
		.filter((m) => m.iso >= from)
		.sort((a, b) => b.eur - a.eur)
		.slice(0, count)
		.sort((a, b) => a.iso.localeCompare(b.iso));
}

export interface SaleSplitRow {
	symbol: string;
	before: number;
	after: number;
}

/** What a sale in percent of each position adds up to, and the split left afterwards. */
export function saleSplit(positions: readonly { symbol: string; eur: number }[], soldPercent: Readonly<Record<string, number>>): { total: number; rows: SaleSplitRow[] } {
	const sold = positions.map((p) => ({ ...p, sold: r2((p.eur * (soldPercent[p.symbol] ?? 0)) / 100) }));
	const before = sold.reduce((sum, p) => sum + p.eur, 0);
	const total = r2(sold.reduce((sum, p) => sum + p.sold, 0));
	const left = before - total;
	return { total, rows: sold.map((p) => ({ symbol: p.symbol, before: before > 0 ? (p.eur / before) * 100 : 0, after: left > 0 ? ((p.eur - p.sold) / left) * 100 : 0 })) };
}

export interface CardCost {
	sent: number;
	today: number;
	count: number;
	allConverted: boolean;
}

/**
 * What left for the card against what it would be worth today: coins converted at today's price,
 * euros sent to the card account as if they had bought BTC that day. Null without a known price.
 */
export function cardCost(fundings: readonly CardFunding[], priceAt: (asset: string, date: string) => number | undefined, priceNow: (asset: string) => number | undefined): CardCost | null {
	const btcNow = priceNow('BTC');
	let sent = 0;
	let today = 0;
	let count = 0;
	for (const f of fundings) {
		const now = f.asset && f.qty ? (priceNow(f.asset) === undefined ? null : priceNow(f.asset)! * f.qty) : btcNow === undefined || priceAt('BTC', f.date) === undefined ? null : (f.eur / priceAt('BTC', f.date)!) * btcNow;
		if (now === null) continue;
		sent += f.eur;
		today += now;
		count++;
	}
	return count === 0 ? null : { sent: r2(sent), today: r2(today), count, allConverted: fundings.every((f) => f.asset !== undefined) };
}
