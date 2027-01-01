<script lang="ts">
	import OdometerAmount from '$lib/components/OdometerAmount.svelte';
	import { cleanLabel } from '$lib/format';
	import { isPending, signedAmount } from '$lib/data';
	import { setProjectionSetting } from '$lib/financeSettings.svelte';
	import { goalsState } from '$lib/goals.svelte';
	import { merchantLabel } from '$lib/merchant';
	import { getProjectionInputs, PROJECTION_SPREAD } from '$lib/projectionBase.svelte';
	import { monthsToReach, projectNetWorth } from '$lib/realReturn';
	import { isBankTx } from '$lib/scope';
	import { formatDate, formatEUR, formatEURCompact, formatPct } from '$lib/sensitiveFormat';
	import { getTransactions } from '$lib/store.svelte';
	import { LAYER_COLORS, axisTicks, dayNumber, nearestIndex, notableJumps, pastWindow, shiftIsoMonths, type PastRange, type TimelineDay } from '$lib/wealthTimeline';
	import { toCss } from '$lib/zoom';
	import type { BlockShow } from '$lib/layoutModel';

	/**
	 * The hero of the Wealth page (#398): total, split and history on one card, past and future.
	 * The cursor drives the whole card: sliding over the curve shows that day's total and layers.
	 */
	let { days, netWorth, var30, grossAssets, debts, taxProvision, show = () => true }: { days: TimelineDay[]; netWorth: number; var30: number | undefined; grossAssets: number; debts: number; taxProvision: number; show?: BlockShow } = $props();

	const H = 236;
	const PAD = { top: 22, right: 10, bottom: 22, left: 54 };
	const LAYERS = [
		{ id: 'bank', label: 'Banques et liquide', color: LAYER_COLORS.bank },
		{ id: 'savings', label: 'Épargne salariale', color: LAYER_COLORS.savings },
		{ id: 'crypto', label: 'Crypto', color: LAYER_COLORS.crypto },
		{ id: 'tax', label: 'Impôt à venir', color: LAYER_COLORS.tax }
	] as const;
	const RANGES: { id: PastRange; label: string }[] = [
		{ id: '6m', label: '6 mois' },
		{ id: '1a', label: '1 an' },
		{ id: 'all', label: 'Tout' }
	];
	const HORIZONS = [5, 10, 20] as const;

	let mode = $state<'past' | 'future'>('past');
	let range = $state<PastRange>('all');
	let width = $state(0);
	let cursor = $state<number | null>(null);

	const today = $derived(days[days.length - 1]);
	const inputs = $derived(getProjectionInputs());
	const assumptions = $derived({ depart: netWorth, epargneMois: inputs.savings });
	const central = $derived(projectNetWorth({ ...assumptions, reel: inputs.realRate }, inputs.years * 12));
	const low = $derived(projectNetWorth({ ...assumptions, reel: inputs.realRate - PROJECTION_SPREAD }, inputs.years * 12));
	const high = $derived(projectNetWorth({ ...assumptions, reel: inputs.realRate + PROJECTION_SPREAD }, inputs.years * 12));

	const visiblePast = $derived(pastWindow(days, mode === 'past' ? range : '1a'));
	const first = $derived(visiblePast[0]);

	const txs = $derived(
		getTransactions()
			.filter((t) => isBankTx(t) && !isPending(t) && !!t.booking_date)
			.map((t) => ({ iso: t.booking_date!, amount: signedAmount(t), label: merchantLabel(t.remittance_information) || cleanLabel(t.remittance_information) }))
	);
	const jumps = $derived(mode === 'past' ? notableJumps(visiblePast, txs) : []);

	const goalPins = $derived.by(() => {
		if (mode !== 'future' || !today) return [];
		return goalsState.goals
			.filter((g) => g.targetAmount > g.currentAmount)
			.flatMap((g) => {
				const months = monthsToReach({ depart: g.currentAmount, epargneMois: inputs.savings, reel: inputs.realRate }, g.targetAmount);
				return months === null || months > inputs.years * 12 ? [] : [{ id: g.id, name: g.name, months }];
			})
			.slice(0, 3);
	});

	interface Slot {
		x: number;
		iso: string;
		total: number;
		low?: number;
		high?: number;
		day?: TimelineDay;
	}

	const slots = $derived.by((): Slot[] => {
		const past: Slot[] = visiblePast.map((d) => ({ x: dayNumber(d.iso), iso: d.iso, total: d.total, day: d }));
		if (mode === 'past' || !today) return past;
		const future: Slot[] = central.slice(1).map((v, k) => {
			const iso = shiftIsoMonths(today.iso, k + 1);
			return { x: dayNumber(iso), iso, total: v, low: low[k + 1]!, high: high[k + 1]! };
		});
		return [...past, ...future];
	});

	const geo = $derived.by(() => {
		if (width < 160 || slots.length < 2) return null;
		const values = slots.flatMap((s) => [s.total, s.low ?? s.total, s.high ?? s.total, s.day?.bank ?? s.total]);
		const min = Math.min(0, ...values);
		const max = Math.max(...values, 1) * 1.04;
		const x0 = slots[0]!.x;
		const span = slots[slots.length - 1]!.x - x0 || 1;
		const innerW = width - PAD.left - PAD.right;
		const innerH = H - PAD.top - PAD.bottom;
		const x = (v: number) => PAD.left + ((v - x0) / span) * innerW;
		const y = (v: number) => PAD.top + (1 - (v - min) / (max - min || 1)) * innerH;
		const line = (points: readonly [number, number][]) => points.map(([a, b], k) => `${k ? 'L' : 'M'}${a.toFixed(1)},${b.toFixed(1)}`).join('');
		const pastSlots = slots.filter((s) => s.day);
		const band = (lower: (d: TimelineDay) => number, upper: (d: TimelineDay) => number) => {
			const top = pastSlots.map((s) => [x(s.x), y(upper(s.day!))] as [number, number]);
			const bottom = [...pastSlots].reverse().map((s) => [x(s.x), y(lower(s.day!))] as [number, number]);
			return `${line(top)}${bottom.map(([a, b]) => `L${a.toFixed(1)},${b.toFixed(1)}`).join('')}Z`;
		};
		const futureSlots = slots.filter((s) => s.low !== undefined);
		const seam = pastSlots[pastSlots.length - 1]!;
		const cone = futureSlots.length ? `${line([[x(seam.x), y(seam.total)], ...futureSlots.map((s) => [x(s.x), y(s.high!)] as [number, number])])}${[...futureSlots].reverse().map((s) => `L${x(s.x).toFixed(1)},${y(s.low!).toFixed(1)}`).join('')}Z` : '';
		const labelCount = Math.max(2, Math.min(6, Math.floor(innerW / 110)));
		const yearStep = inputs.years <= 5 ? 1 : inputs.years <= 10 ? 2 : 5;
		const xTicks = futureSlots.length
			? Array.from({ length: Math.floor(inputs.years / yearStep) + 1 }, (_, k) => slots[pastSlots.length - 1 + k * yearStep * 12]!)
			: Array.from({ length: labelCount }, (_, k) => slots[Math.round((k / (labelCount - 1)) * (slots.length - 1))]!);
		return {
			x,
			y,
			bank: band(() => 0, (d) => d.bank + d.tax),
			savings: band((d) => d.bank + d.tax, (d) => d.bank + d.tax + d.savings),
			crypto: band((d) => d.bank + d.tax + d.savings, (d) => d.total),
			total: line(pastSlots.map((s) => [x(s.x), y(s.total)])),
			future: futureSlots.length ? line([[x(seam.x), y(seam.total)], ...futureSlots.map((s) => [x(s.x), y(s.total)] as [number, number])]) : '',
			cone,
			seamX: x(seam.x),
			yTicks: axisTicks(min, max),
			xTicks,
			xs: slots.map((s) => x(s.x))
		};
	});

	const picked = $derived(cursor === null ? null : (slots[Math.min(cursor, slots.length - 1)] ?? null));

	function pointTo(clientX: number, svg: SVGSVGElement) {
		if (!geo) return;
		const px = toCss(clientX - svg.getBoundingClientRect().left);
		cursor = nearestIndex(geo.xs, px);
	}

	function onKey(e: KeyboardEvent) {
		if (slots.length === 0) return;
		if (e.key === 'Escape') cursor = null;
		const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
		if (step === 0) return;
		e.preventDefault();
		cursor = Math.max(0, Math.min(slots.length - 1, (cursor ?? slots.length - 1) + step));
	}

	function setMode(next: 'past' | 'future') {
		mode = next;
		cursor = null;
	}

	const signed = (v: number) => `${v >= 0 ? '+' : '−'}${formatEUR(Math.abs(v))}`;
	const shortAxis = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', mode === 'future' ? { year: 'numeric' } : { month: 'short', year: '2-digit' });
	const shown = $derived(picked?.day ?? today);
	const layerValue = (id: 'bank' | 'savings' | 'crypto' | 'tax') => shown?.[id] ?? 0;
	const pickedJump = $derived(picked ? jumps.find((j) => j.iso === picked.iso) : undefined);
	const monthsAhead = (slot: Slot) => (today ? Math.round((slot.x - dayNumber(today.iso)) / 30.44) : 0);
	const aheadLabel = (months: number) => {
		const y = Math.floor(months / 12);
		const m = months % 12;
		return [y ? `${y} an${y > 1 ? 's' : ''}` : '', m ? `${m} mois` : ''].filter(Boolean).join(' ') || 'ce mois-ci';
	};
</script>

<div class="wt">
	<div class="readout">
		{#if picked}
			<p class="label-xs">{formatDate(picked.iso)}</p>
			<p class="display-amount mt-1 tabular" data-wealth-amount>{picked.low !== undefined ? '≈ ' : ''}{formatEUR(picked.total)}</p>
			{#if picked.low !== undefined}
				<p class="sub tabular">dans {aheadLabel(monthsAhead(picked))}, entre {formatEUR(picked.low)} et {formatEUR(picked.high ?? picked.total)}, en euros d’aujourd’hui</p>
			{:else}
				<p class="sub tabular">{picked.iso === today?.iso ? 'aujourd’hui' : `${signed(netWorth - picked.total)} depuis ce jour`}</p>
			{/if}
		{:else}
			<p class="label-xs">Patrimoine net</p>
			<p class="display-amount mt-1" data-wealth-amount><OdometerAmount sensitive value={netWorth} compact /></p>
			{#if var30 !== undefined && show('variation')}
				<p class="sub tabular" style="color: {var30 >= 0 ? 'var(--gain)' : 'var(--amber)'};">{formatPct(var30, 1, true)} sur 30 jours</p>
			{/if}
		{/if}

		{#if show('sources') && (!picked || picked.day)}
			<ul class="layers">
				{#each LAYERS.filter((l) => layerValue(l.id) !== 0 || (first?.[l.id] ?? 0) !== 0) as layer (layer.id)}
					<li title={first && !picked && mode === 'past' ? `${signed(layerValue(layer.id) - first[layer.id])} depuis le ${formatDate(first.iso)}` : undefined}>
						<i style="background: {layer.color};"></i>
						<span class="truncate">{layer.label}</span>
						<strong class="tabular">{formatEUR(layerValue(layer.id))}</strong>
					</li>
				{/each}
			</ul>
		{/if}
		{#if pickedJump}
			<p class="event tabular" data-wealth-event>{signed(pickedJump.delta)} : {pickedJump.label}</p>
		{:else if !picked && (debts < 0 || taxProvision > 0) && show('detail')}
			<p class="meta-xs tabular mt-2" title="Le patrimoine net est déjà calculé après ces montants">Actifs {formatEUR(grossAssets)}{debts < 0 ? `, crédits −${formatEUR(-debts)}` : ''}{taxProvision > 0 ? `, impôt −${formatEUR(taxProvision)}` : ''}</p>
		{/if}
	</div>

	<div class="plot">
		<div class="controls">
			<div class="seg" role="radiogroup" aria-label="Période">
				<button type="button" role="radio" aria-checked={mode === 'past'} class:is-on={mode === 'past'} onclick={() => setMode('past')}>Hier</button>
				<button type="button" role="radio" aria-checked={mode === 'future'} class:is-on={mode === 'future'} onclick={() => setMode('future')}>Demain</button>
			</div>
			<div class="seg small" role="radiogroup" aria-label={mode === 'past' ? 'Durée' : 'Horizon'}>
				{#if mode === 'past'}
					{#each RANGES as r (r.id)}
						<button type="button" role="radio" aria-checked={range === r.id} class:is-on={range === r.id} onclick={() => ((range = r.id), (cursor = null))}>{r.label}</button>
					{/each}
				{:else}
					{#each HORIZONS as years (years)}
						<button type="button" role="radio" aria-checked={inputs.years === years} class:is-on={inputs.years === years} onclick={() => ((cursor = null), setProjectionSetting({ annees: years }))}>{years} ans</button>
					{/each}
				{/if}
			</div>
		</div>

		<div class="chart" bind:clientWidth={width}>
			{#if geo}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
				<svg width={width} height={H} role="img" aria-label="Courbe du patrimoine, flèches gauche et droite pour la parcourir" tabindex="0" data-wealth-chart onpointermove={(e) => pointTo(e.clientX, e.currentTarget)} onpointerdown={(e) => pointTo(e.clientX, e.currentTarget)} onpointerleave={(e) => e.pointerType === 'mouse' && (cursor = null)} onkeydown={onKey}>
					{#each geo.yTicks as tick (tick)}
						<line class="grid" x1={PAD.left} x2={width - PAD.right} y1={geo.y(tick)} y2={geo.y(tick)} />
						<text class="axis" x={PAD.left - 8} y={geo.y(tick) + 3.5} text-anchor="end">{formatEURCompact(tick)}</text>
					{/each}
					{#each geo.xTicks as tick, k (tick.iso)}
						<text class="axis" x={geo.x(tick.x)} y={H - 6} text-anchor={k === geo.xTicks.length - 1 ? 'end' : k === 0 && mode === 'past' ? 'start' : 'middle'}>{shortAxis(tick.iso)}</text>
					{/each}
					<path d={geo.bank} fill={LAYER_COLORS.bank} opacity="0.5" />
					<path d={geo.savings} fill={LAYER_COLORS.savings} opacity="0.55" />
					<path d={geo.crypto} fill={LAYER_COLORS.crypto} opacity="0.6" />
					<path d={geo.total} class="total" />
					{#if geo.future}
						<path d={geo.cone} class="cone" />
						<path d={geo.future} class="future" />
						<line class="seam" x1={geo.seamX} x2={geo.seamX} y1={PAD.top - 12} y2={H - PAD.bottom} />
						<text class="seam-label" x={geo.seamX} y={PAD.top - 15} text-anchor="middle">aujourd’hui</text>
					{/if}

					{#each jumps as jump (jump.iso)}
						{@const slot = slots.find((s) => s.iso === jump.iso)}
						{#if slot}
							<g class="pin" data-wealth-pin>
								<title>{signed(jump.delta)} : {jump.label}</title>
								<circle cx={geo.x(slot.x)} cy={geo.y(slot.total)} r="4.5" />
								<text x={geo.x(slot.x)} y={geo.y(slot.total) - 9} text-anchor={geo.x(slot.x) > width - 110 ? 'end' : geo.x(slot.x) < PAD.left + 70 ? 'start' : 'middle'}>{jump.label.slice(0, 22)}</text>
							</g>
						{/if}
					{/each}
					{#each goalPins as goal (goal.id)}
						{@const v = central[goal.months]!}
						{@const slot = slots[visiblePast.length - 1 + goal.months]}
						{#if slot}
							<g class="pin goal" data-wealth-goal>
								<title>{goal.name} : atteint dans {aheadLabel(goal.months)} en y mettant toute ton épargne</title>
								<circle cx={geo.x(slot.x)} cy={geo.y(v)} r="4.5" />
								<text x={geo.x(slot.x)} y={geo.y(v) - 9} text-anchor={geo.x(slot.x) > width - 110 ? 'end' : 'middle'}>{goal.name.slice(0, 22)}</text>
							</g>
						{/if}
					{/each}

					{#if picked}
						<line class="cursor" x1={geo.x(picked.x)} x2={geo.x(picked.x)} y1={PAD.top} y2={H - PAD.bottom} />
						<circle class="dot" cx={geo.x(picked.x)} cy={geo.y(picked.total)} r="5" />
					{/if}
				</svg>
			{:else}
				<p class="text-sm text-secondary">Historique insuffisant pour tracer la courbe.</p>
			{/if}
		</div>
	</div>
</div>

<style>
	.wt {
		container-type: inline-size;
		display: grid;
		gap: 12px;
	}
	.readout {
		min-width: 0;
	}
	@media (min-width: 900px) {
		.wt {
			grid-template-columns: 280px minmax(0, 1fr);
			gap: 20px;
		}
	}
	.sub {
		margin-top: 6px;
		font-size: 13px;
		color: var(--text-2);
	}
	.layers {
		display: grid;
		gap: 5px;
		margin-top: 14px;
		padding-top: 12px;
		border-top: 1px solid var(--border-subtle);
	}
	.layers li {
		display: grid;
		grid-template-columns: 10px minmax(0, 1fr) auto;
		align-items: center;
		gap: 8px;
		font-size: 13px;
		color: var(--text-2);
	}
	.layers i {
		width: 10px;
		height: 10px;
		border-radius: 3px;
	}
	.layers strong {
		font-weight: 500;
		color: var(--text);
	}
	.event {
		margin-top: 10px;
		padding: 6px 10px;
		font-size: 12px;
		color: var(--text);
		background: var(--surface-2);
		border-radius: 8px;
	}
	.plot {
		min-width: 0;
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 2px;
	}
	.seg {
		display: inline-flex;
		gap: 2px;
		padding: 3px;
		background: var(--surface-2);
		border-radius: 10px;
	}
	.seg button {
		min-height: 30px;
		padding-inline: 14px;
		font-size: 13px;
		font-weight: 500;
		color: var(--text-2);
		border-radius: 7px;
	}
	.seg button.is-on {
		color: var(--text);
		background: var(--surface);
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.14);
	}
	.seg.small button {
		min-height: 26px;
		padding-inline: 10px;
		font-size: 12px;
		font-weight: 400;
	}
	.chart {
		width: 100%;
		min-height: 236px;
	}
	svg {
		display: block;
		cursor: crosshair;
		touch-action: pan-y;
		outline: none;
		user-select: none;
	}
	svg:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
		border-radius: 6px;
	}
	.grid {
		stroke: var(--border-subtle);
	}
	.axis,
	.seam-label {
		font-size: 10px;
		fill: var(--text-2);
	}
	.total {
		fill: none;
		stroke: var(--text);
		stroke-width: 1.6;
		stroke-linejoin: round;
	}
	.future {
		fill: none;
		stroke: var(--text);
		stroke-width: 1.6;
		stroke-dasharray: 5 4;
	}
	.cone {
		fill: var(--accent);
		opacity: 0.16;
	}
	.seam {
		stroke: var(--text-2);
		stroke-dasharray: 2 3;
	}
	.cursor {
		stroke: var(--text);
		stroke-width: 1;
	}
	.dot {
		fill: var(--surface);
		stroke: var(--text);
		stroke-width: 2;
	}
	.pin circle {
		fill: var(--surface);
		stroke: var(--amber);
		stroke-width: 2;
	}
	.pin.goal circle {
		stroke: var(--accent);
	}
	.pin text {
		font-size: 10px;
		font-weight: 500;
		fill: var(--text);
		paint-order: stroke;
		stroke: var(--surface);
		stroke-width: 3px;
	}
</style>
