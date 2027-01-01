<script lang="ts">
	import { getSortQueue } from '$lib/sortQueue.svelte';
	import { plural } from '$lib/islands.svelte';
	import type { IslandProps } from '$lib/mapCanvas';
	import TxRow from './TxRow.svelte';

	/** « À trier »: the operations left in « Autre », the same queue as the page, each draggable onto an envelope (#232); their count when summarised. */
	let { detailed }: IslandProps = $props();

	const queue = $derived(getSortQueue());
	const shown = $derived(queue.slice(0, 6));
</script>

{#if detailed}
	{#if queue.length === 0}
		<p class="meta-xs">Rien à trier : toutes les opérations ont une catégorie.</p>
	{:else}
		<p class="meta-xs mb-1">{plural(queue.length, 'opération')} en « Autre »{queue.length > shown.length ? `, les ${shown.length} premières` : ''} · glisser sur une enveloppe</p>
		<ul class="isl-rows">
			{#each shown as tx (tx.booking_date + tx.remittance_information.join('|') + tx.transaction_amount.amount)}
				<TxRow {tx} />
			{/each}
		</ul>
	{/if}
{:else}
	<p class="big" style={queue.length > 0 ? 'color: var(--amber);' : ''}>{queue.length}</p>
	<p class="big-sub">{queue.length > 0 ? 'à trier' : 'rien à trier'}</p>
{/if}
