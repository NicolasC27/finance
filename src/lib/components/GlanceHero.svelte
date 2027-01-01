<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import PageTitle from './PageTitle.svelte';
	import WeatherBadge from './WeatherBadge.svelte';
	import { formatEURCompact } from '$lib/format';
	import type { EditorialSummary } from '$lib/report';
	import { summaryAtDay } from '$lib/monthRibbon';
	import { toCss } from '$lib/zoom';

	/**
	 * Editorial hero of the Accueil page (SPEC-DA, Volet A §1): today's date and weather as an italic
	 * serif dateline, the displayed month as the page title with its ‹ › arrows (`aside`) and « clos »
	 * once the calendar month is over, and the computed one-sentence summary promoted to the hero
	 * line (serif lede, the variation in coloured italics). While a day of the month chart is read
	 * (`reading`), the sentence is rewritten for that day and keeps the height it had at rest.
	 */
	let {
		title,
		summary,
		closed = false,
		aside,
		reading = null
	}: {
		title: string;
		summary: EditorialSummary | null;
		closed?: boolean;
		aside?: Snippet;
		/** Day of the month chart under the pointer: spending cut at that day and the previous month's at the same day. */
		reading?: { day: number; spent: number; previous: number | null; previousName: string } | null;
	} = $props();

	/** Magazine dateline (« mardi 14 octobre »), computed once per page mount. */
	const dateline = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

	const shown = $derived(summaryAtDay(summary, reading));
	const scrubbed = $derived(shown !== summary);
	let line = $state<HTMLElement>();
	let restHeight = $state(0);
	$effect.pre(() => {
		if (!scrubbed) restHeight = 0;
		else if (line && untrack(() => restHeight) === 0) restHeight = toCss(line.getBoundingClientRect().height);
	});
</script>

<div class="glance-hero">
	<p class="kicker glance-dateline">{dateline}<WeatherBadge inline /></p>
	<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
		<PageTitle {title} />
		{#if closed}<span class="meta-xs">clos</span>{/if}
		{@render aside?.()}
	</div>
	{#if shown}
		{@const summary = shown}
		<p class="serif hero-line" class:scrubbed bind:this={line} style={restHeight ? `min-height: ${restHeight}px;` : undefined} aria-live="off">
			{#if summary.sober}
				{summary.closed ? `${summary.monthName.charAt(0).toUpperCase()}${summary.monthName.slice(1)}` : summary.payPeriod ? 'Paie en cours' : 'Mois en cours'} — {summary.count} opération{summary.count > 1 ? 's' : ''}.
			{:else}
				<!-- Current month: comparison at the same day of the previous month (before: '−94 %' on the 3rd) -->
				{formatEURCompact(summary.expenses)} dépensés {summary.payPeriod ? `${summary.closed ? 'sur' : 'depuis'} ${summary.monthName}` : summary.closed ? `en ${summary.monthName}` : summary.cutoffDay ? `au ${summary.cutoffDay}` : 'ce mois'}{#if summary.variation}{' — '}<span
						class="hero-var"
						style="color: {summary.variation.down ? 'var(--gain)' : 'var(--debit)'};"
						>{summary.variation.pct} % de {summary.variation.down ? 'moins' : 'plus'} {summary.payPeriod
							? summary.cutoffDay
								? `qu'au ${summary.cutoffDay}e jour de ${summary.variation.prevMonthName}`
								: `que sur ${summary.variation.prevMonthName}`
							: summary.cutoffDay
								? `qu'au ${summary.cutoffDay} ${summary.variation.prevMonthName}`
								: `qu'en ${summary.variation.prevMonthName}`}</span
					>{/if}{#if summary.savings !== null}{' ; '}épargne de {formatEURCompact(summary.savings)}{/if}.
			{/if}
		</p>
	{/if}
</div>

<style>
	.glance-hero {
		min-width: 0;
	}

	.glance-dateline {
		display: flex;
		align-items: baseline;
		gap: 0.6em;
		margin: 0 0 2px;
	}

	/* Hero line: the month in one sentence, a magazine lede under the title */
	.hero-line {
		margin: 6px 0 0;
		max-width: 64ch;
		font-size: clamp(16px, 1.6vw, 19px);
		line-height: 1.35;
		color: var(--text);
		text-wrap: pretty;
	}

	.hero-line.scrubbed {
		font-variant-numeric: tabular-nums;
	}

	/* The variation stands out in italics: the gain colour when down, debit when up */
	.hero-var {
		font-style: italic;
	}
</style>
