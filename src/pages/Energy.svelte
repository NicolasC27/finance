<script lang="ts">
	import AccountCards from '$lib/components/AccountCards.svelte';
	import { focusSection } from '$lib/focusSection';
	import { monthKeysState, monthStep } from '$lib/monthKeys.svelte';
	import { keyLabel } from '$lib/monthKeys';
	import { onMount, untrack } from 'svelte';
	import PageTitle from '$lib/components/PageTitle.svelte';
	import SidePanel from '$lib/components/SidePanel.svelte';
	import EnergyTimeline, { TINTED, TINT_OPACITY, type TimelineMonth, type TimelineTip } from '$lib/components/EnergyTimeline.svelte';
	import { daysInMonth } from '$lib/rangeCalendar';
	import DayCurveChart from '$lib/components/DayCurveChart.svelte';
	import EnergyExplorer from '$lib/components/EnergyExplorer.svelte';
	import { explorerEvents } from '$lib/energyExplorer';
	import type { FairInstalment, MeteredPlug, NextStep } from '$lib/energyBilan';
	import { contractYearStart } from '$lib/energyCalendar';
	import { monthForecast, spendInsight } from '$lib/spendForecast';
	import { rankInsights, type EnergyInsight } from '$lib/energyInsights';
	import { compareOffers, contractOffer, dayEnergies, type OfferPrices } from '$lib/bestOffer';
	import { KWH_YEAR_PER_WATT, currentStandby, nightLows } from '$lib/standby';
	import { syncTempo, tempoState } from '$lib/tempo.svelte';
	import { TRIP_SHOWN_DAYS, absenceInsights, absenceReports, abnormalElecDays, abnormalGasDays, abnormalInsight } from '$lib/energyAbsences';
	import { vacationState } from '$lib/vacations.svelte';
	import { DPE_CLASSES, dpeInsights, energyYear } from '$lib/dpe';
	import type { DpeRecord } from '$lib/dpeRecord';
	import { describeFailure, fetchLocal } from '$lib/localApi';
	import { USES, USE_LABELS, heatingReference, measuredLoads, splitUses, validDay, type Use } from '$lib/energyUses';
	import EnergyIllustration from '$lib/components/EnergyIllustration.svelte';
	import { orderedIds } from '$lib/layout.svelte';
	import Block from '$lib/components/Block.svelte';
	import TileCanvas from '$lib/components/TileCanvas.svelte';
	import type { TileNode } from '$lib/tiles';
	import { degreeDays, gasMonthUses, heatingSignature, oneDegreeSaving } from '$lib/gasUses';
	import { getForecast, getTemperatures, syncForecast, syncTemperatures } from '$lib/temperatures.svelte';
	import { dryerOf, dryingDayInsight, laundryInsight, offPeakPrices, priceOption, dayAhead, weekAhead, weekAheadInsight } from '$lib/weekAhead';
	import { MIN_R2, changeLabel, combineComparisons, electricSignature, weatherByMonth, weatherByRange, weatherInsight, yearKwh, type WeatherComparison } from '$lib/weatherNormal';
	import { connectMiele, forgetMiele, mieleCommand, mieleSignedIn, mieleState, saveMieleClient } from '$lib/miele.svelte';
	import { isRunning, type MieleCycle } from '$lib/miele';
	import { formatEUR, formatEURCompact } from '$lib/sensitiveFormat';
	import { formatDate, formatDateShort, formatMonth } from '$lib/format';
	import { navigate, pageSnapshot } from '$lib/router.svelte';
	import { modal } from '$lib/actions/modal';
	import { getToday } from '$lib/sidebar.svelte';
	import { weatherState } from '$lib/weather.svelte';
	import { formatDegrees } from '$lib/weather';
	import { sunTimes } from '$lib/sun';
	import { pageSettingsAsked, setEnergyDetail, showToast, uiState } from '$lib/ui.svelte';
	import { accountLabel } from '$lib/accounts.svelte';
	import { monthSpan } from '$lib/monthStrip';
	import { GLANCE_MAX_AGE_DAYS, dailyCosts, dayGlance, essentials, regulDueInMonth, regulTone, settlementPath, type DayGlance, type Regul } from '$lib/energyGlance';
	import { applianceCosts, appliancesShare } from '$lib/applianceCosts';
	import { actionHolds, standbyEffect, type ActionEffect } from '$lib/energyActions';
	import { energyActions, toggleAction } from '$lib/energyActions.svelte';
	import { indoorMean, maisonState } from '$lib/maison.svelte';
	import { MIN_BAND_DAYS, MIN_RUN_DAYS, RUN_W, costByTemp, plugDayUse, plugFloor, runStats, yearCost } from '$lib/plugStats';
	import EnergyEssential, { type EssentialExtras } from '$lib/components/EnergyEssential.svelte';
	import { cycleDays, dayReasons, expectedGasDays, lastYearWeek, monthEndFromMean, recentIndoor, type PlugDays } from '$lib/essentialExtras';
	import { instalmentDebits, nextMeteredBill, scheduleChecks, scheduleDebits, upcoming, usualDebitDay, type ExpectedDebit } from '$lib/nextDebits';
	import EnergyDaySpark from '$lib/components/EnergyDaySpark.svelte';
	import { DEFAULT_OFF_PEAK, DEFAULT_TARIFF, TRV_OFF_PEAK, addDays, addMonths, billedGasMonths, readGasSettlement, billingMonths, energyOneOffs, gasSummary, gasYearRatio, billingMode, contractTariff, contractYearAdjustment, dayProfile, daysBetween, priceDrift, debitLedger, detectInstalment, energyMonths, fairInstalment, monthOfDebit, linkyKwh, peakDay, periodTotals, sameDaysYearBefore, yearBeforeDay, yearlyAdjustment, type Adjustment, type Reading, type EnergyDebit, type EnergyMonth, type HomeEquipment, type LedgerRow } from '$lib/linky';
	import {
		forgetLinkyToken,
		getElectricityDebits,
		getEnergyMerchants,
		getGasDebits,
		electricityInvoices,
		gasInvoices,
		gasTariff,
		hasLinkyToken,
		importEnergyDocuments,
		lastInvoice,
		linkyState,
		linkyTariff,
		removeContract,
		removeInvoice,
		saveLinkyToken,
		setBilling,
		setHomeAnswer,
		setGasPrice,
		setRegulMonth,
		setTempStyle,
		setLinkyTariff,
		syncLinky,
		cycleStreamState,
		forgetGrdfCredentials,
		hasGrdfCredentials,
		saveGrdfCredentials,
		syncGas,
		syncCurve,
		setOffPeak,
		curveState
	} from '$lib/linky.svelte';

	/**
	 * Énergie, read at a glance and held in one window: a header (scene sized to the window height,
	 * meter status, import, sync, ⚙ sliding over the page), then the tiles. The period: its key
	 * figures on top of one month timeline whose selection — drag, click, ‹ › or ← → — drives the
	 * whole page; a double-click on the card or ⤢ opens the explorer (EnergyExplorer), where the days
	 * live; beside it the half-hour day. « Factures »: one row per energy (instalment or next invoice,
	 * settlement and how the instalments cover it, its date, the debits checked), and on demand the
	 * debits, one line per billing month and one column per energy (a debit slipped to the first days
	 * of the next month counts for its own; adjustments stay apart as « régul. »). Pointing a month in
	 * the debits shows it on the timeline and back. Each card drops
	 * its secondary details as its tile shrinks (size container queries). Words live in tooltips.
	 * Computations: src/lib/linky.ts.
	 */

	const today = $derived(getToday());
	let now = $state(new Date());
	/** Hour of the day for the header scene's sky and shadow, refreshed every minute. */
	const hour = $derived(now.getHours() + now.getMinutes() / 60);
	const sun = $derived(weatherState.place ? sunTimes(now, weatherState.place.lat, weatherState.place.lon) : null);
	const weatherNote = $derived(
		weatherState.weather ? formatDegrees(weatherState.weather.temperature) + 'C' : weatherState.place ? (weatherState.error ? 'météo indisponible' : 'météo en attente') : 'lieu à choisir dans Réglages › Météo'
	);
	const readings = $derived(linkyState.data.readings);
	const debits = $derived(getElectricityDebits());
	const gasDebits = $derived(getGasDebits());
	const mode = $derived(billingMode(linkyState.data, debits, today));
	const elecBilling = $derived(billingMonths(debits, energyOneOffs(debits, mode === 'yearly')));
	const gasBilling = $derived(billingMonths(gasDebits, energyOneOffs(gasDebits)));
	/** Billing slot of a debit, electricity or gas. */
	const slotOf = (d: EnergyDebit) => elecBilling.get(d) ?? gasBilling.get(d);
	const months = $derived(energyMonths(readings, debits, elecBilling));
	const tariff = $derived(linkyTariff());
	const invoices = $derived(electricityInvoices());
	const invoice = $derived(lastInvoice());
	const instalment = $derived(detectInstalment(debits, today));
	/** Last one-off electricity debit (the previous settlement), '' without one. */
	const lastRegul = $derived(debits.filter((d) => elecBilling.get(d)?.oneOff).map((d) => d.date).sort().at(-1) ?? '');
	/**
	 * Expected settlement: the current contract year (instalments paid since the last settlement and the
	 * ones left) when the contract start is known and read, else the last 365 days against 12 instalments.
	 */
	const adjustment = $derived.by((): Adjustment | null => {
		const start = mode === 'yearly' ? yearStartOf('elec') : null;
		const since = start && lastRegul >= start ? lastRegul : null;
		const paid = debits.filter((d) => !elecBilling.get(d)?.oneOff && (since === null || d.date > since));
		const year = start ? contractYearAdjustment(readings, tariff, instalment, start, paid, today, since ?? start, (d) => monthOfDebit(d, elecBilling)) : null;
		return year ?? yearlyAdjustment(readings, tariff, instalment);
	});
	/** Settlement to show (Essentiel and the Électricité card): with an instalment and 300 days measured or more. */
	const elecRegul = $derived(mode === 'yearly' && adjustment && adjustment.gap !== null && adjustment.coverage !== null && adjustment.basedOnDays >= 300 ? adjustment : null);
	/** How the electricity settlement is reckoned, for its tooltips. */
	function adjustmentDetail(a: Adjustment): string {
		if (a.year) return `Du ${dayShort(a.year.from)} au ${dayShort(a.year.to)} : coût ≈ ${formatEUR(a.costYear)}, payé ${formatEUR(a.year.paid)} + ${a.year.remaining} × ${formatEUR(a.instalment ?? 0)} à venir`;
		return `Sur ${a.basedOnDays < 365 ? `${a.basedOnDays} j ramenés à un an` : '365 jours'} : coût ≈ ${formatEUR(a.costYear)}, mensualités 12 × ${formatEUR(a.instalment ?? 0)}`;
	}
	const merchants = $derived(getEnergyMerchants());
	const lastDay = $derived(readings.at(-1)?.[0] ?? '');
	const fresh = $derived(!!lastDay && lastDay >= addDays(today, -2));
	const ledger = $derived(debitLedger(debits, invoices, today));
	const contract = $derived(linkyState.data.contract);
	const drift = $derived(priceDrift(contract, invoices, adjustment?.kwhYear ?? contract?.referenceKwh ?? 0));
	const signedPct = (n: number) => {
		const p = Math.round(Math.abs(n) * 1000) / 10;
		return p === 0 ? '0 %' : `${n > 0 ? '+' : '−'}${p.toLocaleString('fr-FR')} %`;
	};

	let range = $state<{ from: string; to: string } | null>(null);
	let settingsOpen = $state(false);
	/** Energy the month timeline shows. */
	let calendarEnergy = $state<'elec' | 'gas'>('elec');
	pageSnapshot(
		'energy',
		() => ({ range, settingsOpen, calendarEnergy }),
		(saved) => {
			const r = saved?.range as { from?: unknown; to?: unknown } | null | undefined;
			if (r && typeof r.from === 'string' && typeof r.to === 'string') range = { from: r.from, to: r.to };
			if (saved?.settingsOpen === true) settingsOpen = true;
			if (saved?.calendarEnergy === 'gas') calendarEnergy = 'gas';
		}
	);
	/** Réglages (« Cette page » or a connection's button) asks for this page's ⚙. */
	$effect(() => {
		if (pageSettingsAsked('/energie')) settingsOpen = true;
	});
	/** Tiles of the page canvas, in their default order (narrow screens stack them so: what to do first). */
	const BLOCKS = ['reperes', 'frise', 'journee', 'factures', 'appareils'] as const;
	/**
	 * First layout, the whole page in the window: on the left what to do (insights), the bills and the
	 * metered appliances; on the right the month timeline over the day chart (open by itself on a wide
	 * window), so neither stretches to the full height. A layout saved before keeps its tree: the former Électricité, Gaz and Prélèvements tiles
	 * are no longer registered, so they drop out of it and « Factures » is inserted.
	 */
	const PRESET: TileNode = {
		dir: 'row',
		ratio: 0.34,
		a: { dir: 'col', ratio: 0.3, a: { id: 'reperes' }, b: { dir: 'col', ratio: 0.42, a: { id: 'factures' }, b: { id: 'appareils' } } },
		b: { dir: 'col', ratio: 0.48, a: { id: 'frise' }, b: { id: 'journee' } }
	};
	/** Month pointed on the timeline or in the debits: both light it. */
	let peekMonth = $state<string | null>(null);
	const fill = (box: { h: number } | null) => (box ? `height: ${box.h}px;` : '');
	const gasReadings = $derived(linkyState.data.gas?.readings ?? []);
	const gasBills = $derived(gasInvoices());
	const billedGas = $derived(billedGasMonths(gasBills));
	const gasMonths = $derived(gasReadings.length || billedGas.length ? energyMonths(gasReadings, gasDebits, gasBilling, billedGas) : []);
	const gasRate = $derived(gasTariff());
	/** Next yearly gas settlement against the plan of the latest gas invoice, once two thirds of its year are read (before, last year's weather weighs too much). */
	const settlement = $derived(readGasSettlement(gasBills.at(-1), gasReadings, gasRate));
	/** Months the timeline shows, up to the latest read one (older ones still feed « un an avant »). */
	const AXIS_MONTHS = 12;
	/** The last months of either energy: the timeline and the period move along them. */
	const axis = $derived.by(() => {
		const all = [...months, ...gasMonths].map((m) => m.month).sort();
		return all.length ? monthSpan(all[0]!, all.at(-1)!).slice(-AXIS_MONTHS) : [];
	});
	/** The period opens on the current month (the latest read one before its first reading). */
	const defaultMonth = $derived(axis.includes(today.slice(0, 7)) ? today.slice(0, 7) : (axis.at(-1) ?? ''));
	const ranged = $derived(range && axis.includes(range.from) && axis.includes(range.to) ? range : null);
	const from = $derived(ranged?.from ?? defaultMonth);
	const to = $derived(ranged?.to ?? defaultMonth);
	const inPeriod = (month: string) => month >= from && month <= to;
	const picked = $derived(months.filter((m) => inPeriod(m.month)));
	const totals = $derived(periodTotals(picked));
	const lastYear = (month: string) => yearBeforeDay(`${month}-01`)!.slice(0, 7);
	const byMonth = $derived(new Map(months.map((m) => [m.month, m])));
	const gasByMonth = $derived(new Map(gasMonths.map((m) => [m.month, m])));
	/**
	 * The period against a year before: whole months against the same months; with a month not over,
	 * the read days against the same dates a year before, all of them paired (`partial`: the last read day).
	 */
	function yearBeforeOf(list: readonly EnergyMonth[], by: ReadonlyMap<string, EnergyMonth>, daily: readonly Reading[]): { now: number; before: number; partial: string | null } | null {
		if (!list.length) return null;
		if (list.every((m) => m.complete || m.billed)) {
			const before = list.map((m) => by.get(lastYear(m.month)));
			return before.every((b, i) => b && b.days >= list[i]!.days) ? { now: periodTotals(list).kwh, before: periodTotals(before as EnergyMonth[]).kwh, partial: null } : null;
		}
		const to = `${list.at(-1)!.month}-31`;
		const same = sameDaysYearBefore(daily, `${list[0]!.month}-01`, to);
		return same.read && same.days === same.read ? { now: same.now, before: same.before, partial: daily.filter(([d]) => d <= to).at(-1)?.[0] ?? null } : null;
	}
	const yearBefore = $derived(yearBeforeOf(picked, byMonth, readings));
	const peak = $derived(picked.length ? peakDay(readings, `${from}-01`, `${to}-31`) : null);
	const gasInfo = $derived(gasDebits.length ? gasSummary(gasDebits, from, to, gasBilling) : null);
	const gasPicked = $derived(gasMonths.filter((m) => inPeriod(m.month)));
	const gasTotals = $derived(periodTotals(gasPicked));
	const gasYearBefore = $derived(yearBeforeOf(gasPicked, gasByMonth, gasReadings));
	const gasPeak = $derived(gasPicked.length ? peakDay(gasReadings, `${from}-01`, `${to}-31`) : null);
	/** Gas paid per billing month, one-offs apart (gas months exist only with Gazpar readings). */
	const gasPaid = $derived(new Map(energyMonths([], gasDebits, gasBilling).map((m) => [m.month, m])));
	const grdfOk = $derived(hasGrdfCredentials());
	let grdfEmail = $state('');
	let grdfPassword = $state('');
	let grdfSaving = $state(false);
	let mieleId = $state('');
	let mieleSecret = $state('');
	let mieleSaving = $state(false);
	async function submitMiele(e: SubmitEvent) {
		e.preventDefault();
		if (!mieleId.trim() || !mieleSecret.trim() || mieleSaving) return;
		mieleSaving = true;
		try {
			await saveMieleClient(mieleId, mieleSecret);
			mieleSecret = '';
			await connectMiele();
		} catch (err) {
			mieleState.error = err instanceof Error ? err.message : String(err);
		} finally {
			mieleSaving = false;
		}
	}
	async function mieleDo(run: () => Promise<void>) {
		try {
			await run();
		} catch (err) {
			mieleState.error = err instanceof Error ? err.message : String(err);
		}
	}
	/** Appliances running now (shown in the header). */
	const mieleRunning = $derived(mieleState.devices.filter(isRunning));
	/** Logged cycles of the period, newest first, with their cost at the electricity tariff. */
	const mieleCycles = $derived(
		mieleState.log.cycles
			.filter((c) => inPeriod(c.start.slice(0, 7)))
			.slice()
			.reverse()
	);
	const cycleCost = (c: MieleCycle) => (c.kwh === null ? null : c.kwh * tariff.kwh);
	/** Logged cycles per month and appliance (washing machine, dryer…). */
	const mieleByMonth = $derived.by(() => {
		const by = new Map<string, Map<string, { n: number; kwh: number; liters: number }>>();
		for (const c of mieleState.log.cycles) {
			const month = by.get(c.start.slice(0, 7)) ?? new Map<string, { n: number; kwh: number; liters: number }>();
			const m = month.get(c.name) ?? { n: 0, kwh: 0, liters: 0 };
			m.n++;
			m.kwh += c.kwh ?? 0;
			m.liters += c.liters ?? 0;
			month.set(c.name, m);
			by.set(c.start.slice(0, 7), month);
		}
		return by;
	});
	/** Measured W per half hour of a day from the logged Miele cycles (null without any that day). */
	const applianceLoads = (day: string) => measuredLoads(mieleState.log.cycles, day);
	/** The plugs set in Maison on a day, for the day split: their logged half hours and their energy. */
	const plugLoads = (day: string) => plugDayUse(maisonState.plugLog, maisonState.settings.plugs, day);
	/** Icon of an appliance from its type wording. */
	const applianceIcon = (type: string) => (/s[èe]che/i.test(type) ? '🌀' : /vaisselle/i.test(type) ? '🍽' : '🧺');
	const clock = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
	const duration = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`);

	async function submitGrdf(e: SubmitEvent) {
		e.preventDefault();
		if (!grdfEmail.trim() || !grdfPassword || grdfSaving) return;
		grdfSaving = true;
		try {
			await saveGrdfCredentials(grdfEmail, grdfPassword);
			grdfPassword = '';
			showToast(linkyState.gasError ? 'Compte GRDF rangé dans le trousseau, mais la lecture des relevés a échoué (voir le message)' : 'Compte GRDF rangé dans le trousseau : relevés de gaz récupérés');
		} catch (err) {
			linkyState.gasError = err instanceof Error ? err.message : String(err);
		} finally {
			grdfSaving = false;
		}
	}
	/** Yesterday at a glance, gas then electricity: cost of each meter's latest read day. */
	const glance = $derived(
		(
			[
				{ id: 'gas', label: 'Gaz', g: dayGlance(gasReadings, today, gasRate) },
				{ id: 'elec', label: 'Élec.', g: dayGlance(readings, today, tariff) }
			] as const
		).filter((x): x is typeof x & { g: DayGlance } => x.g !== null)
	);
	/** Essential view: the last 30 days' cost per day, the energies read lately and priced. */
	const essentialMeters = $derived({ gas: !!gasRate && glance.some((x) => x.id === 'gas'), elec: tariff.kwh > 0 && glance.some((x) => x.id === 'elec') });
	/** Oldest days the essential charts slide back to (press and slide), at most this many. */
	const ESSENTIAL_HISTORY_DAYS = 731;
	/**
	 * From the oldest reading of a meter shown (ESSENTIAL_HISTORY_DAYS at most), and at least from the
	 * 1st of the month of the oldest day the view may show, so the month figure starts on the 1st.
	 */
	const essentialSpan = $derived.by(() => {
		const firsts = [essentialMeters.gas ? gasReadings[0]?.[0] : undefined, essentialMeters.elec ? readings[0]?.[0] : undefined].filter((d): d is string => !!d).sort();
		const month = Math.max(31, daysBetween(`${addDays(today, -1 - GLANCE_MAX_AGE_DAYS).slice(0, 7)}-01`, today));
		return firsts[0] ? Math.max(month, Math.min(ESSENTIAL_HISTORY_DAYS, daysBetween(firsts[0], today))) : month;
	});
	const essentialRows = $derived(dailyCosts(gasReadings, readings, { gas: gasRate?.kwh ?? null, elec: tariff.kwh }, addDays(today, -1), essentialSpan));
	const essential = $derived(essentials(essentialRows, essentialMeters, today));
	/** Settlements shown in the essential view: gas once two thirds of its year are read, electricity on a fixed instalment with about a year read. */
	/** Usual debit day of each energy's instalments (gas: the last invoice's debit day without one), for a settlement month set by hand. */
	const debitDay = $derived({
		elec: usualDebitDay(debits.filter((d) => !elecBilling.get(d)?.oneOff)),
		gas: usualDebitDay(gasDebits.filter((d) => !gasBilling.get(d)?.oneOff)) ?? (gasBills.at(-1)?.debitDate ? Number(gasBills.at(-1)!.debitDate!.slice(8, 10)) : null)
	});
	/** Settlement due day: the month set by hand wins over the derived date (`derived`). */
	const regulDue = (energy: 'gas' | 'elec', derived: string | null): string | null => {
		const m = linkyState.data.regulMonths?.[energy];
		return m ? regulDueInMonth(m, today, derived, debitDay[energy]) : derived;
	};
	const gasDue = $derived(settlement ? regulDue('gas', settlement.due) : null);
	const elecDue = $derived(elecRegul ? regulDue('elec', elecRegul.year ? addDays(elecRegul.year.to, 1) : null) : null);
	/** Settlements shown in the essential view: gas once two thirds of its year are read, electricity on a fixed instalment with about a year read. */
	const reguls = $derived.by((): Regul[] => {
		const out: Regul[] = [];
		const set = linkyState.data.regulMonths ?? {};
		if (settlement && settlement.cost > 0 && essentialMeters.gas) out.push({ id: 'gas', amount: settlement.balance, cover: settlement.planned / settlement.cost, cost: settlement.cost, planned: settlement.planned, instalments: gasPlan?.length || 12, due: gasDue, dueSet: !!set.gas, detail: `Du ${dayShort(settlement.from)} au ${dayShort(settlement.to)} : coût ≈ ${formatEUR(settlement.cost)}, échéancier ${formatEUR(settlement.planned)}` });
		if (essentialMeters.elec && elecRegul) out.push({ id: 'elec', amount: elecRegul.gap!, cover: elecRegul.coverage!, cost: elecRegul.costYear, planned: elecRegul.costYear - elecRegul.gap!, instalments: elecRegul.instalment ? Math.max(1, Math.round((elecRegul.costYear - elecRegul.gap!) / elecRegul.instalment)) : 12, due: elecDue, dueSet: !!set.elec, detail: adjustmentDetail(elecRegul) });
		return out;
	});
	/** Monthly subscriptions of the energies the essential view shows, null unless each is known. */
	const essentialSubs = $derived.by(() => {
		const parts = [essentialMeters.elec ? tariff.monthly : null, essentialMeters.gas ? (gasRate?.monthly ?? 0) : null].filter((v): v is number => v !== null);
		return parts.length && parts.every((v) => v > 0) ? parts.reduce((a, b) => a + b, 0) : null;
	});
	/** Each energy's subscription spread over the days (monthly × 12 ÷ 365), null when unknown. */
	const essentialDaySubs = $derived({
		gas: gasRate?.monthly && gasRate.monthly > 0 ? (gasRate.monthly * 12) / 365 : null,
		elec: tariff !== DEFAULT_TARIFF && tariff.monthly > 0 ? (tariff.monthly * 12) / 365 : null
	});
	const simple = $derived(!uiState.energyDetail && essential !== null);
	/** House windows in the essential view: the shown day's cost against the highest of the two weeks before; floor: its electricity share. */
	const essentialLevel = $derived.by(() => {
		if (!essential) return 0.5;
		const top = Math.max(...essentialRows.slice(-15).map((r) => (r.gas ?? 0) + (r.elec ?? 0)), 0.001);
		return essential.total / top;
	});
	const essentialShare = $derived(essential && essentialMeters.gas && essentialMeters.elec && essential.total > 0 ? (essential.elec ?? 0) / essential.total : null);
	const glanceDay = (d: string) => (d === addDays(today, -1) ? 'hier' : d === addDays(today, -2) ? 'avant-hier' : dayShort(d));
	function glanceTitle(label: string, g: DayGlance, rate: number | null): string {
		const priced = g.euros !== null && rate !== null;
		const sub = g.subscription !== null ? ` ; abonnement en plus : ${formatEUR(g.subscription)}/j` : '';
		const mean = g.euros !== null && rate !== null ? formatEUR(g.weekMean * rate) : kwh(g.weekMean);
		return `${label} du ${dayShort(g.day)} : ${kwh(g.kwh)}${priced ? ` · ${formatEUR(g.euros!)}` : ''} — ${priced ? '' : 'Prix du kWh à saisir dans ⚙ ; '}moyenne des 7 jours d’avant : ${mean}/j${sub}`;
	}

	/** Latest daily reading when it is recent (Enedis publishes yesterday's late), with the name of its day. */
	const latestDay = $derived.by(() => {
		const last = readings.at(-1);
		if (!last || last[0] < addDays(today, -2)) return null;
		return { kwh: last[1] / 1000, when: last[0] === addDays(today, -1) ? 'Hier' : last[0] === addDays(today, -2) ? 'Avant-hier' : "Aujourd'hui" };
	});
	const curveDays = $derived(curveState.curve.days);
	const offPeakRange = $derived(curveState.curve.offPeak ?? DEFAULT_OFF_PEAK);
	/** Last year of electricity days (to the latest curve or reading), for the best offer. */
	const offerWindow = $derived.by(() => {
		const to = [readings.at(-1)?.[0] ?? '', Object.keys(curveDays).sort().at(-1) ?? ''].sort().at(-1);
		return to ? { from: addDays(to, -364), to } : null;
	});
	const offerDays = $derived(offerWindow ? dayEnergies(curveDays, readings, offerWindow.from, offerWindow.to, offPeakRange) : null);
	/** Current offer: the contract's own grid (HP/HC, Tempo) when it gives the tariff, else the tariff's flat kWh price. */
	const currentOffer = $derived.by((): OfferPrices => {
		const fromContract = !linkyState.data.tariff && contract && tariff.label === contractTariff(contract).label ? contractOffer(contract) : null;
		return fromContract ?? { kind: 'base', label: 'Ton offre', yearly: tariff.monthly * 12, kwh: tariff.kwh };
	});
	const offers = $derived(offerDays ? compareOffers(offerDays, tempoState.log.days, currentOffer) : null);
	$effect(() => {
		const w = offerWindow;
		const day = today;
		if (w && offerDays) untrack(() => void syncTempo(addDays(w.from, -1), day));
	});
	const offerLine = $derived(
		offers
			? offers.offers.map((o) => `${o.label} ${formatEURCompact(o.total)}${o.id === 'tempo' && offers.redDays ? ` (dont ${formatEURCompact(offers.redCost)} sur ${offers.redDays} jours rouges)` : ''}`).join(', ')
			: ''
	);
	const tempoNote = $derived(offers?.tempoMissing ? `Tempo non chiffré : couleurs des jours indisponibles${tempoState.error ? ` (${tempoState.error})` : tempoState.syncing ? ' (lecture en cours)' : ''}.` : '');
	const offerInsights = $derived.by((): EnergyInsight[] => {
		if (!offers) return [];
		const scaled = offers.days < 365;
		const detail = `${scaled ? `${offers.days} jours ramenés à un an` : 'Les 365 derniers jours'} (${kwh(offers.kwh)}/an), dont ${offers.measuredDays} à la demi-heure (courbe), les autres répartis comme ta journée moyenne. Par an, abonnement compris : ${offerLine}. Tarifs bleus 6 kVA d’août 2026, heures creuses ${slotLabel(offPeakRange[0])}–${slotLabel(offPeakRange[1])}.${tempoNote ? ` ${tempoNote}` : ''}`;
		const without = offers.tempoMissing ? ' · sans Tempo' : '';
		const next = offers.offers.find((o) => o.id !== 'current');
		/** « Tempo : 29 € de plus/an » (or « de moins » under the saving worth a switch). */
		const versus = (d: number) => `${formatEURCompact(Math.abs(d))} de ${d < 0 ? 'moins' : 'plus'}/an`;
		return offers.best.id !== 'current' && offers.saving >= 10
			? [{ id: 'best-offer', tone: 'good', text: `${offers.best.label} : l’offre la moins chère${without}`, detail, euros: offers.saving }]
			: [{ id: 'best-offer', tone: 'info', text: `Ton offre reste la moins chère${next ? ` · ${next.label} : ${versus(next.total - offers.current.total)}` : ''}${without}`, detail }];
	});
	const lows = $derived(nightLows(curveDays));
	/** Standby shown everywhere: the last week's level once it has risen, else the 30-night mean. */
	const standbyNow = $derived(currentStandby(lows));
	const standbyRise = $derived(standbyNow?.drift ?? null);
	/** € a year of watts drawn all the time, at the electricity tariff. */
	const wattYear = (w: number) => w * KWH_YEAR_PER_WATT * tariff.kwh;
	/** One standby line: its level, and the rise when there is one (then worth acting on). */
	const standbyInsights = $derived.by((): EnergyInsight[] => {
		const s = standbyNow;
		if (!s) return [];
		const rate = `${kwh(s.watts * KWH_YEAR_PER_WATT)}/an ; chaque watt permanent coûte ≈ ${formatEUR(wattYear(1))}/an`;
		if (!s.drift) return [{ id: 'standby', tone: 'info', text: `Veille : ${Math.round(s.watts)} W`, detail: `Plus basse demi-heure des ${s.nights} dernières nuits — ${rate}`, euros: wattYear(s.watts) }];
		const d = s.drift;
		const recent = daysBetween(d.since, lows.at(-1)![0]) < 6;
		const since = recent ? `depuis ${new Date(`${d.since}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'long', timeZone: 'UTC' })}` : 'depuis une semaine';
		return [
			{
				id: 'standby-drift',
				tone: 'warn',
				text: `Veille ${Math.round(d.recent)} W : +${Math.round(d.rise)} W ${since}`,
				detail: `Un appareil resté allumé ? — 7 dernières nuits : ${Math.round(d.recent)} W au plus bas, ${Math.round(d.before)} W les 30 d’avant`,
				euros: wattYear(d.rise)
			}
		];
	});
	/**
	 * Insights of the « Repères » block, ranked. Each analysis adds its own list here
	 * (weather normalised, best offer, standby, holidays, forecast, one degree less).
	 */
	const insights = $derived.by(() => rankInsights([...offerInsights, ...standbyInsights, ...weatherInsights, ...weekInsights, ...absenceList, ...abnormalList, ...degreeInsights, ...spendList]));
	const NO_HOME: HomeEquipment = {};
	const home = $derived(linkyState.data.home ?? NO_HOME);
	const warm = $derived(heatingReference(curveDays, home));
	let timelineView = $state<'kwh' | 'eur' | 'uses'>('kwh');
	/** Curve days a month needs before its uses are shown on the timeline. */
	const USE_MONTH_DAYS = 7;
	/** Share of a month's curve days each metered plug must have logged for the month to be split. */
	const USE_PLUG_COVER = 0.8;
	/**
	 * Electricity of each month with a week of load curve or more, by use: the metered plugs at what
	 * they counted that month, the rest of the month's Linky kWh split by the curve days' shares of the
	 * other uses (computed in the Usages view only).
	 */
	const monthUses = $derived.by(() => {
		const out = new Map<string, { use: Use; kwh: number; days: number; plugs?: { name: string; kwh: number; days: number }[] }[]>();
		if (timelineView !== 'uses') return out;
		const by = new Map<string, [string, number[]][]>();
		for (const [d, v] of Object.entries(curveDays)) {
			if (!validDay(v)) continue;
			const list = by.get(d.slice(0, 7));
			if (list) list.push([d, v]);
			else by.set(d.slice(0, 7), [[d, v]]);
		}
		for (const [month, dated] of by) {
			const days = dated.map(([, v]) => v);
			if (days.length < USE_MONTH_DAYS) continue;
			const s = splitUses(days, offPeakRange, home, warm, dated.map(([d]) => applianceLoads(d)), false, dated.map(([d]) => plugLoads(d)));
			const others = s ? USES.filter((u) => u !== 'plugs').reduce((t, u) => t + s.kwh[u], 0) : 0;
			if (!s || !(others + s.kwh.plugs)) continue;
			const metered = maisonState.settings.plugs
				.map((p) => {
					const counted = Object.entries(maisonState.plugLog[p.uuid]?.d ?? {}).filter(([d, wh]) => d.startsWith(month) && wh >= 0);
					return { name: p.name, kwh: counted.reduce((t, [, wh]) => t + wh / 1000, 0), days: counted.length };
				})
				.filter((p) => p.kwh > 0);
			if (metered.some((p) => p.days < USE_PLUG_COVER * days.length)) continue;
			const plugKwh = metered.reduce((t, p) => t + p.kwh, 0);
			const total = byMonth.get(month)?.kwh || others + s.kwh.plugs;
			const rest = Math.max(0, total - plugKwh);
			out.set(
				month,
				USES.map((use) => ({ use, kwh: use === 'plugs' ? Math.min(plugKwh, total) : others ? (s.kwh[use] / others) * rest : 0, days: days.length, ...(use === 'plugs' ? { plugs: metered } : {}) })).filter((x) => x.kwh > 0)
			);
		}
		return out;
	});
	const temps = $derived(getTemperatures());
	/** Energy the month timeline shows: one at a time, picked on the period's figures. */
	const friseKind = $derived<'elec' | 'gas'>((calendarEnergy === 'gas' && gasMonths.length) || !months.length ? 'gas' : 'elec');
	const energyPick = $derived(months.length && gasMonths.length ? friseKind : null);
	/**
	 * Start of the year the next settlement covers: gas, the day after the latest gas invoice; electricity,
	 * the contract anniversary before the latest reading.
	 */
	const yearStartOf = (kind: 'gas' | 'elec') => {
		if (kind === 'gas') return gasBills.length ? addDays(gasBills.at(-1)!.to, 1) : null;
		const last = readings.at(-1)?.[0];
		return contract?.since && last ? contractYearStart(contract.since, last) : null;
	};
	let explorerOpen = $state(false);
	/** Year the next settlement covers, for the explorer's first preset: gas when invoiced, else the electricity contract year. */
	const explorerContract = $derived.by(() => {
		const kind = gasBills.length ? 'gas' : 'elec';
		const start = yearStartOf(kind);
		return start ? { range: { from: start, to: addDays(addMonths(start, 12), -1) }, label: kind === 'gas' ? 'Année de régul' : 'Année de contrat' } : null;
	});
	/** Prices of the explorer: each invoice over its own days, today's tariff for the others. */
	const explorerPrices = $derived.by(() => {
		const period = (i: { from: string; to: string; kwhPrice: number; monthly: number }) => ({ from: i.from, to: i.to, kwh: i.kwhPrice, monthly: i.monthly });
		return {
			elec: { periods: invoices.map(period), current: { kwh: tariff.kwh, monthly: tariff.monthly } },
			gas: gasBills.length || gasRate ? { periods: gasBills.map(period), current: gasRate ? { kwh: gasRate.kwh, monthly: gasRate.monthly } : null } : null
		};
	});
	/** Everything the explorer lays on its time axis (measured, or modelled with a reliable signature). */
	const explorerEventList = $derived.by(() => {
		if (!explorerOpen) return [];
		const first = [readings[0]?.[0], gasReadings[0]?.[0]].filter((d): d is string => !!d).sort()[0] ?? today;
		const last = [readings.at(-1)?.[0], gasReadings.at(-1)?.[0]].filter((d): d is string => !!d).sort().at(-1) ?? today;
		return explorerEvents(
			{
				debits: [...debits.map((d) => ({ date: d.date, amount: d.amount, energy: 'elec' as const, oneOff: !!elecBilling.get(d)?.oneOff })), ...gasDebits.map((d) => ({ date: d.date, amount: d.amount, energy: 'gas' as const, oneOff: !!gasBilling.get(d)?.oneOff }))],
				invoices: [...invoices.map((i) => ({ ...i, energy: 'elec' as const })), ...gasBills.map((i) => ({ ...i, energy: 'gas' as const }))],
				holidays: vacationState.periods,
				cycles: mieleState.log.cycles,
				abnormal: [...(sig ? abnormalGasDays(gasReadings, temps, sig, vacationState.periods, first, last) : []), ...abnormalElecDays(readings, vacationState.periods, first, last)]
			},
			{ money: formatEUR, kwh, day: dayShort }
		);
	});
	/** Debits of both energies in their billing month, for the explorer's « Payé ». */
	const explorerDebits = $derived(
		explorerOpen
			? [
					...debits.map((d) => ({ energy: 'elec' as const, month: elecBilling.get(d)?.month ?? d.date.slice(0, 7), amount: d.amount, oneOff: !!elecBilling.get(d)?.oneOff })),
					...gasDebits.map((d) => ({ energy: 'gas' as const, month: gasBilling.get(d)?.month ?? d.date.slice(0, 7), amount: d.amount, oneOff: !!gasBilling.get(d)?.oneOff }))
				]
			: []
	);
	/** Next steps of the explorer's « Bilan »: only the insights this page already shows, by energy, with their euros a year. */
	const explorerSteps = $derived.by((): NextStep[] => {
		if (!explorerOpen) return [];
		const out: NextStep[] = [];
		if (gasSaving && gasRate?.kwh) out.push({ id: 'one-degree', energy: 'gas', text: '−1 °C au chauffage', euros: gasSaving * gasRate.kwh, title: `Un degré de moins dans le logement — ≈ ${kwh(gasSaving)} de gaz en moins par an, d’après la signature` });
		const best = offerInsights.find((i) => i.id === 'best-offer' && i.tone === 'good');
		if (best?.euros && offers) out.push({ id: 'best-offer', energy: 'elec', text: `Passer à ${offers.best.label}`, euros: best.euros, title: best.detail ?? '' });
		const rise = standbyInsights.find((i) => i.id === 'standby-drift');
		if (rise?.euros && standbyRise) out.push({ id: 'standby-drift', energy: 'elec', text: `Veille +${Math.round(standbyRise.rise)} W à couper`, euros: rise.euros, title: rise.detail ?? '' });
		if (drift && drift.perYear > 0) out.push({ id: 'price-drift', energy: 'elec', text: 'Prix élec. au-dessus du contrat', euros: drift.perYear, title: 'Facture au-dessus du contrat — Une hausse du TURPE peut l’expliquer, sinon réclame au fournisseur' });
		return out;
	});
	/** Instalments covering the year, as the Électricité and Gaz cards suggest them. */
	const explorerInstalments = $derived.by((): FairInstalment[] => {
		if (!explorerOpen) return [];
		const out: FairInstalment[] = [];
		if (mode === 'yearly' && adjustment && adjustment.gap !== null && adjustment.coverage !== null && adjustment.instalment !== null && Math.abs(adjustment.gap) >= 20)
			out.push({ energy: 'elec', fair: fairInstalment(adjustment), current: adjustment.instalment, title: `Mensualité qui couvrirait l’année — Sinon ≈ ${formatEUR(Math.abs(adjustment.gap))} ${adjustment.gap > 0 ? 'à payer' : 'remboursés'} à la régul.` });
		const plan = gasBills.at(-1)?.schedule;
		if (settlement && plan?.length && Math.abs(settlement.balance) >= 60)
			out.push({ energy: 'gas', fair: Math.ceil(settlement.cost / plan.length), current: settlement.planned / plan.length, title: `Mensualité qui couvrirait l’année — Sinon ≈ ${formatEUR(Math.abs(settlement.balance))} ${settlement.balance > 0 ? 'à payer' : 'remboursés'} le ${dayShort(gasDue ?? settlement.due)}` });
		return out;
	});
	/** Metered plugs with their daily Wh, logged half hours and floor, for the Bilan's disjoint parts. */
	const explorerPlugs = $derived<MeteredPlug[]>(
		explorerOpen
			? maisonState.settings.plugs.flatMap((p) => {
					const log = maisonState.plugLog[p.uuid];
					return log?.d ? [{ name: p.name, days: log.d, hh: log.hh, floor: plugFloor(log) }] : [];
				})
			: []
	);
	/** Day opened from the essential view (click on an electricity bar), under its card. */
	let essentialDay = $state<{ day: string; n: number } | null>(null);
	let essentialDayEl = $state<HTMLDivElement | null>(null);
	const essentialFrom = $derived(addDays(today, -31));
	/** Today and tomorrow as the gas heating signature expects them from the forecast (reliable signature only). */
	const essentialAhead = $derived.by(() => {
		const s = sig;
		const rate = gasRate?.kwh;
		if (!s || !rate || !essentialMeters.gas) return [];
		return [today, addDays(today, 1)].flatMap((day) => {
			const a = dayAhead(s, forecast, temps, day);
			return a ? [{ day, gas: a.kwh * rate, t: a.t }] : [];
		});
	});
	/** Metered plugs with their daily Wh, and the measured facts the essential view adds. */
	const mieleCycleDays = $derived(cycleDays(mieleState.log.cycles));
	const plugDays = $derived<PlugDays[]>(maisonState.settings.plugs.flatMap((p) => (maisonState.plugLog[p.uuid]?.d ? [{ name: p.name, days: maisonState.plugLog[p.uuid]!.d }] : [])));
	const essentialExtras = $derived.by((): EssentialExtras | null => {
		if (!essential) return null;
		const night = lows.at(-1);
		const s = standbyNow;
		const gasWeek = essentialMeters.gas && sig ? weatherByRange(gasReadings, temps, sig, addDays(essential.day, -6), essential.day, 7) : null;
		const rate = gasRate?.kwh ?? 0;
		return {
			reasons: (day, energy) => dayReasons(day, energy, { temps, cycles: mieleCycleDays, plugs: plugDays }),
			gasExpected: (day) => {
				const e = essentialExpected?.get(day);
				return e ? { euros: e.kwh * rate, t: e.t } : null;
			},
			monthEnd: essential.day.slice(0, 7) === today.slice(0, 7) ? monthEnd : null,
			standby: essentialMeters.elec && night && s?.drift && night[0] >= addDays(today, -3) ? { day: night[0], watts: s.watts, nights: s.nights, rise: s.drift.rise } : null,
			indoor: indoorMean(essential.day),
			lastYear: lastYearWeek(essentialMeters.elec ? readings : [], { gas: gasRate?.kwh ?? null, elec: tariff.kwh }, essential.day, gasWeek)
		};
	});
	/** Latest read day with a load curve, shown small under the essential card. */
	const sparkDay = $derived([1, 2, 3].map((n) => addDays(today, -n)).find((d) => validDay(curveDays[d] ?? [])) ?? null);
	$effect(() => {
		if (essentialDay) essentialDayEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
	});
	/** The day chart shows on a wide window, else once asked (the timeline's 24 h button), until closed. */
	let dayOpen = $state(typeof window !== 'undefined' && window.innerWidth >= 1280);
	$effect(() => {
		const first = gasReadings[0]?.[0] ?? readings[0]?.[0];
		const day = today;
		const start = first && first > addDays(day, -3 * 365) ? addDays(day, -3 * 365) : first;
		if (start && weatherState.place) untrack(() => void syncTemperatures(start, day));
	});
	/** Gas against the outdoor temperature: cooking from the household, seasonal hot water, heating per degree. */
	const sigFit = $derived(gasReadings.length ? heatingSignature(gasReadings, temps, home) : null);
	/** The signature when it explains enough of the days (MIN_R2): every gas estimate rests on it. */
	const sig = $derived(sigFit && sigFit.r2 >= MIN_R2 ? sigFit : null);
	/** Gas the reliable signature expects on the essential view's days, at their temperature. */
	const essentialExpected = $derived(sig && gasRate?.kwh && essentialMeters.gas ? expectedGasDays(essentialRows.map((r) => r.day), temps, sig) : null);
	/** Why the gas forecast is missing, for its tooltip. */
	const essentialAheadNote = $derived(
		essentialAhead.length || !essentialMeters.gas
			? ''
			: !gasRate?.kwh
				? 'Pas de prévision — prix du kWh de gaz inconnu (⚙ › Gaz)'
				: sig
					? 'Pas de prévision — météo des prochains jours indisponible'
					: sigFit
						? `Pas de prévision — ton gaz ne suit pas encore assez la température (fiabilité ${Math.round(sigFit.r2 * 100)} %, il faut ${Math.round(MIN_R2 * 100)} %)`
						: 'Pas de prévision — pas encore assez de jours de gaz avec leur température'
	);
	const gasSplit = $derived(sig ? gasMonthUses(gasReadings, temps, sig) : null);
	const gasSaving = $derived(sig ? oneDegreeSaving(sig, temps, today) : null);
	/** Holidays (heating and electricity while away) and abnormal days of the period, for « Repères ». */
	const insightFormat = { money: (e: number) => formatEURCompact(e), day: (d: string) => formatDateShort(d) };
	const standbyKwhDay = $derived.by(() => {
		const p = dayProfile(curveDays, addDays(today, -365), today);
		return p ? (p.standby * 24) / 1000 : null;
	});
	const absenceList = $derived(absenceInsights(absenceReports(vacationState.periods, readings, gasReadings, temps, sig, today, TRIP_SHOWN_DAYS), standbyKwhDay, gasRate?.kwh ?? null, tariff.kwh, insightFormat));
	/** The home on the DPE scale and its heat loss per m² (⚙ › Ton logement: surface, DPE), in the tooltip of « Repères ». */
	const dpeNote = $derived(dpeInsights(energyYear(readings, gasReadings, today, home, sig), home, sig, today).map((i) => [i.text, i.detail].filter(Boolean).join(' : ')).join(' ; '));
	/** Recent indoor temperature (Maison sensors) and what one degree less saves, with a reliable signature only. */
	const indoorNow = $derived(recentIndoor(indoorMean, today));
	const degreeInsights = $derived.by((): EnergyInsight[] => {
		if (!sig || gasSaving === null || !gasRate?.kwh) return [];
		const euros = gasSaving * gasRate.kwh;
		if (euros < 1) return [];
		const indoor = indoorNow ? `Dedans ${indoorNow.mean.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} °C · ` : '';
		return [
			{
				id: 'indoor-degree',
				tone: 'info',
				text: `${indoor}−1 °C au thermostat`,
				detail: `Un degré de moins dedans — ≈ ${kwh(gasSaving)} de gaz en moins par an, d’après ta signature de chauffage`,
				euros
			}
		];
	});
	let dpeNumber = $state('');
	let dpeBusy = $state(false);
	/** Official DPE of the number typed (ADEME open data through the local server): class, surface and consumption filled in. */
	async function findDpe() {
		const number = (dpeNumber || home.dpeNumber || '').replace(/\s+/g, '').toUpperCase();
		if (!/^[0-9A-Z]{13}$/.test(number)) return showToast('Le numéro de DPE fait 13 caractères (en haut du diagnostic)');
		dpeBusy = true;
		try {
			const { dpe } = await fetchLocal<{ dpe: DpeRecord | null }>(`/__dpe?numero=${number}`);
			if (!dpe) return showToast('Aucun DPE à ce numéro dans les données de l’ADEME');
			setHomeAnswer('dpeNumber', dpe.number || number);
			setHomeAnswer('dpeClass', dpe.cls);
			if (dpe.surface) setHomeAnswer('surface', dpe.surface);
			setHomeAnswer('dpeKwhM2', dpe.efM2 ?? null);
			dpeNumber = '';
			showToast(`DPE ${dpe.cls}${dpe.date ? ` du ${formatDate(dpe.date)}` : ''}${dpe.surface ? ` · ${dpe.surface.toLocaleString('fr-FR')} m²` : ''}${dpe.efM2 ? ` · ${dpe.efM2} kWh/m²/an` : ''}`);
		} catch (e) {
			showToast(`DPE introuvable : ${describeFailure(e)}`);
		} finally {
			dpeBusy = false;
		}
	}
	const abnormalList = $derived(
		abnormalInsight(sig ? abnormalGasDays(gasReadings, temps, sig, vacationState.periods, `${from}-01`, `${to}-31`) : [], abnormalElecDays(readings, vacationState.periods, `${from}-01`, `${to}-31`), gasRate?.kwh ?? null, tariff.kwh, insightFormat)
	);
	/** Mean outdoor °C and heating degree days of each month with temperatures. */
	const monthTemps = $derived.by(() => {
		const by = new Map<string, number[]>();
		for (const [d, t] of Object.entries(temps)) {
			const list = by.get(d.slice(0, 7));
			if (list) list.push(t);
			else by.set(d.slice(0, 7), [t]);
		}
		return new Map([...by].map(([m, l]) => [m, { mean: l.reduce((s, t) => s + t, 0) / l.length, dju: degreeDays(l) }]));
	});
	/** Gas and, with electric heating, electricity against the same days a year before at equal weather. */
	const gasWeather = $derived(sig ? weatherByMonth(gasReadings, temps, sig) : null);
	const elecFit = $derived(readings.length ? electricSignature(readings, temps, home) : null);
	const elecSig = $derived(elecFit && elecFit.r2 >= MIN_R2 ? elecFit : null);
	const elecWeather = $derived(elecSig ? weatherByMonth(readings, temps, elecSig) : null);
	const periodWeather = (by: ReadonlyMap<string, WeatherComparison> | null) => (by ? combineComparisons([...by].filter(([m]) => inPeriod(m)).map(([, c]) => c)) : null);
	const weatherInsights = $derived(
		[
			sig ? weatherInsight({ energy: 'gas', comparison: periodWeather(gasWeather), sig, price: gasRate?.kwh ?? null, year: yearKwh(gasReadings), money: formatEUR }) : null,
			elecSig ? weatherInsight({ energy: 'elec', comparison: periodWeather(elecWeather), sig: elecSig, price: tariff.kwh, year: yearKwh(readings), money: formatEUR }) : null
		].filter((i) => i !== null)
	);
	$effect(() => {
		const at = now.getTime();
		if (weatherState.place && (gasReadings.length || readings.length)) untrack(() => void syncForecast(at));
	});
	const forecast = $derived(getForecast());
	/** This month's spend: read days, the forecast, then seasonal normals (gas only with a reliable signature). */
	const gasMonth = $derived(sig ? monthForecast(gasReadings, temps, forecast, sig, today) : null);
	const elecMonth = $derived(readings.length ? monthForecast(readings, temps, forecast, elecSig, today) : null);
	const monthSpend = $derived.by(() => {
		if ((home.heating === 'electric' && !elecSig) || ((gasReadings.length || gasDebits.length) && !(gasMonth && gasRate))) return null;
		return { gas: gasMonth, elec: elecMonth };
	});
	const spendList = $derived(
		monthSpend ? spendInsight(monthSpend.elec, monthSpend.gas, { gas: gasRate?.kwh ?? null, gasMonthly: gasRate?.monthly ?? 0, elec: tariff.kwh, elecMonthly: tariff.monthly }, { month: (m) => formatMonth(m), money: (n) => formatEURCompact(n) }) : []
	);
	/**
	 * The essential view's month end, consumption only: per energy the same estimate as « Repères »
	 * (read days, the forecast, then seasonal normals) when its model holds (gas: a reliable signature;
	 * electric heating: its own), else its read days' mean carried to the month end (rougher, said so);
	 * null when an energy shown has neither.
	 */
	const monthEnd = $derived.by(() => {
		const day = essential?.day;
		if (!day) return null;
		const rows = essentialRows.filter((r) => r.day.slice(0, 7) === day.slice(0, 7) && r.day <= day);
		const mean = (energy: 'gas' | 'elec') => {
			const read = rows.map((r) => r[energy]).filter((v): v is number => v !== null);
			return monthEndFromMean(day, read.reduce((a, b) => a + b, 0), read.length);
		};
		const elecModel = elecMonth && !(home.heating === 'electric' && !elecSig) ? elecMonth.kwh * tariff.kwh : null;
		const gasModel = gasMonth && gasRate ? gasMonth.kwh * gasRate.kwh : null;
		const elec = essentialMeters.elec ? (elecModel ?? mean('elec')) : 0;
		const gas = essentialMeters.gas ? (gasModel ?? mean('gas')) : 0;
		if (elec === null || gas === null) return null;
		const rough = [essentialMeters.elec && elecModel === null ? 'électricité' : '', essentialMeters.gas && gasModel === null ? 'gaz' : ''].filter(Boolean);
		const subs = (essentialMeters.elec ? tariff.monthly : 0) + (essentialMeters.gas ? (gasRate?.monthly ?? 0) : 0);
		const f = gasModel !== null ? gasMonth : elecModel !== null ? elecMonth : null;
		const parts = [f ? `${f.readDays} j relevés, ${f.forecastDays} j de prévision météo, ${f.normalDays} j à la normale de saison` : '', rough.length ? `${rough.join(' et ')} : moyenne des jours relevés du mois, plus approximative` : ''];
		return { total: elec + gas, subs, detail: parts.filter(Boolean).join(' ; ') };
	});
	/** Price option of the contract; unknown but off-peak hours set by hand counts as off-peak. */
	const option = $derived.by(() => {
		const o = priceOption([...Object.keys(contract?.kwh ?? {}), ...Object.keys(invoice?.supplyHT ?? {})], contract?.option ?? '');
		return o === 'unknown' && curveState.curve.offPeak ? 'offpeak' : o;
	});
	/** The coming week: heating against the last seven days, the laundry slot, a day to hang it out. */
	const weekInsights = $derived.by(() => {
		const gasWeek = sig ? weekAhead(sig, forecast, temps, today) : null;
		const elecWeek = elecSig ? weekAhead(elecSig, forecast, temps, today) : null;
		const devices = mieleState.devices;
		const cycles = mieleState.log.cycles;
		return [
			gasWeek ? weekAheadInsight('gas', gasWeek, gasRate?.kwh ?? null, formatEURCompact) : null,
			elecWeek ? weekAheadInsight('elec', elecWeek, tariff.kwh, formatEURCompact) : null,
			laundryInsight({ option, range: offPeakRange, now, prices: offPeakPrices(contract) ?? { peak: TRV_OFF_PEAK.peak, offPeak: TRV_OFF_PEAK.offPeak }, appliances: devices, cycles, money: formatEUR }),
			dryingDayInsight(forecast, now, today, dryerOf(devices, cycles, home.dryer), tariff.kwh, formatEUR)
		].filter((i) => i !== null);
	});
	const showUses = $derived(timelineView === 'uses' && (friseKind === 'gas' ? !!gasSplit : monthUses.size > 0));
	const hasCurve = $derived(Object.keys(curveDays).length > 0 || !!sig);
	const canUses = $derived(friseKind === 'gas' ? !!gasSplit : hasCurve);
	/** First month the Usages view can split (a week of curve, plugs logged), for the legend. */
	const usesSince = $derived([...monthUses.keys()].sort()[0] ?? null);
	const presentUses = $derived(USES.filter((u) => (friseKind === 'gas' ? !!gasSplit && (u === 'heating' || u === 'water') : [...monthUses.values()].some((l) => l.some((x) => x.use === u)))));
	const legendLabel = (u: Use) => (u === 'water' && friseKind === 'gas' && !sig?.gasWater ? 'Gaz hors chauffage' : USE_LABELS[u]);
	const slotLabel = (i: number) => `${Math.floor(i / 2)} h ${i % 2 ? '30' : '00'}`;
	const SLOT_OPTIONS = Array.from({ length: 48 }, (_, i) => i);
	const gasRatio = $derived(gasInfo && from && to ? gasYearRatio(gasDebits, from, to, today, gasInfo.oneOffs, gasBilling) : null);
	const elecShare = $derived.by(() => {
		if (!gasInfo) return null;
		const e = Math.max(0, totals.paid);
		const g = Math.max(0, gasInfo.paid);
		return e + g > 0 ? e / (e + g) : null;
	});
	const paidTotal = $derived(totals.paid + (gasInfo?.paid ?? 0));
	const periodLevel = $derived(totals.days ? totals.kwh / totals.days / Math.max(0.001, ...months.filter((m) => m.days).map((m) => m.kwh / m.days)) : 0.5);
	/** Billing month of a ledger row: its debit's slot, else the expected date's month. */
	const rowMonth = (r: LedgerRow) => (r.debit ? (slotOf(r.debit)?.month ?? r.date.slice(0, 7)) : r.date.slice(0, 7));
	const periodRows = $derived(ledger.filter((r) => inPeriod(rowMonth(r))));
	/** Next electricity bill when billed on actual use (one period per debit taken since the last invoice), with how it is reckoned. */
	const nextBill = $derived(mode === 'monthly' && invoice ? nextMeteredBill(readings, invoice, debits.filter((d) => !elecBilling.get(d)?.oneOff)) : null);
	const elecInvoice = $derived.by(() => {
		if (!nextBill || !invoice) return null;
		const b = nextBill.bill;
		return { ...nextBill.debit, detail: `du ${dayShort(b.from)} au ${dayShort(b.to)} : ${kwh(b.kwh)} en ${b.readDays} j${b.readDays < b.days ? `, au même rythme jusqu’au ${dayShort(b.to)}` : ''} × ${price(invoice.kwhPrice)} €/kWh + abonnement` };
	});
	const gasPaidDebits = $derived(gasDebits.filter((d) => !gasBilling.get(d)?.oneOff));
	/** Instalments printed on the latest gas invoice, and the one of this month or the next (else the fixed one the debits show). */
	const gasPlan = $derived(gasBills.at(-1)?.schedule ?? null);
	const gasInstalment = $derived(gasPlan?.find((p) => p.month >= today.slice(0, 7))?.amount ?? detectInstalment(gasPaidDebits, today));
	/** Debits checked: electricity against its invoices over the last 12 months, gas against the latest printed schedule. */
	const elecChecks = $derived.by(() => {
		const year = ledger.filter((r) => r.date > addDays(today, -365));
		return { ok: year.filter((r) => r.status === 'ok').length, off: year.filter((r) => r.status === 'amount' || r.status === 'missing-debit').length, rows: year.length };
	});
	const gasChecks = $derived(gasPlan?.length ? scheduleChecks(gasPlan, gasDebits, today, (d) => monthOfDebit(d, gasBilling)) : null);
	/**
	 * What leaves the account in the next 30 days: the open electricity invoice (billed on actual use)
	 * or its fixed instalment, the gas instalments printed on the latest gas invoice (else its fixed
	 * instalment), each on its usual debit day, and the settlements reckoned for the essential view.
	 */
	const nextDebits = $derived.by((): (ExpectedDebit & { detail?: string; alert?: boolean })[] => {
		const list: (ExpectedDebit & { detail?: string; alert?: boolean })[] = [];
		const elecPaid = debits.filter((d) => !elecBilling.get(d)?.oneOff);
		const gasPaid = gasPaidDebits;
		if (elecInvoice) list.push({ ...elecInvoice, detail: `facture au réel : ${elecInvoice.detail}` });
		const elecDay = usualDebitDay(elecPaid);
		if (mode === 'yearly' && instalment !== null && elecDay !== null) list.push(...instalmentDebits('elec', instalment, elecDay, elecPaid, today, undefined, (d) => monthOfDebit(d, elecBilling)).map((d) => ({ ...d, detail: 'mensualité fixe' })));
		const plan = gasPlan;
		const gasDay = usualDebitDay(gasPaid) ?? (gasBills.at(-1)?.debitDate ? Number(gasBills.at(-1)!.debitDate!.slice(8, 10)) : null);
		if (gasDay !== null) {
			if (plan?.length) list.push(...scheduleDebits('gas', plan, gasDay, gasPaid, today, undefined, (d) => monthOfDebit(d, gasBilling)).map((d) => ({ ...d, detail: 'échéancier de la dernière facture de gaz' })));
			else {
				const fixed = detectInstalment(gasPaid, today);
				if (fixed !== null) list.push(...instalmentDebits('gas', fixed, gasDay, gasPaid, today, undefined, (d) => monthOfDebit(d, gasBilling)).map((d) => ({ ...d, detail: 'mensualité fixe' })));
			}
		}
		for (const r of reguls) if (r.due) list.push({ energy: r.id, kind: 'settlement', date: r.due, amount: r.amount, estimate: true, detail: r.detail, alert: regulTone(r.amount, r.due, today) === 'alert' });
		return upcoming(list, today);
	});
	const monthDots = $derived.by(() => {
		const out = new Map<string, 'ok' | 'warn'>();
		for (const r of ledger) {
			const m = rowMonth(r);
			if (r.status === 'amount' || r.status === 'missing-debit') out.set(m, 'warn');
			else if (r.status === 'ok' && !out.has(m)) out.set(m, 'ok');
		}
		return out;
	});
	/** Debits paid early in a month that count for the one before, by billing month. */
	const movedByMonth = $derived.by(() => {
		const out = new Map<string, EnergyDebit[]>();
		for (const d of [...debits, ...gasDebits]) {
			const s = slotOf(d);
			if (s?.moved) out.set(s.month, [...(out.get(s.month) ?? []), d]);
		}
		return out;
	});
	/** Subscription per month of the energy on the timeline, when known (electricity: not the default tariff). */
	const friseSub = $derived(friseKind === 'elec' ? (tariff !== DEFAULT_TARIFF && tariff.monthly > 0 ? tariff.monthly : null) : gasRate?.monthly && gasRate.monthly > 0 ? gasRate.monthly : null);
	/** Subscription in € mode: the tariff's even when it is the default one, as its kWh price is and as the settlement estimate counts it. */
	const eurSub = $derived(friseKind === 'elec' ? (tariff.monthly > 0 ? tariff.monthly : null) : friseSub);
	/** Timeline in euros: each month's kWh at today's kWh price plus its subscription (in one bar). */
	const elecRate = $derived(tariff.kwh > 0 ? tariff.kwh : null);
	const gasKwhRate = $derived(gasRate?.kwh && gasRate.kwh > 0 ? gasRate.kwh : null);
	const canEuros = $derived(elecRate !== null || gasKwhRate !== null);
	const inEuros = $derived(timelineView === 'eur' && canEuros);
	/** Monthly instalment of the energy on the timeline (yearly billing only), its contract year and the settlement estimate it heads to. */
	const friseInstalment = $derived(friseKind === 'elec' ? (mode === 'yearly' ? instalment : null) : (gasInstalment ?? null));
	const friseYear = $derived(
		friseKind === 'elec'
			? elecRegul?.year
				? { from: elecRegul.year.from, end: elecRegul.gap!, endMonth: addDays(elecRegul.year.to, 1).slice(0, 7) }
				: null
			: settlement
				? { from: settlement.from, end: settlement.balance, endMonth: (gasDue ?? settlement.due).slice(0, 7) }
				: null
	);
	/** The settlement building up month by month in € mode: read kWh at today's price plus subscription, less the instalments, from the contract year start. */
	const balancePath = $derived.by(() => {
		const rate = friseKind === 'elec' ? elecRate : gasKwhRate;
		if (!inEuros || !friseYear || !rate || friseInstalment === null) return null;
		const plan = friseKind === 'gas' ? gasPlan : null;
		const of = plan ? (m: string) => plan.find((p) => p.month === m)?.amount ?? 0 : () => friseInstalment;
		return settlementPath(axis, friseKind === 'elec' ? readings : gasReadings, friseYear.from, rate, eurSub ?? 0, of);
	});
	const signedEUR = (n: number) => `${n < 0 ? '−' : '+'}${formatEURCompact(Math.abs(n))}`;
	const timeline = $derived<TimelineMonth[]>(
		axis.map((month) => {
			const e = byMonth.get(month);
			const g = gasByMonth.get(month);
			const gp = gasPaid.get(month);
			const eb = byMonth.get(lastYear(month));
			const gb = gasByMonth.get(lastYear(month));
			const sameOf = (m: EnergyMonth | undefined, daily: readonly Reading[]) => {
				if (!m || m.complete || m.billed || !m.days) return null;
				const same = sameDaysYearBefore(daily, `${month}-01`, `${month}-31`);
				return same.read && same.days === same.read ? same.before : null;
			};
			const dot = monthDots.get(month);
			const isPeak = !!peak && peak[0].slice(0, 7) === month;
			const oneOff = friseKind === 'elec' ? !!e?.oneOff : !!gp?.oneOff;
			const isElec = friseKind === 'elec';
			const open = isElec ? e : g;
			const partial = !!open && !open.complete && !open.billed && open.days > 0 && month === axis.at(-1);
			const ghostKwh = isElec ? (eb?.complete && e?.complete ? eb.kwh : sameOf(e, readings)) : gb?.complete && (g?.complete || g?.billed) ? gb.kwh : sameOf(g, gasReadings);
			const elecKwh = isElec && e && e.days ? e.kwh : null;
			const gasKwh = !isElec && g && g.days ? g.kwh : null;
			/** Subscription of the month, prorated over the read days of a month not fully read. */
			const sub = eurSub !== null ? eurSub * (open && !open.complete && !open.billed && open.days > 0 ? Math.min(1, open.days / daysInMonth(month)) : 1) : 0;
			const toEur = (kwhs: number | null | undefined, rate: number | null) => (inEuros ? (kwhs != null && rate ? kwhs * rate + sub : null) : (kwhs ?? null));
			const elec = toEur(elecKwh, elecRate);
			const gas = toEur(gasKwh, gasKwhRate);
			const tip: TimelineTip[] = [];
			if (inEuros) tip.push({ key: null, label: 'Coût', value: (isElec ? elec : gas) !== null ? `≈ ${formatEUR((isElec ? elec : gas)!)}${sub ? ` · dont abo ${formatEUR(sub)}` : ''}` : '—' });
			const mu = showUses && isElec ? monthUses.get(month) : undefined;
			if (isElec && elecKwh !== null) tip.push({ key: 'elec', label: 'Électricité', value: kwh(elecKwh) });
			if (isElec && e?.paid) tip.push({ key: null, label: 'Prélevé', value: formatEUR(e.paid) });
			for (const u of [...(mu ?? [])].sort((a, b) => b.kwh - a.kwh)) {
				if (!u.plugs?.length) {
					tip.push({ key: u.use, label: USE_LABELS[u.use], value: `≈ ${kwh(u.kwh)}` });
					continue;
				}
				const small = u.plugs.filter((x) => x.kwh < 0.02 * u.kwh || x.kwh < 0.05);
				for (const p of u.plugs.filter((x) => !small.includes(x))) tip.push({ key: u.use, label: p.name, value: `${kwh(p.kwh)}${e && p.days < e.days ? ` (${p.days} j comptés)` : ''}` });
				const rest = small.reduce((t, x) => t + x.kwh, 0);
				if (rest >= 0.05) tip.push({ key: u.use, label: 'Autres prises', value: kwh(rest) });
			}
			if (mu) tip.push({ key: null, label: 'Usages', value: `prises mesurées, reste estimé · ${mu[0]!.days} j` });
			if (showUses && isElec && monthUses.size && elecKwh !== null && !mu) tip.push({ key: null, label: 'Usages', value: 'pas réparti : trop peu de courbe ou de jours de prises' });
			if (!isElec && gasKwh !== null) tip.push({ key: 'gas', label: g?.billed ? 'Gaz facturé' : 'Gaz', value: kwh(gasKwh) });
			if (!isElec && gp?.paid) tip.push({ key: null, label: 'Prélevé', value: formatEUR(gp.paid) });
			const gs = showUses && !isElec ? gasSplit?.get(month) : undefined;
			if (gs) {
				tip.push({ key: 'heating', label: 'Gaz chauffage', value: `≈ ${kwh(gs.heating)}` });
				tip.push({ key: 'water', label: 'Gaz hors chauffage', value: `≈ ${kwh(gs.water + gs.cooking)}` });
			}
			const mt = monthTemps.get(month);
			if (mt) tip.push({ key: null, label: 'Dehors', value: `${mt.mean.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} °C en moyenne · ${Math.round(mt.dju)} DJU` });
			if (partial) tip.push({ key: null, label: 'Mois en cours', value: `${open!.days} j relevés` });
			if (ghostKwh !== null) tip.push({ key: null, label: partial || (open && !open.complete) ? 'Un an avant, mêmes jours' : 'Un an avant', value: kwh(ghostKwh) });
			const ew = isElec ? elecWeather?.get(month) : undefined;
			const gw = isElec ? undefined : gasWeather?.get(month);
			const ewLabel = ew ? changeLabel(ew) : null;
			const gwLabel = gw ? changeLabel(gw) : null;
			if (ewLabel ?? gwLabel) tip.push({ key: null, label: 'À météo égale', value: (ewLabel ?? gwLabel)! });
			if (isElec && e?.oneOff) tip.push({ key: null, label: 'Dont régul.', value: formatEUR(e.oneOff) });
			if (!isElec && gp?.oneOff) tip.push({ key: null, label: 'Dont régul.', value: formatEUR(gp.oneOff) });
			for (const d of (movedByMonth.get(month) ?? []).filter((d) => gasBilling.has(d) !== isElec)) tip.push({ key: null, label: gasBilling.has(d) ? 'Gaz compté ici' : 'Élec. comptée ici', value: `prélevé le ${dayShort(d.date)}` });
			if (dot) tip.push({ key: null, label: 'Factures', value: dot === 'ok' ? 'prélèvements vérifiés' : 'écart à regarder' });
			if (isElec && isPeak && peak) tip.push({ key: null, label: 'Pic ⚡', value: `${kwh(peak[1] / 1000)} le ${dayShort(peak[0])}` });
			for (const [name, w] of isElec ? (mieleByMonth.get(month) ?? []) : []) tip.push({ key: null, label: name, value: `${w.n} cycle${w.n > 1 ? 's' : ''} · ${kwh(w.kwh)}${w.liters ? ` · ${Math.round(w.liters)} L` : ''}` });
			if (!inEuros && sub && (isElec ? elecKwh : gasKwh) !== null) tip.push({ key: 'sub', label: 'Abonnement', value: formatEUR(sub) });
			const at = balancePath ? axis.indexOf(month) : -1;
			const run = at >= 0 ? (balancePath![at] ?? null) : null;
			if (run !== null) {
				const before = balancePath!.slice(0, at).findLast((v) => v !== null) ?? 0;
				tip.push({ key: null, label: 'Régul. en cours', value: `${signedEUR(run - before)} ce mois · ${signedEUR(run)} cumulés` });
			}
			return {
				month,
				elec,
				gas,
				...(isElec && ghostKwh !== null && toEur(ghostKwh, elecRate) !== null ? { elecGhost: toEur(ghostKwh, elecRate)! } : {}),
				...(!isElec && ghostKwh !== null && toEur(ghostKwh, gasKwhRate) !== null ? { gasGhost: toEur(ghostKwh, gasKwhRate)! } : {}),
				...(partial ? { partial: true } : {}),
				...(mu ? { elecUses: mu } : {}),
				...(gs ? { gasUses: [{ use: 'water' as const, kwh: gs.water + gs.cooking }, { use: 'heating' as const, kwh: gs.heating }].filter((x) => x.kwh > 0) } : {}),
				...(dot === 'warn' ? { mark: 'warn' as const } : isElec && isPeak ? { mark: 'peak' as const } : oneOff ? { mark: 'oneOff' as const } : dot ? { mark: 'ok' as const } : {}),
				tip,
				label: `${formatMonth(month)} : ${tip.map((t) => `${t.label} ${t.value}`).join(', ') || 'pas de relevé'}`
			};
		})
	);

	const fromIndex = $derived(axis.indexOf(from));
	const toIndex = $derived(axis.indexOf(to));
	const canShift = (delta: number) => fromIndex >= 0 && toIndex >= 0 && fromIndex + delta >= 0 && toIndex + delta < axis.length;
	/** Moves the period by `delta` months, keeping its length. */
	function shift(delta: number) {
		if (!canShift(delta)) return;
		range = { from: axis[fromIndex + delta]!, to: axis[toIndex + delta]! };
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			const typing = (e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]');
			if (!essentialDay || e.defaultPrevented || typing || document.querySelector('[role="dialog"], [aria-modal]')) return;
			e.preventDefault();
			essentialDay = null;
			return;
		}
		const step = monthStep(e);
		if (!step) return;
		e.preventDefault();
		shift(step);
	}

	const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
	const shortMonth = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
	const LONG_MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
	/** Month of the period title: its full name this year, « oct. 2025 » another year (never read as a day). */
	const titleMonth = (m: string, withYear: boolean) => (withYear ? `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : LONG_MONTHS[Number(m.slice(5, 7)) - 1]!);
	const titleYears = $derived(from.slice(0, 4) !== today.slice(0, 4) || to.slice(0, 4) !== today.slice(0, 4));
	function kwh(n: number): string {
		return `${n.toLocaleString('fr-FR', { maximumFractionDigits: n < 100 ? 1 : 0 })} kWh`;
	}
	const perDay = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
	const price = (n: number) => n.toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 4 });
	const pct = (n: number) => `${Math.round(n * 100)} %`;
	const dayShort = (d: string) => formatDateShort(d, Number(today.slice(0, 4)));

	let token = $state('');
	let saving = $state(false);
	const tokenOk = $derived(hasLinkyToken());
	const hasDay = $derived(tokenOk || Object.keys(curveDays).length > 0);

	async function submitToken(e: SubmitEvent) {
		e.preventDefault();
		if (!token.trim() || saving) return;
		saving = true;
		try {
			await saveLinkyToken(token);
			token = '';
			showToast('Jeton rangé dans le trousseau : relevés récupérés');
		} catch (err) {
			linkyState.error = err instanceof Error ? err.message : String(err);
		} finally {
			saving = false;
		}
	}

	async function forget() {
		try {
			await forgetLinkyToken();
			showToast('Jeton oublié : les relevés déjà enregistrés restent');
		} catch (err) {
			showToast(`Impossible d’oublier le jeton : ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	const parse = (raw: string): number | null => {
		const n = Number(raw.replace(/[\s  €]/g, '').replace(',', '.'));
		return raw.trim() === '' || !Number.isFinite(n) || n < 0 ? null : n;
	};
	function editTariff(patch: { kwh?: number | null; monthly?: number | null }) {
		const kwhPrice = patch.kwh === undefined ? tariff.kwh : patch.kwh;
		const monthly = patch.monthly === undefined ? tariff.monthly : patch.monthly;
		if (kwhPrice === null || monthly === null || kwhPrice <= 0 || kwhPrice >= 2 || monthly >= 200) return;
		setLinkyTariff({ kwh: kwhPrice, monthly, label: 'Saisi' });
	}

	let fileInput = $state<HTMLInputElement | null>(null);
	let importing = $state(false);
	let dragging = $state(false);
	async function importFiles(list: FileList | File[] | null | undefined) {
		const pdfs = [...(list ?? [])].filter((f) => f.type === 'application/pdf' || /\.(pdf|xlsx)$/i.test(f.name));
		if (!pdfs.length || importing) return;
		importing = true;
		try {
			const lines = await importEnergyDocuments(pdfs);
			showToast(lines.join(' · '));
		} finally {
			importing = false;
		}
	}
	const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');

	const STATUS: Record<LedgerRow['status'], { mark: string; tone: string; title: (r: LedgerRow) => string }> = {
		ok: { mark: '✓', tone: 'var(--accent)', title: (r) => `Facture ${r.invoice!.number} : même montant` },
		amount: { mark: '≠', tone: 'var(--amber)', title: (r) => `Facture ${r.invoice!.number} de ${formatEUR(r.invoice!.total)} : écart de ${formatEUR(r.debit!.amount - r.invoice!.total)}` },
		'no-invoice': { mark: '', tone: 'var(--text-secondary)', title: () => 'Pas de facture importée pour ce prélèvement' },
		pending: { mark: '…', tone: 'var(--text-secondary)', title: (r) => `Facture ${r.invoice!.number} : prélèvement prévu${r.invoice!.debitDate ? ` le ${formatDate(r.invoice!.debitDate)}` : ''}` },
		'missing-debit': { mark: '!', tone: 'var(--amber)', title: (r) => `Facture ${r.invoice!.number} : prélèvement attendu ${r.invoice!.debitDate ? `le ${formatDate(r.invoice!.debitDate)}` : ''} introuvable` }
	};
	/** Billed kWh against Linky over the same inclusive period, per invoice number (null Linky: period not fully read). */
	const kwhChecks = $derived(
		new Map(
			invoices.map((inv) => {
				const end = addDays(inv.to, 1);
				const l = linkyKwh(readings, inv.from, end);
				const linky = l.days >= 0.9 * daysBetween(inv.from, end) ? l.kwh : null;
				return [inv.number, { billed: inv.kwh, linky, off: linky !== null && Math.abs(linky - inv.kwh) > Math.max(5, inv.kwh * 0.05) }];
			})
		)
	);

	const rowKey = (r: LedgerRow) => `${r.date}-${r.debit?.key ?? r.invoice?.number}`;
	let openKey = $state<string | null>(null);
	function openDetail(r: LedgerRow) {
		openKey = rowKey(r);
	}

	const gasRows = $derived<LedgerRow[]>(
		gasDebits
			.filter((d) => inPeriod(monthOfDebit(d, gasBilling)))
			.sort((a, b) => b.date.localeCompare(a.date))
			.map((d) => ({ date: d.date, status: 'no-invoice', debit: d }))
	);
	type ReportRow = LedgerRow & { kind: 'elec' | 'gas' };
	/** Debits of the period, one line per billing month (newest first), one column per energy. */
	const reportMonths = $derived.by(() => {
		const by = new Map<string, { month: string; elec: ReportRow[]; gas: ReportRow[]; paid: number }>();
		const add = (r: LedgerRow, kind: 'elec' | 'gas') => {
			const month = rowMonth(r);
			let g = by.get(month);
			if (!g) by.set(month, (g = { month, elec: [], gas: [], paid: 0 }));
			g[kind].push({ ...r, kind });
			g.paid += r.debit?.amount ?? 0;
		};
		for (const r of periodRows) add(r, 'elec');
		for (const r of gasRows) add(r, 'gas');
		const byDate = (x: ReportRow, y: ReportRow) => x.date.localeCompare(y.date);
		return [...by.values()].sort((x, y) => y.month.localeCompare(x.month)).map((g) => ({ ...g, elec: g.elec.sort(byDate), gas: g.gas.sort(byDate) }));
	});
	/** Metered plugs (Maison) with what they cost over their last 30 counted days. */
	const appliances = $derived(applianceCosts(maisonState.settings.plugs, Object.fromEntries(Object.entries(maisonState.plugLog).map(([uuid, l]) => [uuid, l.d])), readings, elecRate, today));
	/** Appliance opened in the Appareils tile: its hours on, €/h, year so far and cost by outdoor band. */
	let openPlug = $state<string | null>(null);
	const bandLabel = (b: { from: number; to: number }) => (b.from === -Infinity ? `< ${b.to} °C` : b.to === Infinity ? `≥ ${b.from} °C` : `${b.from}–${b.to} °C`);
	const hoursText = (h: number) => `${h.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} h`;
	const appliancesTotal = $derived.by(() => {
		const known = appliances.filter((a) => a.perMonth !== null);
		return {
			perMonth: known.length ? known.reduce((s, a) => s + a.perMonth!, 0) : null,
			share: appliancesShare(appliances, Object.fromEntries(Object.entries(maisonState.plugLog).map(([uuid, l]) => [uuid, l.d])), readings, today)
		};
	});
	/** Insights still to act on, and the ticked ones (newest first) with what their tick changed. */
	const openInsights = $derived(insights.filter((it) => !actionHolds(energyActions.list[it.id], today)));
	const doneInsights = $derived(
		Object.entries(energyActions.list)
			.filter(([id, a]) => actionHolds(a, today) || !insights.some((it) => it.id === id))
			.sort((a, b) => b[1].at.localeCompare(a[1].at))
			.map(([id, a]) => ({ id, ...a, effect: standbyEffect(a, lows, elecRate) }))
	);
	function tickInsight(id: string, text: string) {
		const baseline = id === 'standby' || id === 'standby-drift' ? (standbyNow?.watts ?? null) : null;
		toggleAction(id, { at: today, text, baseline });
	}
	function effectText(e: ActionEffect | null): string {
		if (!e) return '';
		if (e.kind === 'wait') return ` · mesure dans ${e.nights} nuit${e.nights > 1 ? 's' : ''}`;
		if (e.kind === 'none') return ' · pas d’effet mesuré sur la veille';
		return ` · veille −${Math.round(e.watts)} W`;
	}
	let ledgerOpen = $state(false);
	const ledgerChecks = $derived.by(() => {
		const rows = reportMonths.flatMap((g) => [...g.elec, ...g.gas]);
		return { ok: rows.filter((r) => r.status === 'ok').length, off: rows.filter((r) => r.status === 'amount' || r.status === 'missing-debit').length };
	});
	const reportCount = $derived(reportMonths.reduce((s, g) => s + [...g.elec, ...g.gas].filter((r) => r.debit).length, 0));
	const reportTotals = $derived.by(() => {
		const sum = (kind: 'elec' | 'gas') => Math.round(reportMonths.reduce((s, g) => s + g[kind].reduce((t, r) => t + (r.debit?.amount ?? 0), 0), 0) * 100) / 100;
		const elec = sum('elec');
		const gas = sum('gas');
		return { elec, gas, all: Math.round((elec + gas) * 100) / 100 };
	});
	const manyAccounts = $derived(new Set(reportMonths.flatMap((g) => [...g.elec, ...g.gas].map((r) => r.debit?.account)).filter(Boolean)).size > 1);
	const shortAccount = (id: string | undefined) => {
		if (!id) return '';
		const digits = /(\d{4})$/.exec(id)?.[1];
		return digits ? `••${digits}` : accountLabel(id).split(/\s+/).slice(0, 2).join(' ');
	};
	const showStatus = $derived(invoices.length > 0);
	const openRow = $derived(openKey === null ? null : ([...ledger, ...gasRows].find((r) => rowKey(r) === openKey) ?? null));
	/** That operation unfolded in the Transactions list. */
	function showInTransactions(r: LedgerRow) {
		if (!r.debit?.key) return;
		uiState.txFilter = { openKey: r.debit.key };
		openKey = null;
		navigate('/transactions');
	}

	onMount(() => {
		const back = new URLSearchParams(window.location.search).get('miele');
		if (back) {
			if (back === 'ok') {
				mieleSignedIn();
				showToast('Compte Miele connecté : tes appareils apparaissent dans ⚙');
			} else mieleState.error = back === 'refus' ? 'Connexion Miele annulée.' : 'La connexion Miele a échoué : réessaie depuis ⚙.';
			history.replaceState(history.state, '', window.location.pathname);
		}
	});

	onMount(() => {
		void syncLinky();
		void syncGas();
		void syncCurve();
		let clock = 0;
		const tick = () => {
			now = new Date();
			clock = window.setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
		};
		const wake = () => {
			if (document.visibilityState === 'visible') {
				window.clearTimeout(clock);
				tick();
			}
		};
		tick();
		document.addEventListener('visibilitychange', wake);
		return () => {
			window.clearTimeout(clock);
			document.removeEventListener('visibilitychange', wake);
		};
	});
</script>

<svelte:window
	onkeydown={onKey}
	ondragover={(e) => {
		if (!hasFiles(e)) return;
		e.preventDefault();
		dragging = true;
	}}
	ondragleave={(e) => {
		if (!e.relatedTarget) dragging = false;
	}}
	ondrop={(e) => {
		if (!hasFiles(e)) return;
		e.preventDefault();
		dragging = false;
		void importFiles(e.dataTransfer?.files);
	}}
/>

<div class="energy-page">
<header class="energy-head mb-3 flex items-end justify-between gap-3">
	<PageTitle title="Énergie" />
	{#if glance.length && !simple}
		<div class="glance flex shrink-0 items-end gap-4" aria-label="Coût du dernier jour relevé">
			{#each glance as { id, label, g } (id)}
				{@const rate = id === 'gas' ? (gasRate?.kwh ?? null) : tariff.kwh}
				{@const top = Math.max(...g.week.map((x) => x ?? 0), 0.001)}
				<div class="glance-item" title={glanceTitle(id === 'gas' ? 'Gaz' : 'Électricité', g, rate)}>
					<p class="meta-xs flex items-center gap-1.5"><span class="key key-{id}"></span>{label} · {glanceDay(g.day)}</p>
					<div class="mt-1 flex items-end gap-2">
						<p class="amount-md tabular">{g.euros !== null ? formatEUR(g.euros) : kwh(g.kwh)}</p>
						<span class="glance-bars" aria-hidden="true">
							{#each g.week as v, i (i)}
								<span class:glance-today={i === 6} class:glance-gap={v === null} style="height: {v === null ? 2 : Math.max(2, Math.round((v / top) * 18))}px;"></span>
							{/each}
						</span>
					</div>
				</div>
			{/each}
		</div>
	{/if}
	{#if simple && essential}
		<div class="scene min-w-0 flex-1" title="Scène du jour — Ciel : l’heure · fumée : dehors ({weatherNote}) · fenêtres : dernier jour vs 2 semaines">
			<EnergyIllustration electricityShare={essentialShare} level={essentialLevel} gas={essentialMeters.gas} {hour} outdoorC={weatherState.weather?.temperature ?? null} sunrise={sun?.rise} sunset={sun?.set} />
		</div>
	{:else if axis.length}
		<div class="scene min-w-0 flex-1" title="Scène de la période — Ciel : l’heure · fumée : dehors ({weatherNote}) · fenêtres : ta conso par jour">
			<EnergyIllustration electricityShare={elecShare} level={periodLevel} gas={!!gasInfo} {hour} outdoorC={weatherState.weather?.temperature ?? null} sunrise={sun?.rise} sunset={sun?.set} />
		</div>
	{/if}
	<div class="flex items-center gap-1.5">
		{#if essential}
			<div class="seg seg-sm" role="group" aria-label="Affichage de la page">
				<button type="button" aria-pressed={simple} title="Le coût d’hier et des derniers jours, rien d’autre" onclick={() => setEnergyDetail(false)}>Essentiel</button>
				<button type="button" aria-pressed={!simple} title="Tous les blocs : mois, factures, repères, prélèvements" onclick={() => setEnergyDetail(true)}>Détails</button>
			</div>
		{/if}
		{#each mieleRunning as d (d.id)}
			<button type="button" class="chip tabular" title="{d.name} — {d.program || d.statusLabel}{d.phase ? ` · ${d.phase}` : ''}{d.kwh !== null ? ` · ${kwh(d.kwh)} jusqu’ici` : ''}{d.liters ? ` · ${d.liters} L` : ''} · clic : réglages" onclick={() => (settingsOpen = true)}>
				{applianceIcon(d.type)} {d.remaining !== null ? `fin ${clock(new Date(Date.now() + d.remaining * 60_000).toISOString())}` : d.statusLabel}
			</button>
		{/each}
		{#if lastDay}
			<span class="status meta-xs tabular" title="{linkyState.data.prm ? `Compteur ···${linkyState.data.prm.slice(-4)} · ` : ''}relevés jusqu’au {formatDate(lastDay)}{tokenOk ? '' : ' · pas de jeton'}">
				<span class="status-dot" style="background-color: {fresh ? 'var(--gain)' : 'var(--amber)'};" role="img" aria-label="Relevés jusqu’au {formatDate(lastDay)}"></span><span class="hidden sm:inline">{dayShort(lastDay)}</span>
			</span>
		{/if}
		<input bind:this={fileInput} type="file" accept="application/pdf,.pdf,.xlsx" multiple class="hidden" onchange={(e) => void importFiles((e.target as HTMLInputElement).files).then(() => ((e.target as HTMLInputElement).value = ''))} />
		<button type="button" class="icon-btn" disabled={importing} title="Importer factures ou contrat PDF (ou dépose-les sur la page)" aria-label="Importer factures ou contrat" onclick={() => fileInput?.click()}>
			<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 13h5M10 17h5" /></svg>
		</button>
		{#if tokenOk || grdfOk}
			<button type="button" class="icon-btn" class:spin={linkyState.syncing || linkyState.gasSyncing} disabled={linkyState.syncing || linkyState.gasSyncing} title="Synchroniser Linky et Gazpar — Une fois par jour : Enedis et GRDF publient la veille avec du retard" aria-label="Synchroniser" onclick={() => {
				void syncLinky(true);
				void syncGas(true);
			}}>
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" /></svg>
			</button>
		{/if}
		<button type="button" class="icon-btn" class:icon-on={settingsOpen} title="Réglages : jeton, tarif, mode de facturation, prélèvements, factures" aria-label="Réglages" aria-expanded={settingsOpen} data-panel-toggle onclick={() => (settingsOpen = !settingsOpen)}>
			<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" /></svg>
		</button>
	</div>
</header>

{#if linkyState.gasError}
	<p class="mb-3 border-l-4 pl-3 text-[12px]" role="alert" style="border-left-color: var(--amber);">
		<b style="color: var(--amber);">{linkyState.gasFailure === 'credentials' ? 'Compte GRDF refusé' : linkyState.gasFailure === 'changed' ? 'Connexion GRDF changée' : linkyState.gasFailure === 'keyring' ? 'Trousseau inaccessible' : 'Gaz : synchro impossible'}</b>
		<span class="text-secondary"> · {linkyState.gasError}</span>
		{#if linkyState.gasFailure === 'changed'}<button type="button" class="ml-1 underline" onclick={() => fileInput?.click()}>📄 importer l’export Excel</button>{/if}
	</p>
{/if}

{#if linkyState.error}
	<p class="mb-3 border-l-4 pl-3 text-[12px]" role="alert" style="border-left-color: var(--amber);" title={linkyState.failure === 'enedis' || linkyState.failure === 'network' ? 'Nouvel essai dans une heure, ou avec ⟳' : ''}>
		<b style="color: var(--amber);">{linkyState.failure === 'token' ? 'Jeton refusé' : linkyState.failure === 'enedis' ? 'Enedis indisponible' : linkyState.failure === 'keyring' ? 'Trousseau inaccessible' : 'Synchro impossible'}</b>
		<span class="text-secondary"> · {linkyState.error}</span>
	</p>
	{#if linkyState.failure === 'token' && !settingsOpen}
		<div class="mb-3">{@render tokenForm()}</div>
	{/if}
{/if}

{#if !tokenOk && !readings.length}
	<section class="card mb-3 p-4 text-[12px]" aria-label="Brancher le compteur Linky">
		<h2 class="label-xs mb-2">Brancher ton compteur Linky</h2>
		<ol class="mb-3 list-decimal space-y-1 pl-4 text-secondary">
			<li>Accord Enedis sur <a href="https://conso.boris.sh" target="_blank" rel="noopener noreferrer" class="underline">conso.boris.sh</a> (gratuit)</li>
			<li>Copie le jeton affiché à la fin et colle-le ici</li>
		</ol>
		{@render tokenForm()}
	</section>
{/if}

{#snippet tokenForm()}
	<form class="flex flex-wrap items-center gap-2" onsubmit={submitToken} title="Jeton testé sur ta dernière semaine — Rangé dans le trousseau du système, jamais dans le navigateur">
		<input type="password" class="input-surface min-w-0 flex-1 !px-2 !py-1 text-xs" placeholder="Jeton Conso API" autocomplete="off" spellcheck="false" aria-label="Jeton Conso API" bind:value={token} />
		<button type="submit" class="btn btn-accent btn-sm" disabled={saving || !token.trim()}>{saving ? 'Test…' : 'Enregistrer'}</button>
		{#if tokenOk}
			<button type="button" class="btn btn-secondary btn-sm" onclick={() => void forget()}>Oublier</button>
		{/if}
	</form>
{/snippet}

<SidePanel open={settingsOpen} title="Réglages Énergie" onClose={() => (settingsOpen = false)} width={440} closeOutside>
	<div class="grid gap-4 text-[12px]">
		<AccountCards items={[
			{ id: 'linky', name: 'Linky', brings: 'Électricité, à la demi-heure', connected: tokenOk, status: 'compteur relié', onOpen: () => focusSection('acct-linky') },
			{ id: 'grdf', name: 'GRDF', brings: 'Gaz, relevés du jour', connected: grdfOk, status: linkyState.data.gas?.pce ? `compteur ···${linkyState.data.gas.pce.slice(-4)}` : 'relié', warn: !!linkyState.gasError, onOpen: () => focusSection('acct-grdf') },
			{ id: 'miele', name: 'Miele', brings: 'Lave-linge, sèche-linge', connected: mieleState.connected, status: `${mieleState.devices.length} appareil${mieleState.devices.length > 1 ? 's' : ''}`, warn: !!mieleState.error, onOpen: () => focusSection('acct-miele') }
		]} />
		<div class="space-y-2">
			<h2 class="label-xs" id="acct-linky">Compteur</h2>
			{#if !tokenOk}<p class="text-secondary">Jeton sur <a href="https://conso.boris.sh" target="_blank" rel="noopener noreferrer" class="underline">conso.boris.sh</a> (accord Enedis)</p>{/if}
			{@render tokenForm()}
			<h2 class="label-xs pt-2">Facturation</h2>
			<div class="seg" role="group" aria-label="Mode de facturation">
				<button type="button" aria-pressed={mode === 'monthly'} onclick={() => setBilling('monthly')}>Au réel chaque mois</button>
				<button type="button" aria-pressed={mode === 'yearly'} onclick={() => setBilling('yearly')}>Mensualité + régularisation</button>
			</div>
			{#if linkyState.data.billing}<button type="button" class="meta-xs underline" onclick={() => setBilling(null)}>Détecter seul</button>{/if}
			<h2 class="label-xs pt-2" title="Graphique du gaz de la vue Essentiel">Degrés sur le gaz</h2>
			<div class="seg" role="group" aria-label="Température sur le graphique du gaz">
				<button type="button" aria-pressed={(linkyState.data.tempStyle ?? 'band') === 'band'} onclick={() => setTempStyle('band')}>Bande au-dessus</button>
				<button type="button" aria-pressed={linkyState.data.tempStyle === 'over'} onclick={() => setTempStyle('over')}>Sur les barres</button>
			</div>
			<h2 class="label-xs pt-2">Tarif <span class="font-normal normal-case">· {tariff.label}</span></h2>
			<div class="flex flex-wrap items-center gap-3">
				<label class="flex items-center gap-1.5">
					<span class="text-secondary">€/kWh</span>
					<input type="text" inputmode="decimal" class="input-surface tabular w-20 !px-1.5 !py-0.5 text-right text-xs" value={String(tariff.kwh).replace('.', ',')} aria-label="Prix du kWh TTC" onchange={(e) => editTariff({ kwh: parse((e.target as HTMLInputElement).value) })} />
				</label>
				<label class="flex items-center gap-1.5">
					<span class="text-secondary">€/mois</span>
					<input type="text" inputmode="decimal" class="input-surface tabular w-20 !px-1.5 !py-0.5 text-right text-xs" value={String(tariff.monthly).replace('.', ',')} aria-label="Abonnement mensuel TTC" onchange={(e) => editTariff({ monthly: parse((e.target as HTMLInputElement).value) })} />
				</label>
				{#if linkyState.data.tariff}<button type="button" class="meta-xs underline" onclick={() => setLinkyTariff(null)}>{invoice ? 'Tarif de la facture' : 'Tarif réglementé'}</button>{/if}
			</div>
			<h2 class="label-xs pt-2" title="Sert à répartir ta courbe en usages — Recliquer sur le choix actif l’efface : l’eau chaude est cherchée sur la courbe">Ton logement <span class="font-normal normal-case">· pour tes usages et le DPE</span></h2>
			<div class="home-grid">
				{@render homeChoice('Eau chaude', 'hotWater', [['electric', 'Électrique'], ['gas', 'Gaz'], ['other', 'Autre']])}
				{@render homeChoice('Cuisson', 'cooking', [['electric', 'Électrique'], ['mixed', 'Gaz + four élec.'], ['gas', 'Gaz']])}
				{@render homeChoice('Chauffage', 'heating', [['electric', 'Électrique'], ['gas', 'Gaz'], ['other', 'Autre']])}
				{@render homeChoice('Lave-vaisselle', 'dishwasher', [[true, 'Oui'], [false, 'Non']])}
				{@render homeChoice('Sèche-linge', 'dryer', [[true, 'Oui'], [false, 'Non']])}
				{@render homeChoice('Personnes', 'persons', [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6+']])}
				<span class="text-secondary">Surface</span>
				<label class="flex items-center gap-1.5">
					<input type="number" min="5" max="1000" step="1" class="input-surface tabular w-16 !px-1.5 !py-0.5 text-right text-xs" value={home.surface ?? ''} placeholder="—" aria-label="Surface habitable en m²" onchange={(e) => {
						const v = parse((e.target as HTMLInputElement).value);
						setHomeAnswer('surface', v !== null && v >= 5 && v <= 1000 ? Math.round(v * 10) / 10 : null);
					}} />
					<span class="text-secondary">m²</span>
				</label>
				{@render homeChoice('DPE', 'dpeClass', DPE_CLASSES.map((c): [typeof c, string] => [c, c]))}
				<span class="text-secondary" title="Numéro à 13 caractères du diagnostic — Classe, surface et conso prévue viennent de l’ADEME ; seul le numéro part">N° DPE</span>
				<form class="flex items-center gap-1.5" onsubmit={(e) => {
					e.preventDefault();
					void findDpe();
				}}>
					<input type="text" class="input-surface tabular w-36 !px-1.5 !py-0.5 text-xs" bind:value={dpeNumber} placeholder={home.dpeNumber ?? '13 caractères'} aria-label="Numéro du DPE" />
					<button type="submit" class="meta-xs underline" disabled={dpeBusy}>{dpeBusy ? '…' : 'Chercher'}</button>
				</form>
			</div>
		</div>
		<div class="space-y-2">
			<h2 class="label-xs" title="Clic sur une pastille : élec → gaz → écarté — Le gaz quitte l’électricité et va dans Énergie › Gaz du budget">Prélèvements <span class="font-normal normal-case">· ⚡ électricité · 🔥 gaz · barré : écarté</span></h2>
			<div class="flex flex-wrap gap-1.5">
				{#each merchants as m (m.key)}
					<button
						type="button"
						class="chip {m.state === 'out' ? 'chip-outline' : 'chip-accent'}"
						title="{m.state === 'elec' ? 'Électricité' : m.state === 'gas' ? 'Gaz' : 'Écarté'} : clic pour passer en {m.state === 'elec' ? 'gaz' : m.state === 'gas' ? 'écarté' : 'électricité'}{m.state === 'gas' && m.autoGas ? ' — Autre contrat du fournisseur des factures' : ''}"
						onclick={() => cycleStreamState(m.key)}
					>
						<span aria-hidden="true">{m.state === 'elec' ? '⚡' : m.state === 'gas' ? '🔥' : '·'}</span><span class={m.state === 'out' ? 'line-through' : ''}>{m.label}</span><span class="tabular opacity-70">{m.count}</span>
					</button>
				{:else}
					<span class="text-secondary">Aucun prélèvement d’électricité ou de gaz</span>
				{/each}
			</div>
			<h2 class="label-xs pt-2" id="acct-grdf">Gaz (compteur Gazpar)</h2>
			{#if grdfOk}
				<p class="flex items-center justify-between gap-2">
					<span class="text-secondary">Compte GRDF connecté{linkyState.data.gas?.pce ? ` · compteur ···${linkyState.data.gas.pce.slice(-4)}` : ''}</span>
					<button type="button" class="btn btn-secondary btn-sm" onclick={() => void forgetGrdfCredentials()}>Oublier</button>
				</p>
			{:else}
				<form class="flex flex-wrap items-center gap-2" onsubmit={submitGrdf} title="Identifiants de monespace.grdf.fr — Testés par une connexion, puis rangés dans le trousseau du système">
					<input type="email" class="input-surface min-w-0 flex-1 !px-2 !py-1 text-xs" placeholder="E-mail GRDF" autocomplete="off" aria-label="E-mail GRDF" bind:value={grdfEmail} />
					<input type="password" class="input-surface min-w-0 flex-1 !px-2 !py-1 text-xs" placeholder="Mot de passe GRDF" autocomplete="off" aria-label="Mot de passe GRDF" bind:value={grdfPassword} />
					<button type="submit" class="btn btn-accent btn-sm" disabled={grdfSaving || !grdfEmail.trim() || !grdfPassword}>{grdfSaving ? 'Connexion…' : 'Connecter'}</button>
				</form>
			{/if}
			<p class="meta-xs">Ou dépose l’export Excel « consommations quotidiennes » de monespace.grdf.fr.</p>
			<label class="flex items-center gap-1.5" title="Prix TTC du kWh de gaz, hors abonnement — Lu sur ta dernière facture ; le prix saisi ici l’emporte">
				<span class="text-secondary">Prix du kWh gaz</span>
				<input type="text" inputmode="decimal" class="input-surface tabular w-20 !px-1.5 !py-0.5 text-right text-xs" placeholder={gasBills.length ? price(gasBills.at(-1)!.kwhPrice) : '0,000'} value={linkyState.data.gasPrice ? String(linkyState.data.gasPrice).replace('.', ',') : ''} aria-label="Prix du kWh de gaz TTC" onchange={(e) => setGasPrice(parse((e.target as HTMLInputElement).value) || null)} />
				<span class="text-secondary">€</span>
				{#if linkyState.data.gasPrice && gasBills.length}<button type="button" class="meta-xs underline" onclick={() => setGasPrice(null)}>prix de la facture</button>{/if}
			</label>
			{#if gasBills.length}
				<ul class="tabular space-y-0.5">
					{#each [...gasBills].reverse() as inv (inv.number)}
						<li class="flex items-center justify-between gap-2">
							<span title="{inv.supplier} · {formatDate(inv.from)} → {formatDate(inv.to)} — {price(inv.kwhPrice)} €/kWh · {formatEUR(inv.monthly)}/mois{inv.schedule?.length ? ` · échéancier ${inv.schedule.length} × ${formatEUR(inv.schedule[0]!.amount)}` : ''}">Facture de gaz du {formatDate(inv.date)} · {kwh(inv.kwh)}</span>
							<span class="flex items-center gap-2">{formatEUR(inv.total)}<button type="button" class="text-secondary hover:text-[var(--text)]" aria-label="Retirer la facture {inv.number}" title="Retirer (le PDF reste au coffre)" onclick={() => removeInvoice(inv.number)}>×</button></span>
						</li>
					{/each}
				</ul>
			{:else}
				<button type="button" class="meta-xs underline" onclick={() => fileInput?.click()}>Importer la facture de gaz PDF (régularisation annuelle)</button>
			{/if}
			<h2 class="label-xs pt-2" id="acct-miele" title="Relevés par l’API Miele — Énergie et eau lues pendant le programme, notées seulement app ouverte">Appareils Miele</h2>
			{#if mieleState.connected}
				{#each mieleState.devices as d (d.id)}
					<div class="flex flex-wrap items-center justify-between gap-2">
						<span class="tabular">
							<b class="font-medium">{d.name}</b>
							<span class="text-secondary"> · {d.statusLabel}{d.program ? ` · ${d.program}` : ''}{d.remaining !== null && isRunning(d) ? ` · reste ${duration(d.remaining)}` : ''}{d.kwh !== null ? ` · ${kwh(d.kwh)}` : ''}{d.liters ? ` · ${d.liters} L` : ''}</span>
						</span>
						<span class="flex gap-1">
							{#each d.actions as a (a)}
								<button type="button" class="btn btn-secondary btn-sm" title={a === 'start' ? 'Lancer le programme choisi sur la machine (départ à distance activé dessus)' : ''} onclick={() => void mieleDo(() => mieleCommand(d.id, a))}>{a === 'start' ? 'Lancer' : a === 'stop' ? 'Arrêter' : 'Pause'}</button>
							{/each}
						</span>
					</div>
				{:else}
					<p class="text-secondary">{mieleState.busy ? 'Lecture des appareils…' : 'Aucun appareil partagé avec l’app : reconnecte ton compte et coche tes appareils (lave-linge, sèche-linge…).'}</p>
				{/each}
				{#if mieleCycles.length}
					<ul class="tabular max-h-32 space-y-0.5 overflow-auto">
						{#each mieleCycles as c (c.device + c.start)}
							{@const cost = cycleCost(c)}
							<li class="flex justify-between gap-2" title="{c.name} · {formatDate(c.start.slice(0, 10))} {clock(c.start)} → {clock(c.end)}{c.approximate ? " (trouvé déjà fini : heures approximatives)" : ""}">
								<span>{dayShort(c.start.slice(0, 10))} · {c.name}{c.program ? ` · ${c.program}` : ''}</span>
								<span class="text-secondary">{c.kwh !== null ? kwh(c.kwh) : '—'}{c.liters ? ` · ${c.liters} L` : ''}{cost !== null ? ` · ${formatEUR(cost)}` : ''}</span>
							</li>
						{/each}
					</ul>
				{/if}
				<p class="flex items-center justify-between gap-2">
					<span class="text-secondary">Compte Miele connecté</span>
					<button type="button" class="btn btn-secondary btn-sm" onclick={() => void mieleDo(forgetMiele)}>Oublier</button>
				</p>
			{:else if mieleState.client}
				<p class="flex items-center justify-between gap-2">
					<span class="text-secondary">Client développeur rangé dans le trousseau</span>
					<span class="flex gap-1">
						<button type="button" class="btn btn-accent btn-sm" onclick={() => void mieleDo(connectMiele)}>Connecter mon compte Miele</button>
						<button type="button" class="btn btn-secondary btn-sm" onclick={() => void mieleDo(forgetMiele)}>Oublier</button>
					</span>
				</p>
			{:else}
				<form class="flex flex-wrap items-center gap-2" onsubmit={submitMiele} title="Identifiants de developer.miele.com — Client ID et Secret, rangés dans le trousseau du système">
					<input type="text" class="input-surface min-w-0 flex-1 !px-2 !py-1 text-xs" placeholder="Client ID Miele" autocomplete="off" spellcheck="false" aria-label="Client ID Miele" bind:value={mieleId} />
					<input type="password" class="input-surface min-w-0 flex-1 !px-2 !py-1 text-xs" placeholder="Client Secret" autocomplete="off" aria-label="Client Secret Miele" bind:value={mieleSecret} />
					<button type="submit" class="btn btn-accent btn-sm" disabled={mieleSaving || !mieleId.trim() || !mieleSecret.trim()}>{mieleSaving ? 'Connexion…' : 'Connecter'}</button>
				</form>
			{/if}
			{#if mieleState.error}<p class="meta-xs" style="color: var(--amber);">{mieleState.error}</p>{/if}
			<h2 class="label-xs pt-2">Heures creuses</h2>
			<div class="flex flex-wrap items-center gap-2">
				<label class="flex items-center gap-1.5">
					<span class="text-secondary">de</span>
					<select class="input-surface !px-1.5 !py-0.5 text-xs" value={offPeakRange[0]} aria-label="Début des heures creuses" onchange={(e) => setOffPeak([Number((e.target as HTMLSelectElement).value), offPeakRange[1]])}>
						{#each SLOT_OPTIONS as i (i)}<option value={i}>{slotLabel(i)}</option>{/each}
					</select>
				</label>
				<label class="flex items-center gap-1.5">
					<span class="text-secondary">à</span>
					<select class="input-surface !px-1.5 !py-0.5 text-xs" value={offPeakRange[1]} aria-label="Fin des heures creuses" onchange={(e) => setOffPeak([offPeakRange[0], Number((e.target as HTMLSelectElement).value)])}>
						{#each SLOT_OPTIONS as i (i)}<option value={i}>{slotLabel(i)}</option>{/each}
					</select>
				</label>
				{#if curveState.curve.offPeak}<button type="button" class="meta-xs underline" onclick={() => setOffPeak(null)}>22 h – 6 h</button>{/if}
			</div>
			{#if offers}
				<h2 class="label-xs pt-2" title="Ta conso de l’année rejouée à chaque offre — Tarifs bleus 6 kVA d’août 2026, abonnement compris">Meilleure offre <span class="font-normal normal-case">· {offers.days < 365 ? `${offers.days} j ramenés à un an` : '12 derniers mois'}</span></h2>
				<table class="offers tabular">
					<tbody>
						{#each offers.offers as o (o.id)}
							<tr class:offer-best={o.id === offers.best.id}>
								<td title={o.id === 'current' ? tariff.label : ''}>{o.label}</td>
								<td class="text-secondary" title="Énergie + abonnement">{formatEURCompact(o.energy)} + {formatEURCompact(o.subscription)}</td>
								<td class="text-right font-medium">{formatEURCompact(o.total)}/an</td>
								<td class="text-right text-secondary">{o.id === 'current' ? '' : `${o.total <= offers.current.total ? '−' : '+'}${formatEURCompact(Math.abs(o.total - offers.current.total))}`}</td>
							</tr>
						{/each}
					</tbody>
				</table>
				{#if offers.redDays && offers.offers.some((o) => o.id === 'tempo')}<p class="meta-xs">Tempo : {offers.redDays} jours rouges sur la période, {formatEURCompact(offers.redCost)}/an à eux seuls.</p>{/if}
				{#if tempoNote}<p class="meta-xs" style="color: var(--amber);">{tempoNote}</p>{/if}
			{/if}
			<h2 class="label-xs pt-2">Contrat</h2>
			{#if contract}
				<p class="tabular flex items-center justify-between gap-2" title="{contract.offer ?? ''}{contract.referenceKwh ? ` · référence ${kwh(contract.referenceKwh)}/an` : ''}{contract.yearBudget ? ` · budget ${formatEUR(contract.yearBudget)}/an` : ''}">
					<span title={tariff.label === contractTariff(contract).label ? (tariff.detail ?? '') : ''}>Depuis le {formatDate(contract.since)} · {tariff.label === contractTariff(contract).label ? `${tariff.approx ? '≈ ' : ''}${price(tariff.kwh)}` : price(contractTariff(contract).kwh)} €/kWh · {formatEUR(contract.monthlyTTC)}/mois</span>
					<button type="button" class="text-secondary hover:text-[var(--text)]" aria-label="Retirer le contrat" title="Retirer (le PDF reste au coffre)" onclick={() => removeContract()}>×</button>
				</p>
			{:else}
				<button type="button" class="meta-xs underline" onclick={() => fileInput?.click()}>Importer le contrat PDF (grille de prix)</button>
			{/if}
			<h2 class="label-xs pt-2">Factures <span class="font-normal normal-case">· {invoices.length}</span></h2>
			{#if invoices.length}
				<ul class="tabular max-h-40 space-y-0.5 overflow-auto">
					{#each [...invoices].reverse() as inv (inv.number)}
						<li class="flex items-center justify-between gap-2">
							<span title="{inv.supplier} · {formatDate(inv.from)} → {formatDate(inv.to)} — {price(inv.kwhPrice)} €/kWh · {formatEUR(inv.monthly)}/mois">{formatDate(inv.date)} · {kwh(inv.kwh)}</span>
							<span class="flex items-center gap-2">{formatEUR(inv.total)}<button type="button" class="text-secondary hover:text-[var(--text)]" aria-label="Retirer la facture {inv.number}" title="Retirer (le PDF reste au coffre)" onclick={() => removeInvoice(inv.number)}>×</button></span>
						</li>
					{/each}
				</ul>
			{:else}
				<button type="button" class="meta-xs underline" onclick={() => fileInput?.click()}>Importer des factures PDF</button>
			{/if}
		</div>
	</div>
</SidePanel>

{#if dragging}
	<div class="drop-hint" aria-hidden="true">Dépose tes factures ou ton contrat PDF</div>
{/if}

{#if simple && essential}
	<EnergyEssential rows={essentialRows} summary={essential} {today} meters={essentialMeters} {temps} {reguls} hasCurve={(d) => validDay(curveDays[d] ?? [])} onDay={(day) => (essentialDay = { day, n: (essentialDay?.n ?? 0) + 1 })} openDay={essentialDay?.day ?? null} ahead={essentialAhead} aheadNote={essentialAheadNote} extras={essentialExtras} debits={nextDebits} subscriptions={essentialSubs} daySubs={essentialDaySubs} onRegulMonth={setRegulMonth} tempStyle={linkyState.data.tempStyle ?? 'band'} />
	{#if !essentialDay && sparkDay}
		{@const day = sparkDay}
		<EnergyDaySpark label={day === addDays(today, -1) ? 'Hier' : day === addDays(today, -2) ? 'Avant-hier' : dayShort(day)} watts={curveDays[day]!} onOpen={() => (essentialDay = { day, n: (essentialDay?.n ?? 0) + 1 })} />
	{:else if essentialDay}
		<div class="relative mt-3" bind:this={essentialDayEl}>
			<button type="button" class="day-close" aria-label="Fermer Ta journée" title="Fermer" onclick={() => (essentialDay = null)}>✕</button>
			<DayCurveChart curve={curveDays} from={essentialFrom} to={today} offPeak={offPeakRange} kwhPrice={tariff.kwh} {home} {warm} {temps} show={essentialDay} measured={applianceLoads} plugs={plugLoads} standbyNow={standbyRise ? { watts: standbyRise.recent, since: standbyRise.since } : null} subscriptionDay={essentialDaySubs.elec} />
		</div>
	{/if}
{:else if axis.length}
	<TileCanvas page="energie" defaults={BLOCKS} preset={PRESET} fit>
	{#each orderedIds('energie', BLOCKS) as id (id)}
	{#if id === 'frise'}
	<Block page="energie" {id} title="Période et consommation par mois" size="XL" bare>
	{#snippet children(_show, _size, box)}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<section
		class="timeline-card card px-4 pt-3 pb-2"
		style={fill(box)}
		aria-label="Période et consommation par mois"
		ondblclick={(e) => {
			if ((e.target as Element | null)?.closest('button, a, input, select, textarea, label, [role="application"], [role="slider"], [role="grid"], [role="button"]')) return;
			e.stopPropagation();
			window.getSelection()?.removeAllRanges();
			explorerOpen = true;
		}}
	>
		<div class="timeline-head">
			<div class="flex items-center gap-1.5">
				<button type="button" class="period-arrow" disabled={!canShift(-1)} aria-label="Un mois plus tôt" title="Un mois plus tôt ({keyLabel(monthKeysState.keys.prev)})" onclick={() => shift(-1)}>‹</button>
				<h2 class="period-title tabular" aria-live="polite">{titleMonth(from, titleYears)}{#if from !== to}<span class="text-secondary"> – </span>{titleMonth(to, titleYears)}{/if}</h2>
				<button type="button" class="period-arrow" disabled={!canShift(1)} aria-label="Un mois plus tard" title="Un mois plus tard ({keyLabel(monthKeysState.keys.next)})" onclick={() => shift(1)}>›</button>
				{#if ranged && (from !== defaultMonth || to !== defaultMonth)}
					<button type="button" class="period-arrow" aria-label="Mois en cours" title="Mois en cours" onclick={() => (range = null)}>↺</button>
				{/if}
			</div>
			{@render figures()}
			<div class="legend meta-xs" title="Glisser : choisir la période · clic : un mois — Point : vérifié par facture · trait : le même mois un an avant · ⚡ : pic · rond : régularisation · ⤢ : les jours">
				{#if canUses || canEuros}
					<div class="seg seg-sm" role="group" aria-label="Vue de la frise">
						<button type="button" aria-pressed={!showUses && !inEuros} onclick={() => (timelineView = 'kwh')}>kWh</button>
						{#if canEuros}<button type="button" aria-pressed={inEuros} title="Chaque mois : ses kWh au prix du kWh d’aujourd’hui, abonnement compris quand il est connu" onclick={() => (timelineView = 'eur')}>€</button>{/if}
						{#if canUses}<button type="button" aria-pressed={showUses} title={friseKind === 'gas' ? 'Usages estimés — D’après la température de chaque jour' : 'Usages estimés — D’après la courbe par demi-heure et ton logement (⚙)'} onclick={() => (timelineView = 'uses')}>Usages</button>{/if}
					</div>
				{/if}
				{#if inEuros && friseInstalment !== null}<span title="Mensualité prélevée chaque mois — Les mois au-dessus du trait font monter la régul., ceux en dessous la font baisser"><span class="key-dash"></span>mensualité {formatEURCompact(friseInstalment)}</span>{/if}
				{#if (inEuros ? eurSub : friseSub) !== null}<span title="Abonnement {friseKind === 'gas' ? 'gaz' : 'électricité'} — Prix fixe du contrat, chaque mois{inEuros ? ' ; compté dans chaque barre' : ''}"><span class="key key-sub"></span>{inEuros ? 'abonnement compris' : `abonnement ≈ ${formatEURCompact(friseSub!)}/mois`}</span>{/if}
				{#if hasDay && !dayOpen}
					<button type="button" class="period-arrow day-btn" title="Ta journée — La courbe de consommation sur 24 h" onclick={() => (dayOpen = true)}>24 h</button>
				{/if}
				<button type="button" class="period-arrow explore-btn" aria-label="Explorer la période" title="Explorer (double-clic sur la frise)" onclick={() => (explorerOpen = true)}>⤢</button>
			</div>
		</div>
			{#if showUses}
				<div class="legend meta-xs mb-1">
					{#if friseKind === 'elec' && !monthUses.size && months.length}<span><span class="key key-elec"></span>Électricité</span>{/if}
					{#each presentUses as u (u)}<span><span class="key key-use" style="background-color: var(--use-{u === 'plugs' || u === 'washing' ? `measured-${u}` : u});{TINTED.has(u) ? ` opacity: ${TINT_OPACITY};` : ''}"></span>{legendLabel(u)}</span>{/each}
					{#if friseKind === 'elec' && usesSince && timeline.some((m) => m.month < usesSince && m.elec !== null)}<span class="text-secondary" title="Les mois d’avant n’ont pas assez de courbe par demi-heure (ou de prises relevées) pour être répartis">courbe depuis {titleMonth(usesSince, usesSince.slice(0, 4) !== today.slice(0, 4))}</span>{/if}
				</div>
			{/if}
			<EnergyTimeline months={timeline} uses={showUses} refLine={inEuros ? friseInstalment : null} balance={balancePath && friseYear ? { values: balancePath, end: friseYear.end, endMonth: friseYear.endMonth } : null} unit={inEuros ? '€' : 'kWh'} {from} {to} peek={peekMonth} onPeek={(m) => (peekMonth = m)} onRange={(a, b) => (range = { from: axis[a]!, to: axis[b]! })} />
	</section>
	{/snippet}
	</Block>
	{:else if id === 'factures'}
	<Block page="energie" {id} title="Factures" size="S" bare>
	{#snippet children(_show, _size, box)}
		<section class="report bills card flex flex-col p-4 text-[12px]" class:fitted={!!box} style={fill(box)} aria-label="Factures">
			<div class="mb-2 flex items-center justify-between gap-2">
				<h2 class="card-title">Factures{#if reportCount}<span class="card-sub text-secondary tabular" title="Prélèvements de la période, régularisations comprises"> · {formatEUR(reportTotals.all)} payés sur la période</span>{/if}</h2>
				{#if reportMonths.length}
					<button type="button" class="meta-xs underline" aria-expanded={ledgerOpen} onclick={() => (ledgerOpen = !ledgerOpen)}>{ledgerOpen ? 'replier' : 'détail'}</button>
				{/if}
			</div>
			<div class="bill-grid tabular" role="table" aria-label="Factures par énergie">
				<div class="bill-head" role="row">
					<span role="columnheader"><span class="sr-only">Énergie</span></span>
					<span role="columnheader" title="Mensualité fixe, ou prochaine facture au réel">Paiement</span>
					<span role="columnheader" title="Régularisation estimée — Avec la part du coût de l’année couverte par les mensualités">Régul.</span>
					<span role="columnheader" title="Date de la régularisation ou du prochain prélèvement">Le</span>
					<span role="columnheader" title="Prélèvements vérifiés — Élec : contre les factures des 12 mois ; gaz : contre l’échéancier">Vérifiés</span>
				</div>
				<div class="bill-row" role="row">
					<span role="rowheader" class="bill-name" title="{tariff.label}{tariff.detail ? ` ; ${tariff.detail}` : ''} : {tariff.approx ? '≈ ' : ''}{price(tariff.kwh)} €/kWh · {formatEUR(tariff.monthly)}/mois{lastDay ? ` ; relevés jusqu’au ${formatDate(lastDay)}` : ''}"><span class="key key-elec"></span>Élec.</span>
					<span role="cell">
						{#if mode === 'yearly' && instalment !== null}
							<b class="font-medium" title="Mensualité fixe repérée dans les prélèvements">{formatEUR(instalment)}</b><span class="bill-per text-secondary">/mois</span>
						{:else if mode === 'monthly' && nextBill && elecInvoice}
							<b class="font-medium" title="Prochaine facture : {elecInvoice.detail}">≈ {formatEUR(elecInvoice.amount)}</b>
							{#if nextBill.unimported}<button type="button" class="bill-import" title="{nextBill.unimported === 1 ? 'Une facture payée n’est pas importée' : `${nextBill.unimported} factures payées ne sont pas importées`} : importe-la pour le vrai tarif" onclick={() => fileInput?.click()}>📄</button>{/if}
						{:else if mode === 'monthly' && adjustment}
							<b class="font-medium" title="Estimé sur {kwh(adjustment.kwhYear)} par an — Importe une facture pour le vrai tarif et la prochaine facture">≈ {formatEUR(adjustment.costYear / 12)}</b><span class="bill-per text-secondary">/mois</span>
						{:else}
							<span class="text-secondary" title={mode === 'yearly' ? 'Pas de mensualité fixe repérée dans les prélèvements' : '60 jours de relevés nécessaires'}>—</span>
						{/if}
					</span>
					<span role="cell">
						{#if elecRegul}
							{@render regulCell(elecRegul.gap!, elecRegul.coverage!, elecDue, `${adjustmentDetail(elecRegul)}${Math.abs(elecRegul.gap!) >= 20 ? ` ; juste : ${formatEUR(fairInstalment(elecRegul))}/mois` : ''}`)}
						{:else}
							<span class="text-secondary" title={mode === 'monthly' ? 'Au réel — Chaque facture règle son mois, pas de régularisation' : adjustment ? `Régularisation dès 300 jours relevés — ${adjustment.basedOnDays} pour l’instant : avant, une saison pèserait trop` : 'Pas encore assez de relevés'}>—</span>
						{/if}
					</span>
					<span role="cell">{#if elecDue}{dayShort(elecDue)}{:else if mode === 'monthly' && elecInvoice}{dayShort(elecInvoice.date)}{:else}<span class="text-secondary">—</span>{/if}</span>
					<span role="cell">
						{#if invoices.length && (elecChecks.ok || elecChecks.off)}
							{@render checksCell(elecChecks.ok, elecChecks.off, 'Prélèvements d’électricité des 12 derniers mois égaux à leur facture (détail : la période)')}
						{:else if elecChecks.rows}
							<button type="button" class="bill-import" title="Importer les factures PDF — Chacun des {elecChecks.rows} prélèvements des 12 mois est comparé à sa facture" onclick={() => fileInput?.click()}>📄 vérifier</button>
						{:else}
							<span class="text-secondary">—</span>
						{/if}
					</span>
				</div>
				{#if gasInfo || gasMonths.length}
					<div class="bill-row" role="row">
						<span role="rowheader" class="bill-name" title="Énergie › Gaz{gasRate ? ` : ${price(gasRate.kwh)} €/kWh · ${formatEUR(gasRate.monthly)}/mois` : ''}{gasInfo ? ` ; ${gasInfo.instalment !== null ? 'mensualité + régularisation' : 'au réel'}` : ''}"><span class="key key-gas"></span>Gaz</span>
						<span role="cell">
							{#if gasInstalment !== null}
								<b class="font-medium" title={gasPlan?.length ? 'Échéancier de la dernière facture de gaz' : 'Mensualité fixe repérée dans les prélèvements'}>{formatEUR(gasInstalment)}</b><span class="bill-per text-secondary">/mois</span>
							{:else if gasInfo}
								<b class="font-medium" title="{gasInfo.count} prélèvement{gasInfo.count > 1 ? 's' : ''} sur la période{gasTotals.perKwh !== null ? ` · ${price(gasTotals.perKwh)} €/kWh payé` : ''}">{formatEUR(gasInfo.paid)}</b>
							{:else}
								<span class="text-secondary" title="Aucun prélèvement de gaz repéré : ⚙ pour marquer le bon 🔥">—</span>
							{/if}
						</span>
						<span role="cell">
							{#if settlement}
								{@render regulCell(settlement.balance, settlement.cost > 0 ? settlement.planned / settlement.cost : 1, gasDue, `Du ${dayShort(settlement.from)} au ${dayShort(settlement.to)} : ${kwh(settlement.kwh)} (${settlement.readDays} j relevés, ${settlement.estimatedDays} j pris sur l’an passé) × ${price(gasRate!.kwh)} €/kWh + abonnement = ${formatEUR(settlement.cost)} ; échéancier de la dernière facture : ${formatEUR(settlement.planned)}${Math.abs(settlement.balance) >= 60 ? ` ; mensualité juste ≈ ${formatEUR(Math.ceil(settlement.cost / (gasPlan?.length || 12)))}` : ''}`)}
							{:else}
								<span class="text-secondary" title={gasBills.length ? 'Régularisation chiffrée — Avec l’échéancier de la dernière facture et les relevés Gazpar' : 'Importe la dernière facture de gaz — Son échéancier sert à chiffrer la régularisation'}>—</span>
							{/if}
						</span>
						<span role="cell">{#if gasDue}{dayShort(gasDue)}{:else}<span class="text-secondary">—</span>{/if}</span>
						<span role="cell">
							{#if gasChecks && (gasChecks.ok || gasChecks.off)}
								{@render checksCell(gasChecks.ok, gasChecks.off, 'Prélèvements de gaz égaux à l’échéancier de la dernière facture, mois passés')}
							{:else if gasInfo?.count}
								<span class="text-secondary" title="Prélèvements de gaz de la période (pas d’échéancier à comparer)">{gasInfo.count} prél.</span>
							{:else}
								<span class="text-secondary">—</span>
							{/if}
						</span>
					</div>
				{/if}
			</div>
			{#if drift}
				<p
					class="mt-2 font-medium"
					style="color: var(--amber);"
					title="Facture du {formatDate(drift.invoice.date)} contre le contrat, HT — Une hausse du tarif d’acheminement (TURPE) peut l’expliquer ; sinon, réclame"
				>
					⚠ élec. {[drift.kwhGap !== undefined ? `kWh ${signedPct(drift.kwhGap)}` : '', drift.subscriptionGap !== undefined ? `abonnement ${signedPct(drift.subscriptionGap)}` : ''].filter(Boolean).join(' · ')} vs contrat{drift.perYear > 0 ? ` · ≈ ${formatEUR(drift.perYear)}/an` : ''}
				</p>
			{/if}
			{#if !gasReadings.length && (gasInfo || gasMonths.length)}
				<p class="meta-xs mt-2">
					<button type="button" class="underline" onclick={() => (settingsOpen = true)}>⚙ brancher GRDF</button> ou <button type="button" class="underline" onclick={() => fileInput?.click()}>📄 importer l’export Excel</button> pour le gaz par jour
				</p>
			{/if}
			{#if reportMonths.length && ledgerOpen}
				<div class="report-scroll mt-2">
					<table class="ledger tabular w-full">
						<thead>
							<tr>
								<th scope="col" class="text-left"><span class="sr-only">Mois de facturation</span></th>
								<th scope="col" class="text-right"><span class="key key-elec"></span>Élec.</th>
								{#if gasDebits.length}<th scope="col" class="text-right"><span class="key key-gas"></span>Gaz</th>{/if}
								<th scope="col" class="col-total text-right">Total</th>
							</tr>
						</thead>
						<tbody>
							{#each reportMonths as g (g.month)}
								<tr class="ledger-row" class:ledger-peek={peekMonth === g.month} onpointerenter={() => (peekMonth = g.month)} onpointerleave={() => (peekMonth = null)} onfocusin={() => (peekMonth = g.month)} onfocusout={() => (peekMonth = null)}>
									<th scope="row" class="text-left font-medium">{shortMonth(g.month)}</th>
									<td class="text-right">{#each g.elec as r (rowKey(r))}{@render debitCell(r)}{/each}</td>
									{#if gasDebits.length}<td class="text-right">{#each g.gas as r (rowKey(r))}{@render debitCell(r)}{/each}</td>{/if}
									<td class="col-total text-right text-secondary" title="Total du mois de facturation">{formatEUR(Math.round(g.paid * 100) / 100)}</td>
								</tr>
							{/each}
						</tbody>
						{#if reportMonths.length > 1}
							<tfoot>
								<tr>
									<th scope="row" class="text-left font-medium">Total</th>
									<td class="text-right">{formatEUR(reportTotals.elec)}</td>
									{#if gasDebits.length}<td class="text-right">{formatEUR(reportTotals.gas)}</td>{/if}
									<td class="col-total text-right font-medium">{formatEUR(reportTotals.all)}</td>
								</tr>
							</tfoot>
						{/if}
					</table>
				</div>
			{/if}
		</section>
	{/snippet}
	</Block>
	{:else if id === 'journee' && hasDay && dayOpen}
	<Block page="energie" {id} title="Ta journée" size="XL" bare>
	{#snippet children(_show, _size, box)}
		<div class="relative" style={fill(box)}>
			<button type="button" class="day-close" aria-label="Fermer Ta journée" title="Fermer (le bouton 24 h de la frise la rouvre)" onclick={() => (dayOpen = false)}>✕</button>
			<DayCurveChart curve={curveDays} from="{from}-01" to="{to}-31" offPeak={offPeakRange} kwhPrice={tariff.kwh} {home} {warm} {temps} height={box?.h ?? null} measured={applianceLoads} plugs={plugLoads} standbyNow={standbyRise ? { watts: standbyRise.recent, since: standbyRise.since } : null} subscriptionDay={essentialDaySubs.elec} />
		</div>
	{/snippet}
	</Block>
	{:else if id === 'reperes'}
	<Block page="energie" {id} title="Repères" size="S" bare>
	{#snippet children(_show, _size, box)}
		<section class="card flex flex-col p-4 text-[12px]" style={fill(box)} aria-label="Repères">
			<h2 class="card-title mb-1.5" title={dpeNote || undefined}>Repères{#if openInsights.length}<span class="text-secondary tabular"> · {openInsights.length}</span>{/if}</h2>
			{#if openInsights.length || doneInsights.length}
				<ul class="insights min-h-0 flex-1">
					{#each openInsights as it (it.id)}
						<li class="insight" title={it.detail ?? ''}>
							<button type="button" class="insight-check insight-{it.tone}-ring" aria-label="Marquer comme fait : {it.text}" title="Fait (ou vu) : coche pour le ranger{it.id.startsWith('standby') ? ' — L’effet sur ta veille est mesuré les nuits suivantes' : ''}" onclick={() => tickInsight(it.id, it.text)}><span class="insight-dot insight-{it.tone}"></span></button>
							<span class="min-w-0 flex-1">{it.text}</span>
							{#if it.euros !== undefined && Math.abs(it.euros) >= 1}<span class="insight-euros tabular insight-{it.tone}-text">{it.euros > 0 ? '' : '−'}{formatEURCompact(Math.abs(it.euros))}{it.once ? '' : '/an'}</span>{/if}
						</li>
					{/each}
					{#each doneInsights as d (d.id)}
						<li class="insight insight-done" title="Coché le {formatDate(d.at)}{d.effect?.kind === 'saved' ? ` — Veille ${Math.round(d.effect.watts)} W plus basse en moyenne les nuits suivantes` : ''}">
							<button type="button" class="insight-check insight-checked" aria-label="Décocher : {d.text}" title="Décocher" onclick={() => toggleAction(d.id, null)}>✓</button>
							<span class="min-w-0 flex-1">{d.text}<span class="meta-xs">{` · fait le ${dayShort(d.at)}${effectText(d.effect)}`}</span></span>
							{#if d.effect?.kind === 'saved' && d.effect.euros >= 1}<span class="insight-euros tabular insight-good-text">+{formatEUR(d.effect.euros)}</span>{/if}
						</li>
					{/each}
				</ul>
			{:else}
				<p class="meta-xs">Rien à signaler pour l’instant.</p>
			{/if}
		</section>
	{/snippet}
	</Block>
	{:else if id === 'appareils' && appliances.length}
	<Block page="energie" {id} title="Appareils" size="S" bare>
	{#snippet children(_show, _size, box)}
		<section class="card flex flex-col p-4 text-[12px]" style={fill(box)} aria-label="Appareils">
			<h2 class="card-title mb-2" title="Énergie comptée par tes prises Meross — Jour par jour, sur les 30 derniers jours complets">Appareils <span class="text-secondary">· mesurés par tes prises</span></h2>
			<ul class="appliances min-h-0 flex-1 space-y-2 overflow-auto">
				{#each appliances as a (a.uuid)}
					<li title="{kwh(a.kwh)} sur {a.days} jours{a.euros !== null ? ` · ${formatEUR(a.euros)}` : ''}{a.share !== null ? ` — ${pct(a.share)} de l’électricité du logement ces jours-là` : ''}">
						<button type="button" class="appliance-row flex w-full items-baseline justify-between gap-2 text-left" aria-expanded={openPlug === a.uuid} onclick={() => (openPlug = openPlug === a.uuid ? null : a.uuid)}>
							<span class="truncate"><span class="appliance-caret" class:appliance-caret-open={openPlug === a.uuid}>›</span> {a.name}</span>
							<b class="tabular font-medium whitespace-nowrap">{a.perMonth !== null ? `${formatEUR(a.perMonth)}/mois` : `${kwh((a.kwh / a.days) * 30.44)}/mois`}</b>
						</button>
						{#if a.share !== null}
							<div class="mt-1 flex items-center gap-2">
								<div class="h-1 flex-1 overflow-hidden rounded-full" style="background-color: var(--surface-2);"><div class="h-full rounded-full" style="width: {Math.max(2, a.share * 100)}%; background-color: var(--accent);"></div></div>
								<span class="meta-xs tabular w-9 text-right">{pct(a.share)}</span>
							</div>
						{/if}
						{#if openPlug === a.uuid}
							{@const h = maisonState.plugLog[a.uuid]}
							{@const run = h ? runStats(h, today) : null}
							{@const year = h && elecRate ? yearCost(h, today, elecRate) : null}
							{@const bands = h && elecRate ? costByTemp(h, temps, today, elecRate) : []}
							{@const top = Math.max(...bands.map((b) => b.euros), 0.01)}
							<div class="meta-xs tabular mt-1.5 space-y-1">
								{#if run}
									<p title="Demi-heures à +{RUN_W} W au-dessus de la veille — Sur les {run.days} derniers jours relevés en entier{run.wattsOn ? ` ; ${Math.round(run.wattsOn)} W en marche` : ''}">≈ <b class="font-medium" style="color: var(--text);">{hoursText(run.hoursPerDay)}/jour</b> en marche{#if run.wattsOn && elecRate}{' · '}≈ <b class="font-medium" style="color: var(--text);">{formatEUR((run.wattsOn / 1000) * elecRate)}/h</b> quand il tourne{/if}</p>
								{:else}
									<p title="Relevées par demi-heure, seulement quand l’app tourne">Heures de marche : pas encore {MIN_RUN_DAYS} jours relevés en entier</p>
								{/if}
								{#if year}
										{@const span = daysBetween(year.first, today)}
										<p title="kWh de la prise × {price(tariff.kwh)} €/kWh — Du {formatDate(year.first)} à hier">{year.first > `${today.slice(0, 4)}-01-01` ? `Depuis le ${dayShort(year.first)}` : 'Depuis janvier'} : <b class="font-medium" style="color: var(--text);">{formatEUR(year.euros)}</b>{year.days < span ? ` (${year.days} j comptés sur ${span})` : ''}</p>
									{/if}
								{#if bands.length > 1}
									<div class="space-y-0.5" title="Coût par jour selon la température dehors — Bandes d’au moins {MIN_BAND_DAYS} jours">
										{#each bands as b (b.from)}
											<div class="flex items-center gap-2">
												<span class="w-16 shrink-0">{bandLabel(b)}</span>
												<div class="h-1 flex-1 overflow-hidden rounded-full" style="background-color: var(--surface-2);"><div class="h-full rounded-full" style="width: {Math.max(2, (b.euros / top) * 100)}%; background-color: var(--use-plugs);"></div></div>
												<span class="w-16 shrink-0 text-right">{formatEUR(b.euros)}/j</span>
											</div>
										{/each}
									</div>
								{/if}
							</div>
						{/if}
					</li>
				{/each}
			</ul>
			{#if appliances.length > 1 && appliancesTotal.perMonth !== null}
				<p class="meta-xs tabular mt-2 pt-2" style="border-top: 1px solid var(--hairline);" title={appliancesTotal.share ? `Part sur ${appliancesTotal.share.days} jours — Ceux où toutes les prises et le Linky ont compté` : 'Part : pas assez de jours comptés par toutes les prises'}>Ensemble : <b class="font-medium" style="color: var(--text);">{formatEUR(appliancesTotal.perMonth)}/mois</b>{appliancesTotal.share ? ` · ${pct(appliancesTotal.share.share)} de ton électricité` : ''}</p>
			{/if}
		</section>
	{/snippet}
	</Block>
	{/if}
	{/each}
	</TileCanvas>
{:else if tokenOk && !linkyState.error}
	<p class="meta-xs">Première synchro en cours : deux ans d’historique</p>
{/if}

</div>

{#snippet homeChoice<K extends keyof HomeEquipment>(label: string, key: K, options: [NonNullable<HomeEquipment[K]>, string][])}
	<span class="text-secondary">{label}</span>
	<div class="seg seg-sm" role="group" aria-label={label}>
		{#each options as [value, text] (String(value))}
			<button type="button" aria-pressed={linkyState.data.home?.[key] === value} onclick={() => setHomeAnswer(key, linkyState.data.home?.[key] === value ? null : value)}>{text}</button>
		{/each}
	</div>
{/snippet}

{#snippet debitCell(r: ReportRow)}
	{@const check = r.invoice ? kwhChecks.get(r.invoice.number) : undefined}
	{@const slot = r.debit ? slotOf(r.debit) : undefined}
	<span class="debit">
		{#if slot?.moved}<span class="moved" title="Prélevé le {formatDate(r.date)}, compté pour {formatMonth(slot.month).toLowerCase()} (un seul prélèvement par mois)">↶</span>{/if}
		{#if slot?.oneOff}<span class="chip chip-amber" title="Montant ponctuel : régularisation ou remboursement">régul.</span>{/if}
		{#if manyAccounts && r.debit?.account}<span class="text-secondary" title={accountLabel(r.debit.account)}>{shortAccount(r.debit.account)}</span>{/if}
		<button
			type="button"
			class="ledger-open"
			aria-haspopup="dialog"
			title="{r.kind === 'elec' ? 'Électricité' : 'Gaz'}, prélevé le {formatDate(r.date)}{check ? ` — Facturé ${kwh(check.billed)}${check.linky === null ? ', période pas toute relevée par le Linky' : `, Linky ${kwh(check.linky)}`}` : ''}{r.debit?.account ? `${check ? ' ;' : ' —'} sur ${accountLabel(r.debit.account)}` : ''}"
			onclick={() => openDetail(r)}>{r.debit ? formatEUR(r.debit.amount) : '—'}</button
		>
		{#if check?.off}<span class="kwh-off" title="kWh facturés ({kwh(check.billed)}) loin du Linky{check.linky !== null ? ` (${kwh(check.linky)})` : ''}">kWh</span>{/if}
		{#if showStatus && r.kind === 'elec'}<span class="status-mark" style="color: {STATUS[r.status].tone};" title={STATUS[r.status].title(r)}>{STATUS[r.status].mark}</span>{/if}
	</span>
{/snippet}

{#snippet figures()}
	<div class="figs tabular" role="group" aria-label="Chiffres de la période">
		<svelte:element
			this={energyPick ? 'button' : 'div'}
			type={energyPick ? 'button' : undefined}
			role={energyPick ? undefined : 'group'}
			class="fig"
			class:fig-pick={!!energyPick}
			class:fig-off={energyPick === 'gas'}
			title="kWh relevés par le Linky{totals.days ? ` — ${perDay(totals.kwh / totals.days)} kWh par jour` : ''}{yearBefore ? ` · un an avant : ${kwh(yearBefore.before)}` : ''}{energyPick ? ' · clic : la frise en électricité' : ''}"
			aria-pressed={energyPick ? energyPick === 'elec' : undefined}
			onclick={() => energyPick && (calendarEnergy = 'elec')}
		>
			<span class="fig-label"><span class="key key-elec"></span>Électricité{#if yearBefore && yearBefore.before > 0}{@render delta(yearBefore.now / yearBefore.before - 1, yearBefore.partial)}{/if}</span>
			<span class="fig-value amount-md">{months.length ? kwh(totals.kwh) : '—'}</span>
		</svelte:element>
		{#if gasTotals.kwh > 0 || gasInfo}
			<svelte:element
				this={energyPick ? 'button' : 'div'}
				type={energyPick ? 'button' : undefined}
				role={energyPick ? undefined : 'group'}
				class="fig"
				class:fig-pick={!!energyPick}
				class:fig-off={energyPick === 'elec'}
				title={gasTotals.kwh > 0 ? `kWh relevés par le Gazpar${gasTotals.days ? ` — ${perDay(gasTotals.kwh / gasTotals.days)} kWh par jour` : ''}${gasYearBefore ? ` · un an avant : ${kwh(gasYearBefore.before)}` : ''}${gasPeak ? ` · pic : ${kwh(gasPeak[1] / 1000)} le ${dayShort(gasPeak[0])}` : ''}${energyPick ? ' · clic : la frise en gaz' : ''}` : `Prélèvements de gaz de la période${gasInfo ? ` — ${gasInfo.count} prélèvement${gasInfo.count > 1 ? 's' : ''}, pas de relevés Gazpar` : ''}`}
				aria-pressed={energyPick ? energyPick === 'gas' : undefined}
				onclick={() => energyPick && (calendarEnergy = 'gas')}
			>
				<span class="fig-label"><span class="key key-gas"></span>Gaz{#if gasYearBefore && gasYearBefore.before > 0}{@render delta(gasYearBefore.now / gasYearBefore.before - 1, gasYearBefore.partial)}{/if}</span>
				<span class="fig-value amount-md">{gasTotals.kwh > 0 ? kwh(gasTotals.kwh) : formatEUR(gasInfo?.paid ?? 0)}</span>
			</svelte:element>
		{/if}
		{#if Math.abs(paidTotal) >= 0.01}
			<div class="fig" title="Prélèvements de la période, régul. comprises{totals.perKwh !== null ? ` — Élec : ${price(totals.perKwh)} €/kWh payé, tarif ${price(tariff.kwh)}` : ''}{gasTotals.perKwh !== null ? `${totals.perKwh !== null ? ' ;' : ' —'} gaz : ${price(gasTotals.perKwh)} €/kWh payé` : ''}">
				<span class="fig-label">Payé{#if elecShare !== null}<span class="split" role="img" aria-label="Électricité {Math.round(elecShare * 100)} %, gaz {100 - Math.round(elecShare * 100)} %"><span class="split-elec" style="flex-grow: {elecShare};"></span><span class="split-gas" style="flex-grow: {1 - elecShare};"></span></span>{/if}</span>
				<span class="fig-value amount-md">{formatEUR(paidTotal)}</span>
			</div>
		{/if}
	</div>
{/snippet}

{#snippet delta(change: number, partial: string | null)}
	<span class="fig-note font-medium" style="color: {change > 0 ? 'var(--amber)' : 'var(--gain)'};" title={partial ? `Mois en cours, jusqu’au ${dayShort(partial)} — Contre les mêmes jours un an avant` : 'Contre les mêmes mois un an avant'}>{change >= 0 ? '▲' : '▼'} {pct(Math.abs(change))}{partial ? ' *' : ''}</span>
{/snippet}

{#snippet regulCell(amount: number, cover: number, due: string | null, detail: string)}
	{@const tone = regulTone(amount, due, today)}
	{@const figure = tone === 'fair' ? 'juste' : `≈ ${formatEURCompact(Math.abs(amount))}`}
	{@const way = tone === 'fair' ? '' : amount < 0 ? 'rendus' : 'à payer'}
	<span class="bill-regul" title="{figure}{way ? ` ${way}` : ''} · mensualités : {pct(cover)} du coût — {detail}">
		<span class="bill-regul-line"><b class="font-medium" style="color: {tone === 'alert' ? 'var(--amber)' : tone === 'refund' ? 'var(--accent)' : 'var(--text)'};">{figure}</b>{#if way}<span class="text-secondary">{way}</span>{/if}</span>
		<span class="bill-gauge" role="img" aria-label="Mensualités : {pct(cover)} du coût"><span style="width: {Math.min(100, cover * 100)}%; background-color: {tone === 'alert' ? 'var(--amber)' : 'var(--gain)'};"></span></span>
	</span>
{/snippet}

{#snippet checksCell(ok: number, off: number, title: string)}
	<span class="bill-checks whitespace-nowrap" class:bill-checks-off={off > 0} title="{ok ? `${ok} vérifié${ok > 1 ? 's' : ''}` : ''}{ok && off ? ' · ' : ''}{off ? `${off} écart${off > 1 ? 's' : ''}` : ''} — {title}">{#if ok}<span class="bill-ok">{ok} ✓{off ? ' · ' : ''}</span>{/if}{#if off}<span style="color: var(--amber);">{off} écart{off > 1 ? 's' : ''}</span>{/if}</span>
{/snippet}

{#if explorerOpen}
	<EnergyExplorer
		elec={readings}
		gas={gasReadings}
		{temps}
		curve={curveDays}
		prices={explorerPrices}
		elecOffPeak={currentOffer.kind === 'offPeak' ? { peak: currentOffer.peak, offPeak: currentOffer.offPeak, slots: offPeakRange } : null}
		gasSig={sig}
		{elecSig}
		events={explorerEventList}
		contract={explorerContract?.range ?? null}
		contractLabel={explorerContract?.label ?? 'Année de régul'}
		months={timeline}
		initial={{ from: `${from}-01`, to: addDays(addMonths(`${to}-01`, 1), -1) }}
		{today}
		debits={explorerDebits}
		{settlement}
		plugs={explorerPlugs}
		cycles={mieleState.log.cycles}
		absences={vacationState.periods}
		steps={explorerSteps}
		instalments={explorerInstalments}
		onClose={() => (explorerOpen = false)}
	/>
{/if}

{#if openRow}
	{@const r = openRow}
	{@const check = r.invoice ? kwhChecks.get(r.invoice.number) : undefined}
	{@const slot = r.debit ? slotOf(r.debit) : undefined}
	<div
		class="dialog-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
		role="presentation"
		onclick={(e) => {
			if (e.target === e.currentTarget) openKey = null;
		}}
	>
		<div class="dialog-panel dialog-grow card w-full max-w-sm p-5 text-[12px]" role="dialog" aria-modal="true" aria-label="Prélèvement du {formatDate(r.date)}" use:modal={{ onEscape: () => (openKey = null) }}>
			<div class="mb-3 flex items-start justify-between gap-3">
				<div>
					<p class="meta-xs">{formatDate(r.date)}{r.debit?.account ? ` · ${accountLabel(r.debit.account)}` : ''}</p>
					<p class="verdict tabular">{r.debit ? formatEUR(r.debit.amount) : r.invoice ? formatEUR(r.invoice.total) : '—'}</p>
					{#if !r.debit && r.invoice}<p class="meta-xs">{r.status === 'pending' ? 'prélèvement prévu' : 'prélèvement attendu, introuvable'}{r.invoice.debitDate ? ` le ${formatDate(r.invoice.debitDate)}` : ''}</p>{/if}
					{#if slot?.moved}<p class="meta-xs">↶ compté pour {formatMonth(slot.month).toLowerCase()} : un seul prélèvement par mois</p>{/if}
				</div>
				{#if invoices.length && !(r.debit && gasDebits.includes(r.debit))}<span class="text-lg font-semibold" style="color: {STATUS[r.status].tone};" title={STATUS[r.status].title(r)}>{STATUS[r.status].mark}</span>{/if}
			</div>
			{#if r.debit?.label}<p class="mb-3 break-words text-secondary">{r.debit.label}</p>{/if}
			{#if r.invoice}
				{@const inv = r.invoice}
				<dl class="tabular grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
					<dt class="text-secondary">Facture</dt>
					<dd class="text-right">{inv.supplier} · {formatDate(inv.date)}</dd>
					<dt class="text-secondary">Période</dt>
					<dd class="text-right">{dayShort(inv.from)} → {dayShort(inv.to)}</dd>
					<dt class="text-secondary">Montant</dt>
					<dd class="text-right">{formatEUR(inv.total)}{r.debit && Math.abs(r.debit.amount - inv.total) >= 0.01 ? ` (écart ${formatEUR(r.debit.amount - inv.total)})` : ''}</dd>
					<dt class="text-secondary">kWh facturés</dt>
					<dd class="text-right" style={check?.off ? 'color: var(--amber);' : ''}>{kwh(inv.kwh)}{check?.linky != null ? ` · Linky ${kwh(check.linky)}` : ''}</dd>
					<dt class="text-secondary">Prix</dt>
					<dd class="text-right">{price(inv.kwhPrice)} €/kWh · {formatEUR(inv.monthly)}/mois</dd>
				</dl>
				<p class="meta-xs mt-2">{STATUS[r.status].title(r)}</p>
			{:else if r.debit && gasDebits.includes(r.debit)}
				<p class="meta-xs">Gaz{slot?.oneOff ? ' · montant ponctuel : régularisation ou remboursement' : gasInfo?.instalment != null ? ` · mensualité ${formatEUR(gasInfo.instalment)}` : ''}</p>
			{:else if slot?.oneOff}
				<p class="meta-xs">Montant ponctuel : régularisation ou remboursement.</p>
			{:else if invoices.length}
				<p class="meta-xs">Pas de facture importée pour ce prélèvement.</p>
			{/if}
			<div class="mt-4 flex justify-end gap-2">
				<button type="button" class="btn btn-secondary btn-sm" onclick={() => (openKey = null)}>Fermer</button>
				{#if r.debit?.key}<button type="button" class="btn btn-accent btn-sm" onclick={() => showInTransactions(r)}>Voir dans Transactions</button>{/if}
			</div>
		</div>
	</div>
{/if}

<style>
	.home-grid {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: 6px 10px;
	}

	.home-grid .seg {
		justify-self: start;
	}

	.timeline-card {
		display: flex;
		flex-direction: column;
	}

	.period-title {
		font-size: 16px;
		font-weight: 600;
		letter-spacing: -0.01em;
		color: var(--text);
	}

	.period-arrow,
	.icon-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 26px;
		height: 26px;
		border-radius: 6px;
		border: 1px solid var(--border);
		font-size: 15px;
		line-height: 1;
		color: var(--text-secondary);
	}

	.icon-btn svg {
		width: 15px;
		height: 15px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.period-arrow:hover:not(:disabled),
	.icon-btn:hover:not(:disabled),
	.icon-on {
		color: var(--text);
		background-color: var(--surface-2);
	}

	.period-arrow:disabled,
	.icon-btn:disabled {
		opacity: 0.35;
		cursor: default;
	}

	.spin svg {
		animation: spin 1s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.spin svg {
			animation: none;
		}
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

	.key {
		display: inline-block;
		flex-shrink: 0;
		width: 8px;
		height: 8px;
		margin-right: 5px;
		border-radius: 2px;
		vertical-align: 0;
	}

	.key-sub {
		border: 1px dashed var(--text-secondary);
		background-color: transparent;
	}

	.key-elec {
		background-color: var(--accent);
	}

	.key-gas,
	.split-gas {
		background-color: var(--gas);
	}

	.key-dash {
		display: inline-block;
		width: 12px;
		height: 0;
		margin-right: 5px;
		border-top: 1px dashed color-mix(in srgb, var(--text) 45%, transparent);
		vertical-align: 0.25em;
	}

	.day-btn {
		width: auto;
		padding: 0 7px;
		font-size: 11px;
		font-weight: 500;
	}

	.legend {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
	}

	.glance-bars {
		display: flex;
		align-items: flex-end;
		gap: 2px;
		height: 18px;
	}
	.glance-bars span {
		width: 4px;
		border-radius: 2px 2px 0 0;
		background-color: color-mix(in srgb, var(--text) 18%, transparent);
	}
	.glance-bars .glance-today {
		background-color: var(--text-secondary);
	}
	.glance-bars .glance-gap {
		background-color: var(--hairline);
	}
	@media (max-width: 639px) {
		.glance {
			display: none;
		}
	}

	.appliance-row {
		cursor: pointer;
	}
	.appliance-caret {
		display: inline-block;
		color: var(--text-3);
		transition: transform var(--motion-fast, 120ms) ease;
	}
	.appliance-caret-open {
		transform: rotate(90deg);
	}
	.day-close {
		position: absolute;
		top: -9px;
		right: 44px;
		z-index: 2;
		width: 20px;
		height: 20px;
		border: 1px solid var(--hairline);
		border-radius: 50%;
		background-color: var(--surface);
		font-size: 9px;
	}

	.energy-head .scene {
		max-width: 760px;
		height: clamp(52px, calc(21vh - 97px), 120px);
	}

	@media (max-width: 639px) {
		.energy-head .scene {
			display: none;
		}
	}

	.timeline-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 18px;
		margin-bottom: 6px;
	}

	.timeline-head .legend {
		margin-left: auto;
	}

	.figs {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 16px;
		min-width: 0;
	}

	.fig {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
		padding-left: 10px;
		border-left: 1px solid var(--border-subtle);
	}

	.fig-label {
		display: flex;
		align-items: center;
		font-size: 11px;
		line-height: 1;
		color: var(--text-2);
		white-space: nowrap;
	}

	.fig-value {
		white-space: nowrap;
	}

	button.fig {
		text-align: left;
	}

	.fig-note {
		margin-left: 6px;
		font-size: 10px;
	}

	.fig-pick {
		cursor: pointer;
		border-radius: 0 4px 4px 0;
	}

	.fig-pick:hover,
	.fig-pick:focus-visible {
		background-color: var(--surface-2);
	}

	.fig-off {
		opacity: 0.55;
	}

	.split {
		display: inline-flex;
		gap: 2px;
		width: 40px;
		height: 4px;
		margin-left: 8px;
	}

	.split-elec,
	.split-gas {
		flex-basis: 0;
		min-width: 2px;
		border-radius: 2px;
	}

	.split-elec {
		background-color: var(--accent);
	}


	/* Size container: details drop out as the tile shrinks (layout containment: nothing fixed-position inside) */
	.fitted {
		container-type: size;
	}

	@container (max-width: 300px) {
		.fitted .card-sub {
			display: none;
		}
	}

	.card-title {
		display: flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
		font-size: 11px;
		font-weight: 500;
		color: var(--text);
		white-space: nowrap;
	}

	.card-title .key {
		margin-right: 2px;
	}

	.verdict {
		font-size: 26px;
		font-weight: 600;
		line-height: 1.1;
		letter-spacing: -0.02em;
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

	.dialog-grow {
		animation-name: dialog-grow;
		animation-duration: 170ms;
		animation-timing-function: cubic-bezier(0.2, 0.9, 0.3, 1.15);
	}

	@keyframes dialog-grow {
		from {
			opacity: 0;
			transform: scale(0.92);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.dialog-grow {
			animation: none;
		}
	}

	.report-scroll {
		flex: 1;
		min-height: 0;
		overflow-x: hidden;
		overflow-y: auto;
	}

	.report:not(.fitted) .report-scroll {
		max-height: 26rem;
	}

	/* On a phone the card is not held in a tile: its width still decides which details drop */
	.bills:not(.fitted) {
		container-type: inline-size;
	}

	.bill-grid {
		display: grid;
		grid-template-columns: auto auto minmax(3.25rem, 1fr) auto auto;
		align-items: center;
		gap: 6px 12px;
	}

	.bill-head,
	.bill-row {
		display: contents;
	}

	.bill-head > span {
		font-size: 10px;
		color: var(--text-secondary);
	}

	.bill-name {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--text-secondary);
		white-space: nowrap;
	}

	.bill-regul {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}

	/* One line only: the figure stays whole, its word wraps out of sight when the column is too narrow */
	.bill-regul-line {
		display: flex;
		flex-wrap: wrap;
		column-gap: 0.3em;
		height: 1lh;
		overflow: hidden;
		white-space: nowrap;
	}

	.bill-gauge {
		display: block;
		overflow: hidden;
		width: 100%;
		max-width: 96px;
		height: 3px;
		border-radius: 2px;
		background-color: var(--surface-2);
	}

	.bill-gauge > span {
		display: block;
		height: 100%;
		border-radius: 2px;
	}

	.bill-import {
		color: var(--text-secondary);
		text-decoration: underline;
	}

	.bill-import:hover {
		color: var(--text);
	}

	/* Below the width its five columns need, details drop one by one (each kept in a tooltip): « /mois », the gaps, then the count of checked debits beside a mismatch */
	@container (max-width: 400px) {
		.bill-per {
			display: none;
		}
	}

	@container (max-width: 360px) {
		.bill-grid {
			column-gap: 8px;
		}
	}

	@container (max-width: 345px) {
		.bill-checks-off .bill-ok {
			display: none;
		}
	}

	.ledger th,
	.ledger td {
		padding: 2px 0 2px 10px;
		line-height: 17px;
		white-space: nowrap;
		vertical-align: top;
	}

	.ledger th:first-child {
		padding-left: 0;
	}

	.ledger thead th {
		padding-top: 0;
		font-size: 11px;
		font-weight: 400;
		color: var(--text-2);
	}

	.ledger thead .key {
		margin-right: 4px;
	}

	.ledger tbody tr {
		border-top: 1px solid var(--border-subtle);
	}

	.ledger tfoot tr {
		border-top: 1px solid var(--border);
	}

	.ledger tfoot td,
	.ledger tfoot th {
		color: var(--text-2);
	}

	.ledger-row:hover,
	.ledger-row:focus-within,
	.ledger-peek {
		background-color: var(--surface-2);
	}

	.debit {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 4px;
	}

	.ledger-open:hover,
	.ledger-open:focus-visible {
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.status-mark {
		width: 10px;
		font-weight: 600;
		text-align: center;
	}

	.kwh-off {
		font-size: 10px;
		color: var(--amber);
		cursor: help;
	}

	.moved {
		font-size: 11px;
		color: var(--text-2);
		cursor: help;
	}

	@container (max-height: 330px) {
		.ledger th,
		.ledger td {
			padding-block: 0;
		}
	}

	@container (max-width: 300px) {
		.ledger .col-total {
			display: none;
		}
	}

	.drop-hint {
		position: fixed;
		inset: 12px;
		z-index: 40;
		display: flex;
		align-items: center;
		justify-content: center;
		border: 2px dashed var(--accent);
		border-radius: 12px;
		background-color: color-mix(in srgb, var(--accent) 8%, transparent);
		font-size: 15px;
		font-weight: 600;
		color: var(--accent);
		pointer-events: none;
	}

	.offers {
		width: 100%;
		border-collapse: collapse;
	}

	.offers td {
		padding: 2px 0;
		white-space: nowrap;
	}

	.offers td:first-child {
		max-width: 150px;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.offers td + td {
		padding-left: 8px;
	}

	.offer-best td {
		color: var(--accent);
	}

	.insights {
		display: grid;
		align-content: start;
		gap: 6px;
		min-height: 0;
		padding-bottom: 3px;
		overflow-y: auto;
	}

	.insight {
		display: flex;
		align-items: baseline;
		gap: 8px;
		line-height: 1.35;
	}

	.insight-dot {
		flex: none;
		width: 7px;
		height: 7px;
		border-radius: 50%;
		transform: translateY(-1px);
	}

	.insight-warn {
		background-color: var(--amber);
	}

	.insight-good {
		background-color: var(--accent);
	}

	.insight-info {
		background-color: var(--text-3);
	}

	.insight-check {
		display: inline-grid;
		flex: none;
		place-items: center;
		width: 15px;
		height: 15px;
		border: 1.5px solid transparent;
		border-radius: 50%;
		font-size: 9px;
		line-height: 1;
		transform: translateY(2px);
		cursor: pointer;
		transition: border-color var(--motion-base, 160ms) ease;
	}

	.insight-check:hover,
	.insight-check:focus-visible {
		border-color: currentColor;
	}

	.insight-check:hover .insight-dot,
	.insight-check:focus-visible .insight-dot {
		opacity: 0.4;
	}

	.insight-warn-ring {
		color: var(--amber);
	}

	.insight-good-ring {
		color: var(--accent);
	}

	.insight-info-ring {
		color: var(--text-3);
	}

	.insight-checked {
		border-color: var(--accent);
		background-color: var(--accent);
		color: var(--surface);
		font-weight: 700;
	}

	.insight-done {
		color: var(--text-2);
	}

	.insight-euros {
		flex: none;
		font-weight: 600;
	}

	.insight-warn-text {
		color: var(--amber);
	}

	.insight-good-text {
		color: var(--accent);
	}

	.insight-info-text {
		color: var(--text-2);
	}
</style>
