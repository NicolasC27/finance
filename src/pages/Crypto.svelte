<script lang="ts">
	import { csvSafe } from '$lib/xlsxWrite';
	import { onMount } from 'svelte';
	import { uiState, showToast } from '$lib/ui.svelte';
	import { formatEUR, formatDate, formatMonth, formatPct } from '$lib/sensitiveFormat';
	import { isPriceable } from '$lib/kraken';
	import { isFiat, toEur } from '$lib/fiat';
	import { getKrakSummary } from '$lib/krakCard.svelte';
	import { navigate, pageSnapshot } from '$lib/router.svelte';
	import {
		krakenState,
		getAssets,
		getCryptoTotal,
		getEurOnKraken,
		getLedgerAsOf,
		getKrakenPerformance,
		getCryptoHistory,
		refreshPrices,
		refreshBalances,
		loadOhlc,
		setManualQty,
		removeManual,
		syncLedgerFromApi,
		getCryptoFlowAssets,
		loadOhlcWeekly,
		priceAtDate
	} from '$lib/wealth.svelte';
	import { krakenLedgerState, getAssetTrades, getLedgerEntries } from '$lib/krakenLedger.svelte';
	import { isRewardLine } from '$lib/krakenPerf';
	import { computeTaxReport, simulateSale, EXEMPTION_THRESHOLD, PFU_TO_CONFIRM, pfuRate } from '$lib/cryptoTax';
	import type { ChartAnnotation } from '$lib/components/BalanceChart.svelte';
	import { clearModuleActions, setModuleActions } from '$lib/sidePanel.svelte';
	import AnimatedAmount from '$lib/components/AnimatedAmount.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import ModuleOptionsButton from '$lib/components/ModuleOptionsButton.svelte';
	import SidePanel from '$lib/components/SidePanel.svelte';
	import Block from '$lib/components/Block.svelte';
	import TileCanvas from '$lib/components/TileCanvas.svelte';
	import CryptoNews from '$lib/components/CryptoNews.svelte';
	import BalanceChart from '$lib/components/BalanceChart.svelte';
	import { orderedIds } from '$lib/layout.svelte';
	import CryptoReplay, { type TwinId } from '$lib/components/CryptoReplay.svelte';
	import CryptoSellSlider from '$lib/components/CryptoSellSlider.svelte';
	import { cardCost, closeMove, dayContributions, portfolioMoves, positionsOnDay, replayTwin, topMoves, saleSplit } from '$lib/cryptoInsights';
	import { assetColor, assetInk } from '$lib/assetColors';
	import { cryptoCaption, cryptoDayCaption } from '$lib/captions';
	import { cardFundings, portfolioFlows } from '$lib/krakenPerf';
	import { closesAt } from '$lib/cryptoValue';
	import { livretARate } from '$lib/inflation';
	import type { BlockElement } from '$lib/layoutModel';
	import type { BalancePoint } from '$lib/data';
	import { todayIso } from '$lib/rangeCalendar';
	import { othersRowSpans, positionColumns, taxColumns } from '$lib/cryptoTables';

	/**
	 * Crypto page (/crypto), one screen: value with today's change and the gain since the start,
	 * the portfolio curve by day; rewards in euros; positions (an asset opens its price chart in the
	 * side panel); taxes with « Si je vends aujourd'hui ». Sync, keys and the ledger export live in ⚙.
	 */

	/** Customisable blocks of the page (default order). */
	const BLOCKS = ['summary', 'positions', 'tax', 'rewards'] as const;

	/** Optional elements of each block (the user can hide them). */
	const SUMMARY_ELEMENTS: BlockElement[] = [
		{ id: 'attente', label: 'Montants en attente' },
		{ id: 'jour', label: 'Variation du jour' },
		{ id: 'bilan', label: 'Gain depuis le début' },
		{ id: 'courbe', label: 'Courbe de la valeur' }
	];
	const REWARDS_ELEMENTS: BlockElement[] = [
		{ id: 'cashback', label: 'Cashback carte Krak' },
		{ id: 'earn', label: 'Staking et earn' },
		{ id: 'carte', label: 'Coût réel de la carte' }
	];
	const POSITIONS_ELEMENTS: BlockElement[] = [
		{ id: 'part', label: 'Part du portefeuille' },
		{ id: 'revient', label: 'Gain' },
		{ id: 'cours', label: 'Variation du jour' }
	];
	const TAX_ELEMENTS: BlockElement[] = [
		{ id: 'simulation', label: "Si je vends aujourd'hui" },
		{ id: 'declare', label: 'Colonne « Déclaré »' },
		{ id: 'alertes', label: 'Avertissements' }
	];

	const thisYear = new Date().getFullYear();
	const today = todayIso();
	const DAY_MS = 86_400_000;
	/** Ledger balances older than this many days read as stale (amber). */
	const STALE_DAYS = 2;

	let manualSymbol = $state('');
	let manualQty = $state('');
	let showSmall = $state(false);
	/** Asset whose price chart is open in the side panel. */
	let openSymbol = $state<string | null>(null);
	type Period = '1M' | '3M' | '6M' | '1A' | '2A';
	let period = $state<Period>('1A');
	const PERIOD_DAYS: Record<Period, number> = { '1M': 30, '3M': 91, '6M': 182, '1A': 365, '2A': 730 };
	type CurvePeriod = '6M' | '1A' | 'Tout';
	let curvePeriod = $state<CurvePeriod>('1A');
	const CURVE_DAYS: Record<CurvePeriod, number> = { '6M': 182, '1A': 365, Tout: Infinity };
	let targetInput = $state('');
	let sellInput = $state('');
	let taxOpenYear = $state<number | null>(null);
	let allYears = $state(false);
	/** Weekly candles of every ledger asset loaded: past valuations (taxes, rewards) stop moving. */
	let pricesReady = $state(false);
	let curveW = $state(0);
	let curveH = $state(0);

	/** Back, Forward and a reload bring back the small positions, the open asset with its period and target, the curve period, the tax rows and the sale amount. */
	pageSnapshot(
		'crypto',
		() => ({ showSmall, openSymbol, period, targetInput, taxOpenYear, curvePeriod, allYears, sellInput }),
		(saved) => {
			if (typeof saved?.showSmall === 'boolean') showSmall = saved.showSmall;
			if (typeof saved?.openSymbol === 'string') openSymbol = saved.openSymbol;
			if (typeof saved?.period === 'string' && Object.keys(PERIOD_DAYS).includes(saved.period)) period = saved.period;
			if (typeof saved?.targetInput === 'string') targetInput = saved.targetInput;
			if (typeof saved?.taxOpenYear === 'number') taxOpenYear = saved.taxOpenYear;
			if (typeof saved?.curvePeriod === 'string' && Object.keys(CURVE_DAYS).includes(saved.curvePeriod)) curvePeriod = saved.curvePeriod;
			if (typeof saved?.allYears === 'boolean') allYears = saved.allYears;
			if (typeof saved?.sellInput === 'string') sellInput = saved.sellInput;
		}
	);

	const assets = $derived(getAssets());
	const total = $derived(getCryptoTotal());
	const eurOnKraken = $derived(getEurOnKraken());
	/** Crypto positions only: the denominator of « Part » and VG of the sale simulation. */
	const cryptoValue = $derived(assets.reduce((s, a) => s + (a.eur ?? 0), 0));
	const perf = $derived(getKrakenPerformance());
	const ledger = $derived(krakenLedgerState.ledger);
	const ledgerEntries = $derived(getLedgerEntries());
	const cryptoHist = $derived(getCryptoHistory());
	const krak = $derived(getKrakSummary());

	const apiLive = $derived(krakenState.balanceStatus === 'ok' && krakenState.balances !== null);
	const ledgerAsOf = $derived(getLedgerAsOf());
	const ledgerAge = $derived(ledgerAsOf ? Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${ledgerAsOf}T12:00:00`)) / DAY_MS) : null);
	const ledgerStale = $derived(ledgerAge !== null && ledgerAge > STALE_DAYS);
	const priceTime = $derived(krakenState.pricesAt > 0 ? new Date(krakenState.pricesAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : null);
	const dayMonth = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

	/** 'Small position' threshold: < 1 % of the crypto positions (or no price). */
	const SMALL_PCT = 1;
	const main = $derived(assets.filter((a) => a.eur !== undefined && cryptoValue > 0 && (a.eur / cryptoValue) * 100 >= SMALL_PCT));
	const small = $derived(assets.filter((a) => !main.includes(a)));
	const smallTotal = $derived(Math.round(small.reduce((s, a) => s + (a.eur ?? 0), 0) * 100) / 100);
	const visible = $derived(showSmall ? [...main, ...small] : main);

	let replayDay = $state<string | null>(null);
	const replayRows = $derived(replayDay ? positionsOnDay(replayDay, ledger.balanceHistory, ledgerEntries, priceAtDate).filter((p) => p.eur === null || p.eur >= 1) : null);
	const replayBySymbol = $derived(replayRows ? new Map(replayRows.map((r) => [r.symbol, r])) : null);
	/** The day under the cursor, row by row: the price move of that day (daily closes only) and the row that moved the portfolio most. */
	const replayMoves = $derived.by(() => {
		if (!replayRows || !replayDay) return null;
		const day = replayDay;
		const shown = new Set(visible.map((a) => a.symbol));
		const pct = new Map(replayRows.map((r) => [r.symbol, closeMove(krakenState.ohlc[r.symbol], day)]));
		const moved = dayContributions(replayRows.filter((r) => shown.has(r.symbol)).map((r) => ({ symbol: r.symbol, eur: r.eur ?? undefined, change24h: pct.get(r.symbol) ?? undefined })));
		return { pct, top: moved.rows[0]?.symbol ?? null };
	});
	/** Held that day but without a row today (sold since, or small): one line, so the table keeps its rows. */
	const replayOthers = $derived.by(() => {
		if (!replayRows) return null;
		const shown = new Set(visible.map((a) => a.symbol));
		const rest = replayRows.filter((r) => !shown.has(r.symbol));
		return { count: rest.length, eur: Math.round(rest.reduce((s, r) => s + (r.eur ?? 0), 0) * 100) / 100, part: rest.reduce((s, r) => s + (r.part ?? 0), 0), symbols: rest.map((r) => r.symbol) };
	});
	/** Share of each row in the crypto positions, today or on the day under the cursor: the strip above the table. */
	const mix = $derived.by(() => {
		const parts = visible.map((a) => ({ symbol: a.symbol, part: replayBySymbol ? (replayBySymbol.get(a.symbol)?.part ?? 0) : a.eur !== undefined && cryptoValue > 0 ? (a.eur / cryptoValue) * 100 : 0 }));
		return { parts, rest: Math.max(0, 100 - parts.reduce((s, p) => s + p.part, 0)) };
	});
	/** Row under the pointer: its segment of the strip stands out. Read by the strip only. */
	let hotSymbol = $state<string | null>(null);
	const flows = $derived(portfolioFlows(ledgerEntries, priceAtDate));
	const moves = $derived(portfolioMoves(ledgerEntries));
	const twins = $derived.by((): Record<TwinId, ReturnType<typeof replayTwin>> | null => {
		if (!cryptoHist.priced || flows.length === 0) return null;
		const days = cryptoHist.points.map((p) => p.iso);
		const real = cryptoHist.points.map((p) => p.balance);
		const daily = closesAt(krakenState.ohlc.BTC ?? [], days);
		const weekly = closesAt(krakenState.ohlcWeekly.BTC ?? [], days);
		const prices = days.map((_, k) => daily[k] ?? weekly[k] ?? null);
		if (prices.every((p) => p === null)) return null;
		return {
			btc: replayTwin(days, real, flows, { kind: 'units', prices }),
			livret: replayTwin(days, real, flows, { kind: 'rate', rateOf: (iso) => livretARate(iso).taux }),
			cash: replayTwin(days, real, flows, { kind: 'flat' })
		};
	});
	const allCurveDays = $derived(cryptoHist.points.map((p) => p.iso));

	const contributions = $derived(dayContributions(assets));
	let showContributions = $state(false);
	const contributionMax = $derived(Math.max(1, ...contributions.rows.map((r) => Math.abs(r.eur))));

	let sellParts = $state<Record<string, number>>({});
	const sellPositions = $derived(main.map((a) => ({ symbol: a.symbol, eur: a.eur! })));
	function changeSellParts(next: Record<string, number>) {
		sellParts = next;
		const total = saleSplit(sellPositions, next).total;
		sellInput = total > 0 ? String(total).replace('.', ',') : '';
	}

	const cardCostView = $derived(cardCost(cardFundings(ledgerEntries), priceAtDate, (asset) => assets.find((a) => a.symbol === asset)?.price ?? krakenState.prices[asset]?.price));

	/** Today's change of the portfolio (since 0 h UTC, Kraken), only when every priced asset has one. */
	const dayChange = $derived.by(() => {
		const priced = assets.filter((a) => a.eur !== undefined);
		if (priced.length === 0 || priced.some((a) => a.change24h === undefined)) return null;
		const eur = priced.reduce((s, a) => s + a.eur! - a.eur! / (1 + a.change24h! / 100), 0);
		const base = total - eur;
		return { eur: Math.round(eur * 100) / 100, pct: base > 0 ? (eur / base) * 100 : 0 };
	});

	const curvePoints = $derived.by((): BalancePoint[] => {
		const days = CURVE_DAYS[curvePeriod];
		if (!Number.isFinite(days)) return cryptoHist.points;
		const from = new Date(`${today}T12:00:00`).getTime() - days * DAY_MS;
		return cryptoHist.points.filter((p) => p.date.getTime() >= from);
	});

	const curveMoves = $derived(curvePoints.length ? topMoves(moves, curvePoints[0]!.iso) : []);

	/** Page sentence: the gain against the deposits and today's move; on the curve, the day under the cursor against today. */
	const pageSentence = $derived.by(() => {
		const last = cryptoHist.points[cryptoHist.points.length - 1];
		if (replayDay && cryptoHist.priced && last && last.iso === today && replayDay !== today) {
			const point = curvePoints.find((p) => p.iso === replayDay);
			if (point) return cryptoDayCaption({ dateLabel: formatDate(replayDay), value: point.balance, today: last.balance });
		}
		const fresh = perf && !(apiLive && ledgerStale) ? perf : null;
		return cryptoCaption({ value: total, gain: fresh?.gain ?? null, invested: fresh?.invested ?? null, gainPct: fresh?.gainPct ?? null, day: dayChange?.eur ?? null });
	});

	/** A quantity of an asset in euros at the price of a day (fiat converted), null when unknown. */
	function eurOnDay(qty: number, asset: string, date: string): number | null {
		if (isFiat(asset)) return toEur(qty, asset, date);
		const p = priceAtDate(asset, date);
		return p === undefined ? null : qty * p;
	}

	/**
	 * Card cashback and staking rewards in euros at the price of the day they came in (the Krak
	 * statements value the cashback the same way): this year and since the start.
	 */
	const rewards = $derived.by(() => {
		let cashback = 0;
		let cashbackCount = 0;
		let cashbackMissing = 0;
		let earnYear = 0;
		let earnAll = 0;
		let earnMissing = 0;
		const year = String(thisYear);
		for (const e of ledgerEntries) {
			const isCashback = e.subtype === 'cashbackreward';
			if (!isCashback && !isRewardLine(e)) continue;
			const q = e.amount - e.fee;
			if (q <= 0) continue;
			const eur = eurOnDay(q, e.asset, e.date);
			if (isCashback) {
				cashbackCount++;
				if (eur === null) cashbackMissing++;
				else cashback += eur;
			} else if (eur === null) {
				if (e.date.startsWith(year)) earnMissing++;
			} else {
				earnAll += eur;
				if (e.date.startsWith(year)) earnYear += eur;
			}
		}
		const r2 = (n: number) => Math.round(n * 100) / 100;
		return { cashback: r2(cashback), cashbackCount, cashbackMissing, earnYear: r2(earnYear), earnAll: r2(earnAll), earnMissing };
	});
	const cashbackFromStatements = $derived(krak.months.length > 0);
	const cashbackTip = $derived.by(() => {
		if (!cashbackFromStatements) return `Cashback carte Krak — ${rewards.cashbackCount} versement${rewards.cashbackCount > 1 ? 's' : ''} du ledger, au cours du jour de versement${rewards.cashbackMissing > 0 ? ` · ${rewards.cashbackMissing} sans cours, non compté${rewards.cashbackMissing > 1 ? 's' : ''}` : ''}`;
		const last = krak.months.slice(-6).reverse().map((m) => `${formatMonth(m.month)} : +${formatEUR(m.data.cashbackEur)} sur ${formatEUR(m.data.spendEur)}`);
		return `Cashback carte Krak — ${krak.months.length} relevé${krak.months.length > 1 ? 's' : ''} · dépensé ${formatEUR(krak.spendEur)} · ${formatEUR(krak.avgPerMonth)} par mois en moyenne\n${last.join('\n')}`;
	});
	const earnTip = $derived(
		`Staking et earn reçus en ${thisYear}, nets de la commission — Au cours du jour de réception · depuis le début : ${formatEUR(rewards.earnAll)} (${Object.entries(ledger.earnTotal)
			.filter(([, q]) => q > 0)
			.map(([s, q]) => `${formatQty(q)} ${s}`)
			.join(', ')})`
	);

	// ---- Taxes (art. 150 VH bis): computed from the ledger rows + price at the date ----
	const taxReport = $derived(ledgerEntries.length > 0 ? computeTaxReport(ledgerEntries, priceAtDate) : null);
	const shownYears = $derived(taxReport ? (allYears ? taxReport.years : taxReport.years.slice(0, 2)) : []);
	const hiddenYears = $derived(taxReport ? taxReport.years.length - shownYears.length : 0);
	const thisYearTax = $derived(taxReport?.years.find((y) => y.year === thisYear));
	const sellAmount = $derived(Number(sellInput.replace(/\s/g, '').replace(',', '.')));
	const sale = $derived(taxReport && Number.isFinite(sellAmount) && sellAmount > 0 ? simulateSale(taxReport, cryptoValue, sellAmount, thisYear) : null);
	/** The 305 € gauge: sold this year, plus the simulated sale; the scale grows past the threshold. */
	const gauge = $derived.by(() => {
		const before = thisYearTax?.totalProceeds ?? 0;
		const after = before + (sale?.proceeds ?? 0);
		const scale = Math.max(EXEMPTION_THRESHOLD, after);
		return { before, after, over: after > EXEMPTION_THRESHOLD, beforePct: (before / scale) * 100, salePct: ((sale?.proceeds ?? 0) / scale) * 100, markPct: (EXEMPTION_THRESHOLD / scale) * 100 };
	});
	const taxRules = $derived(
		`Plus-values de cession, méthode 150 VH bis — Gain = prix de cession − prix d'acquisition × cession / valeur du portefeuille · PFU ${formatPct(pfuRate(thisYear) * 100, 1)} (12,8 % d'impôt + prélèvements sociaux)${PFU_TO_CONFIRM.has(thisYear) ? `, taux ${thisYear} à confirmer` : ''} · exonéré si les ventes de l'année restent ≤ ${EXEMPTION_THRESHOLD} € · ledger et cours Kraken seulement, hors autres plateformes : pas un conseil fiscal, vérifie avec ta déclaration (2086)`
	);

	/** Amounts declared (tax notices) per year, for comparison: persisted. */
	const DECLARED_KEY = 'budget:crypto-tax-declared';
	let declared = $state<Record<string, string>>(loadDeclared());
	function loadDeclared(): Record<string, string> {
		try {
			return JSON.parse(localStorage.getItem(DECLARED_KEY) ?? '{}') as Record<string, string>;
		} catch {
			return {};
		}
	}
	function setDeclared(year: number, raw: string) {
		declared = { ...declared, [year]: raw };
		try {
			localStorage.setItem(DECLARED_KEY, JSON.stringify(declared));
		} catch {
		}
	}
	function declaredValue(year: number): number | null {
		const n = Number((declared[year] ?? '').replace(/\s/g, '').replace(',', '.'));
		return declared[year] && Number.isFinite(n) ? n : null;
	}

	/** Export of the stored ledger (Kraken CSV format): diagnosis, backup, re-import. */
	function exportLedger() {
		const rows = [['txid', 'refid', 'time', 'type', 'subtype', 'aclass', 'wallet', 'asset', 'wallet2', 'amount', 'fee', 'balance'],
			...ledgerEntries.map((e) => [e.txid, e.refid, e.at, e.type, e.subtype, 'currency', 'spot', e.asset, '', String(e.amount), String(e.fee), String(e.balance)])];
		download(rows.map((r) => r.map((v) => `"${csvSafe(String(v)).replace(/"/g, '""')}"`).join(',')).join('\n'), `kraken-ledger-${today}.csv`);
	}

	/** CSV export of a year's disposals (columns of form 2086). */
	function exportCsv(year: number) {
		const y = taxReport?.years.find((t) => t.year === year);
		if (!y) return;
		const rows = [['Date', 'Actif', 'Quantité', 'Prix de cession (€)', 'Frais (€)', 'Valeur globale du portefeuille (€)', 'Prix total d’acquisition (€)', 'Fraction de capital initial (€)', 'Plus ou moins-value (€)'],
			...y.cessions.map((c) => [c.date, c.asset, String(c.qty), c.proceeds.toFixed(2), c.fees.toFixed(2), c.portfolioValue.toFixed(2), c.acquisitionCost.toFixed(2), c.fractionUsed.toFixed(2), c.gain.toFixed(2)])];
		download(`﻿${rows.map((r) => r.map((v) => `"${csvSafe(String(v)).replace(/"/g, '""')}"`).join(';')).join('\n')}`, `cessions-crypto-${year}.csv`);
	}

	function download(text: string, name: string) {
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
		a.download = name;
		a.click();
		URL.revokeObjectURL(a.href);
	}

	// ---- Asset chart (side panel) ----
	const openAsset = $derived(openSymbol ? (assets.find((a) => a.symbol === openSymbol) ?? null) : null);

	function toggleChart(symbol: string) {
		openSymbol = openSymbol === symbol ? null : symbol;
		if (openSymbol) void loadOhlc(openSymbol);
	}

	/** Daily prices (Kraken OHLC closes, up to 2 years) of the open asset, over the chosen period. */
	const chartPoints = $derived.by((): BalancePoint[] => {
		if (!openSymbol) return [];
		const series = krakenState.ohlc[openSymbol] ?? [];
		const from = Date.now() - PERIOD_DAYS[period] * DAY_MS;
		return series
			.filter((p) => p.t >= from)
			.map((p) => {
				const d = new Date(p.t);
				return { date: d, iso: d.toISOString().slice(0, 10), balance: p.close };
			});
	});
	/** Buys/sells of the open asset on the curve (displayed period); their text shows on hover. */
	const chartTrades = $derived.by((): ChartAnnotation[] => {
		if (!openSymbol || chartPoints.length === 0) return [];
		const first = chartPoints[0]!.iso;
		const have = new Set(chartPoints.map((p) => p.iso));
		return getAssetTrades(openSymbol)
			.filter((t) => t.date >= first && have.has(t.date))
			.map((t) => ({ iso: t.date, kind: t.side === 'buy' ? 'salary' : 'expense', label: t.side === 'buy' ? 'Achat' : 'Vente', amount: t.eur, text: `${t.side === 'buy' ? 'Achat' : 'Vente'} ${formatEUR(t.eur)} à ${formatPrice(t.price)}` }));
	});
	const chartStats = $derived.by(() => {
		const pts = chartPoints;
		if (pts.length < 2) return null;
		const first = pts[0]!.balance;
		const last = pts[pts.length - 1]!.balance;
		const closes = pts.map((p) => p.balance);
		return { first, last, pct: first > 0 ? ((last - first) / first) * 100 : 0, high: Math.max(...closes), low: Math.min(...closes) };
	});
	const targetValue = $derived.by(() => {
		const goal = Number(targetInput.replace(/\s/g, '').replace(',', '.'));
		return Number.isFinite(goal) && goal > 0 ? goal : null;
	});
	const chartRefs = $derived(targetValue !== null ? [{ value: targetValue, label: 'Objectif' }] : []);

	/** Crypto price: 4 significant digits ('74 777 €', '0,2128 €'), never '0 €'. */
	function formatPrice(v: number): string {
		const abs = Math.abs(v);
		const digits = abs >= 1000 ? 0 : abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6;
		return `${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v)} €`;
	}
	function formatQty(qty: number): string {
		return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 8 }).format(qty);
	}
	/** Signed percentage with two decimals under 1 %, so a small move never reads « −0,0 % ». */
	function move(v: number): string {
		return formatPct(v, Math.abs(v) < 1 ? 2 : 1, true);
	}
	function pct(eur: number | undefined): string {
		return eur !== undefined && cryptoValue > 0 ? formatPct((eur / cryptoValue) * 100, 1) : '—';
	}
	/** Signed euros with a typographic minus: « +1 234 € », « −56 € ». */
	function signed(v: number): string {
		return `${v >= 0 ? '+' : '−'}${formatEUR(Math.abs(v))}`;
	}
	const tone = (v: number) => (v >= 0 ? 'var(--gain)' : 'var(--amber)');

	function addManual() {
		const qty = Number(manualQty.replace(',', '.'));
		if (!manualSymbol.trim() || !Number.isFinite(qty) || qty <= 0) return;
		setManualQty(manualSymbol, qty);
		manualSymbol = '';
		manualQty = '';
	}

	// ---- Sync (⚙ panel) ----
	let syncing = $state<string | null>(null);
	/** Sync starting point: 'all' (whole history) or a year. */
	let syncYear = $state<string>('all');
	const syncYears = Array.from({ length: thisYear - 2013 + 1 }, (_, i) => String(thisYear - i));

	async function syncHistory() {
		if (syncing) return;
		syncing = 'Connexion…';
		try {
			const since = syncYear === 'all' ? undefined : `${syncYear}-01-01`;
			const r = await syncLedgerFromApi(since, (n, t) => (syncing = `${n} / ${t} lignes…`));
			showToast(`Historique Kraken : ${r.entries} ligne${r.entries > 1 ? 's' : ''} lue${r.entries > 1 ? 's' : ''}, ${r.fresh} nouvelle${r.fresh > 1 ? 's' : ''}, ${r.transactions} opération${r.transactions > 1 ? 's' : ''} EUR ajoutée${r.transactions > 1 ? 's' : ''} au budget`);
		} catch (e) {
			const msg = e instanceof Error ? e.message : 'Erreur';
			showToast(/permission/i.test(msg) ? 'Kraken refuse : ajoute la permission « Consulter le registre » à ta clé API' : `Synchronisation Kraken impossible : ${msg}`);
		} finally {
			syncing = null;
		}
	}

	/** The page hands its sync and export actions to the « ⚙ Crypto » panel while it is shown. */
	$effect(() => {
		if (krakenState.hasKeys || ledgerEntries.length > 0) setModuleActions('crypto', { render: cryptoActions });
		else clearModuleActions('crypto');
		return () => clearModuleActions('crypto');
	});

	/**
	 * Prices on open, live balances with keys, then daily candles of the main and flow assets and
	 * weekly candles of every asset ever held (past valuations: curve, taxes, rewards). Neither fiat
	 * nor KFEE: no EUR pair to request.
	 */
	onMount(() => {
		void refreshPrices();
		if (krakenState.hasKeys) void refreshBalances();
		if (openSymbol) void loadOhlc(openSymbol);
		const ohlcTimer = window.setTimeout(() => {
			for (const a of getAssets().slice(0, 6)) void loadOhlc(a.symbol);
			for (const sym of getCryptoFlowAssets()) void loadOhlc(sym);
			void loadOhlc('BTC');
			void loadOhlcWeekly('BTC');
			const held = new Set(getLedgerEntries().filter((e) => isPriceable(e.asset)).map((e) => e.asset));
			void Promise.allSettled([...held].map((sym) => loadOhlcWeekly(sym))).then(() => (pricesReady = true));
		}, 400);
		const priceTimer = window.setInterval(() => void refreshPrices(), 60_000);
		return () => {
			window.clearTimeout(ohlcTimer);
			window.clearInterval(priceTimer);
		};
	});
</script>

<PageHeader title="Crypto" freshness={false} sentence={pageSentence} sentenceTitle={perf ? `Gain depuis le ${formatDate(perf.since)} — Valeur + sorties − apports` : ''}>
	{#snippet tools()}
		{#if krakenState.balanceStatus === 'error'}
			<span class="chip chip-amber" title="API Kraken en erreur — {krakenState.balanceError || 'Erreur réseau'}{ledgerAsOf ? ` · soldes du relevé au ${formatDate(ledgerAsOf)}` : ''}">API en erreur</span>
		{/if}
		{#if krakenState.priceStatus === 'error' || krakenState.priceStatus === 'offline'}
			<span class="chip chip-amber" title="Cours Kraken indisponibles — {krakenState.priceError || 'hors ligne'}{priceTime ? ` · derniers cours de ${priceTime}` : ''}">prix indisponibles</span>
		{/if}
		{#if apiLive}
			<span class="status meta-xs" title="Soldes Kraken en direct — Lus avec tes clés API{priceTime ? ` · cours de ${priceTime}` : ''}">
				<span class="status-dot" style="background-color: var(--accent);"></span>en direct
			</span>
		{:else if ledgerAsOf && assets.some((a) => a.source === 'ledger')}
			<span class="status meta-xs tabular" style:color={ledgerStale ? 'var(--amber)' : null} title="Soldes du relevé Kraken au {formatDate(ledgerAsOf)} — Valorisés au cours Kraken{priceTime ? ` de ${priceTime}` : ''}{ledgerStale ? ' · synchronise (⚙) pour les mettre à jour' : ''}">
				<span class="status-dot" style="background-color: {ledgerStale ? 'var(--amber)' : 'var(--gain)'};"></span>soldes au {dayMonth(ledgerAsOf)}
			</span>
		{:else if assets.some((a) => a.source === 'manual')}
			<span class="chip chip-muted" title="Quantités saisies à la main{priceTime ? ` — Cours Kraken de ${priceTime}` : ''}">saisie manuelle</span>
		{/if}
		<ModuleOptionsButton module="crypto" />
	{/snippet}
</PageHeader>

<TileCanvas page="crypto" defaults={BLOCKS}>
	{#each orderedIds('crypto', BLOCKS) as id (id)}
		{#if id === 'summary'}
			<Block page="crypto" {id} defaults={BLOCKS} title="Portefeuille" size="M" elements={SUMMARY_ELEMENTS} class="hero-in-1">
				{#snippet children(show, _size, box)}
		<div class="tuile-col @container" class:tuile-pleine={!!box} style:min-height={box ? `${box.h}px` : null}>
			<div class="flex flex-wrap items-end gap-x-6 gap-y-2">
				<div title={eurOnKraken > 0 ? `Valeur du portefeuille — Dont ${formatEUR(eurOnKraken)} en euros sur Kraken` : undefined}>
					<p class="label-xs">Valeur du portefeuille</p>
					<p class="stat-amount mt-1"><AnimatedAmount sensitive value={total} format={formatEUR} /></p>
				</div>
				{#if dayChange && show('jour')}
					<div title="Aujourd'hui — Depuis l'ouverture du jour (0 h UTC), cours Kraken">
						<p class="meta-xs">Aujourd'hui</p>
						<p class="amount-md tabular" style:color={tone(dayChange.eur)}>{signed(dayChange.eur)} <span class="meta-xs" style:color={tone(dayChange.eur)}>{move(dayChange.pct)}</span></p>
					</div>
				{/if}
				{#if perf && show('bilan')}
					<div
						style:opacity={apiLive && ledgerStale ? 0.6 : null}
						title="Gain depuis le {formatDate(perf.since)} — Valeur + sorties − apports · apports {formatEUR(perf.invested)} · sorties {formatEUR(perf.withdrawn)}{perf.gainPct !== undefined ? ` · ${formatPct(perf.gainPct, 1, true)} des apports` : ''}{apiLive && ledgerStale ? ` · apports et sorties au ${formatDate(ledgerAsOf)} : synchronise (⚙) pour un gain à jour` : ''}"
					>
						<p class="meta-xs">Depuis le début</p>
						<p class="amount-md tabular" style:color={tone(perf.gain)}>{signed(perf.gain)}</p>
					</div>
				{/if}
				{#if perf && (perf.unpricedFlows > 0 || perf.unpricedAssets > 0)}
					<span class="chip chip-amber self-center" title="Valeurs incomplètes — {perf.unpricedFlows > 0 ? `${perf.unpricedFlows} mouvement${perf.unpricedFlows > 1 ? 's' : ''} crypto sans cours connu, hors apports et sorties` : ''}{perf.unpricedFlows > 0 && perf.unpricedAssets > 0 ? ' · ' : ''}{perf.unpricedAssets > 0 ? `${perf.unpricedAssets} actif${perf.unpricedAssets > 1 ? 's' : ''} sans cours, compté${perf.unpricedAssets > 1 ? 's' : ''} 0 €` : ''}">sans cours</span>
				{/if}
			</div>
			{#if contributions.top && show('jour')}
				<button type="button" class="day-line tabular mt-1.5" aria-expanded={showContributions} title="Voir la contribution de chaque actif" onclick={() => (showContributions = !showContributions)} data-crypto-day>
					{signed(contributions.total)} aujourd’hui{contributions.rows.length === 1 ? `, tout en ${contributions.top.symbol}` : `, dont ${signed(contributions.top.eur)} en ${contributions.top.symbol}`}
				</button>
				{#if showContributions}
					<ul class="contrib mt-1.5" data-crypto-contrib>
						{#each contributions.rows as row (row.symbol)}
							<li class="tabular"><span>{row.symbol}</span><span class="contrib-track"><i style="width: {(Math.abs(row.eur) / contributionMax) * 100}%; background: {tone(row.eur)};"></i></span><span style:color={tone(row.eur)}>{signed(row.eur)}</span></li>
						{/each}
					</ul>
				{/if}
			{/if}
			{#if Object.keys(krakenState.hold).length > 0 && show('attente')}
				<p class="meta-xs mt-1" title="En attente — Dépôts ou retraits pas encore crédités par Kraken : hors valeur">
					En attente : {Object.entries(krakenState.hold).map(([sym, q]) => `${formatQty(q)} ${sym}`).join(' · ')}
				</p>
			{/if}
			{#if !perf}
				<p class="meta-xs mt-2">Synchronise l'historique (⚙) ou importe un relevé CSV Kraken pour voir ton gain.</p>
			{/if}
			{#if curvePoints.length > 1 && show('courbe')}
				<div class="courbe-bloc mt-2 flex flex-col">
					<div class="mb-1 flex items-center justify-between gap-2">
						<p class="meta-xs">{cryptoHist.priced ? 'Valeur par jour' : `Solde ${cryptoHist.fallbackAsset ?? ''} · cours indisponibles`}</p>
						<div class="seg seg-sm" role="group" aria-label="Période de la courbe">
							{#each Object.keys(CURVE_DAYS) as p (p)}
								<button type="button" aria-pressed={curvePeriod === p} onclick={() => (curvePeriod = p as CurvePeriod)}>{p}</button>
							{/each}
						</div>
					</div>
					{#if cryptoHist.priced}
						<CryptoReplay points={curvePoints} allDays={allCurveDays} {twins} realGain={perf?.gain ?? null} moves={curveMoves} height={box ? Math.max(150, box.h - 190) : 190} onday={(iso) => (replayDay = iso)} />
					{:else if box}
						<div class="courbe-cadre" bind:clientWidth={curveW} bind:clientHeight={curveH}>
							{#if curveW > 0 && curveH > 0}<BalanceChart sensitive points={curvePoints} height={curveH} formatValue={cryptoHist.priced ? undefined : formatQty} />{/if}
						</div>
					{:else}
						<BalanceChart sensitive points={curvePoints} height={170} formatValue={cryptoHist.priced ? undefined : formatQty} />
					{/if}
				</div>
			{/if}
		</div>
				{/snippet}
			</Block>
		{:else if id === 'rewards'}
			<Block page="crypto" {id} defaults={BLOCKS} title="Récompenses" size="S" elements={REWARDS_ELEMENTS} class="hero-in-3">
				{#snippet children(show)}
		<p class="label-xs">Récompenses</p>
		{#if (rewards.cashbackCount > 0 || cashbackFromStatements || rewards.earnAll > 0 || rewards.earnMissing > 0) && (show('cashback') || show('earn'))}
			<div class="mt-2 grid grid-cols-2 gap-3">
				{#if show('cashback') && (cashbackFromStatements || rewards.cashbackCount > 0)}
					<div title={cashbackTip}>
						<p class="meta-xs">Cashback carte</p>
						<p class="amount-md tabular" style="color: var(--gain);">+{formatEUR(cashbackFromStatements ? krak.cashbackEur : rewards.cashback)}</p>
					</div>
					{#if cashbackFromStatements && krak.rate !== null}
						<div title="Taux de cashback — Cashback reçu / dépensé avec la carte, d'après tes relevés Krak">
							<p class="meta-xs">Taux</p>
							<p class="amount-md tabular">{formatPct(krak.rate, 1)}</p>
						</div>
					{/if}
				{/if}
				{#if show('earn') && (rewards.earnAll > 0 || rewards.earnMissing > 0)}
					<div title={earnTip}>
						<p class="meta-xs">Staking {thisYear}</p>
						<p class="amount-md tabular" style="color: var(--gain);">
							+{formatEUR(rewards.earnYear)}
							{#if rewards.earnMissing > 0}<span class="chip chip-amber" title="Partiel — {rewards.earnMissing} versement{rewards.earnMissing > 1 ? 's' : ''} sans cours connu, non compté{rewards.earnMissing > 1 ? 's' : ''}">partiel</span>{/if}
						</p>
					</div>
				{/if}
			</div>
		{:else}
			<p class="meta-xs mt-2">Aucune récompense connue pour l'instant.</p>
		{/if}
		{#if cardCostView && show('carte')}
			<div class="mt-3 border-t pt-2 text-[12px]" style="border-color: var(--border-subtle);" data-crypto-card title={cardCostView.allConverted ? 'Valeur aujourd’hui des cryptos converties pour payer avec la carte' : 'Euros envoyés au compte de la carte, comparés au BTC qu’ils auraient acheté ce jour-là : un calcul sur le passé, pas un conseil'}>
				<p class="text-secondary">Vers la carte : <span class="tabular" style="color: var(--text);">{formatEUR(cardCostView.sent)}</span> en {cardCostView.count} fois</p>
				<p class="text-secondary">{cardCostView.allConverted ? 'Ces cryptos vaudraient' : 'En BTC, ça vaudrait'} <span class="tabular font-medium" style="color: var(--text);">{formatEUR(cardCostView.today)}</span> aujourd’hui{#if cashbackFromStatements || rewards.cashback > 0}, cashback reçu <span class="tabular" style="color: var(--gain);">+{formatEUR(cashbackFromStatements ? krak.cashbackEur : rewards.cashback)}</span>{/if}</p>
			</div>
		{/if}
		{#if !cashbackFromStatements && show('cashback')}
			<button type="button" class="meta-xs mt-3 cursor-pointer underline" title="Relevés Krak — Les relevés mensuels (PDF) donnent le cashback et les dépenses carte par commerçant" onclick={() => navigate('/transactions')}>Importer les relevés Krak</button>
		{/if}
				{/snippet}
			</Block>
		{:else if id === 'positions'}
			<Block page="crypto" {id} defaults={BLOCKS} title="Positions" size="M" elements={POSITIONS_ELEMENTS} class="hero-in-2">
				{#snippet children(show)}
		{@const scrub = replayBySymbol !== null}
		<div class="mb-1 flex items-center justify-between gap-2">
			<h2 class="label-xs">{replayDay ? `Positions au ${formatDate(replayDay)}` : `Positions · ${assets.length}`}</h2>
			{#if replayOthers}
				{#if replayOthers.count > 0 && (small.length === 0 || showSmall)}<span class="meta-xs tabular" title="Détenus ce jour-là, sans ligne aujourd’hui — {replayOthers.symbols.join(', ')}">+ {replayOthers.count} autre{replayOthers.count > 1 ? 's' : ''} · {formatEUR(replayOthers.eur)}</span>{/if}
			{:else if eurOnKraken > 0}<span class="meta-xs tabular" title="Euros sur Kraken — Comptés dans la valeur du portefeuille, pas dans les parts">+ {formatEUR(eurOnKraken)} en euros</span>{/if}
		</div>
		{#if assets.length > 0}
			{#if show('part') && cryptoValue > 0}
				<div class="mix" class:is-scrub={scrub} class:has-hot={hotSymbol !== null && !scrub} aria-hidden="true" data-crypto-mix>
					{#each mix.parts as part (part.symbol)}<i class:is-hot={hotSymbol === part.symbol} style="flex-grow: {part.part.toFixed(2)}; background-color: {assetInk(part.symbol)};"></i>{/each}
					<i class="mix-rest" style="flex-grow: {mix.rest.toFixed(2)};"></i>
				</div>
			{/if}
			<div class="overflow-x-auto">
				<table class="pos w-full border-collapse text-[12px]" data-crypto-replay={scrub ? '' : undefined}>
					<thead>
						<tr class="text-left">
							<th class="label-plain py-1.5 pr-3">Actif</th>
							<th class="label-plain col-value py-1.5 pr-3 text-right">Valeur</th>
							{#if show('part')}<th class="label-plain col-part py-1.5 pr-3 text-right" title="Part — Des positions crypto, euros à part">Part</th>{/if}
							{#if show('revient')}<th class="label-plain col-gain py-1.5 pr-3 text-right" title={scrub ? 'Gain — Plus-value latente à cette date, par rapport au prix de revient de ce jour' : 'Gain — Plus-value latente par rapport à ton prix de revient'}>Gain</th>{/if}
							{#if show('cours')}<th class="label-plain col-day py-1.5 text-right" title={scrub ? 'Jour — Variation du cours ce jour-là : clôture contre clôture de la veille (jours UTC), cours Kraken' : "Jour — Variation du cours depuis l'ouverture du jour (0 h UTC), cours Kraken"}>Jour</th>{/if}
						</tr>
					</thead>
					<tbody>
						{#each visible as asset (asset.symbol)}
							{@const past = replayBySymbol?.get(asset.symbol) ?? null}
							{@const dayPct = scrub ? (replayMoves?.pct.get(asset.symbol) ?? null) : (asset.change24h ?? null)}
							<tr
								class="pos-row row-hover press cursor-pointer border-t"
								class:is-mover={scrub && replayMoves?.top === asset.symbol}
								class:is-absent={scrub && !past}
								style="border-color: var(--border-subtle); --asset: {assetColor(asset.symbol)};"
								style:background-color={openSymbol === asset.symbol ? 'var(--surface-2)' : null}
								aria-expanded={openSymbol === asset.symbol}
								onclick={() => toggleChart(asset.symbol)}
								onpointerenter={() => (hotSymbol = asset.symbol)}
								onpointerleave={() => (hotSymbol = null)}
							>
								<td class="py-1 pr-3" title={scrub && replayDay ? (past ? `${asset.symbol} le ${formatDate(replayDay)} — ${formatQty(past.qty)} ${asset.symbol}` : `${asset.symbol} — Pas détenu le ${formatDate(replayDay)}`) : `${asset.symbol} — ${formatQty(asset.qty)} ${asset.symbol}${asset.price !== undefined ? ` à ${formatPrice(asset.price)}` : ' · sans cours'}${asset.avgCost !== undefined ? ` · prix de revient ${formatPrice(asset.avgCost)}` : ''}`}>
									<span class="flex items-center gap-2 font-medium">
										<span class="mark serif" aria-hidden="true">{asset.symbol.charAt(0)}</span>
										{asset.symbol}
										{#if asset.source === 'manual' && !krakenState.hasKeys}
											<button type="button" class="meta-xs cursor-pointer hover:underline" title="Retirer cet actif" aria-label="Retirer {asset.symbol}" onclick={(e) => { e.stopPropagation(); removeManual(asset.symbol); }}>✕</button>
										{/if}
									</span>
								</td>
								<td class="tabular py-1 pr-3 text-right font-medium">{scrub ? (past && past.eur !== null ? formatEUR(past.eur) : '—') : asset.eur !== undefined ? formatEUR(asset.eur) : '—'}</td>
								{#if show('part')}<td class="tabular py-1 pr-3 text-right text-secondary">{scrub ? (past && past.part !== null ? formatPct(past.part, 1) : '—') : pct(asset.eur)}</td>{/if}
								{#if show('revient')}
									{#if scrub}
										<td class="tabular py-1 pr-3 text-right whitespace-nowrap" style:color={past && past.gain !== null ? tone(past.gain) : null}>
											{#if past && past.gain !== null && past.eur !== null}
												<span class="font-medium">{signed(past.gain)}</span>{#if past.eur - past.gain > 0}&nbsp;<span class="meta-xs" style:color={tone(past.gain)}>{formatPct((past.gain / (past.eur - past.gain)) * 100, 0, true)}</span>{/if}
											{:else}
												<span class="text-secondary">—</span>
											{/if}
										</td>
									{:else}
										<td class="tabular py-1 pr-3 text-right whitespace-nowrap" style:color={asset.pnlEur !== undefined ? tone(asset.pnlEur) : null} title={asset.basisQty !== undefined ? `Coût connu — ${formatQty(asset.basisQty)} ${asset.symbol} pour ${formatEUR(asset.basisCost ?? 0)} · couvre ${formatPct((asset.pnlCoverage ?? 1) * 100, 0)} de la position` : undefined}>
											{#if asset.pnlEur !== undefined && asset.pnlPct !== undefined}
												<span class="font-medium">{signed(asset.pnlEur)}</span>&nbsp;<span class="meta-xs" style:color={tone(asset.pnlEur)}>{formatPct(asset.pnlPct, 0, true)}</span>
												{#if (asset.pnlCoverage ?? 1) < 0.95}<span class="chip chip-amber ml-1" title="Partiel — Plus-value sur la part connue seulement : une partie a été acquise avant le début de l'historique">partiel</span>{/if}
											{:else}
												<span class="text-secondary">—</span>
											{/if}
										</td>
									{/if}
								{/if}
								{#if show('cours')}
									<td class="day tabular py-1 text-right" style:color={dayPct !== null ? tone(dayPct) : null}>{dayPct !== null ? move(dayPct) : '—'}</td>
								{/if}
							</tr>
						{/each}
						{#if small.length > 0}
							{@const pastRest = replayOthers && !showSmall ? replayOthers : null}
							<tr class="row-hover press cursor-pointer border-t" style="border-color: var(--border-subtle);" aria-expanded={showSmall} onclick={() => (showSmall = !showSmall)}>
								<td class="py-1 pr-3 text-secondary" colspan={othersRowSpans(show).lead} title={pastRest ? `Détenus ce jour-là, sans ligne aujourd’hui — ${pastRest.symbols.join(', ') || 'aucun'}` : `${showSmall ? 'Masquer' : 'Afficher'} les petites positions — Moins de ${SMALL_PCT} % ou sans cours : ${small.map((a) => a.symbol).join(', ')}`}>{showSmall ? 'Masquer les petites' : `Autres · ${pastRest ? pastRest.count : small.length}`}</td>
								<td class="tabular py-1 pr-3 text-right text-secondary">{showSmall ? '' : formatEUR(pastRest ? pastRest.eur : smallTotal)}</td>
								{#if show('part')}<td class="tabular py-1 pr-3 text-right text-secondary">{showSmall ? '' : pastRest ? formatPct(pastRest.part, 1) : pct(smallTotal)}</td>{/if}
								{#if othersRowSpans(show).tail > 0}<td colspan={othersRowSpans(show).tail}></td>{/if}
							</tr>
						{/if}
					</tbody>
				</table>
			</div>
		{:else}
			<div class="rounded-lg border border-dashed" style="border-color: var(--border);">
				{#if !krakenState.hasKeys}
					<EmptyState inline icon="key" title="Kraken non configuré" text="Connecte tes clés API (lecture seule) ou saisis tes quantités." ctaLabel="Configurer les clés API" onCta={() => (uiState.krakenModalOpen = true)} />
				{:else}
					<EmptyState inline icon="coins" title="Aucun actif crypto" text="Rien sur Kraken pour l'instant." />
				{/if}
			</div>
		{/if}
		{#if !krakenState.hasKeys}
			<form
				class="mt-2 flex flex-wrap items-end gap-2 border-t pt-2"
				style="border-color: var(--border-subtle);"
				onsubmit={(e) => {
					e.preventDefault();
					addManual();
				}}
			>
				<input type="text" class="input-surface w-20 uppercase" placeholder="BTC" maxlength="8" bind:value={manualSymbol} aria-label="Symbole de l'actif" />
				<input type="text" inputmode="decimal" class="input-surface tabular w-28" placeholder="0,25" bind:value={manualQty} aria-label="Quantité détenue" />
				<button type="submit" class="btn btn-secondary btn-sm" title="Ajouter à la main — Quantité détenue, valorisée au cours Kraken">Ajouter</button>
			</form>
		{/if}
				{/snippet}
			</Block>
		{:else if id === 'tax'}
			{#if taxReport}
			<Block page="crypto" {id} defaults={BLOCKS} title="Fiscalité" size="L" elements={TAX_ELEMENTS} class="hero-in-3">
				{#snippet children(show)}
			<div class="mb-1 flex items-center justify-between gap-2">
				<h2 class="label-xs" title={taxRules}>Fiscalité</h2>
				{#if taxReport.warnings.length > 0 && show('alertes')}
					<span class="chip chip-amber" title={`À vérifier à la main\n${taxReport.warnings.join('\n')}`}>{taxReport.warnings.length} à vérifier</span>
				{/if}
			</div>
			{#if show('simulation')}
				<div class="sell" aria-busy={!pricesReady}>
					{#if sellPositions.length > 0}
						<CryptoSellSlider positions={sellPositions} parts={sellParts} onchange={changeSellParts} tax={sale ? (sale.exempt ? 0 : sale.extraTax) : null} proceeds={sale?.proceeds ?? 0} />
					{/if}
					<div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
						<label class="flex items-center gap-1.5">
							<span class="text-secondary">Si je vends aujourd'hui</span>
							<input type="text" inputmode="decimal" class="input-surface tabular w-24 text-right" placeholder="montant" bind:value={sellInput} oninput={() => (sellParts = {})} aria-label="Montant à vendre en euros" />
							<span class="text-secondary">€</span>
						</label>
						{#if sale}
							<span title="Plus-value de la vente — {formatEUR(sale.proceeds)} − prix d'acquisition {formatEUR(taxReport.remainingCost)} × {formatEUR(sale.proceeds)} / portefeuille {formatEUR(cryptoValue)} = {signed(sale.gain)}, hors frais{sale.gain < 0 ? ' · une moins-value ne se reporte pas' : ''}">
								<span class="text-secondary">{sale.gain >= 0 ? 'plus-value' : 'moins-value'}</span>
								<span class="tabular font-medium" style:color={sale.gain >= 0 ? null : 'var(--amber)'}>{signed(sale.gain)}</span>
							</span>
							<span title={sale.exempt ? `Exonéré — Ventes ${thisYear} : ${formatEUR(sale.yearProceeds)}, sous le seuil de ${EXEMPTION_THRESHOLD} €` : `Impôt en plus — Impôt ${thisYear} estimé : ${formatEUR(sale.taxBefore)} sans la vente, ${formatEUR(sale.taxAfter)} avec (PFU ${formatPct(sale.rate * 100, 1)} sur la plus-value nette de l'année)`}>
								<span class="text-secondary">impôt</span>
								{#if sale.exempt}<span class="chip chip-accent">exonéré</span>{:else}<span class="tabular font-medium" style:color={sale.extraTax > 0 ? 'var(--amber)' : null}>{sale.extraTax === 0 ? '0 €' : signed(sale.extraTax)}</span>{/if}
							</span>
						{/if}
					</div>
					<div class="mt-1.5 flex flex-wrap items-center gap-2 text-[12px]" title="Seuil d'exonération {thisYear} — Ventes de l'année : {formatEUR(gauge.before)}{sale ? ` + ${formatEUR(sale.proceeds)} = ${formatEUR(gauge.after)}` : ''} · exonéré tant que le total reste ≤ {EXEMPTION_THRESHOLD} €">
						<span class="text-secondary">Ventes {thisYear}</span>
						<span class="gauge" aria-hidden="true">
							<span class="gauge-fill" style="width: {gauge.beforePct}%; background-color: {gauge.over ? 'var(--amber)' : 'var(--gain)'};"></span>
							<span class="gauge-fill gauge-sale" style="left: {gauge.beforePct}%; width: {gauge.salePct}%; background-color: {gauge.over ? 'var(--amber)' : 'var(--gain)'};"></span>
							{#if gauge.markPct < 100}<span class="gauge-mark" style="left: {gauge.markPct}%;"></span>{/if}
						</span>
						<span class="meta-xs tabular" style:color={gauge.over ? 'var(--amber)' : null}>{gauge.over ? `${formatEUR(gauge.after)} · seuil de ${EXEMPTION_THRESHOLD} € dépassé` : `reste ${formatEUR(EXEMPTION_THRESHOLD - gauge.after)} sous ${EXEMPTION_THRESHOLD} €`}</span>
					</div>
				</div>
			{/if}
			{#if taxReport.years.length === 0}
				<p class="meta-xs mt-2">Aucune vente crypto → euros dans l'historique : rien à déclarer.</p>
			{:else}
				<div class="mt-2 overflow-x-auto" class:loading={!pricesReady} aria-busy={!pricesReady}>
					<table class="w-full border-collapse text-[12px]">
						<thead>
							<tr class="text-left">
								<th class="label-plain py-1.5 pr-3">Année</th>
								<th class="label-plain py-1.5 pr-3 text-right">Cessions</th>
								<th class="label-plain py-1.5 pr-3 text-right" title="Ventes cumulées — Toutes les ventes crypto → euros de l'année : le volume comparé au seuil de {EXEMPTION_THRESHOLD} €">Ventes</th>
								<th class="label-plain py-1.5 pr-3 text-right">Plus-value</th>
								<th class="label-plain py-1.5 pr-3 text-right" title="Impôt estimé — PFU sur la plus-value nette de l'année, ou rien si exonérée ou en perte">Impôt</th>
								{#if show('declare')}<th class="label-plain py-1.5 text-right" title="Déclaré — Montant de ton avis d'impôt, pour comparer : ligne « Revenus au taux forfaitaire »">Déclaré</th>{/if}
							</tr>
						</thead>
						<tbody>
							{#each shownYears as y (y.year)}
								{@const dec = declaredValue(y.year)}
								<tr class="row-hover press cursor-pointer border-t" style="border-color: var(--border-subtle);" style:background-color={taxOpenYear === y.year ? 'var(--surface-2)' : null} aria-expanded={taxOpenYear === y.year} onclick={() => (taxOpenYear = taxOpenYear === y.year ? null : y.year)}>
									<td class="py-1 pr-3 font-medium">{y.year}</td>
									<td class="tabular py-1 pr-3 text-right">{y.cessions.length}</td>
									<td class="tabular py-1 pr-3 text-right">{formatEUR(y.totalProceeds)}</td>
									<td class="tabular py-1 pr-3 text-right font-medium" style:color={y.netGain >= 0 ? null : 'var(--amber)'}>{signed(y.netGain)}</td>
									<td class="tabular py-1 pr-3 text-right">
										{#if y.exempt}<span class="chip chip-accent">exonéré</span>{:else if y.taxEstimate > 0}{formatEUR(y.taxEstimate)}{:else}<span class="text-secondary" title="En perte — Pas d'impôt ; une moins-value ne se reporte pas">—</span>{/if}
									</td>
									{#if show('declare')}
										<td class="py-0.5 text-right" onclick={(e) => e.stopPropagation()} title={dec !== null ? `Écart avec l'estimation — ${signed(dec - y.netGain)}` : undefined}>
											<input type="text" inputmode="decimal" class="input-surface tabular w-24 text-right" style:color={dec === null ? null : Math.abs(dec - y.netGain) < 1 ? 'var(--gain)' : 'var(--amber)'} placeholder="—" value={declared[y.year] ?? ''} aria-label="Montant déclaré {y.year}" oninput={(e) => setDeclared(y.year, (e.target as HTMLInputElement).value)} />
										</td>
									{/if}
								</tr>
								{#if taxOpenYear === y.year}
									<tr style="background-color: var(--bg);">
										<td colspan={taxColumns(show)} class="px-2 py-2">
											<table class="w-full text-[11px]">
												<thead>
													<tr class="text-left">
														<th class="meta-xs pb-1 font-normal">Date</th>
														<th class="meta-xs pb-1 font-normal">Actif</th>
														<th class="meta-xs pb-1 text-right font-normal">Cession</th>
														<th class="meta-xs pb-1 text-right font-normal" title="Valeur globale du portefeuille au jour de la cession">Portefeuille</th>
														<th class="meta-xs pb-1 text-right font-normal" title="Prix total d'acquisition restant">PTA</th>
														<th class="meta-xs pb-1 text-right font-normal">Plus-value</th>
													</tr>
												</thead>
												<tbody>
													{#each y.cessions as c, ci (`${c.date}|${c.asset}|${ci}`)}
														<tr class="border-t" style="border-color: var(--border-subtle);">
															<td class="tabular py-0.5">{formatDate(c.date)}</td>
															<td class="py-0.5" title="{c.asset} — {formatQty(c.qty)} {c.asset} · frais {formatEUR(c.fees)}">{c.asset}{#if c.currency}<span class="chip chip-muted ml-1" title="Vente en {c.currency} — Convertie en euros au taux annuel moyen">{c.currency}</span>{/if}{#if c.unpricedAssets.length > 0}<span class="chip chip-amber ml-1" title="Sans cours à cette date — {c.unpricedAssets.join(', ')} : valeur du portefeuille sous-estimée">{c.unpricedAssets.length} sans cours</span>{/if}</td>
															<td class="tabular py-0.5 text-right">{formatEUR(c.proceeds)}</td>
															<td class="tabular py-0.5 text-right text-secondary">{formatEUR(c.portfolioValue)}</td>
															<td class="tabular py-0.5 text-right text-secondary">{formatEUR(c.acquisitionCost)}</td>
															<td class="tabular py-0.5 text-right font-medium" style:color={c.gain >= 0 ? null : 'var(--amber)'}>{signed(c.gain)}</td>
														</tr>
													{/each}
												</tbody>
											</table>
											<div class="mt-1.5 flex justify-end">
												<button type="button" class="btn btn-secondary btn-sm" title="CSV {y.year} — Colonnes du formulaire 2086" onclick={() => exportCsv(y.year)}>CSV 2086</button>
											</div>
										</td>
									</tr>
								{/if}
							{/each}
							{#if hiddenYears > 0 || allYears}
								<tr class="row-hover press cursor-pointer border-t" style="border-color: var(--border-subtle);" onclick={() => (allYears = !allYears)}>
									<td colspan={taxColumns(show)} class="meta-xs py-1">{allYears ? 'Moins d’années' : `+ ${hiddenYears} année${hiddenYears > 1 ? 's' : ''}`}</td>
								</tr>
							{/if}
						</tbody>
					</table>
				</div>
			{/if}
				{/snippet}
			</Block>
			{/if}
		{/if}
	{/each}
</TileCanvas>

<SidePanel open={!!openAsset} title={openAsset ? openAsset.symbol : ''} onClose={() => (openSymbol = null)} width={560}>
	{#if openAsset}
		<div class="flex flex-wrap items-end gap-x-6 gap-y-2">
			<div title="{openAsset.symbol} — {formatQty(openAsset.qty)} {openAsset.symbol}{openAsset.price !== undefined ? ` à ${formatPrice(openAsset.price)}` : ''}">
				<p class="meta-xs">Valeur</p>
				<p class="amount-md tabular">{openAsset.eur !== undefined ? formatEUR(openAsset.eur) : '—'}</p>
			</div>
			{#if openAsset.pnlEur !== undefined}
				<div title="Gain — Prix de revient {formatPrice(openAsset.avgCost ?? 0)}{openAsset.pnlPct !== undefined ? ` · ${formatPct(openAsset.pnlPct, 1, true)}` : ''}">
					<p class="meta-xs">Gain</p>
					<p class="amount-md tabular" style:color={tone(openAsset.pnlEur)}>{signed(openAsset.pnlEur)}</p>
				</div>
			{/if}
			{#if chartStats}
				<div title="{PERIOD_DAYS[period]} derniers jours — De {formatPrice(chartStats.first)} à {formatPrice(chartStats.last)} · haut {formatPrice(chartStats.high)} · bas {formatPrice(chartStats.low)}">
					<p class="meta-xs">Cours · {period}</p>
					<p class="amount-md tabular" style:color={tone(chartStats.pct)}>{formatPct(chartStats.pct, 1, true)}</p>
				</div>
			{/if}
		</div>
		<div class="mt-3 mb-1 flex items-center justify-between gap-2">
			<div class="seg seg-sm" role="group" aria-label="Période du graphique">
				{#each Object.keys(PERIOD_DAYS) as p (p)}
					<button type="button" aria-pressed={period === p} onclick={() => (period = p as Period)}>{p}</button>
				{/each}
			</div>
			<label class="flex items-center gap-1.5 text-[12px]" title="Objectif — Une ligne sur le graphique{targetValue !== null && openAsset.price !== undefined ? ` · ${formatPct((targetValue / openAsset.price - 1) * 100, 0, true)} depuis le cours actuel` : ''}">
				<span class="text-secondary">Objectif</span>
				<input type="text" inputmode="decimal" class="input-surface tabular w-24 text-right" placeholder="—" bind:value={targetInput} aria-label="Objectif de prix en euros" />
			</label>
		</div>
		{#if chartPoints.length > 1}
			<BalanceChart sensitive points={chartPoints} height={300} formatValue={formatPrice} annotations={chartTrades} markerLabels={false} reference={openAsset.avgCost !== undefined ? { value: openAsset.avgCost, label: 'PRU' } : undefined} references={chartRefs} />
		{:else if krakenState.ohlc[openAsset.symbol]}
			<p class="meta-xs py-8 text-center">Pas assez de cours sur cette période.</p>
		{:else}
			<p class="meta-xs py-8 text-center">Chargement des cours Kraken…</p>
		{/if}
		<CryptoNews symbol={openAsset.symbol} />
	{/if}
</SidePanel>

{#snippet cryptoActions()}
	{#if krakenState.hasKeys}
		<div class="flex flex-wrap items-center gap-2">
			<select class="input-surface cursor-pointer" bind:value={syncYear} disabled={syncing !== null} aria-label="Synchroniser depuis">
				<option value="all">Tout l'historique</option>
				{#each syncYears as y (y)}
					<option value={y}>Depuis {y}</option>
				{/each}
			</select>
			<button type="button" class="btn btn-accent btn-sm" disabled={syncing !== null} onclick={() => void syncHistory()}>{syncing ?? 'Synchroniser'}</button>
		</div>
		<p class="meta-xs mt-1.5">Lit ton historique Kraken depuis la date choisie : les lignes déjà connues sont ignorées, apports, sorties et prix de revient recalculés.{ledgerAsOf ? ` Relevé au ${formatDate(ledgerAsOf)}.` : ''}</p>
	{/if}
	{#if ledgerEntries.length > 0}
		<button type="button" class="btn btn-secondary btn-sm" class:mt-3={krakenState.hasKeys} title="Exporter le ledger — Au format CSV Kraken, pour un diagnostic ou une sauvegarde" onclick={exportLedger}>Exporter le ledger ({ledgerEntries.length} lignes)</button>
	{/if}
{/snippet}

<style>
	/* Block content in a column: once the tile height is fixed, the history curve takes the free height */
	.tuile-col {
		display: flex;
		min-width: 0;
		flex-direction: column;
	}
	.tuile-col > :global(*) {
		flex-shrink: 0;
	}
	.tuile-pleine > .courbe-bloc {
		flex: 1 1 auto;
		min-height: 110px;
	}
	.courbe-cadre {
		flex: 1 1 auto;
		min-height: 60px;
		overflow: hidden;
	}

	.status {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		margin-right: 4px;
	}

	.status-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
	}

	.seg {
		display: inline-flex;
		overflow: hidden;
		border: 1px solid var(--border);
		border-radius: 6px;
	}

	.seg button {
		display: inline-flex;
		align-items: center;
		padding: 3px 10px;
		color: var(--text-secondary);
	}

	.seg button + button {
		border-left: 1px solid var(--border);
	}

	.seg button[aria-pressed='true'] {
		color: var(--text);
		font-weight: 500;
		background-color: var(--surface-2);
	}

	.seg-sm button {
		padding: 1px 8px;
		font-size: 11px;
	}

	/* 305 € gauge: what was sold this year, the simulated sale lighter, the threshold as a tick */
	.gauge {
		position: relative;
		width: 140px;
		flex-shrink: 0;
		height: 4px;
		overflow: hidden;
		border-radius: 2px;
		background-color: var(--surface-2);
	}

	.gauge-fill {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 0;
	}

	.gauge-sale {
		opacity: 0.45;
	}

	.gauge-mark {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 1px;
		background-color: var(--text-secondary);
	}

	.loading {
		opacity: 0.55;
		transition: opacity 200ms;
	}
	/* Positions: the strip of shares above the table, one colour per asset (assetColors.ts) */
	.mix {
		display: flex;
		gap: 1px;
		height: 6px;
		margin: 2px 0 4px;
		overflow: hidden;
		border-radius: 3px;
	}
	.mix i {
		flex: 0 1 0;
		min-width: 0;
		transition:
			flex-grow 220ms var(--ease-out, ease-out),
			opacity 140ms ease;
	}
	.mix.is-scrub i {
		transition: none;
	}
	.mix.has-hot i:not(.is-hot) {
		opacity: 0.28;
	}
	.mix-rest {
		background-color: var(--chart-spend-soft);
	}
	/* Fixed column widths and tabular figures: the table does not move while the curve is scrubbed */
	.pos .col-value {
		width: 100px;
	}
	.pos .col-part {
		width: 64px;
	}
	.pos .col-gain {
		width: 150px;
	}
	.pos .col-day {
		width: 66px;
	}
	.mark {
		display: flex;
		width: calc(var(--spacing) * 5);
		height: calc(var(--spacing) * 5);
		flex-shrink: 0;
		align-items: center;
		justify-content: center;
		border: 1px solid color-mix(in srgb, var(--asset) 55%, transparent);
		border-radius: 9999px;
		font-size: 10px;
		color: color-mix(in oklab, var(--asset) 45%, var(--text));
		background-color: color-mix(in srgb, var(--asset) 20%, transparent);
	}
	.pos-row.is-mover {
		background-color: color-mix(in srgb, var(--asset) 11%, transparent);
	}
	.pos-row.is-mover > td:first-child {
		box-shadow: inset 2px 0 0 color-mix(in oklab, var(--asset) 80%, var(--text));
	}
	.pos-row.is-mover .day {
		font-weight: 600;
	}
	.pos-row.is-absent > td {
		opacity: 0.4;
	}
	@media (prefers-reduced-motion: reduce) {
		.mix i {
			transition: none;
		}
	}
	.day-line {
		display: block;
		min-height: 24px;
		font-size: 13px;
		text-align: left;
		color: var(--text);
	}
	.day-line:hover {
		text-decoration: underline;
	}
	.contrib {
		display: grid;
		gap: 3px;
	}
	.contrib li {
		display: grid;
		grid-template-columns: 52px minmax(0, 1fr) 84px;
		align-items: center;
		gap: 8px;
		font-size: 12px;
	}
	.contrib li > span:last-child {
		text-align: right;
	}
	.contrib-track {
		display: block;
		height: 6px;
		background: var(--surface-2);
		border-radius: 3px;
	}
	.contrib-track i {
		display: block;
		height: 100%;
		border-radius: 3px;
	}
</style>
