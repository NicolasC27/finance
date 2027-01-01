<script lang="ts">
	import { tick } from 'svelte';
	import { getCategory, txKey } from '$lib/categories';
	import { getTransactions } from '$lib/store.svelte';
	import { rulesState } from '$lib/rules.svelte';
	import { merchantLabel } from '$lib/merchant';
	import { applyTxAi, askHint, askTxAi, canAskTxAi, closeTxAi, discardTxAi, dismissHint, followHint, txAiHint, txAiPreview, txAiState } from '$lib/txAi.svelte';
	import { TX_AI_MAX_ORDER } from '$lib/txAi';

	/**
	 * « Demander à l'IA » beside the operations, bottom right of the Transactions page: the order
	 * field on what the user pointed at, the AI's proposal (its summary, how many operations change,
	 * what it could not do) with « Appliquer » / « Annuler », the rows showing the preview; when
	 * closed, the « faire pareil » offer after repeated manual changes. Raised above the learned-rule
	 * offer when both show.
	 */

	let input = $state<HTMLInputElement>();
	let draft = $state('');

	const preview = $derived(txAiPreview());
	const hint = $derived(txAiState.open ? null : txAiHint());
	const hintName = $derived.by(() => {
		if (!hint) return '';
		if (hint.match.kind === 'word') return hint.match.value.charAt(0) + hint.match.value.slice(1).toLowerCase();
		const tx = getTransactions().find((t) => txKey(t) === hint.examples[0]);
		return tx ? merchantLabel(tx.remittance_information) : hint.match.value;
	});
	const rules = $derived(txAiState.result?.actions.filter((a) => a.type === 'add_rule') ?? []);
	const count = $derived(preview.size);

	$effect(() => {
		if (!txAiState.open) return;
		draft = txAiState.order;
		void tick().then(() => input?.focus());
	});

	function send(e: SubmitEvent) {
		e.preventDefault();
		if (draft.trim() && !txAiState.asking) void askTxAi(draft);
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key !== 'Escape') return;
		e.stopPropagation();
		if (txAiState.result || txAiState.asking) discardTxAi();
		else closeTxAi();
	}
</script>

{#if txAiState.open && canAskTxAi()}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<section class="ai-dock card p-3" class:ai-raised={rulesState.prompt} aria-label="Demander à l’IA" onkeydown={onKeydown}>
		<div class="flex items-center gap-2">
			<span aria-hidden="true">✨</span>
			<h2 class="min-w-0 flex-1 truncate text-[13px] font-medium">Demander à l’IA <span class="meta-xs">· {txAiState.scopeLabel}</span></h2>
			<button type="button" class="ai-close" aria-label="Fermer" title="Fermer (Échap)" onclick={closeTxAi}>
				<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
			</button>
		</div>
		<form class="mt-2 flex gap-2" onsubmit={send}>
			<input
				bind:this={input}
				bind:value={draft}
				class="input-surface min-w-0 flex-1"
				maxlength={TX_AI_MAX_ORDER}
				placeholder="« c’est un cadeau, range en Loisirs et tague anniversaire »"
				aria-label="Ce que l’IA doit changer"
				disabled={txAiState.asking}
			/>
			<button type="submit" class="btn btn-secondary btn-sm" disabled={!draft.trim() || txAiState.asking}>Envoyer</button>
		</form>
		{#if txAiState.asking}
			<p class="meta-xs mt-2 flex items-center gap-2">
				<span class="ai-pulse" aria-hidden="true"></span>
				L’IA lit {txAiState.sent} opération{txAiState.sent > 1 ? 's' : ''}…
				<button type="button" class="cursor-pointer hover:underline" onclick={discardTxAi}>Arrêter</button>
			</p>
		{:else}
			{#if txAiState.error}
				<p class="mt-2 text-[12px]" style="color: var(--amber);" role="alert">{txAiState.error}</p>
			{/if}
			{#if txAiState.result}
			{@const r = txAiState.result}
			<div class="mt-2" role="status">
				{#if r.resume}<p class="text-[12px]">{r.resume}</p>{/if}
				{#if r.actions.length}
					<p class="meta-xs mt-1">
						{count} opération{count > 1 ? 's' : ''} changée{count > 1 ? 's' : ''} sur {txAiState.sent} lue{txAiState.sent > 1 ? 's' : ''}, marquée{count > 1 ? 's' : ''} ✨ dans la liste{#each rules as rule, i (i)}{#if rule.type === 'add_rule'} · règle « {rule.keyword} » → {getCategory(rule.categoryId).label}{/if}{/each}
					</p>
				{/if}
				{#if r.rejected.length}
					<details class="meta-xs mt-1">
						<summary class="cursor-pointer">{r.rejected.length} proposition{r.rejected.length > 1 ? 's' : ''} écartée{r.rejected.length > 1 ? 's' : ''}</summary>
						<ul class="mt-1 list-disc pl-4">
							{#each r.rejected as reason, i (i)}<li>{reason}</li>{/each}
						</ul>
					</details>
				{/if}
				{#if txAiState.leftOut}
					<p class="meta-xs mt-1">{txAiState.leftOut} opérations plus anciennes non montrées : filtre la liste pour viser plus loin.</p>
				{/if}
				<div class="mt-2 flex justify-end gap-2">
					<button type="button" class="btn btn-secondary btn-sm" onclick={discardTxAi}>Annuler</button>
					{#if r.actions.length}
						<button type="button" class="btn btn-primary btn-sm" onclick={applyTxAi}>Appliquer</button>
					{/if}
				</div>
			</div>
			{/if}
		{/if}
	</section>
{:else if hint}
	<section class:ai-raised={rulesState.prompt} class="ai-dock ai-hint card flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2" aria-label="Faire pareil">
		<p class="min-w-0 flex-1 text-[12px]">
			<span aria-hidden="true">✨</span>
			{hint.keys.length > 1 ? `Les ${hint.keys.length} autres` : 'L’autre'} <strong class="font-medium">{hintName}</strong> en {getCategory(hint.from).label} aussi en {getCategory(hint.to).label} ?
		</p>
		<div class="flex items-center gap-1.5">
			<button type="button" class="btn btn-primary btn-sm" onclick={() => followHint(hint)}>Faire pareil</button>
			{#if canAskTxAi()}
				<button type="button" class="btn btn-secondary btn-sm" title="L’IA regarde chacune, tes corrections en exemple" onclick={() => askHint(hint, hintName)}>Demander à l’IA</button>
			{/if}
			<button type="button" class="ai-close" aria-label="Ne plus proposer" title="Ne plus proposer" onclick={() => dismissHint(hint.id)}>
				<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
			</button>
		</div>
	</section>
{/if}

<style>
	.ai-dock {
		position: fixed;
		right: 1rem;
		bottom: calc(env(safe-area-inset-bottom, 0px) + 84px);
		z-index: 60;
		width: min(28rem, calc(100vw - 2rem));
		box-shadow: var(--shadow-soft);
		animation: ai-dock-in var(--motion-slow) var(--ease-spring) backwards;
	}

	@media (min-width: 1024px) {
		.ai-dock {
			bottom: 1.25rem;
		}
	}

	/* Above the learned-rule offer (RulePrompt), which sits in the same corner */
	.ai-raised {
		bottom: calc(env(safe-area-inset-bottom, 0px) + 84px + 8.5rem);
	}

	@media (min-width: 1024px) {
		.ai-raised {
			bottom: calc(1.5rem + 8.5rem);
		}
	}

	.ai-close {
		display: grid;
		width: 1.5rem;
		height: 1.5rem;
		flex-shrink: 0;
		place-items: center;
		border-radius: 999px;
		color: var(--text-secondary);
		cursor: pointer;
	}

	.ai-close:hover {
		color: var(--text);
		background-color: var(--surface-hover);
	}

	.ai-pulse {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 999px;
		background-color: var(--accent);
		animation: ai-pulse 1.2s ease-in-out infinite;
	}

	@keyframes ai-pulse {
		50% {
			opacity: 0.3;
		}
	}

	@keyframes ai-dock-in {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.ai-dock,
		.ai-pulse {
			animation: none;
		}
	}
</style>
