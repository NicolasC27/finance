<script lang="ts">
	import { toCss } from '$lib/zoom';
	import { modal } from '$lib/actions/modal';
	import { daysBetween, type Reading } from '$lib/linky';
	import { DJU_BASE, type HeatingSignature } from '$lib/gasUses';
	import { MIN_R2 } from '$lib/weatherNormal';
	import { STEPS, calendarBands, niceCeil, scaleBottom, scaleTop, stepColor } from '$lib/energyCalendar';
	import { BAND_TOLERANCE, clampRange, dayRows, energyFigures, expectedBand, rangeCost, signatureTolerance, heatStep, hourly, moveRange, rangeCsv, rangeLabel, rangePresets, weatherFigures, weekGrid, weightedPrice, zoomRange, type DayRange, type EnergyFigures, type EnergyPrices, type EventKind, type ExplorerEvent } from '$lib/energyExplorer';
	import { dayEnergies } from '$lib/bestOffer';
	import { elecParts, euroSplit, gasParts, nextSteps, rangePaid, yearBridge, yearPairs, type BridgeStep, type FairInstalment, type MeteredPlug, type NextStep, type PaidDebit, type UseParts } from '$lib/energyBilan';
	import type { MieleCycle } from '$lib/miele';
	import type { Absence } from '$lib/energyAbsences';
	import { formatEUR, formatEURCompact } from '$lib/sensitiveFormat';
	import EnergyTimeline, { type TimelineMonth } from './EnergyTimeline.svelte';
	import EnergyCalendar from './EnergyCalendar.svelte';

	/**
	 * Energy explorer, a large dialog over the Énergie page: both energies day by day on one time
	 * axis, electricity rising above and gas hanging below a weather spine (the outdoor mean, the
	 * degree days shaded under DJU_BASE), the same days a year before as a pale shape behind (for gas
	 * with a reliable signature, the band the weather calls for instead, days above it in amber), the
	 * events of the period on a rail above (debits, settlements, invoices, holidays, Miele cycles,
	 * abnormal days) behind one « Repères » chip. An overview of every day under it carries the brush
	 * (drag, presets, ← → to move, + − to zoom; a drag on the chart zooms to it, ⟲ goes back; on a
	 * touch screen a tap pins the day and a long press starts the zoom). Beside it, the range's figures
	 * and the weekday × hour habits of the load curve (a strip above the chart on narrow screens), under
	 * a « Bilan » of one energy (paid against consumed, the change against a year before in measured
	 * steps, its euros as volume and price, where the energy went, the next steps); the months and the
	 * calendar are the other views. Esc closes.
	 */

	let {
		elec,
		gas,
		temps,
		curve,
		prices,
		elecOffPeak,
		gasSig,
		elecSig,
		events,
		contract,
		contractLabel,
		months,
		initial,
		today,
		debits,
		settlement,
		plugs,
		cycles,
		absences,
		steps,
		instalments,
		onClose
	}: {
		elec: readonly Reading[];
		gas: readonly Reading[];
		temps: Readonly<Record<string, number>>;
		curve: Readonly<Record<string, readonly number[]>>;
		/** Invoices' prices over their days and today's, by energy. */
		prices: { elec: EnergyPrices | null; gas: EnergyPrices | null };
		/** Today's electricity offer when it has off-peak hours: its two prices, weighted by the range's curve. */
		elecOffPeak: { peak: number; offPeak: number; slots: [number, number] } | null;
		gasSig: HeatingSignature | null;
		elecSig: HeatingSignature | null;
		events: readonly ExplorerEvent[];
		/** Year the next settlement covers (the first preset). */
		contract: DayRange | null;
		contractLabel: string;
		/** Every month of the page's timeline (the « Mois » view). */
		months: TimelineMonth[];
		/** Range shown first (clamped to the readings). */
		initial: DayRange;
		today: string;
		/** Debits of both energies in their billing month. */
		debits: readonly (PaidDebit & { energy: 'elec' | 'gas' })[];
		/** Next gas settlement as the page shows it (null under its two-thirds read gate). */
		settlement: { due: string; from: string; to: string; balance: number } | null;
		/** Metered plugs with their daily Wh. */
		plugs: readonly MeteredPlug[];
		cycles: readonly MieleCycle[];
		absences: readonly Absence[];
		/** Next steps the page judged reliable, with their euros. */
		steps: readonly NextStep[];
		/** Instalments that would cover the year, when the page shows them. */
		instalments: readonly FairInstalment[];
		onClose: () => void;
	} = $props();

	const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
	const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
	const KINDS: { kind: EventKind; label: string }[] = [
		{ kind: 'debit', label: 'Prélèvements' },
		{ kind: 'settlement', label: 'Régul.' },
		{ kind: 'invoice', label: 'Factures' },
		{ kind: 'holiday', label: 'Vacances' },
		{ kind: 'cycle', label: 'Miele' },
		{ kind: 'abnormal', label: 'Hors norme' }
	];
	/** Press (ms) after which a touch starts the zoom selection instead of pinning the day. */
	const LONG_PRESS = 400;

	const bounds = $derived.by((): DayRange => {
		const firsts = [elec[0]?.[0], gas[0]?.[0]].filter((d): d is string => !!d).sort();
		const lasts = [elec.at(-1)?.[0], gas.at(-1)?.[0]].filter((d): d is string => !!d).sort();
		return { from: firsts[0] ?? today, to: lasts.at(-1) ?? today };
	});
	let range = $state<DayRange>(startRange());
	function startRange(): DayRange {
		return inside(initial, bounds);
	}
	/** The days of `r` inside `b`, else `r` moved into it. */
	function inside(r: DayRange, b: DayRange): DayRange {
		const from = r.from < b.from ? b.from : r.from;
		const to = r.to > b.to ? b.to : r.to;
		return from <= to ? { from, to } : clampRange(r, b);
	}
	$effect(() => {
		const r = inside(range, bounds);
		if (r.from !== range.from || r.to !== range.to) range = r;
	});
	let view = $state<'curves' | 'months' | 'days'>('curves');
	let calendarEnergy = $state<'elec' | 'gas'>('elec');
	let hidden = $state<EventKind[]>([]);

	const all = $derived(dayRows(elec, gas, temps, bounds));
	const startIndex = $derived(Math.max(0, daysBetween(bounds.from, range.from)));
	const rows = $derived(all.slice(startIndex, startIndex + daysBetween(range.from, range.to) + 1));
	const n = $derived(Math.max(1, rows.length));
	const hasElec = $derived(elec.length > 0);
	const hasGas = $derived(gas.length > 0);
	const presets = $derived(rangePresets(bounds, today, contract, contractLabel));
	const titleParts = $derived(rangeLabel(range.from, range.to).split(' → '));
	const activePreset = $derived(presets.find((p) => p.range.from === range.from && p.range.to === range.to)?.id ?? null);

	/** Electricity prices over `r`: today's, for an off-peak offer, its two prices weighted by the kWh of each period in `r`. */
	function elecPricesOver(r: DayRange): EnergyPrices | null {
		const p = prices.elec;
		if (!p?.current || !elecOffPeak) return p;
		const split = dayEnergies(curve as Record<string, number[]>, elec, r.from, r.to, elecOffPeak.slots);
		const kwh = split ? weightedPrice(split, elecOffPeak.peak, elecOffPeak.offPeak) : null;
		return kwh === null ? p : { ...p, current: { ...p.current, kwh } };
	}
	const elecPrices = $derived(elecPricesOver(range));
	const elecFig = $derived(hasElec ? energyFigures(elec, range, { prices: elecPrices, sig: elecSig, temps }) : null);
	const gasFig = $derived(hasGas ? energyFigures(gas, range, { prices: prices.gas, sig: gasSig, temps }) : null);
	const weather = $derived(weatherFigures(temps, range, gas, gasSig));

	/** Energy of the « Bilan »: the one picked, else the one that cost the most over the range. */
	let bilanPick = $state<'elec' | 'gas' | null>(null);
	const bilanKey = $derived.by((): 'elec' | 'gas' => {
		if (!hasGas) return 'elec';
		if (!hasElec) return 'gas';
		return bilanPick ?? ((gasFig?.cost?.euros ?? 0) > (elecFig?.cost?.euros ?? 0) ? 'gas' : 'elec');
	});
	const bilanFig = $derived(bilanKey === 'gas' ? gasFig : elecFig);
	const paid = $derived(rangePaid(debits.filter((d) => d.energy === bilanKey), range));
	/** Consumed over the days the debits cover. */
	const paidUse = $derived(paid ? rangeCost(bilanKey === 'gas' ? gas : elec, paid, (bilanKey === 'gas' ? prices.gas : elecPricesOver(paid)) ?? { periods: [], current: null }) : null);
	const settleShown = $derived(bilanKey === 'gas' && settlement && settlement.from <= range.to && settlement.to >= range.from ? settlement : null);
	const pairs = $derived(bilanKey === 'gas' ? yearPairs(gas, range, gasSig, temps) : yearPairs(elec, range, elecSig, temps));
	const bridge = $derived(pairs ? yearBridge(pairs, bilanKey === 'elec' ? { curve, plugs, absences } : { absences }) : null);
	const split = $derived(pairs ? euroSplit(pairs, bilanKey === 'gas' ? prices.gas : elecPrices) : null);
	const parts = $derived(bilanKey === 'elec' ? elecParts(elec, range, { curve, plugs, cycles }) : gasParts(gas, range, temps, gasSig));
	/** kWh price of the range (subscription apart), for the euros of each part. */
	const partPrice = $derived(bilanFig?.cost && bilanFig.kwh > 0 ? bilanFig.cost.kwhEuros / bilanFig.kwh : null);
	const shownSteps = $derived(nextSteps(steps, bilanKey));
	const instalment = $derived(instalments.find((i) => i.energy === bilanKey) ?? null);
	const rangeDays = $derived(daysBetween(range.from, range.to) + 1);
	const grid = $derived(weekGrid(curve, range));
	const gridTop = $derived(grid ? Math.max((grid.standby ?? 0) * 1.2, ...grid.profile) : 1);
	const py = (w: number) => 98 - (w / gridTop) * 20;
	/** Gas against the band its signature expects for each day's temperature (reliable signature only). */
	const gasBandOn = $derived(hasGas && !!gasSig && gasSig.r2 >= MIN_R2);
	const gasTolerance = $derived(gasBandOn ? (signatureTolerance(gas, temps, gasSig!) ?? BAND_TOLERANCE) : BAND_TOLERANCE);
	const gasBand = $derived(gasBandOn ? expectedBand(rows, temps, gasSig!, gasTolerance) : []);
	const rangeEvents = $derived(events.filter((e) => e.to >= range.from && e.from <= range.to && !(gasBandOn && e.kind === 'abnormal' && e.energy === 'gas')));
	const shownEvents = $derived(rangeEvents.filter((e) => !hidden.includes(e.kind)));
	const presentKinds = $derived(KINDS.filter((k) => rangeEvents.some((e) => e.kind === k.kind)));
	let markersOpen = $state(false);
	/** Ranges left by a drag-zoom, latest last (⟲ goes back). */
	let zoomBack = $state<DayRange[]>([]);

	let chartW = $state(0);
	let chartH = $state(0);
	const PADL = 40;
	const PADR = 10;
	const RAIL = 28;
	const AXIS = 18;
	const GAP = 8;
	/** Gap between a panel and the weather strip. */
	const PGAP = 6;
	const SPINE = $derived(Math.round(Math.min(80, Math.max(52, chartH * 0.11))));
	const plotW = $derived(Math.max(10, chartW - PADL - PADR));
	const step = $derived(plotW / n);
	const xAt = (i: number) => PADL + (i + 0.5) * step;
	const panels = $derived(Math.max(40, chartH - RAIL - SPINE - AXIS - GAP * 2 - PGAP * 2));
	const elecH = $derived(hasElec && hasGas ? panels / 2 : hasElec ? panels : 0);
	const gasH = $derived(hasElec && hasGas ? panels / 2 : hasGas ? panels : 0);
	const elecBase = $derived(RAIL + GAP + elecH);
	const spineTop = $derived(elecBase + PGAP);
	const gasTop = $derived(spineTop + SPINE + PGAP);
	const axisTop = $derived(gasTop + gasH + GAP);

	const maxOf = (list: (number | null)[]) => niceCeil(Math.max(0.1, ...list.filter((v): v is number => v !== null)));
	const elecRead = $derived(rows.some((r) => r.elec !== null || r.elecBefore !== null));
	const gasRead = $derived(rows.some((r) => r.gas !== null || r.gasBefore !== null));
	const elecMax = $derived(maxOf(rows.flatMap((r) => [r.elec, r.elecBefore])));
	const gasMax = $derived(maxOf([...rows.flatMap((r) => [r.gas, gasBandOn ? null : r.gasBefore]), ...gasBand.map((b) => b?.hi ?? null)]));
	const yElec = (v: number) => elecBase - (v / elecMax) * (elecH - 6);
	const yGas = (v: number) => gasTop + (v / gasMax) * (gasH - 6);
	const tDomain = $derived.by(() => {
		const list = rows.map((r) => r.t).filter((t): t is number => t !== null);
		if (!list.length) return null;
		const lo = Math.floor(Math.min(...list, DJU_BASE - 4) / 5) * 5;
		const hi = Math.ceil(Math.max(...list, DJU_BASE + 2) / 5) * 5;
		return { lo, hi };
	});
	const yT = (t: number) => (tDomain ? spineTop + 6 + ((tDomain.hi - t) / (tDomain.hi - tDomain.lo)) * (SPINE - 12) : spineTop);

	/** Line path through the values, broken over days without one. */
	function line(values: (number | null)[], y: (v: number) => number): string {
		let d = '';
		let open = false;
		values.forEach((v, i) => {
			if (v === null) {
				open = false;
				return;
			}
			d += `${open ? 'L' : 'M'}${xAt(i).toFixed(1)},${y(v).toFixed(1)}`;
			open = true;
		});
		return d;
	}
	/** Band between two series, one closed shape per run of days with both. */
	function bandArea(lo: (number | null)[], hi: (number | null)[], y: (v: number) => number): string {
		let d = '';
		let run: number[] = [];
		const flush = () => {
			if (!run.length) return;
			d += run.map((i, k) => `${k ? 'L' : 'M'}${xAt(i).toFixed(1)},${y(hi[i]!).toFixed(1)}`).join('') + [...run].reverse().map((i) => `L${xAt(i).toFixed(1)},${y(lo[i]!).toFixed(1)}`).join('') + 'Z';
			run = [];
		};
		lo.forEach((v, i) => (v === null || hi[i] === null ? flush() : run.push(i)));
		flush();
		return d;
	}
	/** Area between the values and a baseline, one closed shape per run of days with a value. */
	function area(values: (number | null)[], y: (v: number) => number, base: number): string {
		let d = '';
		let run: number[] = [];
		const flush = () => {
			if (!run.length) return;
			const a = xAt(run[0]!);
			const b = xAt(run.at(-1)!);
			d += `M${a.toFixed(1)},${base}` + run.map((i) => `L${xAt(i).toFixed(1)},${y(values[i]!).toFixed(1)}`).join('') + `L${b.toFixed(1)},${base}Z`;
			run = [];
		};
		values.forEach((v, i) => (v === null ? flush() : run.push(i)));
		flush();
		return d;
	}

	const monthTicks = $derived.by(() => {
		const out: { i: number; label: string; year: boolean }[] = [];
		const every = n > 500 ? 3 : n > 240 ? 2 : 1;
		rows.forEach((r, i) => {
			if (!r.day.endsWith('-01')) return;
			const m = Number(r.day.slice(5, 7));
			if ((m - 1) % every) return;
			out.push({ i, label: m === 1 ? r.day.slice(0, 4) : MONTHS[m - 1]!, year: m === 1 });
		});
		return out;
	});
	/** Day labels of a range up to 45 days (« 1 oct. » on a first of month and the first day), none overlapping. */
	const dayTicks = $derived.by(() => {
		if (n > 45) return [];
		const out: { i: number; label: string }[] = [];
		let right = -Infinity;
		rows.forEach((r, i) => {
			const d = Number(r.day.slice(8));
			if (n > 16 && d % 7 !== 1 && i !== 0) return;
			const label = d === 1 || i === 0 ? `${d} ${MONTHS[Number(r.day.slice(5, 7)) - 1]}` : String(d);
			const w = label.length * 5.4;
			const left = i === 0 ? PADL : xAt(i) - w / 2;
			if (left < right + 4) return;
			out.push({ i, label });
			right = left + w;
		});
		return out;
	});

	const evX = (day: string) => xAt(daysBetween(range.from, day));
	const evSpan = (e: ExplorerEvent) => {
		const a = Math.max(0, daysBetween(range.from, e.from));
		const b = Math.min(n - 1, daysBetween(range.from, e.to));
		return { x: PADL + a * step, w: Math.max(2, (b - a + 1) * step) };
	};

	let hover = $state<number | null>(null);
	/** Day pinned by a tap on a touch screen (its tooltip stays). */
	let pinned = $state<string | null>(null);
	/** Event marker under the pointer on the rail (a hairline crosses every panel). */
	let marker = $state<ExplorerEvent | null>(null);
	let drag = $state<{ a: number; b: number } | null>(null);
	let chartEl = $state<SVGSVGElement | null>(null);
	/** A touch in progress: where it started and the long-press timer (null once fired or moved). */
	let press: { x: number; i: number; timer: ReturnType<typeof setTimeout> | null; moved: boolean } | null = null;
	const indexAt = (e: PointerEvent) => {
		if (!chartEl) return null;
		const x = toCss(e.clientX - chartEl.getBoundingClientRect().left) - PADL;
		return x < 0 || x > plotW ? null : Math.max(0, Math.min(n - 1, Math.floor(x / step)));
	};
	/** The shown event whose marker is under (x, y) on the rail. */
	function markerAt(e: PointerEvent): ExplorerEvent | null {
		if (!chartEl) return null;
		const box = chartEl.getBoundingClientRect();
		const x = toCss(e.clientX - box.left);
		if (toCss(e.clientY - box.top) > RAIL) return null;
		let best: ExplorerEvent | null = null;
		let gap = 7;
		for (const ev of shownEvents) {
			const s = evSpan(ev);
			const d = ev.kind === 'holiday' ? (x >= s.x && x <= s.x + s.w ? 0 : Infinity) : Math.abs(evX(ev.from) - x);
			if (d < gap) {
				gap = d;
				best = ev;
			}
		}
		return best;
	}
	function chartDown(e: PointerEvent) {
		const i = indexAt(e);
		if (i === null) return;
		(e.currentTarget as Element).setPointerCapture(e.pointerId);
		if (e.pointerType === 'touch') {
			const timer = setTimeout(() => {
				if (!press) return;
				press.timer = null;
				pinned = null;
				drag = { a: press.i, b: press.i };
			}, LONG_PRESS);
			press = { x: e.clientX, i, timer, moved: false };
			return;
		}
		if (e.button !== 0) return;
		drag = { a: i, b: i };
	}
	function chartMove(e: PointerEvent) {
		const i = indexAt(e);
		if (press) {
			if (drag) {
				if (i !== null) drag = { ...drag, b: i };
				return;
			}
			if (Math.abs(e.clientX - press.x) > 8 && press.timer) {
				clearTimeout(press.timer);
				press.timer = null;
				press.moved = true;
			}
			if (press.moved && i !== null) pinned = rows[i]!.day;
			return;
		}
		hover = i;
		marker = drag ? null : markerAt(e);
		if (drag && i !== null) drag = { ...drag, b: i };
	}
	function chartUp() {
		const p = press;
		press = null;
		if (p?.timer) {
			clearTimeout(p.timer);
			if (!p.moved) pinned = pinned === rows[p.i]?.day ? null : (rows[p.i]?.day ?? null);
		}
		if (!drag) return;
		const a = Math.min(drag.a, drag.b);
		const b = Math.max(drag.a, drag.b);
		drag = null;
		if (b - a < 2) return;
		zoomBack = [...zoomBack.slice(-19), { ...range }];
		range = { from: rows[a]!.day, to: rows[b]!.day };
	}
	function back() {
		const last = zoomBack.at(-1);
		if (!last) return;
		zoomBack = zoomBack.slice(0, -1);
		range = inside(last, bounds);
	}
	const pinIndex = $derived(pinned ? rows.findIndex((r) => r.day === pinned) : -1);
	const focus = $derived(pinIndex >= 0 ? pinIndex : hover);
	const hovered = $derived(focus !== null && !drag ? rows[focus] : undefined);
	const hoverEvents = $derived(hovered ? shownEvents.filter((e) => e.from <= hovered.day && e.to >= hovered.day) : []);
	let tipEl = $state<HTMLDivElement | null>(null);
	const tipLeft = $derived.by(() => {
		if (focus === null) return 0;
		const w = tipEl?.offsetWidth ?? 200;
		const x = xAt(focus);
		return x + 14 + w > chartW ? Math.max(0, x - 14 - w) : x + 14;
	});

	let overW = $state(0);
	const OVER_H = 40;
	/** Half the hit zone of a brush handle (px). */
	const HIT = 7;
	const total = $derived(Math.max(1, all.length));
	const ox = (i: number) => (i / total) * overW;
	const overMaxE = $derived(Math.max(0.1, ...all.map((r) => r.elec ?? 0)));
	const overMaxG = $derived(Math.max(0.1, ...all.map((r) => r.gas ?? 0)));
	/** Overview path at one point per week (max of the week), so years stay light. */
	function overPath(key: 'elec' | 'gas', max: number, up: boolean): string {
		const mid = OVER_H / 2;
		let d = `M0,${mid}`;
		for (let i = 0; i < all.length; i += 7) {
			let v = 0;
			for (let k = i; k < Math.min(all.length, i + 7); k++) v = Math.max(v, all[k]![key] ?? 0);
			const h = (v / max) * (mid - 2);
			d += `L${ox(i + 3.5).toFixed(1)},${(up ? mid - h : mid + h).toFixed(1)}`;
		}
		return `${d}L${overW},${mid}Z`;
	}
	const brush = $derived({ x: ox(startIndex), w: Math.max(3, ox(startIndex + rows.length) - ox(startIndex)) });
	const overYears = $derived(all.map((r, i) => ({ r, i })).filter(({ r }) => r.day.endsWith('-01-01')));
	let overEl = $state<SVGSVGElement | null>(null);
	let overDrag = $state<{ mode: 'move' | 'from' | 'to' | 'new'; x0: number; r0: DayRange; i0: number } | null>(null);
	const dayFromX = (x: number) => Math.max(0, Math.min(total - 1, Math.floor((x / overW) * total)));
	function overDown(e: PointerEvent) {
		if (!overEl || e.button !== 0) return;
		const x = toCss(e.clientX - overEl.getBoundingClientRect().left);
		const mode = Math.abs(x - brush.x) <= HIT ? 'from' : Math.abs(x - (brush.x + brush.w)) <= HIT ? 'to' : x > brush.x && x < brush.x + brush.w ? 'move' : 'new';
		(e.currentTarget as Element).setPointerCapture(e.pointerId);
		const i0 = dayFromX(x);
		overDrag = { mode, x0: x, r0: { ...range }, i0 };
		if (mode === 'new') range = { from: all[i0]!.day, to: all[i0]!.day };
	}
	function overMove(e: PointerEvent) {
		if (!overDrag || !overEl) return;
		const x = toCss(e.clientX - overEl.getBoundingClientRect().left);
		const i = dayFromX(x);
		const d = overDrag;
		if (d.mode === 'move') range = moveRange(d.r0, Math.round(((x - d.x0) / overW) * total), bounds);
		else if (d.mode === 'from') range = { from: all[Math.min(i, daysBetween(bounds.from, d.r0.to))]!.day, to: d.r0.to };
		else if (d.mode === 'to') range = { from: d.r0.from, to: all[Math.max(i, daysBetween(bounds.from, d.r0.from))]!.day };
		else range = { from: all[Math.min(i, d.i0)]!.day, to: all[Math.max(i, d.i0)]!.day };
	}
	function overUp() {
		if (overDrag?.mode === 'new' && range.from === range.to) range = zoomRange(range, 30, bounds);
		overDrag = null;
	}

	function onKey(e: KeyboardEvent) {
		if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
		const t = e.target as HTMLElement | null;
		if (t?.closest('input, select, textarea, [role="application"], [role="grid"], [role="slider"]')) return;
		const len = daysBetween(range.from, range.to) + 1;
		if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
			e.preventDefault();
			const by = e.shiftKey ? 1 : Math.max(1, Math.round(len / 10));
			range = moveRange(range, e.key === 'ArrowLeft' ? -by : by, bounds);
		} else if (e.key === '+' || e.key === '=') {
			e.preventDefault();
			range = zoomRange(range, 2 / 3, bounds);
		} else if (e.key === '-' || e.key === '_') {
			e.preventDefault();
			range = zoomRange(range, 1.5, bounds);
		}
	}

	function exportCsv() {
		const blob = new Blob([`﻿${rangeCsv(rows)}`], { type: 'text/csv;charset=utf-8' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `energie-${range.from}-${range.to}.csv`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 1000);
	}

	const calReadings = $derived(calendarEnergy === 'gas' && hasGas ? gas : elec);
	const calKind = $derived<'elec' | 'gas'>(calendarEnergy === 'gas' && hasGas ? 'gas' : hasElec ? 'elec' : 'gas');
	const calBands = $derived(view === 'days' ? calendarBands(calReadings, bounds.from, bounds.to, 3) : []);
	const calTop = $derived(view === 'days' ? scaleTop(calReadings.map(([, wh]) => wh / 1000)) : 1);
	const calBottom = $derived(view === 'days' ? scaleBottom(calReadings.map(([, wh]) => wh / 1000), calTop) : 0);
	const calHistory = $derived(view === 'days' ? new Map(calReadings) : undefined);
	/** The days of [from, to] inside the readings (the range kept when they miss them). */
	function within(from: string, to: string) {
		range = inside({ from, to }, bounds);
	}
	function pickMonths(a: number, b: number) {
		within(`${months[a]!.month}-01`, endOfMonth(months[b]!.month));
	}
	const endOfMonth = (m: string) => {
		const [y, mo] = m.split('-').map(Number) as [number, number];
		return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
	};
	function pickDay(day: string) {
		within(`${day.slice(0, 7)}-01`, endOfMonth(day.slice(0, 7)));
		view = 'curves';
	}

	const num = (v: number, digits = 0) => v.toLocaleString('fr-FR', { maximumFractionDigits: digits });
	const kwh = (v: number) => `${num(v, v < 100 ? 1 : 0)} kWh`;
	const pctSigned = (v: number) => {
		const p = Math.round(Math.abs(v) * 100);
		return p === 0 ? '0 %' : `${v > 0 ? '+' : '−'}${p} %`;
	};
	const dayName = (d: string) => `${DAYS[(new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7]} ${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
	const dayShort = (d: string) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(2, 4)}`;
	const hourCells = $derived(grid ? grid.cells.map(hourly) : []);
	const hourMax = $derived(Math.max(1, ...hourCells.flat().filter((w): w is number => w !== null)));
	const heatLow = $derived(grid ? (grid.standby ?? Math.min(...grid.profile)) : 0);
	const heat = (w: number | null) => (w === null ? 'transparent' : stepColor('elec', heatStep(w, heatLow, hourMax)));
	const slotText = (i: number) => `${Math.floor(i / 2)} h ${i % 2 ? '30' : '00'}`;
	const watts = (w: number) => (w >= 1000 ? `${num(w / 1000, 1)} kW` : `${Math.round(w)} W`);
	const dayEnd = (d: string) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
	const signedEUR = (v: number) => (Math.round(v) === 0 ? formatEURCompact(0) : `${v < 0 ? '−' : '+'}${formatEURCompact(Math.abs(v))}`);
	const signedKwh = (v: number) => `${v < 0 ? '−' : '+'}${kwh(Math.abs(v))}`;
	const STEP_LABEL: Record<BridgeStep['id'] | 'rest', string> = { weather: 'météo', standby: 'veille', plugs: 'prises', absences: 'absences', rest: 'reste' };
	/** Tooltip of a step of the bridge. */
	function stepTitle(s: BridgeStep): string {
		const head = `${STEP_LABEL[s.id][0]!.toUpperCase()}${STEP_LABEL[s.id].slice(1)} : ${signedKwh(s.kwh)}`;
		if (s.id === 'weather') return `${head} — Ce que la signature attend des températures des deux années, sur ${s.days} jours`;
		if (s.id === 'standby') return `${head} — Plus basse demi-heure des nuits (0 h–6 h), ${s.days} nuits lues les deux années`;
		if (s.id === 'plugs') return `${head} — Par prise : ${s.by!.slice(0, 3).map((p) => `${p.name} ${signedKwh(p.kwh)}`).join(', ')}${s.by!.length > 3 ? ', …' : ''}`;
		return `${head} — ${s.days} jours absents une seule des deux années (Vacances)`;
	}
	/** Columns of the bridge: the year before, each measured step, the rest, this year (kWh levels). */
	const bridgeBars = $derived.by(() => {
		if (!bridge || bridge.steps.length < 2) return null;
		const cols: { id: string; label: string; from: number; to: number; kind: 'total' | 'up' | 'down' | 'rest'; title: string }[] = [];
		cols.push({ id: 'before', label: 'an −1', from: 0, to: bridge.before, kind: 'total', title: `Un an avant : ${kwh(bridge.before)} sur les ${bridge.days} mêmes jours` });
		let level = bridge.before;
		for (const s of bridge.steps) {
			cols.push({ id: s.id, label: STEP_LABEL[s.id], from: level, to: level + s.kwh, kind: s.kwh >= 0 ? 'up' : 'down', title: stepTitle(s) });
			level += s.kwh;
		}
		cols.push({ id: 'rest', label: 'reste', from: level, to: level + bridge.rest, kind: 'rest', title: `Reste : ${signedKwh(bridge.rest)} — ce que les mesures n’expliquent pas` });
		cols.push({ id: 'now', label: 'période', from: 0, to: bridge.now, kind: 'total', title: `Cette période : ${kwh(bridge.now)} sur les mêmes ${bridge.days} jours` });
		const levels = cols.flatMap((c) => (c.kind === 'total' ? [c.to] : [c.from, c.to]));
		const hi = Math.max(...levels);
		const lo = Math.min(...levels);
		const floor = Math.max(0, lo - Math.max(hi - lo, hi * 0.02) * 0.6);
		const y = (v: number) => 25 - ((v - floor) / Math.max(1e-9, hi - floor)) * 23;
		return cols.map((c) => ({ ...c, y0: y(c.kind === 'total' ? floor : Math.max(c.from, c.to)), y1: y(c.kind === 'total' ? c.to : Math.min(c.from, c.to)), level: y(c.to) }));
	});
	const PART_COLORS = ['var(--text-2)', 'var(--use-plugs)', 'color-mix(in oklab, var(--use-plugs) 65%, var(--surface))', 'color-mix(in oklab, var(--use-plugs) 40%, var(--surface))', 'color-mix(in oklab, var(--use-plugs) 22%, var(--surface))'];
	/** Colour of a part of the range's energy. */
	function partColor(id: string, i: number): string {
		if (id === 'miele') return 'var(--use-washing)';
		if (id === 'heating') return 'var(--use-heating)';
		if (id === 'water') return 'var(--use-water)';
		if (id === 'standby') return PART_COLORS[0]!;
		return PART_COLORS[Math.min(PART_COLORS.length - 1, i)]!;
	}
	/** Parts with their share, colour and tooltip, the rest last. */
	const partRows = $derived.by(() => {
		if (!parts || !(parts.total > 0)) return [];
		const p: UseParts = parts;
		let plug = 0;
		const rows = p.parts.map((x) => ({ id: x.id, label: x.label, kwh: x.kwh, estimate: !!x.estimate, color: partColor(x.id, x.id.startsWith('plug') ? ++plug : 0), count: x.count }));
		if (p.rest > 0) rows.push({ id: 'rest', label: 'reste', kwh: p.rest, estimate: false, color: 'color-mix(in oklab, var(--text) 10%, var(--surface))', count: undefined });
		return rows.map((r) => ({ ...r, share: r.kwh / p.total }));
	});
	/** Tooltip of a part: kWh, euros at the range's price, how it was measured. */
	function partTitle(r: (typeof partRows)[number]): string {
		const how =
			r.id === 'standby'
				? `plus basse demi-heure de ${r.count} nuits, sans les prises listées`
				: r.id === 'miele'
					? `${r.count} cycle${r.count! > 1 ? 's' : ''} mesuré${r.count! > 1 ? 's' : ''} exactement`
					: r.id === 'plugs-other'
						? `${r.count} autres prises mesurées`
						: r.id === 'heating' || r.id === 'water'
							? `estimé par la signature du gaz sur ${r.count} jours`
							: r.id === 'rest'
								? 'ce que les mesures n’expliquent pas'
								: `comptage de la prise sur ${r.count} jours`;
		return `${r.label} : ${r.estimate ? '≈ ' : ''}${kwh(r.kwh)}${partPrice !== null ? ` · ${r.estimate ? '≈ ' : ''}${formatEUR(r.kwh * partPrice)}` : ''} — ${how}`;
	}
	/** Where the euros of a range come from. */
	function costTitle(f: EnergyFigures): string {
		const c = f.cost!;
		const parts = [c.billedDays ? `${c.billedDays} j au prix des factures` : '', c.currentDays ? `${c.currentDays} j au prix actuel, sans facture` : ''].filter(Boolean);
		return `kWh relevés × prix — ${parts.join(', ')} ; ${c.subscription ? `abonnement sur ${c.subscriptionDays} jours` : 'hors abonnement (inconnu)'}`;
	}
</script>

<svelte:window
	onpointerdown={(e) => {
		if (markersOpen && !(e.target as Element | null)?.closest?.('.ev-wrap')) markersOpen = false;
	}}
/>

<div
	class="dialog-backdrop fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
	role="presentation"
	onclick={(e) => {
		if (e.target === e.currentTarget) onClose();
	}}
>
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div class="explorer dialog-panel dialog-grow card" role="dialog" aria-modal="true" aria-label="Explorer l’énergie" tabindex="-1" use:modal={{ onEscape: onClose }} onkeydown={onKey}>
		<header class="ex-head">
			<div class="ex-title">
				<h2 class="tabular" aria-live="polite">{titleParts[0]}{#if titleParts[1]}<span class="ex-arrow">→</span>{titleParts[1]}{/if}</h2>
				<span class="meta-xs tabular">{rows.length} j</span>
			</div>
			<div class="seg seg-sm" role="group" aria-label="Vue">
				<button type="button" aria-pressed={view === 'curves'} onclick={() => (view = 'curves')}>Courbes</button>
				<button type="button" aria-pressed={view === 'months'} onclick={() => (view = 'months')}>Mois</button>
				<button type="button" aria-pressed={view === 'days'} onclick={() => (view = 'days')}>Jours</button>
			</div>
			<div class="seg seg-sm" role="group" aria-label="Période">
				{#each presets as p (p.id)}
					<button type="button" aria-pressed={activePreset === p.id} title="{dayShort(p.range.from)} → {dayShort(p.range.to)}" onclick={() => (range = { ...p.range })}>{p.label}</button>
				{/each}
			</div>
			<span class="ex-spacer"></span>
			<span class="meta-xs ex-keys" title="Raccourcis — ← → : déplacer (Maj : un jour) · + − : zoom · glisser : zoomer · Échap : fermer">← → · + −</span>
			<button type="button" class="btn btn-secondary btn-sm ex-csv" onclick={exportCsv} title="Jours de la période : date, électricité, gaz, température">CSV</button>
			<button type="button" class="ex-close" aria-label="Fermer" title="Fermer (Échap)" onclick={onClose}>×</button>
		</header>

		<div class="ex-body">
			<div class="ex-main">
				<div class="ex-strip tabular" aria-label="Chiffres de la période">
					{#each [{ key: 'elec', name: 'Élec.', has: hasElec, f: elecFig }, { key: 'gas', name: 'Gaz', has: hasGas, f: gasFig }] as row (row.key)}
						{#if row.has}
							{@const f = row.f}
							<span class="strip-item" title={f?.cost ? costTitle(f) : undefined}>
								<span class="key key-{row.key}"></span>{row.name}
								<b>{f ? kwh(f.kwh) : '—'}</b>
								{#if f?.cost}<span>{formatEUR(f.cost.euros)}</span>{/if}
								{#if f && f.change !== null}<span class:up={f.change > 0.03} class:down={f.change < -0.03} title="Un an avant, mêmes jours">{pctSigned(f.change)}</span>{/if}
								{#if !f || f.days < rangeDays}<span class="short">{f?.days ?? 0}/{rangeDays} j</span>{/if}
							</span>
						{/if}
					{/each}
					{#if weather}<span class="strip-item"><span class="key key-heat"></span>Dehors <b>{num(weather.mean, 1)} °C</b><span>{num(weather.dju)} DJU</span></span>{/if}
				</div>
				{#if view === 'curves'}
					<div class="ex-legend meta-xs">
						{#if hasElec}<span class="legend-energy"><span class="key key-elec"></span>Électricité</span>{/if}
						{#if hasGas}<span class="legend-energy"><span class="key key-gas"></span>Gaz</span>{/if}
						<span title="Mêmes jours un an avant, en forme pâle derrière"><span class="key key-ghost"></span>un an avant</span>
						{#if gasBandOn}<span title="Gaz attendu selon la température, ± {Math.round(gasTolerance * 100)} % — En ambre, les jours au-dessus"><span class="key key-band"></span>attendu (météo)</span>{/if}
						{#if tDomain}<span><span class="key key-heat"></span>sous {DJU_BASE} °C</span>{/if}
						{#if presentKinds.length}
							<span class="ev-wrap">
								<button type="button" class="chip-btn" aria-expanded={markersOpen} onclick={() => (markersOpen = !markersOpen)} title="Événements de la période sur le rail du haut">Repères · {shownEvents.length}</button>
								{#if markersOpen}
									<div class="ev-pop" role="group" aria-label="Repères affichés">
										{#each presentKinds as k (k.kind)}
											<button type="button" class="ev-toggle" aria-pressed={!hidden.includes(k.kind)} onclick={() => (hidden = hidden.includes(k.kind) ? hidden.filter((x) => x !== k.kind) : [...hidden, k.kind])}>
												<svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true">{@render glyph(k.kind, 5.5, 5.5)}</svg>{k.label}<span class="ev-count tabular">{rangeEvents.filter((e) => e.kind === k.kind).length}</span>
											</button>
										{/each}
									</div>
								{/if}
							</span>
						{/if}
						{#if zoomBack.length}<button type="button" class="chip-btn" onclick={back} title="Revenir à la période d’avant le zoom ({rangeLabel(zoomBack.at(-1)!.from, zoomBack.at(-1)!.to)})" aria-label="Revenir à la période d’avant le zoom">⟲</button>{/if}
					</div>
					<div class="ex-chart" bind:clientWidth={chartW} bind:clientHeight={chartH}>
						{#if chartW > 0 && chartH > 0}
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<svg bind:this={chartEl} width={chartW} height={chartH} class="ex-svg" onpointerdown={chartDown} onpointermove={chartMove} onpointerup={chartUp} onpointercancel={chartUp} onpointerleave={() => { if (!drag) hover = null; marker = null; }} aria-hidden="true">
								{#each shownEvents as e, k (k)}
									{#if e.kind === 'holiday'}
										{@const s = evSpan(e)}
										<rect x={s.x} y="10.5" width={s.w} height="7" rx="3.5" class="g-holiday" />
										<rect x={s.x} y={RAIL} width={s.w} height={axisTop - RAIL - GAP / 2} class="holiday-wash" />
									{:else}
										{@render glyph(e.kind, evX(e.from), 14, e.energy)}
									{/if}
								{/each}
								{#if marker}
									{#if marker.kind === 'holiday'}
										{@const s = evSpan(marker)}
										<line x1={s.x} x2={s.x} y1="4" y2={axisTop} class="ev-hair" />
										<line x1={s.x + s.w} x2={s.x + s.w} y1="4" y2={axisTop} class="ev-hair" />
									{:else}
										<line x1={evX(marker.from)} x2={evX(marker.from)} y1="20" y2={axisTop} class="ev-hair" />
									{/if}
								{/if}

								{#if hasElec}
									{#if elecRead}
										<line x1={PADL} x2={chartW - PADR} y1={yElec(elecMax)} y2={yElec(elecMax)} class="grid" />
										<line x1={PADL} x2={chartW - PADR} y1={yElec(elecMax / 2)} y2={yElec(elecMax / 2)} class="grid" />
										<text x={PADL - 6} y={yElec(elecMax)} class="tick" text-anchor="end" dominant-baseline="central">{num(elecMax, 1)}</text>
										<text x={PADL - 6} y={yElec(elecMax / 2)} class="tick" text-anchor="end" dominant-baseline="central">{num(elecMax / 2, 1)}</text>
									{/if}
									<line x1={PADL} x2={chartW - PADR} y1={elecBase} y2={elecBase} class="zero" />
									<text x={PADL - 6} y={elecBase} class="tick" text-anchor="end" dominant-baseline="central">0</text>
									<path d={area(rows.map((r) => r.elecBefore), yElec, elecBase)} class="ghost ghost-elec" />
									<path d={area(rows.map((r) => r.elec), yElec, elecBase)} class="fill-elec" />
									<path d={line(rows.map((r) => r.elec), yElec)} class="line-elec" />
									<text x={PADL + 6} y={RAIL + GAP + 9} class="panel-title title-elec">Élec. <tspan class="panel-unit">kWh/j</tspan></text>
								{/if}

								{#if tDomain}
									<rect x={PADL} y={spineTop} width={plotW} height={SPINE} class="spine" />
									<path d={area(rows.map((r) => (r.t === null ? null : Math.min(r.t, DJU_BASE))), yT, yT(DJU_BASE))} class="dju" />
									<line x1={PADL} x2={chartW - PADR} y1={yT(DJU_BASE)} y2={yT(DJU_BASE)} class="base-t" />
									<path d={line(rows.map((r) => r.t), yT)} class="line-t" />
									<text x={PADL - 6} y={yT(DJU_BASE)} class="tick tick-base" text-anchor="end" dominant-baseline="central">{DJU_BASE}°</text>
								{/if}

								{#if hasGas}
									{#if gasRead}
										<line x1={PADL} x2={chartW - PADR} y1={yGas(gasMax)} y2={yGas(gasMax)} class="grid" />
										<line x1={PADL} x2={chartW - PADR} y1={yGas(gasMax / 2)} y2={yGas(gasMax / 2)} class="grid" />
										<text x={PADL - 6} y={yGas(gasMax)} class="tick" text-anchor="end" dominant-baseline="central">{num(gasMax, 1)}</text>
										<text x={PADL - 6} y={yGas(gasMax / 2)} class="tick" text-anchor="end" dominant-baseline="central">{num(gasMax / 2, 1)}</text>
									{/if}
									<line x1={PADL} x2={chartW - PADR} y1={gasTop} y2={gasTop} class="zero" />
									<text x={PADL - 6} y={gasTop} class="tick" text-anchor="end" dominant-baseline="central">0</text>
									{#if gasBandOn}
										<path d={bandArea(gasBand.map((b) => b?.lo ?? null), gasBand.map((b) => b?.hi ?? null), yGas)} class="gas-band" />
									{:else}
										<path d={area(rows.map((r) => r.gasBefore), yGas, gasTop)} class="ghost ghost-gas" />
									{/if}
									<path d={area(rows.map((r) => r.gas), yGas, gasTop)} class="fill-gas" />
									<path d={line(rows.map((r) => r.gas), yGas)} class="line-gas" />
									{#each gasBand as b, i (i)}
										{#if b?.above && rows[i]!.gas !== null}<circle cx={xAt(i)} cy={yGas(rows[i]!.gas!)} r={n > 120 ? 1.8 : 2.6} class="gas-above" />{/if}
									{/each}
									<text x={PADL + 6} y={gasTop + 11} class="panel-title title-gas">Gaz <tspan class="panel-unit">kWh/j ↓</tspan></text>
								{/if}

								<line x1={PADL} x2={chartW - PADR} y1={axisTop} y2={axisTop} class="axis" />
								{#each monthTicks as t (t.i)}
									<line x1={PADL + t.i * step} x2={PADL + t.i * step} y1={RAIL} y2={axisTop + 4} class="month-line" class:year-line={t.year} />
									{#if n > 45}<text x={PADL + t.i * step + 3} y={axisTop + 12} class="tick" class:tick-year={t.year}>{t.label}</text>{/if}
								{/each}
								{#each dayTicks as t (t.i)}
									<text x={t.i === 0 ? PADL : xAt(t.i)} y={axisTop + 12} class="tick" text-anchor={t.i === 0 ? 'start' : 'middle'}>{t.label}</text>
								{/each}

								{#if drag}
									{@const a = Math.min(drag.a, drag.b)}
									{@const b = Math.max(drag.a, drag.b)}
									<rect x={PADL + a * step} y={RAIL} width={(b - a + 1) * step} height={axisTop - RAIL} class="zoom-sel" />
								{/if}
								{#if hovered && focus !== null}
									<line x1={xAt(focus)} x2={xAt(focus)} y1={RAIL - 2} y2={axisTop} class="cross" />
									{#if hovered.elec !== null}<circle cx={xAt(focus)} cy={yElec(hovered.elec)} r="3.5" class="dot-elec" />{/if}
									{#if hovered.gas !== null}<circle cx={xAt(focus)} cy={yGas(hovered.gas)} r="3.5" class="dot-gas" />{/if}
									{#if hovered.t !== null && tDomain}<circle cx={xAt(focus)} cy={yT(hovered.t)} r="3" class="dot-t" />{/if}
								{/if}
							</svg>
							{#if hovered}
								<div class="ex-tip" bind:this={tipEl} style="left: {tipLeft}px; top: {RAIL + 4}px;" role="presentation">
									<p class="tip-title">{dayName(hovered.day)}</p>
									{#if hasElec}
										<p class="tip-row"><span class="tip-label"><span class="key key-elec"></span>Électricité</span><b class="tabular">{hovered.elec !== null ? kwh(hovered.elec) : '—'}</b></p>
										{#if hovered.elecBefore !== null}<p class="tip-row tip-sub"><span>un an avant</span><span class="tabular">{kwh(hovered.elecBefore)}</span></p>{/if}
									{/if}
									{#if hasGas}
										<p class="tip-row"><span class="tip-label"><span class="key key-gas"></span>Gaz</span><b class="tabular">{hovered.gas !== null ? kwh(hovered.gas) : '—'}</b></p>
										{@const b = gasBandOn && focus !== null ? gasBand[focus] : null}
										{#if b && hovered.t !== null}
											<p class="tip-row tip-sub" class:tip-above={b.above}><span class="tabular">attendu ≈ {kwh(b.expected)} pour {num(hovered.t, 0)} °C · réel {hovered.gas !== null ? kwh(hovered.gas) : '—'}</span></p>
										{:else if !gasBandOn && hovered.gasBefore !== null}<p class="tip-row tip-sub"><span>un an avant</span><span class="tabular">{kwh(hovered.gasBefore)}</span></p>{/if}
									{/if}
									{#if hovered.t !== null}<p class="tip-row"><span class="tip-label">Dehors</span><span class="tabular">{num(hovered.t, 1)} °C</span></p>{/if}
									{#each hoverEvents as e, k (k)}
										<p class="tip-row tip-event"><span class="tip-label">{e.label}</span><span class="tabular">{e.value}</span></p>
									{/each}
								</div>
							{/if}
						{/if}
					</div>
				{:else if view === 'months'}
					<div class="ex-alt">
						<EnergyTimeline {months} from={range.from.slice(0, 7)} to={range.to.slice(0, 7)} onRange={pickMonths} />
					</div>
				{:else}
					<div class="ex-alt ex-cal">
						<div class="ex-legend meta-xs">
							{#if hasElec && hasGas}
								<div class="seg seg-sm" role="group" aria-label="Énergie du calendrier">
									<button type="button" aria-pressed={calKind === 'elec'} onclick={() => (calendarEnergy = 'elec')}>Élec.</button>
									<button type="button" aria-pressed={calKind === 'gas'} onclick={() => (calendarEnergy = 'gas')}>Gaz</button>
								</div>
							{/if}
							<span class="steps tabular">{num(calBottom, 1)}{#each Array.from({ length: STEPS }, (_, i) => i) as i (i)}<span class="step" style="background-color: {stepColor(calKind, i)};"></span>{/each}{num(calTop, 1)} kWh/j</span>
						</div>
						<EnergyCalendar bands={calBands} energy={calKind} top={calTop} bottom={calBottom} {temps} from={range.from} to={range.to} fit history={calHistory} hasCurve={() => false} onPick={pickDay} />
					</div>
				{/if}

				<div class="ex-over" bind:clientWidth={overW} title="Glisse pour choisir la période · ← → · + −">
					{#if overW > 0}
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<svg bind:this={overEl} width={overW} height={OVER_H} onpointerdown={overDown} onpointermove={overMove} onpointerup={overUp} class="over-svg" aria-hidden="true">
							{#if hasElec}<path d={overPath('elec', overMaxE, true)} class="over-elec" />{/if}
							{#if hasGas}<path d={overPath('gas', overMaxG, false)} class="over-gas" />{/if}
							{#each overYears as y (y.i)}
								<line x1={ox(y.i)} x2={ox(y.i)} y1="0" y2={OVER_H} class="over-year" />
								<text x={ox(y.i) + 3} y="9" class="tick">{y.r.day.slice(0, 4)}</text>
							{/each}
							<rect x="0" y="0" width={brush.x} height={OVER_H} class="over-dim" />
							<rect x={brush.x + brush.w} y="0" width={Math.max(0, overW - brush.x - brush.w)} height={OVER_H} class="over-dim" />
							<rect x={brush.x} y="0.5" width={brush.w} height={OVER_H - 1} rx="3" class="over-brush" />
							<rect x={brush.x - 4} y={OVER_H / 2 - 9} width="8" height="18" rx="3" class="over-handle" />
							<rect x={brush.x + brush.w - 4} y={OVER_H / 2 - 9} width="8" height="18" rx="3" class="over-handle" />
						</svg>
					{/if}
				</div>
			</div>

			<aside class="ex-side" aria-label="Chiffres de la période">
				{@render bilanSection()}
				{#each [{ key: 'elec', name: 'Électricité', has: hasElec, f: elecFig }, { key: 'gas', name: 'Gaz', has: hasGas, f: gasFig }] as row (row.key)}
					{#if row.has}
						<section class="fig">
							{@render figures(row.key, row.name, row.f)}
						</section>
					{/if}
				{/each}
				{#if weather}
					<section class="fig">
						<p class="fig-name"><span class="key key-heat"></span>Dehors{#if weather.days < rangeDays}<span class="meta-xs tabular short" title="Jours avec une température">{weather.days}/{rangeDays} j</span>{/if}</p>
						<dl class="fig-grid tabular">
							<dt>Moyenne</dt><dd>{num(weather.mean, 1)} °C</dd>
							<dt title="Degrés-jours de chauffage, base {DJU_BASE} °C">DJU</dt><dd>{num(weather.dju)}</dd>
							{#if weather.heating}
								{@const h = weather.heating}
								<dt title="Gaz du chauffage seul par degré-jour">Chauffage / DJU</dt>
								<dd title="Gaz sans l’eau chaude ni la cuisson — {kwh(h.kwh)} sur {num(h.dju)} DJU, {h.days} j relevés">{num(h.perDju, 2)} kWh<span class="dd-sub"> · {num(h.dju)} DJU</span></dd>
							{/if}
						</dl>
					</section>
				{/if}
				{#if grid}
					<section class="fig habits">
						<p class="fig-name">Habitudes{#if grid.days < rangeDays}<span class="meta-xs tabular short" title="Jours de courbe à la demi-heure sur les jours de la période">{grid.days}/{rangeDays} j</span>{/if}</p>
						<svg class="heat" viewBox="0 0 252 110" role="img" aria-label="Puissance moyenne par jour de la semaine et par heure">
							{#each hourCells as row, d (d)}
								<text x="0" y={d * 9 + 7} class="tick heat-row">{'LMMJVSD'[d]}</text>
								{#each row as w, h (h)}
									<rect x={12 + h * 10} y={d * 9} width="9.2" height="8.2" rx="1.2" fill={heat(w)}><title>{DAYS[d]} {h} h : {w === null ? '—' : watts(w)}</title></rect>
								{/each}
							{/each}
							{#each [0, 6, 12, 18] as h (h)}<text x={12 + h * 10} y="72" class="tick heat-row">{h} h</text>{/each}
							{#if grid.standby !== null}<line x1="12" x2="252" y1={py(grid.standby)} y2={py(grid.standby)} class="standby" />{/if}
							<path d={grid.profile.map((w, s) => `${s ? 'L' : 'M'}${(12 + s * 5 + 2.5).toFixed(1)},${py(w).toFixed(1)}`).join('')} class="line-elec profile" />
							<circle cx={12 + grid.profileMax.slot * 5 + 2.5} cy={py(grid.profileMax.watts)} r="1.6" class="profile-max" />
							{#if grid.standby !== null}<text x="12" y="108" class="tick heat-row">veille {watts(grid.standby)}</text>{/if}
							<text x="252" y="108" class="tick heat-row" text-anchor="end">max moyen {slotText(grid.profileMax.slot)} · {watts(grid.profileMax.watts)}</text>
						</svg>
						<p class="meta-xs tabular" title="Pic : plus haute demi-heure de la période — Veille : plus basses demi-heures de 0 h à 6 h ; max moyen : de la journée moyenne">pic {watts(grid.peak.watts)} · {dayShort(grid.peak.day)}, {slotText(grid.peak.slot)}</p>
					</section>
				{/if}
			</aside>
		</div>
	</div>
</div>

{#snippet glyph(kind: EventKind, x: number, y: number, energy?: 'elec' | 'gas')}
	{#if kind === 'debit'}<circle cx={x} cy={y} r="3.6" class="g-debit" class:g-gas={energy === 'gas'} />
	{:else if kind === 'settlement'}<path d="M{x} {y - 4.6} {x + 4.6} {y} {x} {y + 4.6} {x - 4.6} {y}Z" class="g-settle" class:g-gas={energy === 'gas'} />
	{:else if kind === 'invoice'}<rect x={x - 3.5} y={y - 4.5} width="7" height="9" rx="1.2" class="g-invoice" class:g-gas={energy === 'gas'} />
	{:else if kind === 'holiday'}<rect x={x - 5} y={y - 3.5} width="10" height="7" rx="3.5" class="g-holiday" />
	{:else if kind === 'cycle'}<rect x={x - 3.5} y={y - 3.5} width="7" height="7" rx="2" class="g-cycle" />
	{:else}<path d="M{x} {y - 4.8} {x + 5} {y + 4} {x - 5} {y + 4}Z" class="g-abnormal" />{/if}
{/snippet}

{#snippet bilanSection()}
	{#if paid || bridge || split || partRows.length || shownSteps.length || instalment}
		<section class="fig bilan" aria-label="Bilan de la période">
			<p class="fig-name">
				Bilan
				{#if hasElec && hasGas}
					<span class="seg seg-sm bilan-seg" role="group" aria-label="Énergie du bilan">
						<button type="button" aria-pressed={bilanKey === 'elec'} onclick={() => (bilanPick = 'elec')}><span class="key key-elec"></span>Élec.</button>
						<button type="button" aria-pressed={bilanKey === 'gas'} onclick={() => (bilanPick = 'gas')}><span class="key key-gas"></span>Gaz</button>
					</span>
				{/if}
			</p>
			{#if paid}
				<p class="b-line tabular" title="Prélèvements de {paid.months.length} mois, du {dayShort(paid.from)} au {dayShort(paid.to)}{paid.prorated || paid.oneOffs || paidUse ? ' — ' : ''}{[paid.prorated ? 'un mois au prorata de ses jours' : '', paid.oneOffs ? `régul. à part : ${formatEUR(paid.oneOffs)}` : '', paidUse ? `consommé au prix de chaque jour, ${paidUse.subscription ? 'abonnement compris' : 'hors abonnement'}` : ''].filter(Boolean).join(' ; ')}">
					Payé <b>{paid.prorated ? '≈ ' : ''}{formatEURCompact(paid.euros)}</b>
					{#if paidUse}· consommé <b>{formatEURCompact(paidUse.euros)}</b>{/if}
					{#if paid.from !== range.from || paid.to !== range.to}<span class="short">· {dayEnd(paid.from)} → {dayEnd(paid.to)}</span>{/if}
					{#if settleShown}· <span class="nowrap" title="Prochaine régul. du gaz du {dayShort(settleShown.from)} au {dayShort(settleShown.to)}, comme sur la carte Gaz">régul. <b class:up={settleShown.balance > 0} class:down={settleShown.balance < 0}>≈ {signedEUR(settleShown.balance)}</b> au {dayEnd(settleShown.due)}</span>{/if}
				</p>
			{/if}
			{#if bridge && bridge.before > 0}
				{@const change = bridge.now / bridge.before - 1}
				{#if bridgeBars}
					<div class="b-bridge">
						<svg viewBox="0 0 200 36" class="bridge-svg" role="img" aria-label="Écart avec un an avant, pas à pas">
							{#each bridgeBars as c, i (c.id)}
								{@const x = 16 + (i * 166) / (bridgeBars.length - 1)}
								{#if i < bridgeBars.length - 1}<line x1={x + 4} x2={16 + ((i + 1) * 166) / (bridgeBars.length - 1) - 4} y1={c.level} y2={c.level} class="br-link" />{/if}
								<rect x={x - 4} y={Math.min(c.y0, c.y1)} width="8" height={Math.max(1, Math.abs(c.y1 - c.y0))} rx="1" class="br br-{c.kind}" class:br-gas={c.kind === 'total' && bilanKey === 'gas'}><title>{c.title}</title></rect>
								<text x={x} y="34" text-anchor="middle" class="tick br-label">{c.label}</text>
							{/each}
						</svg>
						<span class="b-change tabular" class:up={change > 0.03} class:down={change < -0.03} title="{kwh(bridge.before)} → {kwh(bridge.now)} sur les {bridge.days} mêmes jours">{pctSigned(change)}</span>
					</div>
				{:else}
					<p class="b-line tabular" title="Les {bridge.days} mêmes jours un an avant, relevés des deux côtés">Un an avant <b>{kwh(bridge.before)} → {kwh(bridge.now)}</b> <span class:up={change > 0.03} class:down={change < -0.03}>{pctSigned(change)}</span></p>
				{/if}
			{/if}
			{#if split}
				<p class="b-line tabular" title="Mêmes jours un an avant, au prix du jour — {num(split.priceBefore, 4)} → {num(split.priceNow, 4)} €/kWh, abonnement à part">
					<b class:up={split.delta > 0} class:down={split.delta < 0}>{signedEUR(split.delta)}</b> : conso {signedEUR(split.volume)}, prix {signedEUR(split.price)}
				</p>
			{/if}
			{#if partRows.length}
				<div class="b-parts" role="img" aria-label="Où est allée l’énergie de la période">
					{#each partRows as r (r.id)}<span style="width: {r.share * 100}%; background-color: {r.color};" title={partTitle(r)}></span>{/each}
				</div>
				<p class="b-legend tabular">
					{#each partRows as r (r.id)}<span title={partTitle(r)}><i style="background-color: {r.color};"></i>{r.label} {r.estimate ? '≈ ' : ''}{Math.round(r.share * 100)} %</span>{/each}
				</p>
			{/if}
			{#if shownSteps.length || instalment}
				<ul class="b-steps">
					{#each shownSteps as st (st.id)}
						<li title={st.title}><span class="b-step-text">{st.text}</span><b class="tabular">≈ {formatEURCompact(st.euros)}/an</b></li>
					{/each}
					{#if instalment}
						<li class="b-instalment tabular" title={instalment.title}><span>Mensualité juste : <b>{formatEURCompact(instalment.fair)}/mois</b> <span class="b-was">(au lieu de {formatEURCompact(instalment.current)})</span></span></li>
					{/if}
				</ul>
			{/if}
		</section>
	{/if}
{/snippet}

{#snippet figures(key: string, name: string, f: EnergyFigures | null)}
	<p class="fig-name">
		<span class="key key-{key}"></span>{name}
		{#if f && f.days < rangeDays}<span class="fig-end tabular" title="Dernier jour relevé">→ {dayEnd(f.last)}</span>{/if}
		{#if !f}<span class="meta-xs tabular short">0 j lus</span>
		{:else if f.days < rangeDays}<span class="meta-xs tabular short" title="Jours relevés sur les jours de la période">{f.days}/{rangeDays} j</span>{/if}
	</p>
	{#if f}
		<p class="fig-big tabular">{num(f.kwh, f.kwh < 100 ? 1 : 0)}<span class="fig-unit">kWh</span></p>
		<dl class="fig-grid tabular">
			{#if f.cost}<dt>Consommé</dt><dd title={costTitle(f)}>{formatEUR(f.cost.euros)}</dd>{/if}
			<dt>Par jour</dt><dd>{num(f.perDay, 1)} kWh</dd>
			{#if f.change !== null}<dt>Un an avant</dt><dd class:up={f.change > 0.03} class:down={f.change < -0.03} title="{f.paired} mêmes jours, relevés des deux côtés{f.normal !== null ? ', les mêmes que « À météo égale »' : ''}">{pctSigned(f.change)}</dd>{/if}
			{#if f.normal !== null}<dt>À météo égale</dt><dd class:up={f.normal > 0.03} class:down={f.normal < -0.03} title="{f.paired} mêmes jours un an avant — Ramenés aux températures de cette année">{pctSigned(f.normal)}</dd>{/if}
			{#if f.peak}<dt>Pic</dt><dd title={dayName(f.peak.day)}>{kwh(f.peak.kwh)} · {dayShort(f.peak.day)}</dd>{/if}
		</dl>
	{:else}
		<p class="fig-big tabular fig-none">—</p>
	{/if}
{/snippet}

<style>
	.explorer {
		display: flex;
		flex-direction: column;
		width: min(1480px, 100%);
		height: min(940px, 100%);
		padding: 14px 18px 14px;
		outline: none;
		font-size: 12px;
	}

	.ex-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		padding-bottom: 10px;
		border-bottom: 1px solid var(--hairline);
	}

	.ex-title {
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-width: 15.5rem;
	}

	.ex-title h2 {
		font-family: 'DM Serif Display', Georgia, serif;
		font-size: 22px;
		font-weight: 400;
		line-height: 1.1;
		color: var(--text);
	}

	.ex-arrow {
		margin: 0 0.35em;
		color: var(--text-3);
	}

	.ex-spacer {
		flex: 1;
	}

	.ex-keys {
		cursor: help;
	}

	.ex-close {
		width: 28px;
		height: 28px;
		border-radius: 6px;
		font-size: 18px;
		line-height: 1;
		color: var(--text-2);
	}

	.ex-close:hover {
		color: var(--text);
		background-color: var(--surface-2);
	}

	.ex-body {
		display: grid;
		flex: 1;
		grid-template-columns: minmax(0, 1fr) 268px;
		gap: 18px;
		min-height: 0;
		padding-top: 10px;
	}

	.ex-main {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
		min-height: 0;
	}

	.ex-legend {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
	}

	.ex-legend > span {
		display: inline-flex;
		align-items: center;
	}

	.chip-btn {
		padding: 0 8px;
		border: 1px solid var(--border);
		border-radius: 999px;
		line-height: 18px;
		color: var(--text-2);
	}

	.chip-btn:hover,
	.chip-btn[aria-expanded='true'] {
		color: var(--text);
		background-color: var(--surface-2);
	}

	.ev-wrap {
		position: relative;
	}

	.ev-pop {
		position: absolute;
		top: calc(100% + 4px);
		left: 0;
		z-index: 3;
		display: flex;
		flex-direction: column;
		min-width: 150px;
		padding: 4px;
		border: 1px solid var(--hairline);
		border-radius: 8px;
		background-color: var(--surface);
		box-shadow: 0 6px 20px color-mix(in srgb, var(--text) 12%, transparent);
	}

	.ev-count {
		margin-left: auto;
		padding-left: 10px;
		color: var(--text-3);
	}

	.ev-toggle {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 3px 6px;
		border-radius: 4px;
		color: var(--text-2);
	}

	.ev-toggle[aria-pressed='false'] {
		opacity: 0.4;
		text-decoration: line-through;
	}

	.ev-toggle:hover {
		background-color: var(--surface-2);
	}

	.ex-chart {
		position: relative;
		flex: 1;
		min-height: 0;
	}

	.ex-alt {
		display: flex;
		flex: 1;
		flex-direction: column;
		justify-content: center;
		min-height: 0;
	}

	.ex-cal {
		justify-content: flex-start;
		gap: 8px;
	}

	.ex-svg {
		display: block;
		cursor: crosshair;
		touch-action: none;
		user-select: none;
	}

	.ex-over {
		flex: none;
		padding-top: 4px;
		border-top: 1px solid var(--hairline);
	}

	.over-svg {
		display: block;
		cursor: ew-resize;
		touch-action: none;
	}

	.key {
		display: inline-block;
		flex-shrink: 0;
		width: 8px;
		height: 8px;
		margin-right: 5px;
		border-radius: 2px;
	}

	.key-elec {
		background-color: var(--accent);
	}

	.key-gas {
		background-color: var(--gas);
	}

	.key-heat {
		background-color: color-mix(in oklab, var(--use-heating) 45%, var(--surface));
	}

	.key-ghost {
		width: 12px;
		background-color: color-mix(in oklab, var(--text) 14%, var(--surface));
	}

	.explorer {
		--better: color-mix(in oklab, var(--use-plugs) 80%, var(--text));
	}

	.grid {
		stroke: var(--hairline);
		stroke-width: 1;
	}

	.axis {
		stroke: var(--border);
	}

	.month-line {
		stroke: var(--hairline);
		stroke-dasharray: 2 3;
	}

	.year-line {
		stroke: var(--border);
		stroke-dasharray: none;
	}

	.tick {
		font-size: 9.5px;
		fill: var(--text-3);
		font-variant-numeric: tabular-nums;
	}

	.tick-year {
		fill: var(--text-2);
		font-weight: 600;
	}

	.tick-base {
		fill: var(--use-heating);
	}

	.zero {
		stroke: color-mix(in oklab, var(--text) 22%, transparent);
		stroke-width: 1;
	}

	.panel-title {
		font-size: 10px;
		font-weight: 600;
		paint-order: stroke;
		stroke: var(--surface);
		stroke-width: 3px;
		stroke-linejoin: round;
		pointer-events: none;
	}

	.panel-unit {
		font-weight: 400;
	}

	.title-elec {
		fill: var(--accent);
	}

	.title-gas {
		fill: var(--gas);
	}

	.fill-elec {
		fill: color-mix(in oklab, var(--accent) 6%, transparent);
	}

	.line-elec {
		fill: none;
		stroke: var(--accent);
		stroke-width: 1.5;
		stroke-linejoin: round;
	}

	.fill-gas {
		fill: color-mix(in oklab, var(--gas) 7%, transparent);
	}

	.line-gas {
		fill: none;
		stroke: var(--gas);
		stroke-width: 1.5;
		stroke-linejoin: round;
	}

	.ghost {
		stroke: none;
		fill: color-mix(in oklab, var(--text) 6%, transparent);
	}

	.gas-band {
		fill: color-mix(in oklab, var(--gas) 13%, transparent);
		stroke: color-mix(in oklab, var(--gas) 28%, transparent);
		stroke-width: 0.75;
	}

	.gas-above {
		fill: var(--amber);
		stroke: var(--surface);
		stroke-width: 1;
	}

	.key-band {
		width: 12px;
		background-color: color-mix(in oklab, var(--gas) 22%, var(--surface));
	}

	.tip-above {
		color: var(--amber);
	}

	.spine {
		fill: color-mix(in oklab, var(--text) 3%, var(--surface));
	}

	.dju {
		fill: color-mix(in oklab, var(--use-heating) 26%, transparent);
	}

	.base-t {
		stroke: color-mix(in oklab, var(--use-heating) 55%, var(--surface));
		stroke-width: 1;
		stroke-dasharray: 3 3;
	}

	.line-t {
		fill: none;
		stroke: var(--text-2);
		stroke-width: 1.25;
		stroke-linejoin: round;
	}

	.holiday-wash {
		fill: color-mix(in oklab, var(--text) 4%, transparent);
		pointer-events: none;
	}

	.g-debit {
		fill: var(--accent);
	}

	.g-settle {
		fill: var(--surface);
		stroke: var(--accent);
		stroke-width: 1.6;
	}

	.g-invoice {
		fill: color-mix(in oklab, var(--accent) 18%, var(--surface));
		stroke: var(--accent);
		stroke-width: 1.2;
	}

	.g-debit.g-gas {
		fill: var(--gas);
	}

	.g-settle.g-gas,
	.g-invoice.g-gas {
		stroke: var(--gas);
	}

	.g-invoice.g-gas {
		fill: color-mix(in oklab, var(--gas) 18%, var(--surface));
	}

	.g-holiday {
		fill: color-mix(in oklab, var(--text) 25%, var(--surface));
	}

	.g-cycle {
		fill: var(--use-washing);
	}

	.ev-hair {
		stroke: var(--text);
		stroke-opacity: 0.45;
		stroke-width: 1;
		pointer-events: none;
	}

	.g-abnormal {
		fill: var(--amber);
	}

	.zoom-sel {
		fill: color-mix(in oklab, var(--accent) 10%, transparent);
		stroke: var(--accent);
		stroke-width: 1;
	}

	.cross {
		stroke: var(--text);
		stroke-opacity: 0.35;
		stroke-width: 1;
		pointer-events: none;
	}

	.dot-elec,
	.dot-gas,
	.dot-t {
		stroke: var(--surface);
		stroke-width: 2;
	}

	.dot-elec {
		fill: var(--accent);
	}

	.dot-gas {
		fill: var(--gas);
	}

	.dot-t {
		fill: var(--text-2);
	}

	.ex-tip {
		position: absolute;
		z-index: 2;
		min-width: 190px;
		padding: 7px 9px;
		border: 1px solid var(--hairline);
		border-radius: 8px;
		background-color: var(--surface);
		box-shadow: 0 6px 20px color-mix(in srgb, var(--text) 12%, transparent);
		font-size: 11px;
		pointer-events: none;
	}

	.tip-title {
		margin-bottom: 3px;
		font-weight: 600;
		color: var(--text);
	}

	.tip-title::first-letter {
		text-transform: uppercase;
	}

	.tip-row {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		line-height: 1.55;
	}

	.tip-row b {
		font-weight: 600;
		color: var(--text);
	}

	.tip-label {
		display: inline-flex;
		align-items: center;
		color: var(--text-2);
	}

	.tip-sub {
		padding-left: 13px;
		color: var(--text-3);
	}

	.tip-event {
		margin-top: 2px;
		padding-top: 2px;
		border-top: 1px solid var(--hairline);
	}

	.over-elec {
		fill: color-mix(in oklab, var(--accent) 45%, var(--surface));
	}

	.over-gas {
		fill: color-mix(in oklab, var(--gas) 40%, var(--surface));
	}

	.over-year {
		stroke: var(--border);
	}

	.over-dim {
		fill: color-mix(in oklab, var(--surface) 55%, transparent);
	}

	.over-brush {
		fill: none;
		stroke: var(--text);
		stroke-width: 1.2;
	}

	.over-handle {
		fill: var(--text);
		stroke: var(--surface);
		stroke-width: 1;
		cursor: col-resize;
	}

	.ex-side {
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-height: 0;
		overflow-y: auto;
		padding-left: 18px;
		border-left: 1px solid var(--hairline);
	}

	.fig-name {
		display: flex;
		align-items: center;
		gap: 0;
		margin-bottom: 2px;
		font-weight: 600;
		color: var(--text);
	}

	.fig-name .meta-xs {
		margin-left: auto;
		font-weight: 400;
	}

	.fig-end {
		margin-left: 6px;
		font-weight: 400;
		color: var(--text-3);
	}

	.fig-none {
		color: var(--text-3);
	}

	.dd-sub {
		color: var(--text-3);
	}

	.fig-big {
		font-size: 24px;
		font-weight: 600;
		letter-spacing: -0.02em;
		line-height: 1.15;
		color: var(--text);
	}

	.fig-unit {
		margin-left: 4px;
		font-size: 12px;
		font-weight: 500;
		color: var(--text-2);
	}

	.fig-grid {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 1px 10px;
		margin-top: 4px;
	}

	.fig-grid dt {
		color: var(--text-2);
	}

	.fig-grid dd {
		text-align: right;
		color: var(--text);
	}

	.fig-grid .up {
		color: var(--amber);
	}

	.fig-grid .down,
	.ex-strip .down {
		color: var(--better);
	}

	.ex-strip .up {
		color: var(--amber);
	}

	.short {
		color: var(--amber);
	}

	.ex-strip {
		display: none;
		flex-wrap: wrap;
		gap: 3px 14px;
		font-size: 11px;
		color: var(--text-2);
	}

	.strip-item {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}

	.strip-item .key {
		margin-right: 0;
	}

	.strip-item b {
		font-weight: 600;
		color: var(--text);
	}

	.heat {
		display: block;
		width: 100%;
		height: auto;
		margin: 4px 0 2px;
	}

	.profile {
		stroke-width: 1.2;
	}

	.profile-max {
		fill: var(--accent);
	}

	.heat-row {
		font-size: 8px;
	}

	.standby {
		stroke: var(--text-2);
		stroke-width: 1;
		stroke-dasharray: 2 2;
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
		padding: 1px 8px;
		font-size: 11px;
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

	.steps {
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}

	.step {
		width: 10px;
		height: 8px;
		border-radius: 2px;
	}

	.step:first-child {
		margin-left: 3px;
	}

	.step:last-of-type {
		margin-right: 3px;
	}

	.bilan {
		padding-bottom: 12px;
		border-bottom: 1px solid var(--hairline);
	}

	.bilan-seg {
		margin-left: auto;
		font-weight: 400;
	}

	.bilan-seg .key {
		margin-right: 4px;
	}

	.b-line {
		margin-top: 3px;
		line-height: 1.45;
		color: var(--text-2);
	}

	.b-line b {
		font-weight: 600;
		color: var(--text);
	}

	.bilan .up {
		color: var(--amber);
	}

	.bilan .down {
		color: var(--better);
	}

	.b-bridge {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-top: 4px;
	}

	.bridge-svg {
		flex: 1;
		min-width: 0;
		height: auto;
	}

	.br-label {
		font-size: 8.5px;
	}

	.br-link {
		stroke: var(--border);
		stroke-width: 0.8;
		stroke-dasharray: 1.5 1.5;
	}

	.br-total {
		fill: color-mix(in oklab, var(--accent) 70%, var(--surface));
	}

	.br-total.br-gas {
		fill: color-mix(in oklab, var(--gas) 70%, var(--surface));
	}

	.br-up {
		fill: var(--amber);
	}

	.br-down {
		fill: var(--better);
	}

	.br-rest {
		fill: color-mix(in oklab, var(--text) 12%, var(--surface));
		stroke: var(--text-3);
		stroke-width: 0.6;
		stroke-dasharray: 1.5 1;
	}

	.nowrap {
		white-space: nowrap;
	}

	.b-change {
		font-weight: 600;
		color: var(--text);
	}

	.b-parts {
		display: flex;
		overflow: hidden;
		height: 6px;
		margin-top: 7px;
		border-radius: 3px;
		background-color: var(--surface-2);
	}

	.b-parts span {
		height: 100%;
	}

	.b-parts span + span {
		box-shadow: inset 1px 0 0 var(--surface);
	}

	.b-legend {
		display: flex;
		flex-wrap: wrap;
		gap: 0 9px;
		margin-top: 3px;
		font-size: 10.5px;
		line-height: 1.5;
		color: var(--text-2);
	}

	.b-legend span {
		display: inline-flex;
		align-items: center;
		white-space: nowrap;
	}

	.b-legend i {
		display: inline-block;
		width: 6px;
		height: 6px;
		margin-right: 4px;
		border-radius: 50%;
	}

	.b-steps {
		margin-top: 6px;
		padding-top: 5px;
		border-top: 1px dashed var(--hairline);
	}

	.b-steps li {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		line-height: 1.5;
		color: var(--text-2);
	}

	.b-step-text {
		overflow: hidden;
		min-width: 0;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.b-steps b {
		flex-shrink: 0;
		font-weight: 600;
		color: var(--better);
	}

	.b-instalment b {
		font-weight: 600;
		color: var(--text);
	}

	.b-was {
		white-space: nowrap;
		color: var(--text-3);
	}

	@media (max-width: 900px) {
		.ex-body {
			grid-template-columns: minmax(0, 1fr);
		}

		.ex-side,
		.ex-keys,
		.ex-csv,
		.legend-energy {
			display: none !important;
		}

		.ex-head {
			position: relative;
			padding-right: 34px;
		}

		.ex-close {
			position: absolute;
			top: 0;
			right: 0;
		}

		.ex-strip {
			display: flex;
		}
	}
</style>
