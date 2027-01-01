<script lang="ts">
	import type { Snippet } from 'svelte';
	import FreshnessChip from './FreshnessChip.svelte';
	import PageTitle from './PageTitle.svelte';
	import { maskAmounts } from '$lib/format';

	/**
	 * The one page header: serif title on the left (with an optional `sentence`, the page's conclusion in one
	 * serif line whose second clause is set in italics, and an optional `summary` line under it), and
	 * on the right the same cluster on every page, in the same order: the freshness of the bank data,
	 * then the page's own `tools` (period, view, options gear). `freshness={false}` on a page that
	 * does not show bank data (Maison, Énergie, Voiture, Simulateur, Impôt…).
	 */
	let {
		title,
		em = '',
		freshness = true,
		class: cls = 'mb-3',
		sentence = null,
		sentenceTitle = '',
		summary,
		tools
	}: { title: string; em?: string; freshness?: boolean; class?: string; sentence?: string | null; sentenceTitle?: string; summary?: Snippet; tools?: Snippet } = $props();
	const clauses = $derived.by(() => {
		const text = sentence ? maskAmounts(sentence) : '';
		const cut = text.indexOf(' ; ');
		return cut < 0 ? { lead: text, rest: '' } : { lead: text.slice(0, cut), rest: text.slice(cut + 3) };
	});
</script>

<header class="page-head flex flex-wrap items-end justify-between gap-3 {cls}">
	<div class="min-w-0">
		<PageTitle {title} {em} />
		{@render summary?.()}
	</div>
	{#if freshness || tools}
		<div class="page-tools flex flex-wrap items-center justify-end gap-2">
			{#if freshness}<FreshnessChip />{/if}
			{@render tools?.()}
		</div>
	{/if}
	{#if clauses.lead}<p class="serif page-sentence" title={sentenceTitle || undefined} aria-live="off">{clauses.lead}{#if clauses.rest}{' — '}<em>{clauses.rest}</em>{/if}</p>{/if}
</header>
