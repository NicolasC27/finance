<script lang="ts">
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { isPending } from '$lib/data';
	import { getConfirmed, plural } from '$lib/islands.svelte';
	import { monthKeyOf } from '$lib/format';
	import type { IslandProps } from '$lib/mapCanvas';
	import TxRow from './TxRow.svelte';

	/** « Transactions récentes »: the last seven confirmed operations, each draggable onto an envelope (#232); the month's count when summarised. */
	let { month, detailed }: IslandProps = $props();

	const recent = $derived(
		[...getBudgetTransactions().filter((tx) => !isPending(tx))].sort((a, b) => (a.booking_date < b.booking_date ? 1 : a.booking_date > b.booking_date ? -1 : 0)).slice(0, 7)
	);
	const monthCount = $derived(getConfirmed().filter((tx) => monthKeyOf(tx.booking_date) === month).length);
</script>

{#if detailed}
	<ul class="isl-rows">
		{#each recent as tx (tx.booking_date + tx.remittance_information.join('|') + tx.transaction_amount.amount)}
			<TxRow {tx} />
		{/each}
	</ul>
{:else}
	<p class="big">{plural(monthCount, 'opération')}</p>
	<p class="big-sub">ce mois</p>
{/if}
