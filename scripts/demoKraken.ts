/**
 * Demo Kraken ledger (entirely fictitious), stored like `budget:kraken-ledger`: monthly euro
 * deposits since March 2021 spread over BTC, ETH, SOL and DOT, DOT and ETH staking rewards, Krak
 * card cashback in BTC, one ETH withdrawal to an outside wallet, one SOL transfer to another Kraken
 * account and four sales (2022 at a loss, 2024 taxable, 2025 under the 305 € threshold, 2026
 * taxable). Prices are rough monthly levels, enough for plausible quantities; the page values them
 * with the real Kraken candles. Rows stop at `today`; the summary is rebuilt from the rows on load.
 */

type Row = [txid: string, refid: string, at: string, type: string, subtype: string, asset: string, amount: number, fee: number, balance: number];
type Move = [refid: string, at: string, type: string, subtype: string, asset: string, amount: number, fee: number];

const ANCHORS: Record<string, [string, number][]> = {
	BTC: [['2021-03', 48000], ['2021-06', 30000], ['2021-11', 55000], ['2022-01', 38000], ['2022-06', 19000], ['2022-12', 16000], ['2023-06', 25000], ['2023-12', 38000], ['2024-03', 62000], ['2024-08', 53000], ['2024-12', 92000], ['2025-04', 75000], ['2025-08', 100000], ['2025-12', 76000], ['2026-10', 70000]],
	ETH: [['2021-03', 1500], ['2021-11', 4000], ['2022-06', 1100], ['2022-12', 1150], ['2023-06', 1700], ['2023-12', 2000], ['2024-03', 3300], ['2024-08', 2300], ['2024-12', 3400], ['2025-04', 1400], ['2025-08', 3700], ['2025-12', 2600], ['2026-10', 2100]],
	SOL: [['2022-01', 130], ['2022-06', 35], ['2022-12', 10], ['2023-06', 17], ['2023-12', 90], ['2024-03', 170], ['2024-12', 190], ['2025-04', 110], ['2025-08', 170], ['2025-12', 110], ['2026-10', 90]],
	DOT: [['2022-06', 7.5], ['2022-12', 4.5], ['2023-06', 4.5], ['2023-12', 7.5], ['2024-03', 9], ['2024-12', 7], ['2025-04', 3.5], ['2025-12', 2], ['2026-10', 1]]
};

const monthIndex = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;

/** Rough price of an asset in a month: linear between the anchors, flat outside. */
function priceIn(asset: string, ym: string): number {
	const list = ANCHORS[asset]!;
	const m = monthIndex(ym);
	if (m <= monthIndex(list[0]![0])) return list[0]![1];
	for (let i = 1; i < list.length; i++) {
		const [ym1, p1] = list[i]!;
		const [ym0, p0] = list[i - 1]!;
		if (m <= monthIndex(ym1)) return p0 + ((p1 - p0) * (m - monthIndex(ym0))) / (monthIndex(ym1) - monthIndex(ym0));
	}
	return list[list.length - 1]![1];
}

const q8 = (n: number) => Math.round(n * 1e8) / 1e8;
const e4 = (n: number) => Math.round(n * 1e4) / 1e4;

export function demoKrakenLedger(today: string): { entries: Row[]; seenTxids: string[]; balanceHistory: never[]; lastImportAt: number } {
	const moves: Move[] = [];
	const balances: Record<string, number> = {};
	const push = (refid: string, at: string, type: string, subtype: string, asset: string, amount: number, fee = 0) => {
		if (at.slice(0, 10) > today) return;
		const round = asset === 'EUR' ? e4 : q8;
		balances[asset] = round((balances[asset] ?? 0) + amount - fee);
		moves.push([refid, at, type, subtype, asset, round(amount), round(fee)]);
	};
	const buy = (ref: string, at: string, asset: string, eur: number) => {
		const qty = q8(eur / priceIn(asset, at.slice(0, 7)));
		push(ref, at, 'trade', 'tradespot', 'EUR', -eur, e4(eur * 0.0026));
		push(ref, at, 'trade', 'tradespot', asset, qty);
	};
	const sell = (ref: string, at: string, asset: string, qty: number) => {
		const eur = e4(qty * priceIn(asset, at.slice(0, 7)));
		push(ref, at, 'trade', 'tradespot', asset, -qty);
		push(ref, at, 'trade', 'tradespot', 'EUR', eur, e4(eur * 0.0026));
	};

	for (let m = monthIndex('2021-03'); m <= monthIndex(today.slice(0, 7)); m++) {
		const ym = `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`;
		push(`FDEP-${ym}`, `${ym}-05 09:12:00`, 'deposit', '', 'EUR', 160);
		buy(`TBTC-${ym}`, `${ym}-06 10:02:11`, 'BTC', 80);
		buy(`TETH-${ym}`, `${ym}-06 10:03:40`, 'ETH', 40);
		if (ym >= '2022-01') buy(`TSOL-${ym}`, `${ym}-06 10:05:02`, 'SOL', 15);
		if (ym >= '2022-06') buy(`TDOT-${ym}`, `${ym}-06 10:06:30`, 'DOT', 15);
		if (ym >= '2023-01' && (balances['DOT'] ?? 0) > 0) push(`RDOT-${ym}`, `${ym}-15 02:00:00`, 'earn', 'reward', 'DOT', q8(balances['DOT']! * 0.009), q8(balances['DOT']! * 0.0002));
		if (ym >= '2024-01') push(`RETH-${ym}`, `${ym}-15 02:10:00`, 'earn', 'reward', 'ETH', q8(balances['ETH']! * 0.0025));
		if (ym >= '2025-01') push(`CBTC-${ym}`, `${ym}-28 18:40:00`, 'krakcard', 'cashbackreward', 'BTC', q8(2.4 / priceIn('BTC', ym)));
		if (ym === '2022-11') sell('TSELL-2022', '2022-11-21 14:30:00', 'ETH', 0.15);
		if (ym === '2023-09') push('WETH-2023', '2023-09-18 20:15:00', 'withdrawal', '', 'ETH', -0.1, 0.0025);
		if (ym === '2024-03') {
			sell('TSELL-2024', '2024-03-12 11:20:00', 'BTC', 0.05);
			push('WEUR-2024', '2024-03-14 08:00:00', 'withdrawal', '', 'EUR', -2500, 0.09);
		}
		if (ym === '2025-08') sell('TSELL-2025', '2025-08-19 16:45:00', 'SOL', 1.4);
		if (ym === '2025-12') push('XSOL-2025', '2025-12-02 12:00:00', 'transfer', 'useraccounttransfer', 'SOL', -0.5);
		if (ym === '2026-04') sell('TSELL-2026', '2026-04-09 09:30:00', 'BTC', 0.03);
	}
	const running: Record<string, number> = {};
	const rows = moves
		.sort((a, b) => a[1].localeCompare(b[1]))
		.map(([refid, at, type, subtype, asset, amount, fee], i): Row => {
			running[asset] = (asset === 'EUR' ? e4 : q8)((running[asset] ?? 0) + amount - fee);
			return [`LDEMO-${String(i + 1).padStart(5, '0')}`, refid, at, type, subtype, asset, amount, fee, running[asset]!];
		});
	return { entries: rows, seenTxids: rows.map((r) => r[0]), balanceHistory: [], lastImportAt: Date.parse(`${today}T08:00:00Z`) };
}
