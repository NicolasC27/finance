<script lang="ts">
	import { getSchedule } from '$lib/schedule.svelte';
	import { groupLabel, isDoubtful, isInflow, scheduleGroup, scheduleTotal } from '$lib/schedule';
	import { plural } from '$lib/islands.svelte';
	import { formatDate, formatDateShort, formatEUR, monthKeyOf, sensitiveEUR } from '$lib/format';
	import { monthLabel, type IslandProps } from '$lib/mapCanvas';
	import { canPay } from '$lib/islandActions';
	import { markPaid } from '$lib/islandActions.svelte';
	import ScheduleMark from '../ScheduleMark.svelte';

	/**
	 * « Échéances à venir »: the total within 30 days and the next payments, a detected direct debit
	 * marked « Payé » in place (#232: a quick entry the statement replaces); the total alone when summarised.
	 * A month ahead of the data (#235) lists that month's projected deadlines, marked « prévu ».
	 */
	let { month, detailed, projected }: IslandProps = $props();

	const within30 = $derived(getSchedule(30).filter((i) => i.amount !== undefined && !isInflow(i)));
	const total30 = $derived(scheduleTotal(within30));
	const next = $derived(getSchedule(90).filter((i) => !isInflow(i)).slice(0, 4));
	const planned = $derived(projected ? getSchedule().filter((i) => monthKeyOf(i.date) === month && i.amount !== undefined && !isInflow(i)) : []);
	const plannedTotal = $derived(scheduleTotal(planned));
	const name = $derived(monthLabel(month));
</script>

{#if detailed && projected}
	<p class="label-xs"><span class="chip chip-muted">prévu</span> {plural(planned.length, 'échéance')} en {name}</p>
	<p class="amount-md tabular" style="margin: 4px 0 6px;">{sensitiveEUR(plannedTotal)}</p>
	{#if planned.length > 0}
		<ul class="isl-rows">
			{#each planned.slice(0, 5) as item (item.id)}
				<li><span class="truncate">{item.label}</span><span class="meta-xs">{formatDate(item.date)}</span><span class="tabular">{sensitiveEUR(item.amount ?? 0)}</span></li>
			{/each}
		</ul>
	{/if}
{:else if detailed}
	<div class="sched">
		<div class="sched-total">
			<p class="label-xs">À venir sous 30 jours</p>
			<p class="big tabular">{sensitiveEUR(total30)}</p>
			<p class="meta-xs">{plural(within30.length, 'échéance')}</p>
		</div>
		<div class="min-w-0">
			<ul class="isl-rows">
				{#each next as item (item.id)}
					{@const muted = isDoubtful(item)}
					<li class:text-secondary={muted} title={item.doubt}>
						<ScheduleMark group={scheduleGroup(item)} label={item.id.startsWith('debit:') ? item.label : ''} size={20} />
						<span class="truncate" title="{item.label} · {groupLabel(scheduleGroup(item))}">{item.label}</span>
						<span class="meta-xs shrink-0">{formatDateShort(item.date)}</span>
						{#if item.amount !== undefined}<span class="tabular shrink-0" class:font-semibold={!muted}>{item.sensitive ? sensitiveEUR(item.amount) : formatEUR(item.amount)}</span>{/if}
						{#if canPay(item)}
							<button type="button" class="isl-pay" data-no-pan title="Déjà payé : saisie rapide de {formatEUR(item.amount ?? 0)} à rapprocher du relevé, l'échéance passe en « passé »" onclick={() => markPaid(item)} ondblclick={(e) => e.stopPropagation()}>Payé</button>
						{/if}
					</li>
				{/each}
			</ul>
			<a href="/echeancier" class="isl-link" data-no-pan>Voir l'échéancier</a>
		</div>
	</div>
{:else}
	<p class="big tabular">{sensitiveEUR(projected ? plannedTotal : total30)}</p>
	<p class="big-sub">{projected ? `${plural(planned.length, 'échéance')} prévues en ${name}` : `${plural(within30.length, 'échéance')} sous 30 jours`}</p>
{/if}
