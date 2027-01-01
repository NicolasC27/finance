<script lang="ts">
	import { formatDate, formatEUR } from '$lib/sensitiveFormat';
	import type { BenefitsSummary } from '$lib/benefits';
	import HeadingMark, { headingColor, type HeadingKind } from './HeadingMark.svelte';

	/**
	 * Header of the Avantages page (#278): what is left to spend in large, a bar split between the
	 * meal vouchers, the culture vouchers and the gift cards not spent yet (a click on a part goes to
	 * its block), what Wawashi still has to pay back, and the next expiry with how long is left.
	 */
	let { summary }: { summary: BenefitsSummary } = $props();

	const KIND: Record<BenefitsSummary['parts'][number]['kind'], { heading: HeadingKind; block: string; name: string }> = {
		repas: { heading: 'repas', block: 'titres', name: 'Repas' },
		culture: { heading: 'culture', block: 'cheques', name: 'Culture' },
		cartes: { heading: 'cartes', block: 'cheques', name: 'Cartes cadeaux' }
	};
	const colorOf = (kind: keyof typeof KIND) => (kind === 'cartes' ? `color-mix(in srgb, ${headingColor('cartes')} 55%, var(--accent))` : headingColor(KIND[kind].heading));
	const share = (amount: number) => (summary.total > 0 ? Math.round((amount / summary.total) * 100) : 0);
	const until = (days: number) => (days <= 0 ? 'aujourd’hui' : days < 60 ? `dans ${days} jour${days > 1 ? 's' : ''}` : `dans ≈ ${Math.round(days / 30.4)} mois`);

	function goTo(block: string) {
		document.querySelector(`[data-block="avantages:${block}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
	}
</script>

<section class="card benefits-hero mb-3" aria-label="Tes avantages en un coup d’œil">
	<div class="hero-row">
		<div class="min-w-0">
			<p class="label-xs">À dépenser</p>
			<p class="display-amount mt-1" title={summary.parts.map((p) => `${p.label} : ${formatEUR(p.amount)}`).join('\n')}>{formatEUR(summary.total)}</p>
			<p class="meta-xs mt-1">titres-restaurant, chèques culture et cartes cadeaux pas encore utilisées</p>
		</div>
		{#if summary.next}
			<div class="expiry" class:is-soon={summary.next.soon} title="Date d’expiration la plus proche parmi tes chèques culture et tes cartes cadeaux">
				<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9" /></svg>
				<div class="min-w-0">
					<p class="meta-xs">Prochaine expiration</p>
					<p class="text-[13px] font-medium">{summary.next.label}</p>
					<p class="meta-xs tabular">{formatDate(summary.next.date)} · {until(summary.next.inDays)}</p>
				</div>
			</div>
		{/if}
	</div>

	{#if summary.parts.length}
		<div class="hero-bar" role="img" aria-label={summary.parts.map((p) => `${KIND[p.kind].name} ${share(p.amount)} %`).join(', ')}>
			{#each summary.parts as p (p.kind)}<button type="button" style="flex: {p.amount} 1 0; background: {colorOf(p.kind)};" title="{p.label} : {formatEUR(p.amount)} ({share(p.amount)} %)" aria-label="Aller au bloc {KIND[p.kind].name}" onclick={() => goTo(KIND[p.kind].block)}></button>{/each}
		</div>
		<ul class="hero-legend">
			{#each summary.parts as p (p.kind)}
				<li>
					<button type="button" onclick={() => goTo(KIND[p.kind].block)} title="Aller au bloc {KIND[p.kind].name}">
						<HeadingMark kind={KIND[p.kind].heading} size={22} />
						<span class="min-w-0">
							<span class="meta-xs block">{p.kind === 'cartes' ? p.label.replace('Cartes cadeaux', 'Cartes') : KIND[p.kind].name}</span>
							<span class="tabular text-[15px] font-semibold" style="color: color-mix(in oklab, {colorOf(p.kind)} 80%, var(--text));">{formatEUR(p.amount)}</span>
							<span class="meta-xs tabular ml-1">{share(p.amount)} %</span>
						</span>
					</button>
				</li>
			{/each}
			{#if summary.toCome > 0}
				<li title="Dépenses validées par Wawashi, pas encore virées sur ton compte">
					<span class="to-come">
						<HeadingMark kind="wawashi" size={22} />
						<span class="min-w-0">
							<span class="meta-xs block">Wawashi à recevoir</span>
							<span class="tabular text-[15px] font-semibold">{formatEUR(summary.toCome)}</span>
						</span>
					</span>
				</li>
			{/if}
		</ul>
	{/if}
</section>

<style>
	.benefits-hero {
		padding: 1rem 1.1rem;
		background:
			radial-gradient(30rem 7rem at 0 0, color-mix(in srgb, var(--accent) 9%, transparent), transparent),
			var(--surface);
	}
	.hero-row {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.75rem 1.5rem;
	}
	.expiry {
		display: flex;
		align-items: flex-start;
		gap: 0.5rem;
		padding: 0.5rem 0.75rem;
		border-radius: 0.75rem;
		background: var(--surface-2);
		color: var(--text);
	}
	.expiry svg {
		margin-top: 0.15rem;
		flex: none;
		color: var(--text-2);
	}
	.expiry.is-soon {
		background: color-mix(in srgb, var(--amber) 16%, var(--surface));
	}
	.expiry.is-soon svg {
		color: var(--amber);
	}
	.hero-bar {
		display: flex;
		gap: 3px;
		height: 10px;
		margin-top: 0.9rem;
	}
	.hero-bar button {
		min-width: 6px;
		border-radius: 999px;
		cursor: pointer;
		transition: filter 120ms ease;
	}
	.hero-bar button:hover {
		filter: brightness(1.12);
	}
	.hero-legend {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr));
		gap: 0.5rem;
		margin-top: 0.75rem;
	}
	.hero-legend button,
	.to-come {
		display: flex;
		width: 100%;
		align-items: center;
		gap: 0.55rem;
		padding: 0.35rem 0.45rem;
		border-radius: 0.6rem;
		text-align: left;
	}
	.hero-legend button {
		cursor: pointer;
	}
	.hero-legend button:hover {
		background: var(--surface-2);
	}
	@media (prefers-reduced-motion: reduce) {
		.hero-bar button {
			transition: none;
		}
	}
</style>
