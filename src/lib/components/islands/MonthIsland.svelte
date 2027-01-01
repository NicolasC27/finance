<script lang="ts">
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { buildEditorialSummary } from '$lib/report';
	import { getSchedule } from '$lib/schedule.svelte';
	import { isOutflow, scheduleTotal } from '$lib/schedule';
	import { catOf, getCurrentBalance, monthFigures, plural } from '$lib/islands.svelte';
	import { formatEURCompact, formatMonth, monthKeyOf, sensitiveEUR } from '$lib/format';
	import type { IslandProps } from '$lib/mapCanvas';
	import WeatherBadge from '../WeatherBadge.svelte';

	/** « Ce mois »: the home hero (dateline, month, spending line) and three figures; the month and its spending when summarised. A month ahead of the data (#235) shows what is planned instead: the projected deadlines and the envelopes, marked « prévu ». */
	let { month, detailed, projected }: IslandProps = $props();

	const summary = $derived(buildEditorialSummary(getBudgetTransactions(), month, catOf));
	const figures = $derived(monthFigures(month));
	const balance = $derived(getCurrentBalance());
	const planned = $derived(projected ? getSchedule().filter((i) => monthKeyOf(i.date) === month && i.amount !== undefined && isOutflow(i)) : []);
	const plannedTotal = $derived(scheduleTotal(planned));
	const dateline = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
</script>

{#if detailed && projected}
	<p class="kicker glance-dateline"><span class="chip chip-muted">prévu</span></p>
	<h1 class="page-title island-title">{formatMonth(month)}</h1>
	<p class="serif hero-line">{formatEURCompact(plannedTotal)} d’échéances prévues{#if figures.budgetTotal > 0}, {formatEURCompact(figures.budgetTotal)} d’enveloppes{/if}.</p>
	<div class="figures">
		{#if balance !== null}
			<div><p class="label-xs">Solde actuel</p><p class="amount-md tabular">{sensitiveEUR(balance)}</p></div>
		{/if}
		<div><p class="label-xs">Échéances prévues</p><p class="amount-md tabular">{sensitiveEUR(plannedTotal)}</p><p class="meta-xs">{plural(planned.length, 'échéance')}</p></div>
		{#if figures.budgetTotal > 0}
			<div><p class="label-xs">Enveloppes prévues</p><p class="amount-md tabular">{sensitiveEUR(figures.budgetTotal)}</p></div>
		{/if}
	</div>
{:else if detailed}
	<p class="kicker glance-dateline">{dateline}<WeatherBadge inline /></p>
	<h1 class="page-title island-title">{month ? formatMonth(month) : 'Accueil'}</h1>
	{#if summary && !summary.sober}
		<p class="serif hero-line">
			{formatEURCompact(summary.expenses)} dépensés {summary.closed ? `en ${summary.monthName}` : summary.cutoffDay ? `au ${summary.cutoffDay}` : 'ce mois'}{#if summary.variation}{' — '}<span
					class="hero-var"
					style="color: {summary.variation.down ? 'var(--accent)' : 'var(--debit)'};">{summary.variation.pct} % de {summary.variation.down ? 'moins' : 'plus'} {summary.cutoffDay ? `qu'au ${summary.cutoffDay} ${summary.variation.prevMonthName}` : `qu'en ${summary.variation.prevMonthName}`}</span>{/if}.
		</p>
	{/if}
	<div class="figures">
		{#if balance !== null}
			<div><p class="label-xs">Solde actuel</p><p class="amount-md tabular">{sensitiveEUR(balance)}</p></div>
		{/if}
		<div><p class="label-xs">Dépensé</p><p class="amount-md tabular">{sensitiveEUR(figures.spend.total)}</p>{#if figures.budgetTotal > 0}<p class="meta-xs">sur {sensitiveEUR(figures.budgetTotal)}</p>{/if}</div>
		{#if figures.left}
			<div><p class="label-xs">Reste des enveloppes</p><p class="amount-md tabular" style={figures.left.left < 0 ? 'color: var(--amber);' : ''}>{sensitiveEUR(figures.left.left)}</p></div>
		{/if}
	</div>
{:else}
	<p class="big">{month ? formatMonth(month) : 'Accueil'}</p>
	<p class="big-sub tabular">{projected ? `${sensitiveEUR(plannedTotal)} prévus` : `${sensitiveEUR(figures.spend.total)} dépensés`}</p>
{/if}
