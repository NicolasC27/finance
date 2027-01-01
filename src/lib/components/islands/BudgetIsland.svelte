<script lang="ts">
	import { monthFigures, plural } from '$lib/islands.svelte';
	import { sensitiveEUR } from '$lib/format';
	import type { CategoryId } from '$lib/types';
	import type { IslandProps } from '$lib/mapCanvas';
	import { DRAG_MIME, decodeDrag } from '$lib/islandActions';
	import { dragState, dropTarget, findByKey, moveToCategory } from '$lib/islandActions.svelte';
	import EnvelopeKnob from './EnvelopeKnob.svelte';

	/**
	 * « Enveloppes »: each budgeted category with what was spent and its knob, the fullest first; the
	 * count and what is left when summarised. An operation row dropped on an envelope moves there (#232).
	 * A month ahead of the data (#235) lists the planned amounts, marked « prévu ».
	 */
	let { month, detailed, projected }: IslandProps = $props();

	const figures = $derived(monthFigures(month));
	const over = $derived(figures.envelopes.filter((e) => e.over));

	/** Envelope under the browser's drag (a finger's drag is in dragState.over). */
	let hover = $state<CategoryId | null>(null);

	function carries(e: DragEvent): boolean {
		return !!e.dataTransfer?.types.includes(DRAG_MIME);
	}

	function onDragOver(e: DragEvent, id: CategoryId) {
		if (!carries(e)) return;
		e.preventDefault();
		e.dataTransfer!.dropEffect = 'move';
		hover = id;
	}

	function onDragLeave(e: DragEvent, id: CategoryId) {
		if (hover === id && !(e.currentTarget as Element).contains(e.relatedTarget as Node | null)) hover = null;
	}

	function onDrop(e: DragEvent, id: CategoryId) {
		hover = null;
		const payload = decodeDrag(e.dataTransfer?.getData(DRAG_MIME));
		if (!payload) return;
		e.preventDefault();
		const tx = findByKey(payload.key);
		if (tx) moveToCategory(tx, id);
	}
</script>

{#if detailed}
	{#if figures.envelopes.length === 0}
		<p class="meta-xs">Aucune enveloppe définie.</p>
	{:else}
		{#if projected}<p class="meta-xs" style="margin: 0 0 6px;"><span class="chip chip-muted">prévu</span> enveloppes planifiées</p>{/if}
		<ul class="envelopes">
			{#each figures.envelopes as env (env.id)}
				<li
					class:drop={hover === env.id || dragState.over === env.id}
					use:dropTarget={env.id}
					ondragenter={(e) => onDragOver(e, env.id)}
					ondragover={(e) => onDragOver(e, env.id)}
					ondragleave={(e) => onDragLeave(e, env.id)}
					ondrop={(e) => onDrop(e, env.id)}
				>
					<div class="env-row">
						<span class="env-dot" style="background: {env.color};"></span>
						<span class="env-label truncate">{env.label}</span>
						<span class="tabular env-figure" class:over={env.over}>{#if projected}{sensitiveEUR(env.budget)}{:else}{sensitiveEUR(env.used)} <span class="meta-xs">/ {sensitiveEUR(env.budget)}</span>{/if}</span>
					</div>
					<EnvelopeKnob categoryId={env.id} budget={env.budget} used={projected ? 0 : env.used} color={env.color} />
				</li>
			{/each}
		</ul>
	{/if}
{:else}
	<p class="big">{plural(figures.envelopes.length, 'enveloppe')}</p>
	<p class="big-sub" style={!projected && over.length > 0 ? 'color: var(--amber);' : ''}>{projected ? `${sensitiveEUR(figures.budgetTotal)} prévus` : over.length > 0 ? plural(over.length, 'dépassée') : figures.left ? `${sensitiveEUR(figures.left.left)} restants` : 'rien à signaler'}</p>
{/if}
