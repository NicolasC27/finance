<script lang="ts">
	import type { Snippet } from 'svelte';
	import { getCategory, txKey } from '$lib/categories';
	import { isPlannedInstalment, signedAmount } from '$lib/data';
	import { formatEUR } from '$lib/sensitiveFormat';
	import { feedDays, usualDaySpend } from '$lib/txFeed';
	import type { CategoryId, Transaction } from '$lib/types';
	import InstalmentChip from './InstalmentChip.svelte';
	import MerchantMark from './MerchantMark.svelte';
	import { isPrivateTx } from '$lib/txPrivate.svelte';

	/**
	 * « Fil » view of Transactions (#311): one block per day like a bank app, big merchant marks, the
	 * day's spending against the usual day (median of the days with spending under the same filters),
	 * the instalments to come folded in a band on top. A row opens the same detail as the list.
	 */
	let {
		txs,
		all,
		today,
		label,
		markLabel,
		catOf,
		counted,
		expandedKey,
		onToggle,
		detail
	}: {
		txs: readonly Transaction[];
		all: readonly Transaction[];
		today: string;
		label: (tx: Transaction) => string;
		/** Label the merchant mark reads (the full one: « Payé en Swile : … » shows the Swile logo). */
		markLabel: (tx: Transaction) => string;
		catOf: (tx: Transaction) => CategoryId;
		counted: (tx: Transaction) => boolean;
		expandedKey: string | null;
		onToggle: (tx: Transaction) => void;
		detail: Snippet<[Transaction]>;
	} = $props();

	const upcoming = $derived(txs.filter((t) => isPlannedInstalment(t) && t.booking_date > today).sort((a, b) => a.booking_date.localeCompare(b.booking_date)));
	const days = $derived(feedDays(txs.filter((t) => !upcoming.includes(t)), counted));
	const usual = $derived(usualDaySpend(all, counted));
	const upcomingTotal = $derived(upcoming.reduce((a, t) => a + signedAmount(t), 0));
	let showUpcoming = $state(false);

	const dayLong = (iso: string) => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
	const signed = (n: number) => (n < 0 ? `−${formatEUR(-n)}` : `+${formatEUR(n)}`);
</script>

{#snippet row(tx: Transaction)}
	{@const amount = signedAmount(tx)}
	{@const cat = getCategory(catOf(tx))}
	{@const open = expandedKey === txKey(tx)}
	<li>
		<button type="button" class="feed-row" class:open aria-expanded={open} onclick={() => onToggle(tx)}>
			<span class:tx-private={isPrivateTx(tx)}><MerchantMark label={markLabel(tx)} id={catOf(tx)} size={34} /></span>
			<span class="min-w-0 flex-1 text-left">
				<span class="block truncate text-[13.5px] font-medium" class:tx-private={isPrivateTx(tx)}>{label(tx)}</span>
				<span class="meta-xs flex items-center gap-1.5 truncate"><span class="dot" style="background-color: {cat.color};" aria-hidden="true"></span>{cat.label}<InstalmentChip {tx} class="ml-1" /></span>
			</span>
			<span class:tx-private={isPrivateTx(tx)} class="tabular shrink-0 text-[14px] {amount < 0 ? '' : 'text-accent'}" style={Math.abs(amount) >= 100 ? 'font-weight: 600;' : Math.abs(amount) < 5 ? 'opacity: 0.55;' : ''}>{signed(amount)}</span>
		</button>
		{#if open}<div class="feed-detail">{@render detail(tx)}</div>{/if}
	</li>
{/snippet}

<div class="feed mb-3 space-y-3">
	{#if upcoming.length}
		<section class="card overflow-hidden">
			<button type="button" class="band" aria-expanded={showUpcoming} onclick={() => (showUpcoming = !showUpcoming)}>
				<span class="meta-xs w-3" aria-hidden="true">{showUpcoming ? '▾' : '▸'}</span>
				<span class="text-[12.5px] font-medium">À venir</span>
				<span class="meta-xs">{upcoming.length} échéance{upcoming.length > 1 ? 's' : ''} · prochaine le {dayLong(upcoming[0]!.booking_date)}</span>
				<span class="min-w-0 flex-1"></span>
				<span class="tabular text-[13px]">{signed(upcomingTotal)}</span>
			</button>
			{#if showUpcoming}<ul class="divide-y divide-[var(--border-subtle)] border-t" style="border-color: var(--border-subtle);">{#each upcoming as tx (txKey(tx))}{@render row(tx)}{/each}</ul>{/if}
		</section>
	{/if}
	{#each days as d (d.day)}
		<section class="card overflow-hidden">
			<header class="day">
				<span class="day-name">{d.day ? dayLong(d.day) : 'En cours'}</span>
				<span class="min-w-0 flex-1"></span>
				{#if d.spend > 0}
					{#if usual > 0}
						<span class="gauge" title="Dépensé ce jour : {formatEUR(d.spend)} — Journée habituelle : {formatEUR(usual)} (médiane des jours avec dépenses, mêmes filtres)">
							<span class="fill" class:over={d.spend > usual * 1.5} style="width: {Math.min(100, (d.spend / (usual * 2)) * 100)}%;"></span>
							<span class="tick" aria-hidden="true"></span>
						</span>
					{/if}
					<span class="tabular text-[12.5px]">−{formatEUR(d.spend)}</span>
				{/if}
				{#if d.income > 0}<span class="tabular text-accent text-[12.5px]">+{formatEUR(d.income)}</span>{/if}
			</header>
			<ul class="divide-y divide-[var(--border-subtle)]">{#each d.txs as tx (txKey(tx))}{@render row(tx)}{/each}</ul>
		</section>
	{:else}
		<p class="card meta-xs p-4 text-center">Aucune opération avec ces filtres.</p>
	{/each}
</div>

<style>
	.band,
	.day {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		width: 100%;
		padding: 0.55rem 0.9rem;
	}
	.band {
		cursor: pointer;
		background-color: color-mix(in srgb, var(--accent) 5%, transparent);
	}
	.day {
		border-bottom: 1px solid var(--border-subtle);
	}
	.day-name {
		display: inline-block;
		font-size: 12.5px;
		font-weight: 600;
	}
	.day-name::first-letter {
		text-transform: uppercase;
	}
	.gauge {
		position: relative;
		width: 64px;
		height: 5px;
		border-radius: 999px;
		background-color: var(--chart-track);
		overflow: hidden;
	}
	.fill {
		position: absolute;
		inset: 0 auto 0 0;
		border-radius: 999px;
		background-color: var(--chart-spend);
	}
	.fill.over {
		background-color: var(--amber);
	}
	.tick {
		position: absolute;
		left: 50%;
		top: -1px;
		bottom: -1px;
		width: 1.5px;
		background-color: var(--text-secondary);
		opacity: 0.6;
	}
	.feed-row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		width: 100%;
		padding: 0.6rem 0.9rem;
		cursor: pointer;
		transition: background-color var(--motion-fast, 120ms) ease;
	}
	.feed-row:hover,
	.feed-row.open {
		background-color: var(--surface-hover, var(--surface-2));
	}
	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		flex-shrink: 0;
	}
	.feed-detail {
		padding: 0.5rem 1rem 0.9rem;
		background-color: var(--bg);
	}
</style>
