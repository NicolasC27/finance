<script lang="ts">
	import { untrack } from 'svelte';
	import { formatEUR } from '$lib/sensitiveFormat';
	import { smoothPath } from '$lib/data';
	import { modal } from '$lib/actions/modal';
	import { standbyYear } from '$lib/standby';
	import { dayProfile, isOffPeak, offPeakCheck, type HomeEquipment } from '$lib/linky';
	import { USES, USE_LABELS, splitUses, validDay, type PlugDay, type Use } from '$lib/energyUses';

	/**
	 * « Ta journée »: the 48 half hours of the period's average day, or of one day stepped with ‹ ›,
	 * stacked by estimated use (standby and cold, hot water, heating, washing, cooking, the rest) over
	 * the off-peak band, the peak labelled. Hover (or ← → once focused) moves a crosshair with a small
	 * tooltip; a click (Enter) opens that half hour in a centred popup, a drag a time range: power or
	 * kWh, cost at the tariff, share of the day and what is probably running. Below, the uses of the
	 * period with their share and yearly cost, then the peak and the off-peak share (the offer verdict
	 * itself lives in « Repères »).
	 * Given the `height` of its tile, the uses fold into two columns (yearly cost in the tooltip), then
	 * leave the room to the chart when even that does not fit.
	 */

	let {
		curve,
		from,
		to,
		offPeak,
		kwhPrice,
		home,
		warm,
		temps,
		height = null,
		show = null,
		measured = undefined,
		plugs = undefined,
		standbyNow = null,
		subscriptionDay = null
	}: {
		curve: Record<string, number[]>;
		from: string;
		to: string;
		offPeak: [number, number];
		kwhPrice: number;
		home: HomeEquipment;
		/** heatingReference of the whole curve (null without electric heating). */
		warm: number[] | null;
		/** Daily mean outdoor °C, shown for the day or as the period's mean. */
		temps: Record<string, number>;
		/** Height of the tile in px when the page fits the window (null: natural height). */
		height?: number | null;
		/** Day asked from elsewhere on the page (the consumption calendar): shown when its curve exists; a new `n` asks again. */
		show?: { day: string; n: number } | null;
		/** Measured appliance W per half hour of a day (Miele cycles), null on a day without any. */
		measured?: (day: string) => number[] | null;
		/** The metered plugs (Maison) on a day: W of their logged half hours (null when not logged), their energy, and each plug (`by`, for the per-appliance lines). */
		plugs?: (day: string) => { slots: number[] | null; kwh: number; by: PlugDay[] } | null;
		/** Standby of the last nights once it has risen (W, first night of the step): the period's « Veille et froid » a year is costed at it. */
		standbyNow?: { watts: number; since: string } | null;
		/** Electricity subscription per day (€): added to a day's euros, said apart. */
		subscriptionDay?: number | null;
	} = $props();

	const uid = $props.id();
	let plotHeight = $state(0);
	const H = $derived(Math.max(112, Math.round(plotHeight)));
	const TOP = 16;
	const dayKeys = $derived(
		Object.keys(curve)
			.filter((d) => d >= from && d <= to && validDay(curve[d]!))
			.sort()
	);
	const periodCurve = $derived(Object.fromEntries(dayKeys.map((d) => [d, curve[d]!])));
	const profile = $derived(dayProfile(periodCurve, from, to));
	const check = $derived(offPeakCheck(periodCurve, from, to, offPeak));
	const split = $derived(
		splitUses(
			Object.values(periodCurve),
			offPeak,
			home,
			warm,
			dayKeys.map((d) => measured?.(d)),
			false,
			dayKeys.map((d) => plugs?.(d))
		)
	);
	const period = $derived(`${from}|${to}`);
	let picked = $state<{ day: string; period: string } | null>(null);
	$effect(() => {
		const asked = show;
		if (asked) untrack(() => (picked = { day: asked.day, period }));
	});
	const pickedDay = $derived(picked?.period === period ? picked.day : null);
	const day = $derived(pickedDay && dayKeys.includes(pickedDay) ? pickedDay : null);
	const dayAt = $derived(day ? dayKeys.indexOf(day) : dayKeys.length);
	const series = $derived(day ? curve[day]! : (profile?.slots ?? []));
	const shownSplit = $derived(day && split ? splitUses([curve[day]!], offPeak, { ...home, hotWater: split.water ? 'electric' : (home.hotWater ?? 'gas') }, warm, [measured?.(day)], false, [plugs?.(day)]) : split);
	const total = $derived(series.reduce((s, w) => s + w, 0));
	const outside = $derived.by(() => {
		if (day) return temps[day] ?? null;
		const known = dayKeys.map((d) => temps[d]).filter((t): t is number => t !== undefined);
		return known.length ? known.reduce((s, t) => s + t, 0) / known.length : null;
	});
	const peakSlot = $derived(series.reduce((best, w, i) => (w > series[best]! ? i : best), 0));
	const standby = $derived(profile?.standby ?? 0);
	/** kWh of the list under the chart: the shown day's (or the period's), each metered appliance on its own line. */
	const listKwh = $derived(shownSplit ? USES.reduce((s, u) => s + shownSplit.kwh[u], 0) : 0);
	/** Appliances under this share of the energy are grouped in « Autres prises ». */
	const SMALL_PLUG = 0.02;
	const breakdown = $derived.by(() => {
		const s = shownSplit;
		if (!s || !listKwh) return [];
		const out: { key: string; use: Use; label: string; kwh: number; plug: boolean; share: number | null; cover?: number }[] = [];
		for (const u of USES) {
			if (u === 'plugs' && s.plugs.length) {
				let small = 0;
				for (const p of s.plugs) {
					if (p.kwh >= SMALL_PLUG * listKwh) out.push({ key: `plug-${p.id}`, use: u, label: p.name, kwh: p.kwh, plug: true, ...plugShare(p.id, p.kwh) });
					else small += p.kwh;
				}
				if (small > 0.005 * listKwh) out.push({ key: 'plug-others', use: u, label: 'Autres prises', kwh: small, plug: true, share: day ? small / listKwh : null });
			} else if (s.kwh[u] > 0.005 * listKwh) out.push({ key: u, use: u, label: USE_LABELS[u], kwh: s.kwh[u], plug: u === 'plugs', share: s.kwh[u] / listKwh });
		}
		const rank = (r: (typeof out)[number]) => (r.use === 'misc' ? 2 : r.plug || (r.use === 'washing' && s.measuredDays) ? 0 : 1);
		return out.sort((a, b) => rank(a) - rank(b) || b.kwh - a.kwh);
	});
	const topKwh = $derived(Math.max(0, ...breakdown.map((r) => r.kwh)) || 1);
	/**
	 * Over a period, a plug's share is taken on the days it logged (as Appareils does) and only once
	 * it logged PLUG_COVER of the period's curve days; on a day, its share of that day.
	 */
	const PLUG_COVER = 0.8;
	const plugDays = $derived.by(() => {
		const m = new Map<string, { days: number; homeKwh: number }>();
		if (day || !plugs) return m;
		for (const d of dayKeys) {
			const homeKwh = curve[d]!.reduce((t, w) => t + w, 0) / 2000;
			for (const p of plugs(d)?.by ?? []) {
				if (!(p.kwh >= 0)) continue;
				const e = m.get(p.id) ?? { days: 0, homeKwh: 0 };
				e.days++;
				e.homeKwh += homeKwh;
				m.set(p.id, e);
			}
		}
		return m;
	});
	function plugShare(id: string, plugKwh: number): { share: number | null; cover?: number } {
		if (day) return { share: listKwh ? plugKwh / listKwh : null };
		const e = plugDays.get(id);
		const cover = e ? e.days / Math.max(1, dayKeys.length) : 0;
		return { share: e && cover >= PLUG_COVER && e.homeKwh > 0 ? Math.min(1, plugKwh / e.homeKwh) : null, cover };
	}
	/** Smallest plot height (CSS min-height of .grow-plot). */
	const MIN_PLOT = 112;
	let section = $state<HTMLElement | null>(null);
	/**
	 * Height of the card around the plot and the uses (padding, header, hour axis, footer), measured
	 * in a fixed tile: it does not depend on how the uses show, so their choice cannot swing.
	 */
	let chrome = $state<number | null>(null);
	$effect(() => {
		if (height === null || !section) {
			chrome = null;
			return;
		}
		const el = section;
		const px = (v: string) => Number.parseFloat(v) || 0;
		const measure = () => {
			const own = getComputedStyle(el);
			let h = px(own.paddingTop) + px(own.paddingBottom);
			for (const c of el.children) {
				if (!(c instanceof HTMLElement) || c.classList.contains('grow-plot') || c.classList.contains('uses')) continue;
				const s = getComputedStyle(c);
				h += c.offsetHeight + px(s.marginTop) + px(s.marginBottom);
			}
			const next = Math.round(h);
			if (next !== chrome) chrome = next;
		};
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		requestAnimationFrame(measure);
		return () => ro.disconnect();
	});
	const usesLayout = $derived.by((): 'list' | 'grid' | 'none' => {
		if (height === null || chrome === null) return 'list';
		const room = height - chrome - MIN_PLOT;
		const rows = breakdown.length + (subscriptionDay ? 1 : 0);
		if (room >= 60 + 21 + rows * 23) return 'list';
		return room >= 21 + Math.ceil(rows / 2) * 19 ? 'grid' : 'none';
	});

	let width = $state(0);
	const W = $derived(width || 480);
	const yMax = $derived.by(() => {
		const top = Math.max(1, standby, ...series) * 1.08;
		const tick = [50, 100, 200, 250, 500, 1000, 1500, 2000, 2500, 5000, 10000].find((s) => s * 2 >= top) ?? Math.ceil(top / 2000) * 1000;
		return tick * 2;
	});
	const x = (i: number) => ((i + 0.5) * W) / 48;
	const y = (w: number) => TOP + (1 - w / yMax) * (H - TOP - 1);
	const pathOf = (values: readonly number[]) => smoothPath([[0, y(values[0]!)], ...values.map((w, i) => [x(i), y(w)] as [number, number]), [W, y(values.at(-1)!)]], 0.16);
	const line = $derived(series.length ? pathOf(series) : '');
	/** Area under each running total of the uses, top layer first so each lower one paints over it. */
	const layers = $derived.by(() => {
		if (!shownSplit || !series.length) return [];
		const sum = shownSplit.slots;
		const scale = series.map((w, i) => {
			const t = USES.reduce((s, u) => s + sum[u][i]!, 0);
			return t > 0 ? w / t : 0;
		});
		const running = Array.from({ length: 48 }, () => 0);
		const out: { use: Use; d: string }[] = [];
		for (const use of USES) {
			sum[use].forEach((w, i) => (running[i] = running[i]! + w * scale[i]!));
			if (sum[use].some((w) => w > 0)) out.push({ use, d: `${pathOf(running)} L${W},${H} L0,${H} Z` });
		}
		return out.reverse();
	});
	const bands = $derived.by(() => {
		const out: [number, number][] = [];
		for (let i = 0; i < 48; i++) {
			if (!isOffPeak(i, offPeak)) continue;
			const last = out.at(-1);
			if (last && last[1] === i) last[1] = i + 1;
			else out.push([i, i + 1]);
		}
		return out;
	});

	let hover = $state<number | null>(null);
	/** Half hours [first, last] being dragged over. */
	let drag = $state<[number, number] | null>(null);
	/** Opened range: first half hour and length, midnight crossed when moved past it. */
	let opened = $state<{ start: number; n: number } | null>(null);
	const openedHalfHours = $derived(opened ? Array.from({ length: opened.n }, (_, k) => (opened!.start + k) % 48) : []);
	/** Metered appliances in the opened half hours of the shown day, from the W their plugs logged. */
	const openedPlugs = $derived(
		day ? (plugs?.(day)?.by ?? []).flatMap((p) => (p.slots ? [{ name: p.name, kwh: openedHalfHours.reduce((t, i) => t + p.slots![i]! / 2000, 0) }] : [])).filter((p) => p.kwh >= 0.01) : []
	);
	let plot = $state<HTMLDivElement | null>(null);
	const tipWidth = $derived(drag && drag[0] !== drag[1] ? 168 : 124);
	const tipLeft = $derived(hover === null ? 0 : Math.min(Math.max(0, x(hover) - tipWidth / 2), W - tipWidth));
	const marked = $derived.by((): [number, number][] => {
		if (drag) return [[Math.min(drag[0], drag[1]), Math.max(drag[0], drag[1])]];
		if (!opened) return [];
		const end = opened.start + opened.n - 1;
		return end < 48 ? [[opened.start, end]] : [[opened.start, 47], [0, end - 48]];
	});

	const slotLabel = (i: number) => `${Math.floor(i / 2)} h ${i % 2 ? '30' : '00'}`;
	const watts = (w: number) => (w >= 1000 ? `${(w / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} kW` : `${Math.round(w)} W`);
	const kwh = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: n < 10 ? 2 : 1 })} kWh`;
	const pct = (n: number) => `${Math.round(n * 100)} %`;
	const span = (slots: number) => (slots === 1 ? '30 min' : `${Math.floor(slots / 2)} h${slots % 2 ? ' 30' : ''}`);
	const yearly = (k: number) => `${Math.round(k * kwhPrice).toLocaleString('fr-FR')} €`;
	/** kWh a year of the period's « Veille et froid »: its own mean, or the risen standby when the period reaches the step and it is higher. */
	const baseYear = (k: number, days: number) => standbyYear(k, days, standbyNow, to).kwh;
	const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
	const dayName = (iso: string) => dayFmt.format(new Date(`${iso}T12:00:00`));

	function slotAt(clientX: number): number {
		const r = plot?.getBoundingClientRect();
		if (!r || !r.width) return 0;
		return Math.min(47, Math.max(0, Math.floor(((clientX - r.left) / r.width) * 48)));
	}

	function release() {
		if (!drag) return;
		opened = { start: Math.min(drag[0], drag[1]), n: Math.abs(drag[1] - drag[0]) + 1 };
		drag = null;
	}

	/** Moves the opened range by whole half hours, round midnight. */
	function shiftOpened(delta: number) {
		if (opened) opened = { start: (opened.start + delta + 48) % 48, n: opened.n };
	}

	/** ← → walk the half hours (the page keeps its own arrows for the months), Home/End jump, Enter opens. */
	function onKey(e: KeyboardEvent) {
		if (e.altKey || e.ctrlKey || e.metaKey) return;
		const at = hover ?? peakSlot;
		const next = e.key === 'ArrowLeft' ? at - 1 : e.key === 'ArrowRight' ? at + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? 47 : null;
		if (next !== null) {
			e.preventDefault();
			hover = Math.min(47, Math.max(0, next));
		} else if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			opened = { start: at, n: 1 };
		}
	}

	/** Steps through the days of the period; past the last day comes the average day again. */
	function stepDay(delta: number) {
		const i = dayAt + delta;
		const next = i >= dayKeys.length ? null : dayKeys[Math.max(0, i)];
		picked = next ? { day: next, period } : null;
	}
</script>

<section bind:this={section} class="card flex h-full flex-col p-4 text-[12px]" aria-label="Ta journée">
	<div class="mb-2 flex items-center justify-between gap-2">
		<h2 class="meta-xs" title="Clic : une demi-heure · glisse : une plage horaire">Ta journée{#if day && total}<span class="tabular text-[var(--text)]" title={subscriptionDay ? `Conso ${formatEUR((total / 2000) * kwhPrice)} + abonnement ${formatEUR(subscriptionDay)}` : undefined}>&nbsp;· {kwh(total / 2000)} · {formatEUR((total / 2000) * kwhPrice + (subscriptionDay ?? 0))}</span>{#if subscriptionDay}<span class="tabular">&nbsp;dont abo {formatEUR(subscriptionDay)}</span>{/if}{/if}{#if outside !== null}<span class="tabular" title={day ? 'Température moyenne dehors ce jour-là' : 'Température moyenne dehors sur les jours de la période'}>&nbsp;· {outside.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} °C</span>{/if}</h2>
		{#if profile}
			<div class="stepper" role="group" aria-label="Jour affiché">
				<button type="button" class="step" disabled={dayAt === 0} aria-label="Jour précédent" title="Jour précédent" onclick={() => stepDay(-1)}>‹</button>
				<button type="button" class="step-label tabular" title={day ? 'Revenir à la journée moyenne' : `Moyenne des ${profile.days} jours complets de la période`} onclick={() => (picked = null)}>{day ? dayName(day) : `Moyenne · ${profile.days} j`}</button>
				<button type="button" class="step" disabled={!day} aria-label="Jour suivant" title={day === dayKeys.at(-1) ? 'Journée moyenne' : 'Jour suivant'} onclick={() => stepDay(1)}>›</button>
			</div>
		{/if}
	</div>
	{#if profile}
		<div class="grow-plot relative" bind:clientWidth={width} bind:clientHeight={plotHeight}>
			{#if hover !== null && !opened}
				<div class="tip tabular" class:tip-wide={drag && drag[0] !== drag[1]} style="left: {tipLeft}px;" aria-hidden="true">
					<span class="text-secondary">{drag && drag[0] !== drag[1] ? `${slotLabel(Math.min(drag[0], drag[1]))} → ${slotLabel(Math.max(drag[0], drag[1]) + 1 === 48 ? 0 : Math.max(drag[0], drag[1]) + 1)}` : slotLabel(hover)}</span>
					<b>{drag && drag[0] !== drag[1] ? kwh(series.slice(Math.min(drag[0], drag[1]), Math.max(drag[0], drag[1]) + 1).reduce((s, w) => s + w, 0) / 2000) : watts(series[hover]!)}</b>
				</div>
			{/if}
			<div
				bind:this={plot}
				class="plot"
				role="slider"
				tabindex="0"
				aria-label="Puissance par demi-heure, de minuit à minuit : flèches pour parcourir, Entrée pour le détail ; à la souris, glisse pour une plage"
				aria-valuemin={0}
				aria-valuemax={47}
				aria-valuenow={hover ?? peakSlot}
				aria-valuetext="{slotLabel(hover ?? peakSlot)} : {watts(series[hover ?? peakSlot] ?? 0)}"
				onpointerdown={(e) => {
					if (e.button !== 0) return;
					(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
					const s = slotAt(e.clientX);
					drag = [s, s];
				}}
				onpointerup={release}
				onpointercancel={() => (drag = null)}
				onlostpointercapture={() => (drag = null)}
				onpointermove={(e) => {
					hover = slotAt(e.clientX);
					if (drag) drag = [drag[0], hover];
				}}
				onpointerleave={() => (hover = null)}
				onfocus={(e) => {
					if ((e.currentTarget as HTMLElement).matches(':focus-visible')) hover ??= peakSlot;
				}}
				onblur={() => (hover = null)}
				onkeydown={onKey}
			>
				<svg width="100%" height={H} viewBox="0 0 {W} {H}" preserveAspectRatio="none" aria-hidden="true">
					<defs>
						<clipPath id="{uid}-clip"><rect x="0" y="0" width={W} height={H} /></clipPath>
					</defs>
					{#each bands as [a, b] (a)}
						<rect x={(a * W) / 48} y="0" width={((b - a) * W) / 48} height={H} class="band" />
						{#if ((b - a) * W) / 48 > 28}<text x={((a + b) / 2) * (W / 48)} y="10" class="band-label" text-anchor="middle">creuses</text>{/if}
					{/each}
					{#each [yMax / 2, yMax] as g (g)}
						<line x1="0" x2={W} y1={y(g)} y2={y(g)} class="grid" />
						<text x="3" y={y(g) + 10} class="axis">{watts(g)}</text>
					{/each}
					<g clip-path="url(#{uid}-clip)">
						{#each layers as l (l.use)}
							<path d={l.d} class="layer use-{l.use}" />
						{/each}
						<path d={line} class="line" />
					</g>
					{#each marked as [a, b] (a)}
						<rect x={(a * W) / 48} y="0" width={((b - a + 1) * W) / 48} height={H} class="marked" />
					{/each}
					{#if hover === null || drag}
						<circle cx={x(peakSlot)} cy={y(series[peakSlot]!)} r="3" class="dot" />
						<text x={Math.min(W - 18, Math.max(18, x(peakSlot)))} y={Math.max(9, y(series[peakSlot]!) - 6)} class="peak-label" text-anchor="middle">{watts(series[peakSlot]!)}</text>
					{:else}
						<line x1={x(hover)} x2={x(hover)} y1="0" y2={H} class="cross" />
						<circle cx={x(hover)} cy={y(series[hover]!)} r="4" class="dot" />
					{/if}
				</svg>
			</div>
		</div>
		<div class="axis-row tabular" aria-hidden="true"><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span><span>24 h</span></div>
		{#if shownSplit && listKwh > 0 && usesLayout !== 'none'}
			{@const s = shownSplit}
			<ul class="uses mt-auto" class:uses-grid={usesLayout === 'grid'} aria-label={day ? 'Usages de la journée' : 'Usages estimés de la période'}>
				{#each breakdown as r (r.key)}
					{@const risen = !day && r.use === 'base' && standbyYear(r.kwh, s.days, standbyNow, to).risen}
					<li title="{r.label} : {kwh(r.kwh)}{day ? ' ce jour' : ` sur ${s.days} j, ≈ ${yearly(r.use === 'base' ? baseYear(r.kwh, s.days) : (r.kwh / s.days) * 365)} par an`} — {r.plug ? `Relevé par sa prise Meross${r.cover !== undefined && r.cover < PLUG_COVER ? ` ${Math.round(r.cover * dayKeys.length)} j sur ${dayKeys.length} : pas de part fiable` : ''}` : r.use === 'washing' && s.measuredDays ? `Mesuré par Miele ${s.measuredDays} j sur ${s.days}, estimé les autres jours` : 'Estimé d’après la courbe et ton logement (⚙)'}{risen ? ` ; veille ${watts(standbyNow!.watts)} depuis le ${dayName(standbyNow!.since)}, plus haute que la moyenne` : ''}">
						<span class="use-name"><span class="use-key use-{r.use}"></span>{r.label}{#if r.use === 'washing' && s.measuredDays}<span class="text-secondary">{' · Miele'}</span>{/if}</span>
						<span class="running-bar"><span class="use-{r.use}" style="width: {(r.kwh / topKwh) * 100}%;"></span></span>
						<b class="tabular">{r.share !== null ? pct(r.share) : ''}</b>
						<span class="meta-xs tabular whitespace-nowrap text-right">{risen ? '↑ ' : ''}≈ {day ? formatEUR(r.kwh * kwhPrice) : `${yearly(r.use === 'base' ? baseYear(r.kwh, s.days) : (r.kwh / s.days) * 365)}/an`}</span>
					</li>
				{/each}
				{#if subscriptionDay}
					<li title="Abonnement électricité — Prix fixe du contrat réparti par jour, hors courbe">
						<span class="use-name"><span class="use-key use-sub"></span>Abonnement</span>
						<span class="running-bar invisible"></span>
						<b></b>
						<span class="meta-xs tabular text-right">≈ {day ? formatEUR(subscriptionDay) : `${Math.round(subscriptionDay * 365).toLocaleString('fr-FR')} €/an`}</span>
					</li>
				{/if}
			</ul>
		{/if}
		<p class="meta-xs tabular mt-2">
			Pic <b class="text-[var(--text)]">{watts(series[peakSlot] ?? 0)}</b> à {slotLabel(peakSlot)}
			{#if check}
				<span title="Conso en heures creuses, {slotLabel(offPeak[0])} → {slotLabel(offPeak[1])} — Sur {check.days} jours ; plage réglable dans ⚙">· HC <b class="text-[var(--text)]">{pct(check.share)}</b></span>
			{/if}
		</p>
	{:else}
		<p class="meta-xs">
			{Object.keys(curve).length
				? 'Pas de courbe sur cette période : choisis des mois plus récents sur la frise.'
				: 'Pas encore de courbe : active la collecte horaire dans ton espace client Enedis (gestion de mes données). Les demi-heures arrivent le lendemain, sans retour en arrière.'}
		</p>
	{/if}
</section>

{#if opened && profile}
	{@const a = opened.start}
	{@const n = opened.n}
	{@const slice = openedHalfHours.map((i) => series[i]!)}
	{@const e = slice.reduce((s, w) => s + w, 0) / 2000}
	{@const offCount = openedHalfHours.filter((i) => isOffPeak(i, offPeak)).length}
	<div
		class="dialog-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
		role="presentation"
		onclick={(ev) => {
			if (ev.target === ev.currentTarget) opened = null;
		}}
	>
		<div
			class="dialog-panel dialog-grow card w-full max-w-[340px] p-4 text-[12px]"
			role="dialog"
			aria-modal="true"
			aria-label="De {slotLabel(a)} à {slotLabel((a + n) % 48)}"
			tabindex="-1"
			use:modal={{ onEscape: () => (opened = null) }}
			onkeydown={(ev) => {
				if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
				ev.preventDefault();
				shiftOpened(ev.key === 'ArrowLeft' ? -1 : 1);
			}}
		>
			<div class="mb-2 flex items-center justify-between gap-2">
				<p class="meta-xs tabular">De {slotLabel(a)} à {slotLabel((a + n) % 48)} · {day ? dayName(day) : `moyenne sur ${profile.days} j`}</p>
				<span class="chip {offCount === n ? 'chip-accent' : 'chip-outline'}" title="Plage de ton réglage heures creuses (⚙)">{offCount === n ? 'heures creuses' : offCount ? 'pleines et creuses' : n === 1 ? 'heure pleine' : 'heures pleines'}</span>
			</div>
			<p class="popup-figure tabular">{n === 1 ? watts(slice[0]!) : kwh(e)}</p>
			<p class="meta-xs">{n === 1 ? 'appareils allumés en même temps' : `sur ${span(n)}, ${watts((e * 2000) / n)} en moyenne`}</p>
			<svg class="mini" viewBox="0 0 96 16" preserveAspectRatio="none" aria-hidden="true">
				{#each series as v, i (i)}
					<rect x={i * 2 + 0.25} y={16 - Math.max(1, (v / yMax) * 16)} width="1.5" height={Math.max(1, (v / yMax) * 16)} class:mini-on={openedHalfHours.includes(i)} class="mini-bar" onclick={() => (opened = { start: i, n: 1 })} role="presentation" />
				{/each}
			</svg>
			<p class="facts-line tabular mt-2">
				En {span(n)} : <b>{kwh(e)}</b> ({formatEUR(e * kwhPrice)}){#if total}, soit <b>{pct((e * 2000) / total)}</b> de ta journée{/if}{#if !day}, environ <b>{yearly(e * 365)}</b> par an{/if}.
			</p>
			{#if openedPlugs.length}<p class="meta-xs mt-1 tabular">Mesuré par tes prises : {openedPlugs.map((p) => `${p.name} ${kwh(p.kwh)}`).join(' · ')}</p>{/if}
			<div class="mt-3 flex items-center justify-between gap-2">
				<div class="flex gap-1">
					<button type="button" class="step" aria-label="Plus tôt" title="Une demi-heure plus tôt (←)" onclick={() => shiftOpened(-1)}>‹</button>
					<button type="button" class="step" aria-label="Plus tard" title="Une demi-heure plus tard (→)" onclick={() => shiftOpened(1)}>›</button>
				</div>
				<button type="button" class="btn btn-secondary btn-sm" onclick={() => (opened = null)}>Fermer</button>
			</div>
		</div>
	</div>
{/if}

<style>
	.use-base {
		--use: var(--use-base);
	}

	.use-water {
		--use: var(--use-water);
	}

	.use-heating {
		--use: var(--use-heating);
	}

	.use-washing {
		--use: var(--use-measured-washing);
	}

	.use-cooking {
		--use: var(--use-cooking);
	}

	.use-plugs {
		--use: var(--use-measured-plugs);
	}

	.use-misc {
		--use: var(--use-misc);
	}

	.layer {
		fill: color-mix(in srgb, var(--use) 34%, var(--surface));
	}

	.marked {
		fill: color-mix(in srgb, var(--text) 8%, transparent);
		stroke: color-mix(in srgb, var(--text) 30%, transparent);
		stroke-width: 1;
		pointer-events: none;
	}

	.uses {
		display: grid;
		gap: 5px;
		margin-top: 10px;
		padding-top: 10px;
		border-top: 1px solid var(--border-subtle);
	}

	.uses li {
		display: grid;
		grid-template-columns: minmax(0, 4fr) minmax(0, 1fr) 32px 74px;
		align-items: center;
		gap: 6px;
	}

	.uses b {
		font-weight: 600;
		text-align: right;
	}

	.uses-grid {
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 4px 16px;
	}

	.uses-grid li {
		grid-template-columns: minmax(0, 1fr) 34px;
	}

	.uses-grid .running-bar,
	.uses-grid .meta-xs {
		display: none;
	}

	.use-name {
		display: flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
		overflow: hidden;
		font-size: 11px;
		color: var(--text-2);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.use-key {
		flex: none;
		width: 8px;
		height: 8px;
		border-radius: 2px;
		background-color: var(--use);
	}

	.use-key.use-sub {
		border: 1px dashed var(--text-secondary);
		background-color: transparent;
	}

	.facts-line {
		line-height: 1.45;
		color: var(--text-secondary);
	}

	.facts-line b {
		font-weight: 600;
		color: var(--text);
	}

	.running-bar {
		height: 6px;
		overflow: hidden;
		border-radius: 3px;
		background-color: var(--surface-2);
	}

	.running-bar span {
		display: block;
		height: 100%;
		border-radius: 3px;
		background-color: var(--use);
	}



	.grow-plot {
		flex: 1 1 0;
		min-height: 112px;
	}

	.stepper {
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}

	.step {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 22px;
		height: 22px;
		border: 1px solid var(--border);
		border-radius: 6px;
		font-size: 14px;
		line-height: 1;
		color: var(--text-secondary);
	}

	.step:hover:not(:disabled) {
		color: var(--text);
		background-color: var(--surface-2);
	}

	.step:disabled {
		opacity: 0.35;
		cursor: default;
	}

	.step-label {
		min-width: 92px;
		padding: 0 6px;
		font-size: 11px;
		font-weight: 500;
		color: var(--text);
		text-align: center;
	}

	.plot {
		display: block;
		user-select: none;
		border-radius: 6px;
		cursor: crosshair;
		touch-action: pan-y;
	}

	.plot svg {
		display: block;
		overflow: visible;
	}

	.band {
		fill: color-mix(in srgb, var(--accent) 7%, transparent);
	}

	.band-label {
		font-size: 9px;
		fill: color-mix(in srgb, var(--accent) 70%, var(--text-2));
	}

	.grid {
		stroke: var(--border-subtle);
		stroke-width: 1;
	}

	.axis {
		font-size: 9px;
		fill: var(--text-3);
		paint-order: stroke;
		stroke: var(--surface);
		stroke-width: 3px;
		stroke-linejoin: round;
	}



	.line {
		fill: none;
		stroke: var(--accent);
		stroke-width: 2;
		stroke-linejoin: round;
		stroke-linecap: round;
	}

	.standby {
		stroke: var(--text-2);
		stroke-width: 1;
		stroke-dasharray: 3 3;
	}

	.standby-label {
		fill: var(--text-2);
	}

	.cross {
		stroke: color-mix(in srgb, var(--text) 35%, transparent);
		stroke-width: 1;
	}

	.dot {
		fill: var(--accent);
		stroke: var(--surface);
		stroke-width: 2;
	}

	.peak-label {
		font-size: 10px;
		font-weight: 600;
		fill: var(--text);
		paint-order: stroke;
		stroke: var(--surface);
		stroke-width: 3px;
		stroke-linejoin: round;
	}

	.tip {
		position: absolute;
		top: -6px;
		z-index: 2;
		display: flex;
		justify-content: space-between;
		gap: 8px;
		width: 124px;
		padding: 3px 8px;
		border: 1px solid var(--hairline);
		border-radius: 6px;
		background-color: var(--surface);
		box-shadow: 0 4px 14px color-mix(in srgb, var(--text) 10%, transparent);
		font-size: 11px;
		white-space: nowrap;
		pointer-events: none;
		transform: translateY(-100%);
	}

	.tip.tip-wide {
		width: 168px;
	}

	.axis-row {
		display: flex;
		justify-content: space-between;
		margin-top: 2px;
		font-size: 9px;
		color: var(--text-3);
	}





	.popup-figure {
		font-size: 24px;
		font-weight: 600;
		line-height: 1.1;
		letter-spacing: -0.02em;
	}

	.mini {
		display: block;
		width: 100%;
		height: 18px;
		margin-top: 6px;
	}

	.mini-bar {
		fill: color-mix(in srgb, var(--text) 22%, transparent);
		cursor: pointer;
	}

	.mini-on {
		fill: var(--accent);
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
</style>
