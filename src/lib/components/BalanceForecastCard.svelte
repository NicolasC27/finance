<script lang="ts">
	import type { BalanceForecast, ForecastDay, ForecastHit } from '$lib/balanceForecast';
	import { formatDate, formatDateShort, formatEUR, sensitiveEUR } from '$lib/format';

	/**
	 * « Solde prévu » (schedule page): the projected balance day by day from today to a month after
	 * the pay. Left, the low point and what the debits leave on the eve of the pay; right, the step
	 * line with a marker on each day something moves (its size by the amount, accent on a pay day),
	 * the pay days as vertical rules, a dashed zero line when crossed, and the day's moves in the
	 * tooltip. The daily spending of the variable envelopes is counted on request (chip).
	 */
	let {
		forecast,
		dailySpend,
		spend,
		onToggleSpend
	}: {
		forecast: BalanceForecast;
		/** Average daily spending of the variable envelopes lately (the chip's figure). */
		dailySpend: number;
		/** Daily spending counted in the series. */
		spend: boolean;
		onToggleSpend: (on: boolean) => void;
	} = $props();

	const HEIGHT = 112;
	const TOP = 8;
	const BOTTOM = 18;
	const SIDE = 6;

	let width = $state(0);

	const short = $derived(forecast.low.balance < 0);
	const eur = (n: number, sensitive = false) => (sensitive ? sensitiveEUR(n) : formatEUR(n));
	const hitLine = (h: ForecastHit) => `${h.label} ${h.amount < 0 ? '−' : '+'}${eur(Math.abs(h.amount), !!h.sensitive)}${h.late ? ' (en retard)' : ''}`;
	const dayTip = (d: ForecastDay) => `${formatDate(d.date)} · solde prévu ${sensitiveEUR(d.balance)}${d.hits.length ? `\n${d.hits.map(hitLine).join(' · ')}` : forecast.dailySpend ? `\n− ${formatEUR(forecast.dailySpend)} de quotidien` : ''}`;

	const chart = $derived.by(() => {
		const n = forecast.days.length;
		if (width < 40 || n < 2) return null;
		const values = forecast.days.map((d) => d.balance);
		const rawMin = Math.min(...values);
		const rawMax = Math.max(...values);
		const pad = Math.max(1, (rawMax - rawMin) * 0.08);
		const min = Math.min(rawMin, short ? 0 : rawMin) - pad;
		const max = rawMax + pad;
		const span = max - min || 1;
		const innerW = width - SIDE * 2;
		const innerH = HEIGHT - TOP - BOTTOM;
		const x = (i: number) => Math.round((SIDE + (i / (n - 1)) * innerW) * 10) / 10;
		const y = (v: number) => Math.round((TOP + (1 - (v - min) / span) * innerH) * 10) / 10;
		let line = `M${x(0)},${y(values[0]!)}`;
		for (let i = 1; i < n; i++) line += ` H${x(i)} V${y(values[i]!)}`;
		const biggest = Math.max(1, ...forecast.days.map((d) => Math.abs(d.hits.reduce((s, h) => s + h.amount, 0))));
		const markers = forecast.days.flatMap((d, i) => {
			if (!d.hits.length) return [];
			const net = d.hits.reduce((s, h) => s + h.amount, 0);
			return [{ date: d.date, x: x(i), y: y(d.balance), r: Math.round((2.2 + 3.4 * Math.sqrt(Math.abs(net) / biggest)) * 10) / 10, pay: d.hits.some((h) => h.pay) }];
		});
		const pays = forecast.payDates.map((date) => ({ date, x: x(forecast.days.findIndex((d) => d.date === date)) })).filter((p) => p.x >= SIDE);
		const lowIndex = Math.max(0, forecast.days.findIndex((d) => d.date === forecast.low.date));
		const columns = forecast.days.map((d, i) => ({ day: d, x: i === 0 ? SIDE : (x(i - 1) + x(i)) / 2, w: innerW / (n - 1) }));
		const endLabel = !pays.some((p) => p.x > width - 80);
		return { line, markers, pays, low: { x: x(lowIndex), y: y(forecast.low.balance) }, zero: short ? y(0) : null, columns, last: x(n - 1), endLabel };
	});
	const lowTitle = $derived(`Le point le plus bas de la projection${forecast.dailySpend ? `, dépenses du quotidien comprises (≈ ${formatEUR(forecast.dailySpend)} par jour)` : ', hors dépenses du quotidien'}${forecast.doubtful.length ? `\nNon comptés, date ou montant incertain : ${forecast.doubtful.map(hitLine).join(' · ')}` : ''}`);
	const spendTitle = $derived(`Dépenses des enveloppes variables sur les 30 derniers jours de relevé : ≈ ${formatEUR(dailySpend)} par jour${spend ? ', retirés chaque jour de la projection' : ' — cliquer pour les retirer chaque jour de la projection'}`);
</script>

<section class="card mb-3 flex flex-col gap-4 p-4 md:flex-row md:items-stretch" aria-label="Solde prévu">
	<div class="flex shrink-0 gap-6 md:w-[17rem] md:flex-col md:justify-between md:gap-3">
		<div title={lowTitle}>
			<p class="meta-xs">Solde prévu · plus bas</p>
			<p class="mt-1 flex items-baseline gap-2">
				<span class="amount-md tabular" style={short ? 'color: var(--amber);' : ''}>{sensitiveEUR(forecast.low.balance)}</span>
				<span class="meta-xs tabular">le {formatDateShort(forecast.low.date)}</span>
			</p>
		</div>
		<div class="flex flex-wrap items-end gap-x-4 gap-y-2">
			{#if forecast.beforePay}
				<div title="Solde des comptes courants la veille de la paie du {formatDate(forecast.payDates[0]!)}, une fois les prélèvements prévus passés">
					<p class="meta-xs">La veille de la paie</p>
					<p class="amount-md tabular mt-1" style={forecast.beforePay.balance < 0 ? 'color: var(--amber);' : ''}>{sensitiveEUR(forecast.beforePay.balance)}</p>
				</div>
			{/if}
			{#if dailySpend > 0}
				<button type="button" class="chip cursor-pointer {spend ? 'chip-accent' : 'chip-outline'}" aria-pressed={spend} title={spendTitle} onclick={() => onToggleSpend(!spend)}>+ quotidien ≈ {formatEUR(dailySpend)}/j</button>
			{/if}
		</div>
	</div>
	<div class="min-w-0 flex-1" bind:clientWidth={width}>
		{#if chart}
			<svg {width} height={HEIGHT} viewBox="0 0 {width} {HEIGHT}" class="block overflow-visible" role="img" aria-label="Solde prévu du {formatDate(forecast.from)} au {formatDate(forecast.to)}">
				{#if chart.zero !== null}
					<line x1={SIDE} x2={width - SIDE} y1={chart.zero} y2={chart.zero} stroke="var(--amber)" stroke-width="1" stroke-dasharray="3 3" opacity="0.8" />
				{/if}
				{#each chart.pays as p (p.date)}
					<line x1={p.x} x2={p.x} y1={TOP} y2={HEIGHT - BOTTOM + 4} stroke="var(--accent)" stroke-width="1" stroke-dasharray="2 3" />
					<text x={p.x > width - 80 ? p.x - 3 : p.x + 3} y={HEIGHT - 4} class="axis" fill="var(--accent)" text-anchor={p.x > width - 80 ? 'end' : 'start'}>paie · {formatDateShort(p.date)}</text>
				{/each}
				<path d={chart.line} fill="none" stroke={short ? 'var(--amber)' : 'var(--text)'} stroke-width="1.5" stroke-linejoin="round" />
				{#each chart.markers as m (m.date)}
					<circle cx={m.x} cy={m.y} r={m.r} fill={m.pay ? 'var(--accent)' : 'var(--debit)'} stroke="var(--surface)" stroke-width="1.2" />
				{/each}
				<circle cx={chart.low.x} cy={chart.low.y} r="5.5" fill="none" stroke={short ? 'var(--amber)' : 'var(--text)'} stroke-width="1.2" />
				{#if !chart.pays.some((p) => p.x - SIDE < 72)}<text x={SIDE} y={HEIGHT - 4} class="axis" fill="var(--text-2)">aujourd'hui</text>{/if}
				{#if chart.endLabel}
					<text x={chart.last} y={HEIGHT - 4} class="axis" fill="var(--text-2)" text-anchor="end">{formatDateShort(forecast.to)}</text>
				{/if}
				{#each chart.columns as c (c.day.date)}
					<rect x={c.x} y={TOP} width={c.w} height={HEIGHT - TOP - BOTTOM + 4} fill="transparent" class="col"><title>{dayTip(c.day)}</title></rect>
				{/each}
			</svg>
		{/if}
	</div>
</section>

<style>
	.axis {
		font-size: 10px;
	}

	.col:hover {
		fill: color-mix(in srgb, var(--accent) 10%, transparent);
	}
</style>
