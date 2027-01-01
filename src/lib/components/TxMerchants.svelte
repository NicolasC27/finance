<script lang="ts">
	import { getCategory } from '$lib/categories';
	import { formatDateShort } from '$lib/format';
	import { formatEUR } from '$lib/sensitiveFormat';
	import type { MerchantRow } from '$lib/txInsights';
	import type { CategoryId, Transaction } from '$lib/types';
	import MerchantMark from './MerchantMark.svelte';

	/**
	 * « Par commerçant » of Transactions (#333): one line per merchant under the filters and period,
	 * biggest spending first, with its 12 months as small bars; a click lists its operations.
	 */
	let { rows, today, label, markLabel, catOf, onPick }: { rows: readonly MerchantRow[]; /** Last month of the 12 bars. */ today: string; label: (tx: Transaction) => string; markLabel: (tx: Transaction) => string; catOf: (tx: Transaction) => CategoryId; onPick: (tx: Transaction) => void } = $props();

	const STEP = 40;
	let shown = $state(STEP);
	const total = $derived(rows.reduce((a, r) => a + r.spend, 0));
	const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
	/** Month name of bar k (0 = 11 months before `end`'s month). */
	function monthName(end: string, k: number): string {
		const m = (Number(end.slice(5, 7)) - 1 - (11 - k) + 24) % 12;
		return MONTHS[m]!;
	}
</script>

<section class="card mb-3 overflow-hidden">
	<p class="meta-xs border-b px-4 py-2" style="border-color: var(--border-subtle);"><span class="tabular" style="color: var(--text);">{rows.length}</span> commerçant{rows.length > 1 ? 's' : ''} · <span class="tabular" style="color: var(--text);">{formatEUR(total)}</span> dépensés, remboursements déduits · clic : ses opérations</p>
	{#if rows.length}
		<div class="overflow-x-auto">
			<table class="w-full min-w-[720px] border-collapse text-[12px]">
				<thead>
					<tr class="text-left">
						<th class="label-plain px-4 py-2" colspan="2">Commerçant</th>
						<th class="label-plain px-3 py-2">Catégorie</th>
						<th class="label-plain px-3 py-2 text-right">Achats</th>
						<th class="label-plain px-3 py-2 text-right">Total</th>
						<th class="label-plain px-3 py-2 text-right">Moyenne</th>
						<th class="label-plain px-3 py-2 text-center" title="Dépenses des 12 derniers mois, filtres de la page">12 mois</th>
						<th class="label-plain px-4 py-2 text-right">Dernière fois</th>
					</tr>
				</thead>
				<tbody>
					{#each rows.slice(0, shown) as r (r.key)}
						{@const cat = getCategory(catOf(r.tx))}
						{@const peak = Math.max(...r.months, 0.01)}
						<tr class="m-row border-t" style="border-color: var(--border-subtle);" onclick={() => onPick(r.tx)}>
							<td class="w-px py-1.5 pr-0 pl-4"><MerchantMark label={markLabel(r.tx)} id={catOf(r.tx)} size={22} /></td>
							<td class="max-w-0 min-w-40 py-1.5 pr-3 pl-2.5"><button type="button" class="block w-full cursor-pointer truncate text-left font-medium" onclick={(e) => { e.stopPropagation(); onPick(r.tx); }}>{label(r.tx)}</button></td>
							<td class="px-3 whitespace-nowrap"><span class="dot" style="background-color: {cat.color};" aria-hidden="true"></span>{cat.label}</td>
							<td class="tabular px-3 text-right">{r.count}</td>
							<td class="tabular px-3 text-right font-medium">{formatEUR(r.spend)}</td>
							<td class="tabular px-3 text-right text-secondary">{formatEUR(r.average)}</td>
							<td class="px-3">
								<span class="spark" aria-hidden="true">
									{#each r.months as v, k (k)}<span class="bar" class:now={k === 11} style="height: {v > 0 ? Math.max(8, (v / peak) * 100) : 0}%;" title="{monthName(today, k)} : {formatEUR(v)}"></span>{/each}
								</span>
							</td>
							<td class="tabular px-4 text-right whitespace-nowrap text-secondary">{formatDateShort(r.last)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		{#if rows.length > shown}
			<button type="button" class="meta-xs w-full cursor-pointer border-t px-4 py-2 text-left hover:underline" style="border-color: var(--border-subtle);" onclick={() => (shown += STEP)}>Voir {Math.min(STEP, rows.length - shown)} de plus ({rows.length - shown} restants)</button>
		{/if}
	{:else}
		<p class="meta-xs p-4">Aucune dépense avec ces filtres.</p>
	{/if}
</section>

<style>
	.m-row {
		cursor: pointer;
		transition: background-color var(--motion-fast, 120ms) ease;
	}
	.m-row:hover {
		background-color: var(--surface-hover, var(--surface-2));
	}
	.dot {
		display: inline-block;
		width: 6px;
		height: 6px;
		margin-right: 6px;
		border-radius: 50%;
		vertical-align: middle;
	}
	.spark {
		display: flex;
		align-items: flex-end;
		gap: 1.5px;
		width: 84px;
		height: 18px;
		margin: 0 auto;
	}
	.bar {
		flex: 1;
		border-radius: 1px;
		background-color: var(--chart-spend);
		opacity: 0.55;
	}
	.bar.now {
		opacity: 1;
		background-color: var(--chart-focus);
	}
</style>
