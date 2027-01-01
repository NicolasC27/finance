<script lang="ts">
	import type { Transaction } from '$lib/types';
	import { categorize } from '$lib/categories';
	import { budgetState } from '$lib/budget.svelte';
	import { getMerchantCategoryMap } from '$lib/store.svelte';
	import { monthTotals } from '$lib/totals';
	import { formatEUR, formatMonth } from '$lib/format';
	import { periodPhrase } from '$lib/period';
	import BudgetRing from './BudgetRing.svelte';

	/**
	 * Monthly savings target (`budget:savings-target`): savings of the displayed month (income −
	 * spending, same convention as the Analyse page) and the remaining amount. No end-of-month pace:
	 * extrapolating the spending of a few days is below the 80 % reliability bar.
	 */
	let {
		transactions,
		monthKey,
		showRing = true
	}: {
		transactions: Transaction[];
		monthKey: string;
		/** Progress ring towards the goal (block element). */
		showRing?: boolean;
	} = $props();

	const KEY = 'budget:savings-target';
	function load(): number | null {
		try {
			const v = Number(localStorage.getItem(KEY));
			return Number.isFinite(v) && v > 0 ? v : null;
		} catch {
			return null;
		}
	}
	let target = $state<number | null>(load());
	let editing = $state(false);
	let draft = $state('');
	function save() {
		const v = Number(draft.replace(/\s/g, '').replace(',', '.'));
		target = Number.isFinite(v) && v > 0 ? Math.round(v) : null;
		try {
			if (target) localStorage.setItem(KEY, String(target));
			else localStorage.removeItem(KEY);
		} catch {
		}
		editing = false;
	}

	// Same totals as the rest of the app (totals.ts): savings & transfers are neither income nor
	// spending
	const totals = $derived(monthTotals(transactions, monthKey, (tx) => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap())));
	const savings = $derived(totals.net);

	const ratio = $derived(target ? Math.max(0, savings) / target : 0);
	const remaining = $derived(target ? Math.max(0, target - savings) : 0);
</script>

<div class="flex h-full flex-col">
	<div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
		<h2 class="label-xs">Objectif d'épargne</h2>
		<button type="button" class="meta-xs cursor-pointer whitespace-nowrap hover:underline" onclick={() => { draft = target ? String(target) : ''; editing = true; }}>{target ? `${formatEUR(target)} / mois · modifier` : 'fixer un objectif'}</button>
	</div>
	{#if editing}
		<form class="mt-2 flex flex-wrap items-center gap-2" onsubmit={(e) => { e.preventDefault(); save(); }}>
			<input type="text" inputmode="numeric" class="input-surface tabular w-28" placeholder="1 200" bind:value={draft} aria-label="Objectif mensuel en euros" />
			<span class="meta-xs">€ / mois</span>
			<button type="submit" class="btn btn-primary btn-sm">OK</button>
			<button type="button" class="btn btn-secondary btn-sm" onclick={() => (editing = false)}>Annuler</button>
		</form>
	{/if}
	<div class="mt-2 flex items-center gap-4">
		{#if target && showRing}
			<BudgetRing {ratio} color={savings < 0 ? 'var(--amber)' : 'var(--gain)'} size={56} stroke={6} over={false}>
				{Math.round(ratio * 100)} %
			</BudgetRing>
		{/if}
		<div class="min-w-0">
			<p class="stat-amount tabular" style="color: {savings >= 0 ? 'var(--gain)' : 'var(--amber)'};">{savings >= 0 ? '+' : '−'}{formatEUR(Math.abs(savings))}</p>
			<p class="meta-xs">mis de côté {periodPhrase(monthKey, false, (k) => formatMonth(k).toLowerCase())}{#if target} · reste {formatEUR(remaining)}{/if}</p>
		</div>
	</div>
</div>
