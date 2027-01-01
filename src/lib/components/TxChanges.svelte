<script lang="ts">
	import { untrack } from 'svelte';
	import { formatDateShort, formatMonth } from '$lib/format';
	import { merchantKey } from '$lib/merchant';
	import { formatEUR } from '$lib/sensitiveFormat';
	import { monthChanges, shiftMonth, UP_MIN, type MerchantChange } from '$lib/txInsights';
	import type { CategoryId, Transaction } from '$lib/types';
	import MerchantMark from './MerchantMark.svelte';

	/**
	 * « Ce qui change » view of Transactions (#326): a month against the one before, merchant by
	 * merchant, in three columns: the new ones, those spending more, the usual ones gone. The current
	 * month is compared up to today's day. A merchant opens its operations in the list.
	 */
	let {
		txs,
		today,
		label,
		markLabel,
		catOf,
		counted,
		onPick
	}: {
		/** Operations under the page filters, whatever the period. */
		txs: readonly Transaction[];
		/** Today, or the last day of the data when it stops earlier: the month compared up to that day. */
		today: string;
		label: (tx: Transaction) => string;
		markLabel: (tx: Transaction) => string;
		catOf: (tx: Transaction) => CategoryId;
		counted: (tx: Transaction) => boolean;
		onPick: (tx: Transaction) => void;
	} = $props();

	const current = $derived(today.slice(0, 7));
	let month = $state(untrack(() => today.slice(0, 7)));
	const first = $derived(txs.reduce((a, t) => (t.booking_date && t.booking_date.slice(0, 7) < a ? t.booking_date.slice(0, 7) : a), current));
	const keyOf = (tx: Transaction) => merchantKey(tx.remittance_information);
	const c = $derived(monthChanges(txs, month, today, keyOf, counted));
	const delta = $derived(c.previousSpend > 0 ? (c.spend - c.previousSpend) / c.previousSpend : null);
	const LIMIT = 8;
	let showAll = $state<Record<string, boolean>>({});

	const columns = $derived([
		{ id: 'fresh', title: 'Nouveaux', tip: 'Nouveaux commerçants\nJamais vus avant ce mois, avec les filtres de la page', rows: c.fresh, tone: 'var(--accent)' },
		{ id: 'up', title: 'En hausse', tip: `Dépenses en hausse\nAu moins +${UP_MIN.euros} € et +${UP_MIN.share * 100} % par rapport au mois d’avant${c.upTo ? `, à la même date (jusqu’au ${c.upTo})` : ''}`, rows: c.up, tone: 'var(--amber)' },
		{ id: 'gone', title: 'Disparus', tip: `Habitués absents\nVus au moins 2 des 3 mois d’avant, aucune dépense ce mois${c.upTo ? ' ; seulement une fois leur date du mois dernier passée' : ''}`, rows: c.gone, tone: 'var(--text-secondary)' }
	]);

	/** Month step from the page's month keys (← → by default), within the data. */
	export function step(k: number): boolean {
		const next = shiftMonth(month, k);
		if (next < first || next > current) return false;
		month = next;
		return true;
	}
</script>

{#snippet line(r: MerchantChange, kind: string)}
	<li>
		<button type="button" class="change-row" title={`${label(r.tx)}\nClic : ses opérations dans la liste`} onclick={() => onPick(r.tx)}>
			<MerchantMark label={markLabel(r.tx)} id={catOf(r.tx)} size={24} />
			<span class="min-w-0 flex-1 text-left">
				<span class="block truncate text-[12.5px] font-medium">{label(r.tx)}</span>
				<span class="meta-xs block truncate">
					{#if kind === 'fresh'}le {formatDateShort(r.tx.booking_date)}{:else if kind === 'up'}{formatEUR(r.amount)} contre {formatEUR(r.previous)}{:else}{formatEUR(r.previous)} le {formatDateShort(r.tx.booking_date)}{/if}
				</span>
			</span>
			<span class="tabular shrink-0 text-[13px]" class:soft={kind === 'gone'}>{kind === 'up' ? `+${formatEUR(r.amount - r.previous)}` : kind === 'gone' ? '—' : formatEUR(r.amount)}</span>
		</button>
	</li>
{/snippet}

<div class="changes mb-3">
	<div class="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
		<div class="flex items-center overflow-hidden rounded-full border" style="border-color: var(--hairline);" role="group" aria-label="Mois comparé">
			<button type="button" class="press cursor-pointer py-1 pr-1 pl-2.5 text-xs font-medium disabled:cursor-default disabled:opacity-30" style="color: var(--text-2);" disabled={month <= first} aria-label="Mois précédent" title="Mois précédent (←)" onclick={() => step(-1)}>‹</button>
			<span class="tabular min-w-[7.5rem] px-1.5 py-1 text-center text-xs font-medium" style="color: var(--accent);">{formatMonth(month)}</span>
			<button type="button" class="press cursor-pointer py-1 pr-2.5 pl-1 text-xs font-medium disabled:cursor-default disabled:opacity-30" style="color: var(--text-2);" disabled={month >= current} aria-label="Mois suivant" title="Mois suivant (→)" onclick={() => step(1)}>›</button>
		</div>
		<p class="meta-xs">
			dépensé <span class="tabular" style="color: var(--text);">{formatEUR(c.spend)}</span>
			contre <span class="tabular">{formatEUR(c.previousSpend)}</span> en {formatMonth(c.previousMonth).split(' ')[0]!.toLowerCase()}{c.upTo ? ` au ${c.upTo}` : ''}
			{#if delta !== null && Math.abs(delta) >= 0.01}<span class="tabular" style={delta > 0.1 ? 'color: var(--amber);' : ''}>({delta > 0 ? '+' : '−'}{Math.round(Math.abs(delta) * 100)} %)</span>{/if}
		</p>
	</div>
	<div class="grid gap-3 md:grid-cols-3">
		{#each columns as col (col.id)}
			<section class="card overflow-hidden">
				<header class="col-head" title={col.tip}>
					<span class="dot" style="background-color: {col.tone};" aria-hidden="true"></span>
					<span class="text-[12.5px] font-semibold">{col.title}</span>
					<span class="meta-xs tabular">{col.rows.length}</span>
				</header>
				{#if col.rows.length}
					<ul class="divide-y divide-[var(--border-subtle)]">
						{#each showAll[col.id] ? col.rows : col.rows.slice(0, LIMIT) as r (r.key)}{@render line(r, col.id)}{/each}
					</ul>
					{#if col.rows.length > LIMIT}
						<button type="button" class="meta-xs w-full cursor-pointer px-3 py-2 text-left hover:underline" onclick={() => (showAll = { ...showAll, [col.id]: !showAll[col.id] })}>{showAll[col.id] ? 'Moins' : `et ${col.rows.length - LIMIT} autre${col.rows.length - LIMIT > 1 ? 's' : ''}`}</button>
					{/if}
				{:else}
					<p class="meta-xs px-3 py-4">Aucun.</p>
				{/if}
			</section>
		{/each}
	</div>
</div>

<style>
	.col-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.55rem 0.8rem;
		border-bottom: 1px solid var(--border-subtle);
	}
	.dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
	}
	.change-row {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		width: 100%;
		padding: 0.45rem 0.8rem;
		cursor: pointer;
		transition: background-color var(--motion-fast, 120ms) ease;
	}
	.change-row:hover {
		background-color: var(--surface-hover, var(--surface-2));
	}
	.soft {
		color: var(--text-secondary);
	}
</style>
