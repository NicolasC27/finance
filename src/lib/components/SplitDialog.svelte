<script lang="ts">
	import { untrack } from 'svelte';
	import { modal } from '$lib/actions/modal';
	import { CATEGORIES, categorize, getCategory } from '$lib/categories';
	import { signedAmount } from '$lib/data';
	import { formatDate } from '$lib/format';
	import { listLabel } from '$lib/merchantSearch';
	import { budgetState } from '$lib/budget.svelte';
	import { formatEUR } from '$lib/sensitiveFormat';
	import { closeSplit, isAutoSplit, setSplit, splitOf } from '$lib/splits.svelte';
	import { restOf, type SplitPart } from '$lib/splits';
	import { getMerchantCategoryMap } from '$lib/store.svelte';
	import type { CategoryId, Transaction } from '$lib/types';

	/**
	 * « Diviser » (#328): one payment in several categories. The parts are typed one by one, the last
	 * takes what is left; « Annuler la division » brings the operation back whole.
	 */
	let { tx }: { tx: Transaction } = $props();

	const total = $derived(Math.abs(signedAmount(tx)));
	const initial = untrack(() => {
		const saved = splitOf(tx);
		if (saved) return saved.map((p) => ({ ...p }));
		const own = categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());
		return [
			{ amount: 0, category: own },
			{ amount: 0, category: (own === 'loisirs' ? 'alimentation' : 'loisirs') as CategoryId }
		];
	});
	const wasSplit = untrack(() => !!splitOf(tx));
	const fromAmazon = untrack(() => isAutoSplit(tx));
	let parts = $state<SplitPart[]>(initial);
	const last = $derived(restOf(total, parts.slice(0, -1).map((p) => p.amount || 0)));
	const over = $derived(parts.slice(0, -1).reduce((a, p) => a + (p.amount || 0), 0) > total + 0.004);
	const ready = $derived(!over && last > 0 && parts.slice(0, -1).every((p) => p.amount > 0));

	function add() {
		parts = [...parts.slice(0, -1), { ...parts.at(-1)!, amount: last }, { amount: 0, category: 'autre' }];
	}
	function remove(i: number) {
		parts = parts.filter((_, j) => j !== i);
	}
	function save() {
		if (!ready) return;
		setSplit(tx, parts.map((p, i) => ({ category: p.category, amount: i === parts.length - 1 ? last : Math.round(p.amount * 100) / 100 })));
		closeSplit();
	}
	function undo() {
		setSplit(tx, null);
		closeSplit();
	}
</script>

<div class="split-overlay fixed inset-0 z-50 flex items-center justify-center p-4" role="presentation">
	<div class="w-full max-w-[440px] rounded-lg border p-5" style="border-color: var(--hairline); background-color: var(--surface);" role="dialog" aria-modal="true" aria-labelledby="split-title" use:modal={{ onEscape: closeSplit }}>
		<h2 id="split-title" class="serif text-xl">Diviser l’opération</h2>
		<p class="meta-xs mt-1">{listLabel(tx)} · {formatDate(tx.booking_date)} · <span class="tabular">{formatEUR(total)}</span></p>
		{#if fromAmazon}<p class="meta-xs mt-1">Parts proposées d’après les articles de la commande Amazon.</p>{/if}
		<form
			class="mt-4 space-y-2 text-[13px]"
			onsubmit={(e) => {
				e.preventDefault();
				save();
			}}
		>
			{#each parts as p, i (i)}
				{@const isLast = i === parts.length - 1}
				<div class="flex items-center gap-2">
					<span class="dot" style="background-color: {getCategory(p.category).color};" aria-hidden="true"></span>
					<select class="input-surface min-w-0 flex-1 cursor-pointer" bind:value={p.category} aria-label="Catégorie de la part {i + 1}">
						{#each CATEGORIES as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
					</select>
					{#if isLast}
						<span class="input-surface tabular w-28 text-right text-secondary" title="Le reste de l’opération">{formatEUR(last)}</span>
					{:else}
						<input class="input-surface tabular w-28 text-right" type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="0,00" bind:value={p.amount} aria-label="Montant de la part {i + 1}" data-autofocus={i === 0 ? true : undefined} />
					{/if}
					<button type="button" class="meta-xs w-5 cursor-pointer disabled:invisible" disabled={parts.length <= 2} aria-label="Retirer la part {i + 1}" onclick={() => remove(i)}>×</button>
				</div>
			{/each}
			<button type="button" class="meta-xs cursor-pointer hover:underline" onclick={add}>+ une part</button>
			{#if over}<p class="meta-xs" style="color: var(--amber);">Les parts dépassent le montant de l’opération.</p>{/if}
			<p class="meta-xs">Le budget compte chaque part dans sa catégorie ; le solde du compte ne change pas.</p>
			<div class="flex items-center gap-2 pt-2">
				{#if wasSplit}<button type="button" class="btn btn-secondary btn-sm" onclick={undo}>Annuler la division</button>{/if}
				<span class="flex-1"></span>
				<button type="button" class="btn btn-secondary btn-sm" onclick={closeSplit}>Fermer</button>
				<button type="submit" class="btn btn-primary btn-sm" disabled={!ready}>Diviser</button>
			</div>
		</form>
	</div>
</div>

<style>
	.split-overlay {
		background-color: rgba(0, 0, 0, 0.45);
	}
	.dot {
		width: 8px;
		height: 8px;
		flex-shrink: 0;
		border-radius: 50%;
	}
</style>
