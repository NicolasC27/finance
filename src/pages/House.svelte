<script lang="ts">
	import AccountCards from '$lib/components/AccountCards.svelte';
	import { focusSection } from '$lib/focusSection';
	import { onMount } from 'svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import SidePanel from '$lib/components/SidePanel.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import Block from '$lib/components/Block.svelte';
	import TileCanvas from '$lib/components/TileCanvas.svelte';
	import type { TileNode } from '$lib/tiles';
	import { orderedIds } from '$lib/layout.svelte';
	import { pageSnapshot } from '$lib/router.svelte';
	import { pageSettingsAsked } from '$lib/ui.svelte';
	import { describeFailure } from '$lib/localApi';
	import { formatDateShort } from '$lib/format';
	import { getCategory } from '$lib/categories';
	import { formatEUR } from '$lib/sensitiveFormat';
	import { dayStart, extremes, last24h, type ClimatePoint } from '$lib/climate';
	import { MaisonCallError, addRule, connectMeross, discoverHue, forceRule, forgetHue, forgetMeross, forgetSwitchbot, maisonState, pairHue, refreshAutomation, refreshClimate, refreshHue, refreshMerossDevices, refreshPlugs, removePlug, removeRule, saveSwitchbot, setHueGroup, setOutdoor, setPlugIp, togglePlug, updateRule } from '$lib/maison.svelte';
	import { reasonLabel, type DehumidifierRule, type SwitchLogEntry } from '$lib/dehumidifier';
	import { DEFAULT_OFF_PEAK } from '$lib/linky';
	import type { PlugInfo } from '$lib/maison';
	import { mieleState } from '$lib/miele.svelte';
	import { isRunning } from '$lib/miele';
	import { curveState, linkyTariff } from '$lib/linky.svelte';

	/**
	 * Maison, held in one window like Énergie: the rooms with what their sensors measure now (°C large,
	 * %RH beside it, today's range), each room filled with water whose surface is its humidity over the
	 * last 24 hours (over the band of the dehumidifier rule that measures it), the 24 hours of °C in
	 * colour under it on one scale for all rooms, the outdoor sensor apart; the pointer over a room
	 * reads every room, and the rule's chart, at that minute; the Meross plugs (switch, W now, today's kWh and cost, when
	 * they drew power over 24 hours); the dehumidifier rule, edited in one sentence and drawn over the
	 * room's last 24 hours (humidity, the on/off band, when the plug ran) beside its switch log; the
	 * Miele appliances as Énergie reads them. Numbers first, words in tooltips; accounts and choices in
	 * ⚙ sliding over the page.
	 */

	let now = $state(Date.now());
	let settingsOpen = $state(false);
	pageSnapshot(
		'house',
		() => ({ settingsOpen }),
		(saved) => {
			if (saved?.settingsOpen === true) settingsOpen = true;
		}
	);
	/** Réglages (« Cette page » or a connection's button) asks for this page's ⚙. */
	$effect(() => {
		if (pageSettingsAsked('/maison')) settingsOpen = true;
	});

	const BLOCKS = ['pieces', 'automatisations', 'prises', 'lumieres', 'miele'] as const;
	/** First layout: rooms over the automation on the left, plugs, lights and the Miele appliances on the right. */
	const PRESET: TileNode = {
		dir: 'row',
		ratio: 0.66,
		a: { dir: 'col', ratio: 0.5, a: { id: 'pieces' }, b: { id: 'automatisations' } },
		b: { dir: 'col', ratio: 0.36, a: { id: 'prises' }, b: { dir: 'col', ratio: 0.55, a: { id: 'lumieres' }, b: { id: 'miele' } } }
	};
	const fill = (box: { h: number } | null) => (box ? `height: ${box.h}px;` : '');

	/** Readings older than this are shown faded, with their age. */
	const STALE_MS = 15 * 60_000;

	interface Room {
		id: string;
		name: string;
		outdoor: boolean;
		battery: number | null;
		latest: ClimatePoint | null;
		day: ReturnType<typeof extremes>;
		spark: ClimatePoint[];
	}

	/** Colour of the « Logement » category, toned for the theme: the temperature curves of the page. */
	const homeColor = $derived(getCategory('logement').color);
	/** First minute of the 24 hours every strip of the page draws. */
	const dayFrom = $derived(Math.floor(now / 60_000) - 1440);
	/**
	 * Minute under the pointer, shared by the room cards, the rule charts and the switch log (null
	 * without a pointer): every strip then reads that minute. Kept apart from what `rooms` reads.
	 */
	let scrub = $state<number | null>(null);
	/** A measure counts for a pointed minute when it is at most this far from it (sensors report every 5 minutes). */
	const SCRUB_REACH_MIN = 15;

	/** Pointer over a strip as wide as the 24 hours: the minute under it. */
	function scrubOver(e: PointerEvent) {
		const r = (e.currentTarget as Element).getBoundingClientRect();
		if (r.width > 0) scrub = Math.round(dayFrom + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 1440);
	}

	/** Measure of a room closest to a minute, null when none is within reach. */
	function pointAt(points: readonly ClimatePoint[], minute: number): ClimatePoint | null {
		let best: ClimatePoint | null = null;
		for (const p of points) if (!best || Math.abs(p[0] - minute) < Math.abs(best[0] - minute)) best = p;
		return best && Math.abs(best[0] - minute) <= SCRUB_REACH_MIN ? best : null;
	}

	const xOf = (minute: number) => ((minute - dayFrom) / 1440) * 100;
	const scrubWhen = (minute: number) => `${localDayOf(minute * 60_000) === today ? '' : 'hier '}${clock(minute * 60_000)}`;

	const rooms = $derived.by((): Room[] => {
		const start = dayStart(now);
		const list = maisonState.settings.sensors.map((s): Room => {
			const points = maisonState.recent[s.id] ?? [];
			return { id: s.id, name: s.name, outdoor: s.outdoor, battery: s.battery, latest: points.at(-1) ?? null, day: extremes(points, start, now + 60_000), spark: last24h(points, now) };
		});
		return list.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
	});
	const indoor = $derived(rooms.filter((r) => !r.outdoor));
	const outside = $derived(rooms.filter((r) => r.outdoor));

	interface TempScale {
		lo: number;
		span: number;
	}
	/** °C scale of a set of points (tenths), at least 1 °C high; null without a temperature. */
	function tempScaleOf(points: readonly ClimatePoint[]): TempScale | null {
		const temps = points.map((p) => p[1]).filter((t): t is number => t !== null);
		if (!temps.length) return null;
		const lo = temps.reduce((a, b) => Math.min(a, b));
		return { lo, span: Math.max(temps.reduce((a, b) => Math.max(a, b)) - lo, 10) };
	}
	/** One °C scale for all indoor rooms: a colder room's curve sits lower than a warmer one's. */
	const indoorScale = $derived(tempScaleOf(indoor.flatMap((r) => r.spark)));
	const SPARK_H = 40;
	const tempY = (tenths: number, scale: TempScale) => SPARK_H - 4 - ((tenths - scale.lo) / scale.span) * (SPARK_H - 8);

	interface RoomChart {
		/** Water under the humidity curve (0–100 % = the height of the gauge), held flat before the first and after the last measure. */
		water: string | null;
		/** The humidity curve itself, where it was measured. */
		surface: string | null;
		/** °C curve in a 100 × SPARK_H box, and its last point. */
		temp: string | null;
		end: { x: number; y: number } | null;
		scale: TempScale | null;
		/** Humidity band of the dehumidifier rule that measures this room. */
		band: { on: number; off: number } | null;
	}

	const roomCharts = $derived.by(() => {
		const charts: Record<string, RoomChart> = {};
		for (const r of rooms) {
			const scale = r.outdoor ? tempScaleOf(r.spark) : indoorScale;
			const temps = r.spark.filter((p): p is [number, number, number | null] => p[1] !== null);
			const hums = r.spark.filter((p): p is [number, number | null, number] => p[2] !== null);
			const line = hums.map((p, i) => `${i ? 'L' : 'M'}${xOf(p[0]).toFixed(1)},${100 - p[2]}`).join(' ');
			const level = r.latest?.[2] ?? null;
			const rule = maisonState.rules.find((x) => x.sensorId === r.id && x.enabled) ?? maisonState.rules.find((x) => x.sensorId === r.id);
			const last = temps.at(-1);
			charts[r.id] = {
				water: hums.length ? `M0,${100 - hums[0]![2]} L${line.slice(1)} L100,${100 - hums.at(-1)![2]} L100,100 L0,100 Z` : level !== null ? `M0,${100 - level} L100,${100 - level} L100,100 L0,100 Z` : null,
				surface: hums.length > 1 ? line : level !== null && !hums.length ? `M0,${100 - level} L100,${100 - level}` : null,
				temp: scale && temps.length > 1 ? temps.map((p, i) => `${i ? 'L' : 'M'}${xOf(p[0]).toFixed(1)},${tempY(p[1], scale).toFixed(1)}`).join(' ') : null,
				end: scale && last && temps.length > 1 ? { x: xOf(last[0]), y: (tempY(last[1], scale) / SPARK_H) * 100 } : null,
				scale,
				band: rule && !r.outdoor ? { on: rule.onAt, off: rule.offAt } : null
			};
		}
		return charts;
	});
	/** Room columns: one row up to four rooms, then two balanced rows. */
	const cols = $derived(indoor.length <= 4 ? Math.max(1, indoor.length) : Math.ceil(indoor.length / 2));
	const isStale = (r: Room) => !r.latest || now - r.latest[0] * 60_000 > STALE_MS;
	const roomTitle = (r: Room) => {
		const band = roomCharts[r.id]?.band;
		return `${r.name}${r.outdoor ? ' (dehors)' : ''} · ${r.latest ? `mesuré ${age(r.latest[0] * 60_000)}` : 'pas encore de mesure'} — ${[r.day ? `Aujourd’hui ${degValue(r.day.tMin)} à ${degValue(r.day.tMax)}, ${r.day.hMin ?? '—'} à ${r.day.hMax ?? '—'} %` : '', r.battery !== null ? `pile ${r.battery} %` : '', r.outdoor ? 'courbe : °C des 24 h' : 'eau : humidité des 24 h · courbe : °C des 24 h, même échelle pour toutes les pièces', band ? `bande : plage ${band.off}–${band.on} % de sa règle` : ''].filter(Boolean).join(' · ')}`;
	};

	const deg = (tenths: number | null) => (tenths === null ? '—' : `${(tenths / 10).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°`);
	const degValue = (c: number | null) => (c === null ? '—' : `${c.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°`);
	const clock = (ms: number) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
	function age(ms: number): string {
		const min = Math.round((now - ms) / 60_000);
		if (min < 1) return 'à l’instant';
		if (min < 60) return `il y a ${min} min`;
		const h = Math.round(min / 60);
		return h < 48 ? `il y a ${h} h` : `il y a ${Math.round(h / 24)} j`;
	}
	const kwh = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: n < 10 ? 2 : 1 })} kWh`;
	const duration = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`);
	const dayShort = (iso: string) => formatDateShort(iso.slice(0, 10), new Date(now).getFullYear());

	let token = $state('');
	let secret = $state('');
	let saving = $state(false);
	let formError = $state('');

	async function submitSwitchbot(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		formError = '';
		try {
			await saveSwitchbot(token.trim(), secret.trim());
			token = '';
			secret = '';
		} catch (err) {
			formError = describeFailure(err);
		} finally {
			saving = false;
		}
	}

	async function forget() {
		try {
			await forgetSwitchbot();
		} catch (err) {
			formError = describeFailure(err);
		}
	}

	/** What the page knows of a plug now: the live reading of this session, else the last logged sample. */
	interface PlugView {
		plug: PlugInfo;
		on: boolean | null;
		watts: number | null;
		/** Time of the power shown (ms), null without any. */
		at: number | null;
		todayWh: number | null;
		/** 5-minute samples of the last 24 h with power drawn. */
		busy: number[];
		error: string;
	}

	const DRAW_W = 5;
	const today = $derived(localDayOf(now));
	function localDayOf(ms: number): string {
		const d = new Date(ms);
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	}
	const plugs = $derived(
		maisonState.settings.plugs.map((plug): PlugView => {
			const live = maisonState.plugs[plug.uuid];
			const log = maisonState.plugLog[plug.uuid];
			const last = log?.r.at(-1);
			const from = Math.floor(now / 60_000) - 1440;
			const fromLog = last && now - last[0] * 60_000 < STALE_MS ? last : null;
			const todayWh = live?.days.find((d) => d.date === today)?.wh ?? log?.d[today] ?? null;
			return {
				plug,
				on: live?.on ?? null,
				watts: live && live.watts !== null ? live.watts : (fromLog?.[1] ?? null),
				at: live && live.watts !== null ? live.at : fromLog ? fromLog[0] * 60_000 : null,
				todayWh,
				busy: (log?.r ?? []).filter(([m, w]) => m >= from && w > DRAW_W).map(([m]) => m - from),
				error: live?.error ?? ''
			};
		})
	);
	const plugsWatts = $derived(plugs.reduce((sum, p) => sum + (p.watts ?? 0), 0));
	const watts = (w: number) => `${w.toLocaleString('fr-FR', { maximumFractionDigits: w < 10 ? 1 : 0 })} W`;

	let email = $state('');
	let password = $state('');
	let mfa = $state('');
	let askMfa = $state(false);
	let merossSaving = $state(false);
	let merossFormError = $state('');
	let ipDraft = $state<Record<string, string>>({});
	let ipNote = $state<Record<string, string>>({});
	let toggling = $state<string | null>(null);

	async function submitMeross(e: SubmitEvent) {
		e.preventDefault();
		merossSaving = true;
		merossFormError = '';
		try {
			await connectMeross(email.trim(), password, mfa.trim());
			email = '';
			password = '';
			mfa = '';
			askMfa = false;
		} catch (err) {
			if (err instanceof MaisonCallError && err.code === 'mfa') askMfa = true;
			merossFormError = describeFailure(err);
		} finally {
			merossSaving = false;
		}
	}

	let hueIp = $state('');
	let hueBridges = $state<{ id: string; ip: string; name: string }[]>([]);
	let hueBusy = $state(false);
	let hueFormError = $state('');
	let hueNeedsButton = $state(false);

	async function hueDo(task: () => Promise<void>) {
		hueBusy = true;
		hueFormError = '';
		try {
			await task();
		} catch (err) {
			hueNeedsButton = err instanceof MaisonCallError && err.code === 'link';
			hueFormError = describeFailure(err);
		} finally {
			hueBusy = false;
		}
	}

	const findBridge = () =>
		hueDo(async () => {
			hueBridges = await discoverHue();
			if (hueBridges.length && !hueIp) hueIp = hueBridges[0]!.ip;
			if (!hueBridges.length) hueFormError = 'Aucun pont trouvé : saisis son adresse (app Hue › Réglages › Ponts Hue › ⓘ).';
		});
	const linkBridge = () =>
		hueDo(async () => {
			await pairHue(hueIp.trim());
			hueNeedsButton = false;
		});

	async function hueGroup(id: string, change: { on?: boolean; brightness?: number }) {
		try {
			await setHueGroup(id, change);
		} catch (err) {
			maisonState.hueError = describeFailure(err);
		}
	}

	async function merossDo(task: () => Promise<void>) {
		merossFormError = '';
		try {
			await task();
		} catch (err) {
			merossFormError = describeFailure(err);
		}
	}

	async function saveIp(p: PlugInfo) {
		const ip = (ipDraft[p.uuid] ?? p.ip ?? '').trim();
		ipNote = { ...ipNote, [p.uuid]: ip ? 'Vérification…' : '' };
		try {
			await setPlugIp(p.uuid, ip || null);
			ipNote = { ...ipNote, [p.uuid]: ip ? 'Prise trouvée' : '' };
		} catch (err) {
			ipNote = { ...ipNote, [p.uuid]: describeFailure(err) };
		}
	}

	async function toggle(p: PlugView, on: boolean) {
		toggling = p.plug.uuid;
		try {
			await togglePlug(p.plug.uuid, on);
		} catch (err) {
			maisonState.merossError = describeFailure(err);
		} finally {
			toggling = null;
		}
	}

	const offPeak = $derived(curveState.curve.offPeak ?? DEFAULT_OFF_PEAK);
	const slotLabel = (i: number) => `${Math.floor(i / 2) % 24} h${i % 2 ? ' 30' : ''}`;
	const sensorName = (id: string) => maisonState.settings.sensors.find((x) => x.id === id)?.name ?? 'pièce inconnue';
	const plugName = (uuid: string) => maisonState.settings.plugs.find((x) => x.uuid === uuid)?.name ?? 'prise inconnue';
	const indoorSensors = $derived(maisonState.settings.sensors.filter((x) => !x.outdoor));
	const meteredPlugs = $derived(maisonState.settings.plugs);
	const canAddRule = $derived(indoorSensors.length > 0 && meteredPlugs.length > 0);
	const dehumidifierPlug = $derived(maisonState.settings.plugs.find((x) => /d[ée]shumid/i.test(x.name)) ?? maisonState.settings.plugs[0]);
	const humidRoom = $derived(
		[...indoorSensors].sort((a, b) => (maisonState.recent[b.id]?.at(-1)?.[2] ?? 0) - (maisonState.recent[a.id]?.at(-1)?.[2] ?? 0))[0]
	);
	let ruleError = $state('');

	async function ruleDo(task: () => Promise<void>) {
		ruleError = '';
		try {
			await task();
		} catch (err) {
			ruleError = describeFailure(err);
		}
	}

	const numberOf = (e: Event) => Number((e.target as HTMLInputElement | HTMLSelectElement).value);
	const textOf = (e: Event) => (e.target as HTMLSelectElement).value;

	/** Switch log of a rule's plug, newest first. */
	const entriesOf = (rule: DehumidifierRule): SwitchLogEntry[] => maisonState.log.entries.filter((x) => x.plug === rule.plugUuid).slice(-60).reverse();

	/** Runs of the plug over the last 24 h (minutes from the window start): measured power when the plug meters, else the switch log. */
	function runsOf(rule: DehumidifierRule): [number, number][] {
		const from = Math.floor(now / 60_000) - 1440;
		const end = Math.floor(now / 60_000);
		const samples = (maisonState.plugLog[rule.plugUuid]?.r ?? []).filter(([m]) => m >= from);
		const runs: [number, number][] = [];
		if (samples.length) {
			for (const [m, w] of samples) {
				if (w <= DRAW_W) continue;
				const x = m - from;
				const lastRun = runs.at(-1);
				if (lastRun && x - lastRun[1] <= 6) lastRun[1] = x + 5;
				else runs.push([x, x + 5]);
			}
			return runs;
		}
		const entries = maisonState.log.entries.filter((x) => x.plug === rule.plugUuid);
		let on = false;
		let start = 0;
		for (const e of entries) {
			const m = Math.floor(e.at / 60_000);
			if (m < from) {
				on = e.on;
				continue;
			}
			if (e.on && !on) start = m - from;
			if (!e.on && on) runs.push([start, m - from]);
			on = e.on;
		}
		if (on) runs.push([start, end - from]);
		return runs;
	}

	/** Chart box of each rule, measured. */
	let sizes = $state<Record<string, { w: number; h: number }>>({});
	$effect(() => {
		for (const r of maisonState.rules) if (!sizes[r.id]) sizes[r.id] = { w: 0, h: 0 };
	});

	interface Chart {
		points: { x: number; y: number; h: number; m: number }[];
		path: string;
		yOf: (h: number) => number;
		runs: { x: number; w: number }[];
		ticks: { x: number; label: string }[];
	}

	const PAD_L = 4;
	const PAD_R = 34;
	const PAD_B = 16;

	function chartOf(rule: DehumidifierRule, w: number, h: number): Chart | null {
		const from = Math.floor(now / 60_000) - 1440;
		const pts = (maisonState.recent[rule.sensorId] ?? []).filter((p): p is [number, number | null, number] => p[0] >= from && p[2] !== null);
		if (w < 60 || h < 40) return null;
		const values = pts.map((p) => p[2]);
		const lo = Math.min(rule.offAt - 6, ...values);
		const hi = Math.max(rule.onAt + 6, ...values);
		const innerW = w - PAD_L - PAD_R;
		const innerH = h - PAD_B - 4;
		const xOf = (m: number) => PAD_L + ((m - from) / 1440) * innerW;
		const yOf = (v: number) => 4 + (1 - (v - lo) / (hi - lo)) * innerH;
		const points = pts.map((p) => ({ x: xOf(p[0]), y: yOf(p[2]), h: p[2], m: p[0] }));
		const ticks: { x: number; label: string }[] = [];
		const first = new Date((from + 60) * 60_000);
		first.setMinutes(0, 0, 0);
		for (let t = first.getTime(); t < now; t += 3_600_000) {
			const hour = new Date(t).getHours();
			if (hour % 6 === 0 && xOf(t / 60_000) > 14 && xOf(t / 60_000) < w - PAD_R - 14) ticks.push({ x: xOf(t / 60_000), label: `${hour} h` });
		}
		return {
			points,
			path: points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '),
			yOf,
			runs: runsOf(rule).map(([a, b]) => ({ x: PAD_L + (a / 1440) * innerW, w: Math.max(1, ((b - a) / 1440) * innerW) })),
			ticks
		};
	}

	/** Point of a rule chart at the pointed minute, null when no measure is within reach. */
	function scrubPoint(c: Chart, minute: number | null): Chart['points'][number] | null {
		if (minute === null || !c.points.length) return null;
		const best = c.points.reduce((a, p) => (Math.abs(p.m - minute) < Math.abs(a.m - minute) ? p : a), c.points[0]!);
		return Math.abs(best.m - minute) <= SCRUB_REACH_MIN ? best : null;
	}

	/** Pointer over a rule chart: the minute under it (the plot spans the 24 hours between its paddings). */
	function scrubChart(e: PointerEvent, width: number) {
		const r = (e.currentTarget as Element).getBoundingClientRect();
		if (r.width <= 0 || width <= PAD_L + PAD_R) return;
		const x = ((e.clientX - r.left) / r.width) * width;
		scrub = Math.round(dayFrom + Math.min(1, Math.max(0, (x - PAD_L) / (width - PAD_L - PAD_R))) * 1440);
	}

	const runningAt = (c: Chart, x: number) => c.runs.some((r) => x >= r.x && x <= r.x + r.w);

	function logWhen(at: number): string {
		const day = localDayOf(at);
		return day === today ? clock(at) : `${dayShort(day)} ${clock(at)}`;
	}

	const mieleCycles = $derived(mieleState.log.cycles.slice(-4).reverse());
	const tariff = $derived(linkyTariff());

	onMount(() => {
		void refreshClimate();
		void refreshPlugs();
		void refreshHue();
		const t = setInterval(() => (now = Date.now()), 30_000);
		void refreshAutomation();
		const p = setInterval(() => {
			void refreshPlugs();
			void refreshHue();
			void refreshAutomation();
		}, 60_000);
		return () => {
			clearInterval(t);
			clearInterval(p);
		};
	});
</script>

<div class="house-page">
		<PageHeader title="Maison" freshness={false}>
		{#snippet tools()}
			{#if maisonState.switchbot || maisonState.settings.sensors.length}
				<span class="status meta-xs tabular" title={maisonState.switchbot ? `SwitchBot relié — Relevé par le serveur toutes les 5 min, même app fermée${maisonState.polledAt ? `, dernier à ${clock(maisonState.polledAt)}` : ''}${maisonState.calls ? ` · ${maisonState.calls} appels sur 10 000 aujourd’hui` : ''}` : 'SwitchBot non relié : historique seulement'}>
					<span class="status-dot" style="background-color: {maisonState.switchbot && !maisonState.error ? 'var(--gain)' : 'var(--amber)'};" aria-hidden="true"></span>SwitchBot
				</span>
			{/if}
			{#if maisonState.meross || maisonState.settings.plugs.length}
				<span class="status meta-xs" title={maisonState.meross ? 'Meross relié — Prises relevées par le serveur toutes les 5 min, même app fermée' : 'Meross non relié : historique seulement'}>
					<span class="status-dot" style="background-color: {maisonState.meross && !maisonState.merossError ? 'var(--gain)' : 'var(--amber)'};" aria-hidden="true"></span>Meross
				</span>
			{/if}
			{#if maisonState.hue}
				<span class="status meta-xs" title="Pont Philips Hue relié · lumières lues chaque minute quand la page est ouverte">
					<span class="status-dot" style="background-color: {maisonState.hueError ? 'var(--amber)' : 'var(--gain)'};" aria-hidden="true"></span>Hue
				</span>
			{/if}
			<button type="button" class="icon-btn" class:spin={maisonState.busy} disabled={(!maisonState.switchbot && !maisonState.meross && !maisonState.hue) || maisonState.busy} title="Relever maintenant (chaque capteur SwitchBot au plus toutes les 4½ min)" aria-label="Relever maintenant" onclick={() => {
				void refreshClimate();
				void refreshPlugs();
				void refreshHue();
			}}>
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" /></svg>
			</button>
			<button type="button" class="icon-btn" class:icon-on={settingsOpen} title="Réglages : comptes et capteurs" aria-label="Réglages" aria-expanded={settingsOpen} data-panel-toggle onclick={() => (settingsOpen = !settingsOpen)}>
				<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" /></svg>
			</button>
		{/snippet}
	</PageHeader>

	{#if maisonState.error}
		<p class="mb-3 border-l-4 pl-3 text-[12px]" role="alert" style="border-left-color: var(--amber);">
			<b style="color: var(--amber);">SwitchBot</b><span class="text-secondary"> · {maisonState.error}</span>
		</p>
	{/if}
	{#if maisonState.hueError}
		<p class="mb-3 border-l-4 pl-3 text-[12px]" role="alert" style="border-left-color: var(--amber);">
			<b style="color: var(--amber);">Hue</b><span class="text-secondary"> · {maisonState.hueError}</span>
		</p>
	{/if}
	{#if maisonState.merossError}
		<p class="mb-3 border-l-4 pl-3 text-[12px]" role="alert" style="border-left-color: var(--amber);">
			<b style="color: var(--amber);">Meross</b><span class="text-secondary"> · {maisonState.merossError}</span>
		</p>
	{/if}

	<SidePanel open={settingsOpen} title="Réglages Maison" onClose={() => (settingsOpen = false)} width={420} closeOutside>
		<div class="grid gap-4 text-[12px]">
			<AccountCards items={[
				{ id: 'switchbot', name: 'SwitchBot', brings: 'Température et humidité des pièces', connected: !!maisonState.switchbot, status: `${maisonState.settings.sensors.length} capteur${maisonState.settings.sensors.length > 1 ? 's' : ''}`, warn: !!maisonState.error, onOpen: () => focusSection('acct-switchbot') },
				{ id: 'hue', name: 'Philips Hue', brings: 'Lumières, en local', connected: !!maisonState.hue, status: `${maisonState.hueRooms.length} pièce${maisonState.hueRooms.length > 1 ? 's' : ''}`, warn: !!maisonState.hueError, onOpen: () => focusSection('acct-hue') },
				{ id: 'meross', name: 'Meross', brings: 'Prises connectées', connected: !!maisonState.meross, status: `${maisonState.settings.plugs.length} prise${maisonState.settings.plugs.length > 1 ? 's' : ''}`, warn: !!maisonState.merossError, onOpen: () => focusSection('acct-meross') }
			]} />
			<div class="space-y-2" id="acct-switchbot">
				<h2 class="label-xs">SwitchBot</h2>
				{#if maisonState.switchbot}
					<p class="flex items-center justify-between gap-2">
						<span class="text-secondary">Compte relié · {maisonState.settings.sensors.length} capteur{maisonState.settings.sensors.length > 1 ? 's' : ''}</span>
						<button type="button" class="btn btn-secondary btn-sm" onclick={() => void forget()}>Oublier</button>
					</p>
				{:else}
					<p class="text-secondary">App SwitchBot › Profil › Préférences › touche dix fois la version, puis Options développeur.</p>
					{@render switchbotForm()}
				{/if}
				{#if formError}<p class="meta-xs" style="color: var(--amber);">{formError}</p>{/if}
				{#if maisonState.settings.sensors.length}
					<ul class="space-y-1 pt-1">
						{#each maisonState.settings.sensors as s (s.id)}
							<li class="flex items-center justify-between gap-2">
								<span title="{s.type} · {s.id}">{s.name}</span>
								<span class="flex items-center gap-2">
									<span class="text-secondary" id="out-{s.id}">Dehors</span>
									<Switch checked={s.outdoor} labelledby="out-{s.id}" onchange={(on) => setOutdoor(s.id, on)} />
								</span>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
			<div class="space-y-2" id="acct-hue">
				<h2 class="label-xs" title="Pont Hue en local (CLIP v2) — Rien ne passe par internet une fois relié">Philips Hue</h2>
				{#if maisonState.hue}
					<p class="flex items-center justify-between gap-2">
						<span class="text-secondary">Pont relié · {maisonState.hueRooms.length} pièce{maisonState.hueRooms.length > 1 ? 's' : ''}</span>
						<button type="button" class="btn btn-secondary btn-sm" onclick={() => void hueDo(forgetHue)}>Oublier</button>
					</p>
				{:else}
					<p class="text-secondary">Appuie sur le bouton rond du pont Hue, puis sur Relier dans les 30 secondes.</p>
					<div class="flex items-center gap-2">
						<input type="text" inputmode="decimal" class="input-surface tabular w-32 !px-1.5 !py-0.5 text-xs" placeholder="Adresse du pont" aria-label="Adresse IP du pont Hue" bind:value={hueIp} />
						<button type="button" class="btn btn-secondary btn-sm" disabled={hueBusy} onclick={() => void findBridge()}>Chercher</button>
						<button type="button" class="btn btn-accent btn-sm" disabled={hueBusy || !hueIp.trim()} onclick={() => void linkBridge()}>{hueBusy ? '…' : 'Relier'}</button>
					</div>
					{#if hueBridges.length > 1}
						<p class="meta-xs">{#each hueBridges as b (b.id)}<button type="button" class="mr-2 underline" onclick={() => (hueIp = b.ip)}>{b.name} · {b.ip}</button>{/each}</p>
					{/if}
				{/if}
				{#if hueFormError}<p class="meta-xs" style="color: {hueNeedsButton ? 'var(--text-secondary)' : 'var(--amber)'};">{hueFormError}</p>{/if}
			</div>
			<div class="space-y-2" id="acct-meross">
				<h2 class="label-xs" title="Connexion comme l’app Meross — Pas d’API publique ; les prises sont ensuite pilotées sur ton réseau local">Meross</h2>
				{#if maisonState.meross}
					<p class="flex items-center justify-between gap-2">
						<span class="text-secondary">Compte relié · {maisonState.settings.plugs.length} prise{maisonState.settings.plugs.length > 1 ? 's' : ''}</span>
						<span class="flex gap-1">
							<button type="button" class="btn btn-secondary btn-sm" title="Relire la liste des prises du compte" onclick={() => void merossDo(refreshMerossDevices)}>Actualiser</button>
							<button type="button" class="btn btn-secondary btn-sm" onclick={() => void merossDo(forgetMeross)}>Oublier</button>
						</span>
					</p>
				{:else}
					<p class="text-secondary">Identifiants de l’app Meross. Le trousseau garde l’e-mail et une empreinte du mot de passe, jamais le mot de passe.</p>
					<form class="grid grid-cols-2 gap-2" onsubmit={submitMeross}>
						<input type="email" class="input-surface min-w-0 !px-2 !py-1 text-xs" placeholder="E-mail" autocomplete="off" spellcheck="false" aria-label="E-mail Meross" bind:value={email} />
						<input type="password" class="input-surface min-w-0 !px-2 !py-1 text-xs" placeholder="Mot de passe" autocomplete="off" aria-label="Mot de passe Meross" bind:value={password} />
						{#if askMfa}<input type="text" inputmode="numeric" class="input-surface tabular min-w-0 !px-2 !py-1 text-xs" placeholder="Code à 6 chiffres" autocomplete="one-time-code" aria-label="Code de double authentification" bind:value={mfa} />{/if}
						<button type="submit" class="btn btn-accent btn-sm justify-self-start" disabled={merossSaving || !email.trim() || !password}>{merossSaving ? 'Connexion…' : 'Relier'}</button>
					</form>
				{/if}
				{#if merossFormError}<p class="meta-xs" style="color: var(--amber);">{merossFormError}</p>{/if}
				{#if maisonState.settings.plugs.length}
					<p class="meta-xs pt-1" title="Sans adresse : par le cloud Meross — Avec : en direct sur ton réseau, cloud en secours ; IP dans app Meross › prise › infos">Adresse IP, facultative :</p>
					<ul class="space-y-1.5">
						{#each maisonState.settings.plugs as p (p.uuid)}
							<li class="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2">
								<span class="truncate" title="{p.type} · {p.uuid}{p.online ? '' : ' · hors ligne pour Meross'}">{p.name} <span class="text-secondary">{p.type}</span></span>
								<input
									type="text"
									inputmode="decimal"
									class="input-surface tabular w-32 !px-1.5 !py-0.5 text-xs"
									placeholder="192.168.1.…"
									aria-label="Adresse IP de {p.name}"
									value={ipDraft[p.uuid] ?? p.ip ?? ''}
									oninput={(e) => (ipDraft = { ...ipDraft, [p.uuid]: (e.target as HTMLInputElement).value })}
									onchange={() => void saveIp(p)}
								/>
								<button type="button" class="plug-x" aria-label="Retirer {p.name}" title="Retirer de la page — Son historique reste ; Actualiser la ramène si elle est au compte" onclick={() => removePlug(p.uuid)}>×</button>
								{#if ipNote[p.uuid]}<span class="meta-xs col-span-3" style:color={ipNote[p.uuid] === 'Prise trouvée' || ipNote[p.uuid] === 'Vérification…' ? '' : 'var(--amber)'}>{ipNote[p.uuid]}</span>{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		</div>
	</SidePanel>

	<TileCanvas page="maison" defaults={BLOCKS} preset={PRESET} fit>
		{#each orderedIds('maison', BLOCKS) as id (id)}
			{#if id === 'pieces'}
				<Block page="maison" {id} title="Pièces" size="L" bare>
					{#snippet children(_show, _size, box)}
						<section class="card flex flex-col p-4 text-[12px]" class:fitted={!!box} style={fill(box)} aria-label="Pièces">
							<div class="mb-2 flex items-center justify-between gap-2">
								<h2 class="card-title">Pièces</h2>
								{#if maisonState.polledAt}<span class="meta-xs tabular" title="Dernier relevé SwitchBot">{clock(maisonState.polledAt)}</span>{/if}
							</div>
							{#if rooms.length}
								{#each outside as r (r.id)}
									{@const at = scrub === null ? null : pointAt(r.spark, scrub)}
									{@const shown = scrub === null ? r.latest : at}
									<div class="outdoor tabular" class:room-stale={scrub === null && isStale(r)} title={roomTitle(r)}>
										<span class="room-name">{r.name}</span>
										<span class="out-now"><b>{deg(shown?.[1] ?? null)}</b> {shown?.[2] ?? '—'} %</span>
										<span class="out-range meta-xs">
											<span class:ghost={scrub !== null}>{#if isStale(r) && r.latest}{age(r.latest[0] * 60_000)}{:else if r.day}{degValue(r.day.tMin)}–{degValue(r.day.tMax)} · {r.day.hMin ?? '—'}–{r.day.hMax ?? '—'} %{/if}</span>
											{#if scrub !== null}<span class="out-when">{scrubWhen(at?.[0] ?? scrub)}</span>{/if}
										</span>
										{@render spark(r, at)}
									</div>
								{/each}
								<ul class="rooms" style="--cols: {cols};" aria-label="Température et humidité par pièce">
									{#each indoor as r (r.id)}
										{@const chart = roomCharts[r.id]}
										{@const at = scrub === null ? null : pointAt(r.spark, scrub)}
										{@const shown = scrub === null ? r.latest : at}
										<li class="room" class:room-stale={scrub === null && isStale(r)} title={roomTitle(r)} onpointermove={scrubOver} onpointerleave={() => (scrub = null)}>
											<div class="gauge" aria-hidden="true">
												{#if chart?.water}
													<svg class="water" viewBox="0 0 100 100" preserveAspectRatio="none">
														{#if chart.band}
															<rect class="band" x="0" y={100 - chart.band.on} width="100" height={chart.band.on - chart.band.off} />
															<line class="limit" x1="0" x2="100" y1={100 - chart.band.on} y2={100 - chart.band.on} vector-effect="non-scaling-stroke" />
															<line class="limit" x1="0" x2="100" y1={100 - chart.band.off} y2={100 - chart.band.off} vector-effect="non-scaling-stroke" />
														{/if}
														<path class="water-fill" d={chart.water} />
														{#if chart.surface}<path class="water-line" d={chart.surface} vector-effect="non-scaling-stroke" />{/if}
													</svg>
												{/if}
												{#if chart?.band}<span class="band-label tabular" style="bottom: {chart.band.on}%;">{chart.band.off}–{chart.band.on} %</span>{/if}
												{#if scrub !== null}
													<i class="scrub-line" style="left: {xOf(at?.[0] ?? scrub)}%;"></i>
													{#if at?.[2] != null}<i class="scrub-dot water-dot" style="left: {xOf(at[0])}%; top: {100 - at[2]}%;"></i>{/if}
												{/if}
											</div>
											<div class="room-head">
												<span class="room-name">{r.name}</span>
												{#if r.battery !== null && r.battery <= 20}<span class="chip chip-amber tabular" title="Pile à changer bientôt">pile {r.battery} %</span>{/if}
											</div>
											<div class="room-now tabular">
												<span class="room-temp">{deg(shown?.[1] ?? null)}</span>
												<span class="room-hum">{shown?.[2] ?? '—'}<span class="room-unit"> %</span></span>
											</div>
											<p class="room-range meta-xs tabular">
												{#if scrub !== null}
													{scrubWhen(at?.[0] ?? scrub)}
												{:else if isStale(r) && r.latest}
													{age(r.latest[0] * 60_000)}
												{:else if r.day}
													<span>{degValue(r.day.tMin)}–{degValue(r.day.tMax)}</span>
													<span>{r.day.hMin ?? '—'}–{r.day.hMax ?? '—'} %</span>
												{/if}
											</p>
											{@render spark(r, at)}
										</li>
									{/each}
								</ul>
							{:else}
								<div class="flex flex-1 flex-col items-start justify-center gap-2">
									<p class="text-secondary">Relie tes thermo-hygromètres SwitchBot : jeton et clé secrète de l’app.</p>
									<button type="button" class="btn btn-accent btn-sm" data-panel-toggle onclick={() => (settingsOpen = true)}>Relier SwitchBot</button>
								</div>
							{/if}
						</section>
					{/snippet}
				</Block>
			{:else if id === 'automatisations'}
				<Block page="maison" {id} title="Automatisations" size="L" bare>
					{#snippet children(_show, _size, box)}
						<section class="card flex flex-col p-4 text-[12px]" class:fitted={!!box} style={fill(box)} aria-label="Automatisations">
							<div class="mb-2 flex items-center justify-between gap-2">
								<h2 class="card-title" title="Règles lancées par le serveur local — Chaque minute, même app fermée, tant que le serveur tourne">Automatisations</h2>
								{#if maisonState.rules.length && canAddRule}
									<button type="button" class="meta-xs underline-offset-2 hover:underline" title="Une autre prise pilotée par une autre pièce" onclick={() => void ruleDo(() => addRule(humidRoom!.id, maisonState.settings.plugs.find((x) => !maisonState.rules.some((r) => r.plugUuid === x.uuid))?.uuid ?? dehumidifierPlug!.uuid, offPeak))}>+ règle</button>
								{/if}
							</div>
							{#if ruleError}<p class="meta-xs mb-1" style="color: var(--amber);">{ruleError}</p>{/if}
							{#each maisonState.rules as rule (rule.id)}
								{@render ruleView(rule)}
							{:else}
								<div class="flex flex-1 flex-col items-start justify-center gap-2">
									{#if canAddRule}
										<p class="text-secondary">Allumer {dehumidifierPlug?.name ?? 'une prise'} quand {humidRoom?.name ?? 'une pièce'} dépasse 60 % d’humidité, l’éteindre sous 50 %.</p>
										<button type="button" class="btn btn-accent btn-sm" onclick={() => void ruleDo(() => addRule(humidRoom!.id, dehumidifierPlug!.uuid, offPeak))}>Créer la règle</button>
									{:else}
										<p class="text-secondary">Il faut un capteur SwitchBot et une prise Meross reliés (⚙).</p>
									{/if}
								</div>
							{/each}
						</section>
					{/snippet}
				</Block>
			{:else if id === 'prises'}
				<Block page="maison" {id} title="Prises" size="S" bare>
					{#snippet children(_show, _size, box)}
						<section class="card flex flex-col p-4 text-[12px]" class:fitted={!!box} style={fill(box)} aria-label="Prises">
							<div class="mb-2 flex items-center justify-between gap-2">
								<h2 class="card-title">Prises</h2>
								{#if plugs.some((p) => p.watts !== null)}<span class="meta-xs tabular" title="Puissance appelée maintenant par les prises qui mesurent">{watts(plugsWatts)} en tout</span>{/if}
							</div>
							{#if plugs.length}
								<ul class="plugs">
									{#each plugs as p (p.plug.uuid)}
										<li
											class="plug"
											title="{p.plug.name}{p.at ? ` · mesuré ${age(p.at)}` : ''} — {p.plug.ip ? 'En local' : 'Par le cloud Meross'}{p.error ? ` · ${p.error}` : ''} · bande : courant tiré ces 24 h"
										>
											<Switch checked={p.on ?? (p.watts ?? 0) > DRAW_W} label="{p.plug.name} : allumer ou éteindre" disabled={!maisonState.meross || p.on === null || toggling === p.plug.uuid} onchange={(on) => void toggle(p, on)} />
											<span class="plug-name">{p.plug.name}</span>
											<span class="plug-w tabular">{p.watts !== null ? watts(p.watts) : '—'}</span>
											<span class="plug-day tabular">{#if p.todayWh !== null}{kwh(p.todayWh / 1000)} · {formatEUR((p.todayWh / 1000) * tariff.kwh)}{/if}</span>
											{#if p.busy.length}
												<svg class="plug-strip" viewBox="0 0 1440 4" preserveAspectRatio="none" aria-hidden="true">
													{#each p.busy as x (x)}<rect x={x} y="0" width="5" height="4" />{/each}
												</svg>
											{/if}
										</li>
									{/each}
								</ul>
							{:else}
								<div class="flex flex-1 flex-col items-start justify-center gap-2">
									<p class="text-secondary">Relie ton compte Meross pour piloter tes prises et voir ce qu’elles consomment.</p>
									<button type="button" class="btn btn-accent btn-sm" data-panel-toggle onclick={() => (settingsOpen = true)}>Relier Meross</button>
								</div>
							{/if}
						</section>
					{/snippet}
				</Block>
			{:else if id === 'lumieres'}
				<Block page="maison" {id} title="Lumières" size="S" bare>
					{#snippet children(_show, _size, box)}
						{@const lit = maisonState.hueRooms.filter((r) => r.lightsOn > 0)}
						<section class="card flex flex-col p-4 text-[12px]" class:fitted={!!box} style={fill(box)} aria-label="Lumières">
							<div class="mb-2 flex items-center justify-between gap-2">
								<h2 class="card-title">Lumières</h2>
								{#if maisonState.hueHomeGroup && lit.length}
									<button type="button" class="btn btn-secondary btn-sm" title="Éteindre toutes les lumières Hue de la maison" onclick={() => void hueGroup(maisonState.hueHomeGroup!, { on: false })}>Tout éteindre</button>
								{:else if maisonState.hueRooms.length}
									<span class="meta-xs">tout est éteint</span>
								{/if}
							</div>
							{#if maisonState.hueRooms.some((r) => r.groupId)}
								<ul class="lights">
									{#each maisonState.hueRooms.filter((r) => r.groupId) as r (r.id)}
										<li class="light" title="{r.name} · {r.lightsOn} lumière{r.lightsOn > 1 ? 's' : ''} allumée{r.lightsOn > 1 ? 's' : ''} sur {r.lights}{r.brightness !== null && r.on ? ` · ${r.brightness} %` : ''}">
											<Switch checked={r.on} label="{r.name} : allumer ou éteindre" onchange={(on) => void hueGroup(r.groupId!, { on })} />
											<span class="plug-name">{r.name}</span>
											<span class="meta-xs tabular">{r.lightsOn}/{r.lights}</span>
											{#if r.on && r.brightness !== null}
												<input type="range" class="light-dim" min="1" max="100" value={r.brightness} aria-label="Luminosité {r.name}" onchange={(e) => void hueGroup(r.groupId!, { brightness: Number((e.target as HTMLInputElement).value) })} />
											{/if}
										</li>
									{/each}
								</ul>
							{:else}
								<div class="flex flex-1 flex-col items-start justify-center gap-2">
									<p class="text-secondary">{maisonState.hue ? 'Aucune pièce avec des lumières sur le pont.' : 'Relie ton pont Philips Hue pour piloter les lumières pièce par pièce.'}</p>
									{#if !maisonState.hue}<button type="button" class="btn btn-accent btn-sm" data-panel-toggle onclick={() => (settingsOpen = true)}>Relier Hue</button>{/if}
								</div>
							{/if}
						</section>
					{/snippet}
				</Block>
			{:else if id === 'miele'}
				<Block page="maison" {id} title="Appareils Miele" size="S" bare>
					{#snippet children(_show, _size, box)}
						<section class="card flex flex-col p-4 text-[12px]" class:fitted={!!box} style={fill(box)} aria-label="Appareils Miele">
							<div class="mb-2 flex items-center justify-between gap-2">
								<h2 class="card-title">Appareils Miele</h2>
								<a href="/energie" class="meta-xs underline-offset-2 hover:underline" title="Compte Miele et commandes : Énergie › ⚙">Énergie</a>
							</div>
							{#if mieleState.devices.length}
								<ul class="space-y-1.5">
									{#each mieleState.devices as d (d.id)}
										<li class="flex items-baseline justify-between gap-2" title="{d.type}{d.program ? ` · ${d.program}` : ''}{d.phase ? ` · ${d.phase}` : ''}{d.kwh !== null ? ` · ${kwh(d.kwh)} jusqu’ici` : ''}{d.liters ? ` · ${d.liters} L` : ''}">
											<span class="min-w-0 truncate font-medium">{d.name}</span>
											<span class="tabular shrink-0" class:text-secondary={!isRunning(d)}>{isRunning(d) && d.remaining !== null ? `reste ${duration(d.remaining)}` : d.statusLabel}</span>
										</li>
									{/each}
								</ul>
							{:else}
								<p class="text-secondary">{mieleState.connected ? (mieleState.busy ? 'Lecture des appareils…' : 'Aucun appareil partagé') : 'Compte Miele à relier dans Énergie ⚙'}</p>
							{/if}
							{#if mieleCycles.length}
								<h3 class="meta-xs mt-3 mb-1">Derniers programmes</h3>
								<ul class="tabular space-y-0.5">
									{#each mieleCycles as c (c.device + c.start)}
										<li class="flex justify-between gap-2" title="{c.name}{c.program ? ` · ${c.program}` : ''}{c.liters ? ` · ${c.liters} L` : ''}{c.approximate ? ' · heures approximatives' : ''}">
											<span class="min-w-0 truncate">{dayShort(c.start)} · {c.name}</span>
											<span class="shrink-0 text-secondary">{c.kwh !== null ? `${kwh(c.kwh)} · ${formatEUR(c.kwh * tariff.kwh)}` : '—'}</span>
										</li>
									{/each}
								</ul>
							{/if}
						</section>
					{/snippet}
				</Block>
			{/if}
		{/each}
	</TileCanvas>
</div>

{#snippet ruleView(rule: DehumidifierRule)}
	{@const st = maisonState.ruleStatus[rule.id]}
	{@const live = maisonState.plugs[rule.plugUuid]}
	{@const room = maisonState.recent[rule.sensorId]?.at(-1)}
	{@const entries = entriesOf(rule)}
	{@const forced = rule.override && rule.override.until > now ? rule.override : null}
	{@const plugOn = st?.plugOn ?? live?.on ?? entries[0]?.on ?? null}
	{@const size = sizes[rule.id] ?? { w: 0, h: 0 }}
	{@const c = chartOf(rule, size.w, size.h)}
	{@const hp = c ? scrubPoint(c, scrub) : null}
	<div class="rule" class:rule-off={!rule.enabled}>
		<div class="rule-main">
			<div class="rule-line">
				<Switch checked={rule.enabled} label="Règle active" onchange={(on) => void ruleDo(() => updateRule(rule.id, { enabled: on }))} />
				<select class="input-surface rule-select" aria-label="Prise pilotée" value={rule.plugUuid} onchange={(e) => void ruleDo(() => updateRule(rule.id, { plugUuid: textOf(e) }))}>
					{#each meteredPlugs as p (p.uuid)}<option value={p.uuid}>{p.name}</option>{/each}
				</select>
				<span class="text-secondary">selon</span>
				<select class="input-surface rule-select" aria-label="Pièce mesurée" value={rule.sensorId} onchange={(e) => void ruleDo(() => updateRule(rule.id, { sensorId: textOf(e) }))}>
					{#each indoorSensors as x (x.id)}<option value={x.id}>{x.name}</option>{/each}
				</select>
				<span class="rule-now tabular" title="{plugName(rule.plugUuid)} {plugOn === null ? 'état inconnu' : plugOn ? 'allumée' : 'éteinte'}{st ? ` — Serveur à ${clock(st.at)} : ${st.reason ? reasonLabel(st.reason, rule) : '—'}${st.error ? ` (${st.error})` : ''}` : ''}{room ? `${st ? ' ;' : ' —'} ${sensorName(rule.sensorId)} mesuré ${age(room[0] * 60_000)}` : ''}">
					<b>{room?.[2] ?? '—'} %</b>
					<span class="on-mark" class:on-mark-on={plugOn === true}>{plugOn === null ? '?' : plugOn ? 'allumé' : 'éteint'}</span>
				</span>
			</div>
			{#if st?.error}<p class="meta-xs" style="color: var(--amber);" title="Dernier passage du serveur à {clock(st.at)}">La règle ne peut pas agir : {st.error}</p>{/if}
			<div class="rule-line tabular">
				<label class="rule-num">allume à <input type="number" min="31" max="95" class="input-surface" value={rule.onAt} aria-label="Allumer à partir de (%)" onchange={(e) => void ruleDo(() => updateRule(rule.id, { onAt: numberOf(e) }))} /> %</label>
				<label class="rule-num">éteint à <input type="number" min="25" max="93" class="input-surface" value={rule.offAt} aria-label="Éteindre à partir de (%)" onchange={(e) => void ruleDo(() => updateRule(rule.id, { offAt: numberOf(e) }))} /> %</label>
				<label class="rule-num" title="Durée minimale allumé, puis éteint : le compresseur ne repart pas aussitôt">au moins <input type="number" min="0" max="240" class="input-surface" value={rule.minOnMin} aria-label="Durée minimale allumé (min)" onchange={(e) => void ruleDo(() => updateRule(rule.id, { minOnMin: numberOf(e) }))} /> / <input type="number" min="0" max="240" class="input-surface" value={rule.minOffMin} aria-label="Durée minimale éteint (min)" onchange={(e) => void ruleDo(() => updateRule(rule.id, { minOffMin: numberOf(e) }))} /> min</label>
				<label class="rule-num" title="Heures creuses {slotLabel(offPeak[0])}–{slotLabel(offPeak[1])} — Hors de cette plage, la prise est éteinte">
					<input type="checkbox" checked={rule.offPeakOnly} onchange={(e) => void ruleDo(() => updateRule(rule.id, { offPeakOnly: (e.target as HTMLInputElement).checked, offPeak }))} />
					heures creuses {slotLabel(rule.offPeakOnly ? rule.offPeak[0] : offPeak[0])}–{slotLabel(rule.offPeakOnly ? rule.offPeak[1] : offPeak[1])}
				</label>
			</div>
			{#if sizes[rule.id]}
			<div class="chart-box" bind:clientWidth={sizes[rule.id]!.w} bind:clientHeight={sizes[rule.id]!.h}>
				{#if c}
					<svg
						width={size.w}
						height={size.h}
						role="img"
						aria-label="{sensorName(rule.sensorId)} : humidité des dernières 24 heures, plage {rule.offAt}–{rule.onAt} %, périodes où {plugName(rule.plugUuid)} a tourné"
						onpointermove={(e) => scrubChart(e, size.w)}
						onpointerleave={() => (scrub = null)}
					>
						{#each c.runs as r, i (i)}
							<rect class="run" x={r.x} y="4" width={r.w} height={size.h - PAD_B - 4} />
							<rect class="run-bar" x={r.x} y={size.h - PAD_B - 2} width={r.w} height="2" />
						{/each}
						<rect class="band" x={PAD_L} y={c.yOf(rule.onAt)} width={size.w - PAD_L - PAD_R} height={c.yOf(rule.offAt) - c.yOf(rule.onAt)} />
						<line class="limit" x1={PAD_L} x2={size.w - PAD_R} y1={c.yOf(rule.onAt)} y2={c.yOf(rule.onAt)} />
						<line class="limit" x1={PAD_L} x2={size.w - PAD_R} y1={c.yOf(rule.offAt)} y2={c.yOf(rule.offAt)} />
						<text class="axis" x={size.w - PAD_R + 4} y={c.yOf(rule.onAt) + 3}>{rule.onAt} %</text>
						<text class="axis" x={size.w - PAD_R + 4} y={c.yOf(rule.offAt) + 3}>{rule.offAt} %</text>
						{#each c.ticks as t (t.x)}<text class="axis" x={t.x} y={size.h - 3} text-anchor="middle">{t.label}</text>{/each}
						<path class="hum" d={c.path} />
						{#if hp}
							<line class="cross" x1={hp.x} x2={hp.x} y1="4" y2={size.h - PAD_B} />
							<circle class="dot" cx={hp.x} cy={hp.y} r="3.5" />
						{/if}
					</svg>
					{#if hp}
						<div class="tip tabular" style="left: {Math.min(hp.x + 8, size.w - 120)}px;">
							{clock(hp.m * 60_000)} · <b>{hp.h} %</b> · {runningAt(c, hp.x) ? 'allumé' : 'éteint'}
						</div>
					{/if}
				{:else if size.w >= 60}
					<p class="meta-xs">Pas encore de mesure de {sensorName(rule.sensorId)} ces 24 h.</p>
				{/if}
			</div>
			{/if}
			<div class="rule-line">
				<span class="legend-run" aria-hidden="true"></span><span class="meta-xs">a tourné</span>
				<span class="legend-band" aria-hidden="true"></span><span class="meta-xs">plage {rule.offAt}–{rule.onAt} %</span>
				<span class="ml-auto flex items-center gap-1">
					{#if forced}
						<span class="meta-xs tabular">forcé {forced.on ? 'allumé' : 'éteint'} jusqu’à {clock(forced.until)}</span>
						<button type="button" class="btn btn-secondary btn-sm" onclick={() => void ruleDo(() => forceRule(rule.id, null))}>Reprendre</button>
					{:else}
						<button type="button" class="btn btn-secondary btn-sm" title="Allumer deux heures quoi qu’il arrive" onclick={() => void ruleDo(() => forceRule(rule.id, true))}>Forcer allumé 2 h</button>
						<button type="button" class="btn btn-secondary btn-sm" title="Éteindre deux heures quoi qu’il arrive" onclick={() => void ruleDo(() => forceRule(rule.id, false))}>Forcer éteint 2 h</button>
					{/if}
					<button type="button" class="rule-x" aria-label="Supprimer la règle" title="Supprimer la règle (le journal reste)" onclick={() => void ruleDo(() => removeRule(rule.id))}>×</button>
				</span>
			</div>
		</div>
		<div class="rule-log">
			<h3 class="meta-xs mb-1">Journal</h3>
			{#if entries.length}
				<ol class="tabular">
					{#each entries as e (e.at + e.plug + e.reason)}
						<li title="{new Date(e.at).toLocaleString('fr-FR')} · {plugName(e.plug)} {e.on ? 'allumée' : 'éteinte'} · {reasonLabel(e.reason, rule)}{e.humidity !== null ? ` · ${e.humidity} %` : ''}" onpointerenter={() => (scrub = e.at / 60_000 >= dayFrom ? Math.floor(e.at / 60_000) : null)} onpointerleave={() => (scrub = null)}>
							<span class="log-when">{logWhen(e.at)}</span>
							<span class="on-mark" class:on-mark-on={e.on}>{e.on ? 'allumé' : 'éteint'}</span>
							<span class="log-why">{e.humidity !== null ? `${e.humidity} %` : ''}{e.reason !== 'humid' && e.reason !== 'dry' ? `${e.humidity !== null ? ' · ' : ''}${reasonLabel(e.reason, rule)}` : ''}</span>
						</li>
					{/each}
				</ol>
			{:else}
				<p class="meta-xs">Aucune bascule pour l’instant.</p>
			{/if}
		</div>
	</div>
{/snippet}

{#snippet spark(r: Room, at: ClimatePoint | null)}
	{@const chart = roomCharts[r.id]}
	{#if chart?.temp}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="spark-box" style="--temp: {homeColor};" onpointermove={r.outdoor ? scrubOver : undefined} onpointerleave={r.outdoor ? () => (scrub = null) : undefined}>
			<svg class="spark" viewBox="0 0 100 {SPARK_H}" preserveAspectRatio="none" role="img" aria-label="{r.name} : température des dernières 24 heures"><path d={chart.temp} vector-effect="non-scaling-stroke" /></svg>
			{#if r.outdoor && scrub !== null}<i class="scrub-line" style="left: {xOf(at?.[0] ?? scrub)}%;" aria-hidden="true"></i>{/if}
			{#if at && at[1] !== null && chart.scale}
				<i class="scrub-dot" style="left: {xOf(at[0])}%; top: {(tempY(at[1], chart.scale) / SPARK_H) * 100}%;" aria-hidden="true"></i>
			{:else if chart.end && scrub === null}
				<i class="spark-end" style="left: {chart.end.x}%; top: {chart.end.y}%;" aria-hidden="true"></i>
			{/if}
		</div>
	{/if}
{/snippet}

{#snippet switchbotForm()}
	<form class="flex flex-wrap items-center gap-2" onsubmit={submitSwitchbot} title="Testés sur la liste de tes appareils — Puis rangés dans le trousseau du système, jamais dans le navigateur">
		<input type="password" class="input-surface min-w-0 flex-1 !px-2 !py-1 text-xs" placeholder="Jeton" autocomplete="off" spellcheck="false" aria-label="Jeton SwitchBot" bind:value={token} />
		<input type="password" class="input-surface min-w-0 flex-1 !px-2 !py-1 text-xs" placeholder="Clé secrète" autocomplete="off" aria-label="Clé secrète SwitchBot" bind:value={secret} />
		<button type="submit" class="btn btn-accent btn-sm" disabled={saving || !token.trim() || !secret.trim()}>{saving ? 'Test…' : 'Relier'}</button>
	</form>
{/snippet}

<style>
	.icon-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 26px;
		height: 26px;
		border-radius: 6px;
		border: 1px solid var(--border);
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

	.icon-btn:hover:not(:disabled),
	.icon-on {
		color: var(--text);
		background-color: var(--surface-2);
	}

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

	.fitted {
		container-type: size;
		overflow: hidden;
	}

	/* On a phone the cards are not held in tiles: their own width still decides the layout */
	section.card:not(.fitted) {
		container-type: inline-size;
	}

	.rooms {
		display: grid;
		flex: 1;
		min-height: 0;
		grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
		grid-auto-rows: minmax(96px, 1fr);
		gap: 8px;
	}

	@container (max-width: 520px) {
		.rooms {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}

	.outdoor {
		display: grid;
		grid-template-columns: auto auto auto minmax(60px, 1fr);
		align-items: center;
		gap: 4px 12px;
		margin-bottom: 8px;
		padding: 0 2px 8px;
		border-bottom: 1px dashed var(--hairline);
	}

	.outdoor .spark-box {
		flex: none;
		height: 18px;
		margin: 0;
	}

	.out-range {
		position: relative;
		min-width: 4.5rem;
	}

	.ghost {
		visibility: hidden;
	}

	.out-when {
		position: absolute;
		top: 0;
		left: 0;
		white-space: nowrap;
	}

	.out-now {
		min-width: 6.25rem;
		font-size: 13px;
		color: var(--text-2);
	}

	@container (max-width: 520px) {
		.outdoor {
			grid-template-columns: auto auto minmax(60px, 1fr);
		}

		.out-range {
			grid-row: 2;
			grid-column: 1 / -1;
			white-space: nowrap;
		}
	}

	.out-now b {
		font-size: 15px;
		font-weight: 600;
		color: var(--text);
	}

	.room {
		position: relative;
		display: flex;
		flex-direction: column;
		min-width: 0;
		overflow: hidden;
		padding: 8px 10px 6px;
		border: 1px solid var(--hairline);
		border-radius: 6px;
		isolation: isolate;
	}

	/* The humidity gauge starts under the figures, so its curve never crosses them */
	.gauge {
		position: absolute;
		inset: 72px 0 0;
		z-index: -1;
	}

	.water {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}

	.water-fill {
		fill: color-mix(in srgb, var(--accent) 9%, transparent);
	}

	.water-line {
		fill: none;
		stroke: color-mix(in srgb, var(--accent) 55%, transparent);
		stroke-width: 1.25;
		stroke-linejoin: round;
	}

	.band-label {
		position: absolute;
		right: 6px;
		padding-bottom: 1px;
		font-size: 10px;
		line-height: 1;
		color: var(--text-2);
	}
	/* The gauge is too short there for its own label: the band stays in the tooltip */
	@container (max-width: 520px) {
		.band-label {
			display: none;
		}
	}


	.scrub-line {
		position: absolute;
		top: 0;
		bottom: 0;
		z-index: -1;
		width: 1px;
		background-color: color-mix(in srgb, var(--text) 32%, transparent);
		pointer-events: none;
	}

	.scrub-dot,
	.spark-end {
		position: absolute;
		width: 7px;
		height: 7px;
		margin: -3.5px 0 0 -3.5px;
		border-radius: 50%;
		background-color: var(--temp, var(--text));
		box-shadow: 0 0 0 1.5px var(--surface);
		pointer-events: none;
	}

	.water-dot {
		background-color: var(--accent);
	}

	.room-head {
		display: flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
	}

	.room-name {
		min-width: 0;
		overflow: hidden;
		font-size: 11px;
		font-weight: 500;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.room-now {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 6px;
		margin-top: 4px;
	}

	.room-temp {
		font-size: 22px;
		font-weight: 600;
		line-height: 1.1;
		letter-spacing: -0.02em;
	}

	.room-hum {
		font-size: 14px;
		font-weight: 500;
	}

	.room-unit {
		font-size: 11px;
		color: var(--text-2);
	}

	.room-range {
		display: flex;
		justify-content: space-between;
		gap: 6px;
		margin-top: 1px;
		white-space: nowrap;
		min-height: 15px;
	}

	.room-stale .room-temp,
	.room-stale .room-hum {
		color: var(--text-2);
	}

	.rule {
		display: grid;
		flex: 1;
		min-height: 0;
		grid-template-columns: minmax(0, 1fr) 210px;
		gap: 12px;
	}

	.rule + .rule {
		margin-top: 12px;
		padding-top: 12px;
		border-top: 1px solid var(--hairline);
	}

	@container (max-width: 560px) {
		.rule {
			grid-template-columns: minmax(0, 1fr);
		}

		.rule-log {
			max-height: 120px;
		}
	}

	.rule-off .chart-box,
	.rule-off .rule-num {
		opacity: 0.55;
	}

	.rule-main {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
		min-height: 0;
	}

	.rule-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 10px;
	}

	.rule-select {
		max-width: 150px;
		padding: 1px 6px !important;
		font-size: 12px;
	}

	.rule-num {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--text-2);
	}

	.rule-num input[type='number'] {
		width: 44px;
		padding: 0 4px !important;
		font-size: 12px;
		text-align: right;
		color: var(--text);
	}

	.rule-now {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
		margin-left: auto;
	}

	.rule-now b {
		font-size: 15px;
		font-weight: 600;
	}

	.on-mark {
		font-size: 11px;
		color: var(--text-2);
	}

	.on-mark-on {
		color: var(--accent);
		font-weight: 500;
	}

	.rule-x,
	.plug-x {
		width: 22px;
		height: 22px;
		border-radius: 6px;
		font-size: 15px;
		line-height: 1;
		color: var(--text-2);
	}

	.rule-x:hover,
	.plug-x:hover {
		color: var(--text);
		background-color: var(--surface-2);
	}

	.chart-box {
		position: relative;
		flex: 1;
		min-height: 70px;
	}

	.chart-box svg,
	.chart-box p {
		position: absolute;
		inset: 0;
		touch-action: none;
	}

	.run {
		fill: color-mix(in srgb, var(--accent) 9%, transparent);
	}

	.run-bar,
	.legend-run {
		fill: var(--accent);
		background-color: var(--accent);
	}

	.band,
	.legend-band {
		fill: color-mix(in srgb, var(--text) 4%, transparent);
		background-color: color-mix(in srgb, var(--text) 8%, transparent);
	}

	.legend-run,
	.legend-band {
		display: inline-block;
		width: 10px;
		height: 6px;
		margin-right: -6px;
		border-radius: 2px;
	}

	.limit {
		stroke: var(--text-2);
		stroke-width: 1;
		stroke-dasharray: 3 3;
		opacity: 0.6;
	}

	.axis {
		font-size: 10px;
		fill: var(--text-2);
	}

	.hum {
		fill: none;
		stroke: var(--text);
		stroke-width: 2;
		stroke-linejoin: round;
		stroke-linecap: round;
	}

	.cross {
		stroke: var(--text-2);
		stroke-width: 1;
	}

	.dot {
		fill: var(--text);
		stroke: var(--surface);
		stroke-width: 2;
	}

	.tip {
		position: absolute;
		top: 2px;
		padding: 2px 6px;
		border: 1px solid var(--hairline);
		border-radius: 6px;
		background-color: var(--surface);
		font-size: 11px;
		white-space: nowrap;
		pointer-events: none;
	}

	.rule-log {
		display: flex;
		flex-direction: column;
		min-height: 0;
		overflow: hidden;
		padding-left: 12px;
		border-left: 1px solid var(--hairline);
	}

	.rule-log ol {
		min-height: 0;
		overflow: auto;
	}

	.rule-log li {
		display: grid;
		grid-template-columns: auto auto minmax(0, 1fr);
		gap: 6px;
		align-items: baseline;
		padding: 1px 0;
		white-space: nowrap;
	}

	.log-when {
		min-width: 34px;
	}

	.log-why {
		overflow: hidden;
		font-size: 11px;
		color: var(--text-2);
		text-overflow: ellipsis;
	}

	.plugs {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.lights {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.light {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 2px 10px;
	}

	.light-dim {
		grid-column: 2 / -1;
		width: 100%;
		height: 14px;
		accent-color: var(--accent);
	}

	.plug {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 2px 10px;
	}

	.plug-name {
		min-width: 0;
		overflow: hidden;
		font-weight: 500;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.plug-w {
		font-size: 14px;
		font-weight: 600;
		text-align: right;
	}

	.plug-day {
		grid-column: 2 / 4;
		font-size: 11px;
		color: var(--text-2);
	}

	.plug-strip {
		grid-column: 2 / 4;
		width: 100%;
		height: 4px;
		border-radius: 2px;
		background-color: var(--surface-2);
	}

	.plug-strip rect {
		fill: var(--accent);
	}

	.spark-box {
		position: relative;
		flex: 1 1 24px;
		min-height: 24px;
		max-height: 56px;
		margin: auto -10px 0;
	}

	.spark {
		display: block;
		width: 100%;
		height: 100%;
		overflow: visible;
	}

	.spark path {
		fill: none;
		stroke: var(--temp, var(--text));
		stroke-width: 2;
		stroke-linejoin: round;
		stroke-linecap: round;
	}
</style>
