<script lang="ts">
	import type { BalanceForecast } from '$lib/balanceForecast';

	/**
	 * Mini step line of the projected balance (home « Avant la paie » figure): the balance holds
	 * from day to day and drops or jumps where something moves, the low point dotted, the pay days
	 * ticked in accent, a dashed zero line when the series crosses it. Amber when it goes below zero.
	 */
	let { forecast, width = 96, height = 24 }: { forecast: BalanceForecast; width?: number; height?: number } = $props();

	const PAD = 3;

	const geometry = $derived.by(() => {
		const values = forecast.days.map((d) => d.balance);
		if (values.length < 2) return null;
		const min = Math.min(...values);
		const max = Math.max(...values);
		const span = max - min || 1;
		const w = width - PAD * 2;
		const h = height - PAD * 2;
		const x = (i: number) => Math.round((PAD + (i / (values.length - 1)) * w) * 100) / 100;
		const y = (v: number) => Math.round((PAD + (1 - (v - min) / span) * h) * 100) / 100;
		let line = `M${x(0)},${y(values[0]!)}`;
		for (let i = 1; i < values.length; i++) line += ` H${x(i)} V${y(values[i]!)}`;
		const lowIndex = forecast.days.findIndex((d) => d.date === forecast.low.date);
		const pays = forecast.payDates.map((date) => forecast.days.findIndex((d) => d.date === date)).filter((i) => i >= 0);
		return { line, low: [x(Math.max(0, lowIndex)), y(forecast.low.balance)] as const, pays: pays.map(x), zero: min < 0 && max > 0 ? y(0) : null };
	});
	const short = $derived(forecast.low.balance < 0);
</script>

{#if geometry}
	<svg {width} {height} viewBox="0 0 {width} {height}" aria-hidden="true" class="shrink-0 overflow-visible">
		{#if geometry.zero !== null}
			<line x1={PAD} x2={width - PAD} y1={geometry.zero} y2={geometry.zero} stroke="var(--text-3)" stroke-width="1" stroke-dasharray="2 2" />
		{/if}
		{#each geometry.pays as px (px)}
			<line x1={px} x2={px} y1={PAD} y2={height - PAD} stroke="var(--accent)" stroke-width="1" opacity="0.6" />
		{/each}
		<path d={geometry.line} fill="none" stroke={short ? 'var(--amber)' : 'var(--text-2)'} stroke-width="1.4" stroke-linejoin="round" />
		<circle cx={geometry.low[0]} cy={geometry.low[1]} r="2.4" fill={short ? 'var(--amber)' : 'var(--text)'} />
	</svg>
{/if}
