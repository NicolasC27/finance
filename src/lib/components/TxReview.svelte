<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { modal } from '$lib/actions/modal';
	import { CATEGORIES, getCategory } from '$lib/categories';
	import { signedAmount } from '$lib/data';
	import { formatEUR } from '$lib/sensitiveFormat';
	import { fold } from '$lib/searchQuery';
	import { openSplit, splitOf, splitState } from '$lib/splits.svelte';
	import { isReviewed, markReviewed } from '$lib/txReview.svelte';
	import { portal } from '$lib/actions/portal';
	import type { CategoryId, Transaction } from '$lib/types';
	import MerchantMark from './MerchantMark.svelte';
	import { isPrivateTx } from '$lib/txPrivate.svelte';

	/**
	 * Review mode of Transactions (#336): the operations of a month one at a time, driven from the
	 * keyboard. Entrée validates and goes to the next one not seen yet, ← → move, C picks a category
	 * (type to filter), D splits, N writes a note, M hides from or brings back to the budget.
	 */
	let {
		txs,
		title,
		label,
		markLabel,
		catOf,
		marks,
		setCategory,
		saveNote,
		canHide,
		toggleBudget,
		onClose
	}: {
		/** Operations to review, oldest first. */
		txs: readonly Transaction[];
		/** Period reviewed (« octobre 2026 »). */
		title: string;
		label: (tx: Transaction) => string;
		markLabel: (tx: Transaction) => string;
		catOf: (tx: Transaction) => CategoryId;
		/** Short facts written under the amount (payment, via PayPal, hidden…). */
		marks: (tx: Transaction) => string[];
		setCategory: (tx: Transaction) => ((id: CategoryId) => void) | null;
		saveNote: (tx: Transaction, note: string) => void;
		canHide: (tx: Transaction) => boolean;
		toggleBudget: (tx: Transaction) => void;
		onClose: () => void;
	} = $props();

	const firstOpen = untrack(() => Math.max(0, txs.findIndex((t) => !isReviewed(t))));
	let index = $state(firstOpen);
	const tx = $derived(txs[Math.min(index, txs.length - 1)]);
	const seenCount = $derived(txs.filter(isReviewed).length);
	const done = $derived(seenCount === txs.length);
	const amount = $derived(tx ? signedAmount(tx) : 0);
	const cat = $derived(tx ? getCategory(catOf(tx)) : null);
	const dayLong = (iso: string) => (iso ? new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`)) : 'en cours');

	let picking = $state(false);
	let query = $state('');
	let pick = $state(0);
	let pickInput = $state<HTMLInputElement | null>(null);
	const choices = $derived(CATEGORIES.filter((c) => !query.trim() || fold(c.label).includes(fold(query.trim()))));

	let noting = $state(false);
	let noteDraft = $state('');
	let noteInput = $state<HTMLInputElement | null>(null);

	/** Next operation not seen after `from` (wrapping), else stays. */
	function nextOpen(from: number): number {
		for (let k = 1; k <= txs.length; k++) {
			const i = (from + k) % txs.length;
			if (!isReviewed(txs[i]!)) return i;
		}
		return Math.min(from + 1, txs.length - 1);
	}
	function validate() {
		if (!tx) return;
		markReviewed(tx);
		index = nextOpen(index);
	}
	async function startPick() {
		if (!tx || !setCategory(tx)) return;
		if (splitOf(tx)) return openSplit(tx);
		picking = true;
		query = '';
		pick = Math.max(0, CATEGORIES.findIndex((c) => c.id === catOf(tx)));
		await tick();
		pickInput?.focus();
	}
	function choose(id: CategoryId | undefined) {
		const set = tx && setCategory(tx);
		picking = false;
		if (!id || !set) return;
		if (id !== catOf(tx)) set(id);
		validate();
	}
	async function startNote() {
		if (!tx) return;
		noting = true;
		noteDraft = tx.note ?? '';
		await tick();
		noteInput?.focus();
	}
	function endNote(save: boolean) {
		if (save && tx) saveNote(tx, noteDraft);
		noting = false;
	}

	function onKey(e: KeyboardEvent) {
		if (picking || noting || splitState.editing || e.metaKey || e.ctrlKey || e.altKey) return;
		if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
		const k = e.key.toLowerCase();
		if (e.key === 'Enter') validate();
		else if (e.key === 'ArrowRight') index = Math.min(txs.length - 1, index + 1);
		else if (e.key === 'ArrowLeft') index = Math.max(0, index - 1);
		else if (k === 'c') void startPick();
		else if (k === 'n') void startNote();
		else if (k === 'd' && tx) openSplit(tx);
		else if (k === 'm' && tx && canHide(tx)) toggleBudget(tx);
		else if (k === 'u' && tx) markReviewed(tx, false);
		else return;
		e.preventDefault();
	}
</script>

<svelte:window onkeydown={onKey} />

<div class="review-overlay fixed inset-0 z-50 flex items-center justify-center p-4" role="presentation" use:portal>
	<div class="review card w-full max-w-[560px] p-5" role="dialog" aria-modal="true" aria-label="Revue des opérations" use:modal={{ onEscape: () => (picking ? (picking = false) : noting ? endNote(false) : onClose()) }}>
		<div class="flex items-center gap-3">
			<p class="label-plain">Revue · {title}</p>
			<span class="flex-1"></span>
			<span class="meta-xs tabular">{seenCount} / {txs.length} vues</span>
			<button type="button" class="meta-xs cursor-pointer text-[18px] leading-none" aria-label="Fermer" onclick={onClose}>×</button>
		</div>
		<div class="progress mt-2" aria-hidden="true"><span style="width: {txs.length ? (seenCount / txs.length) * 100 : 0}%;"></span></div>

		{#if !tx}
			<p class="mt-6 text-center">Aucune opération sur cette période.</p>
		{:else}
			<div class="mt-5 flex items-start gap-4">
				<span class:tx-private={isPrivateTx(tx)}><MerchantMark label={markLabel(tx)} id={catOf(tx)} size={44} /></span>
				<div class="min-w-0 flex-1">
					<p class="serif truncate text-[22px] leading-tight" class:tx-private={isPrivateTx(tx)}>{label(tx)}</p>
					<p class="meta-xs mt-1">{dayLong(tx.booking_date)} · <span class="tabular">{index + 1}</span> sur {txs.length}{#if isReviewed(tx)} · <span style="color: var(--accent);">vue ✓</span>{/if}</p>
				</div>
				<p class="tabular text-[24px] font-medium {amount < 0 ? '' : 'text-accent'}" class:tx-private={isPrivateTx(tx)}>{amount < 0 ? '−' : '+'}{formatEUR(Math.abs(amount))}</p>
			</div>
			{#if marks(tx).length}
				<p class="mt-2 flex flex-wrap gap-1.5">{#each marks(tx) as m (m)}<span class="chip chip-outline">{m}</span>{/each}</p>
			{/if}

			<div class="field mt-4">
				<span class="meta-xs w-20 shrink-0">Catégorie</span>
				{#if picking}
					<div class="min-w-0 flex-1">
						<input
							bind:this={pickInput}
							bind:value={query}
							class="input-surface w-full"
							placeholder="Tape pour filtrer, Entrée pour choisir"
							aria-label="Catégorie"
							oninput={() => (pick = 0)}
							onkeydown={(e) => {
								if (e.key === 'ArrowDown') { e.preventDefault(); pick = Math.min(choices.length - 1, pick + 1); }
								else if (e.key === 'ArrowUp') { e.preventDefault(); pick = Math.max(0, pick - 1); }
								else if (e.key === 'Enter') { e.preventDefault(); choose(choices[pick]?.id); }
								else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); picking = false; }
							}}
						/>
						<ul class="choices mt-1.5" role="listbox" aria-label="Catégories">
							{#each choices as c, i (c.id)}
								<li><button type="button" class="choice" class:on={i === pick} role="option" aria-selected={i === pick} onclick={() => choose(c.id)}><span class="dot" style="background-color: {c.color};"></span>{c.label}</button></li>
							{/each}
						</ul>
					</div>
				{:else}
					<button type="button" class="value" disabled={!setCategory(tx)} onclick={startPick}><span class="dot" style="background-color: {cat?.color};"></span>{cat?.label}</button>
					<kbd class="kbd">C</kbd>
				{/if}
			</div>
			<div class="field mt-2">
				<span class="meta-xs w-20 shrink-0">Note</span>
				{#if noting}
					<input
						bind:this={noteInput}
						bind:value={noteDraft}
						class="input-surface min-w-0 flex-1"
						placeholder="Entrée pour enregistrer"
						aria-label="Note"
						onkeydown={(e) => {
							if (e.key === 'Enter') { e.preventDefault(); endNote(true); }
							else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endNote(false); }
						}}
					/>
				{:else}
					<button type="button" class="value" onclick={startNote}>{tx.note || 'Aucune note'}</button>
					<kbd class="kbd">N</kbd>
				{/if}
			</div>

			{#if done}
				<p class="mt-5 text-center text-[14px]" style="color: var(--accent);">Tout est vu ✓</p>
			{/if}

			<div class="mt-5 flex items-center gap-2">
				<button type="button" class="btn btn-secondary btn-sm" disabled={index === 0} onclick={() => (index = Math.max(0, index - 1))}>←</button>
				<button type="button" class="btn btn-secondary btn-sm" disabled={index >= txs.length - 1} onclick={() => (index = Math.min(txs.length - 1, index + 1))}>→</button>
				<span class="flex-1"></span>
				<button type="button" class="btn btn-secondary btn-sm" onclick={() => openSplit(tx)}>Diviser <kbd class="kbd">D</kbd></button>
				{#if canHide(tx)}<button type="button" class="btn btn-secondary btn-sm" onclick={() => toggleBudget(tx)}>Masquer / réintégrer <kbd class="kbd">M</kbd></button>{/if}
				<button type="button" class="btn btn-primary btn-sm" onclick={validate}>Valider <kbd class="kbd">Entrée</kbd></button>
			</div>
			<p class="meta-xs mt-3 text-center">← → pour naviguer · U pour revoir · Échap pour fermer</p>
		{/if}
	</div>
</div>

<style>
	.review-overlay {
		background-color: rgba(0, 0, 0, 0.45);
	}
	.progress {
		height: 3px;
		overflow: hidden;
		border-radius: 999px;
		background-color: var(--chart-track);
	}
	.progress span {
		display: block;
		height: 100%;
		background-color: var(--accent);
		transition: width var(--motion-fast, 120ms) ease;
	}
	.field {
		display: flex;
		align-items: flex-start;
		gap: 0.6rem;
		font-size: 13px;
	}
	.value {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		flex: 1;
		text-align: left;
		cursor: pointer;
	}
	.value:disabled {
		cursor: default;
	}
	.dot {
		width: 8px;
		height: 8px;
		flex-shrink: 0;
		border-radius: 50%;
	}
	.choices {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 2px;
		max-height: 13rem;
		overflow-y: auto;
	}
	.choice {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		padding: 0.25rem 0.4rem;
		border-radius: 6px;
		font-size: 12.5px;
		text-align: left;
		cursor: pointer;
	}
	.choice.on,
	.choice:hover {
		background-color: var(--accent-soft);
	}
</style>
