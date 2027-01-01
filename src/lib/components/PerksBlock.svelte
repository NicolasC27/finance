<script lang="ts">
	import HeadingMark from '$lib/components/HeadingMark.svelte';
	import { formatEUR } from '$lib/sensitiveFormat';
	import { getVoucherCostRatio, portageState } from '$lib/portage.svelte';
	import { getWawashiView } from '$lib/wawashi.svelte';
	import { getRefundStatuses } from '$lib/refunds.svelte';
	import { resaleView, shareKind } from '$lib/shareBudget';
	import { perksReview, perkYears } from '$lib/perksReview';
	import { todayIso } from '$lib/rangeCalendar';
	import { getCategory } from '$lib/categories';
	import { HEADING_CATEGORY } from '$lib/components/HeadingMark.svelte';
	import type { PerkKind } from '$lib/perksReview';

	/**
	 * « Avantages » block of the Portage page (#269): per year, what meal vouchers, culture vouchers
	 * and Wawashi were worth, what they really cost in net salary (after income tax; before tax in the
	 * tooltips) and the gain against the same money paid as salary.
	 */

	const data = $derived(portageState.data);
	const ratio = $derived(getVoucherCostRatio());
	const claims = $derived(getWawashiView().claims);
	const resaleLoss = $derived(
		getRefundStatuses()
			.filter((s) => shareKind(s.claim) === 'resale')
			.map((s) => {
				const v = resaleView(s, ratio);
				return { date: s.claim.date, amount: Math.round((v.amount - v.received) * 100) / 100 };
			})
	);
	const years = $derived(perkYears({ payslips: data.paies, cultureCredits: data.cheques.credits, wawashi: claims }));
	let picked = $state<string | null>(null);
	const year = $derived(picked && years.includes(picked) ? picked : (years[0] ?? todayIso().slice(0, 4)));
	const review = $derived(perksReview({ year, payslips: data.paies, cultureCredits: data.cheques.credits, resaleLoss, wawashi: claims, ratio }));
	const at = $derived(years.indexOf(year));

	const COLOR: Record<PerkKind, string> = { tr: HEADING_CATEGORY.repas, culture: HEADING_CATEGORY.culture, wawashi: HEADING_CATEGORY.wawashi };
	const colorOf = (k: PerkKind) => getCategory(COLOR[k] as Parameters<typeof getCategory>[0]).color;
	const signed = (n: number) => `${n >= 0 ? '+' : '−'}${formatEUR(Math.abs(n))}`;
</script>

<div class="text-[12px]">
	<div class="flex items-center gap-2">
		<h2 class="label-xs label-marked"><HeadingMark kind="avantages" />Avantages {year}</h2>
		{#if years.length > 1}
			<span class="ml-auto flex items-center gap-1">
				<button type="button" class="meta-xs cursor-pointer disabled:opacity-30" disabled={at >= years.length - 1} aria-label="Année précédente" onclick={() => (picked = years[at + 1] ?? year)}>‹</button>
				<button type="button" class="meta-xs cursor-pointer disabled:opacity-30" disabled={at <= 0} aria-label="Année suivante" onclick={() => (picked = years[at - 1] ?? year)}>›</button>
			</span>
		{/if}
	</div>
	{#if !ratio}
		<p class="meta-xs mt-1">Il faut une fiche de paie et le compte d’activité du même mois pour chiffrer ce que tes avantages coûtent vraiment.</p>
	{:else if !review}
		<p class="meta-xs mt-1">Aucun avantage en {year}.</p>
	{:else}
		<p class="mt-1" title="Après impôt, d’après la paie de {ratio.month} ({ratio.taxRate.toLocaleString('fr-FR')} % de prélèvement) : 1 € pris sur le chiffre d’affaires ≈ {ratio.afterTax.toLocaleString('fr-FR', { maximumFractionDigits: 3 })} € de net. Avant impôt : ≈ {signed(review.gainBeforeTax)}.">
			<span class="amount-md tabular" style="color: {review.gain >= 0 ? 'var(--gain)' : 'var(--amber)'};">≈ {signed(review.gain)}</span>
			<span class="meta-xs">de plus qu’en salaire, après impôt</span>
		</p>
		{#if review.value > 0}
			<div class="perk-bar mt-2" role="img" aria-label="Part de chaque avantage dans le gain, et coût réel">
				<span style="flex: {review.cost}; background: var(--border-subtle);" title="Coût réel ≈ {formatEUR(review.cost)}"></span>
				{#each review.lines.filter((l) => l.gain > 0) as l (l.kind)}<span style="flex: {l.gain}; background: {colorOf(l.kind)};" title="{l.label} : gain ≈ {signed(l.gain)}"></span>{/each}
			</div>
		{/if}
		<table class="mt-2 w-full">
			<thead>
				<tr class="meta-xs text-left">
					<th class="font-normal"></th>
					<th class="text-right font-normal" title="Ce que l’avantage t’a apporté">Valeur</th>
					<th class="text-right font-normal" title="Le net (après impôt) que le même argent t’aurait donné en salaire">Coût réel</th>
					<th class="text-right font-normal">Gain</th>
				</tr>
			</thead>
			<tbody>
				{#each review.lines as l (l.kind)}
					<tr class="border-t border-[var(--border-subtle)]" title="{l.detail}\nAvant impôt : coût ≈ {formatEUR(l.costBeforeTax)}, gain ≈ {signed(l.gainBeforeTax)}.">
						<td class="py-0.5"><span class="mr-1.5 inline-block size-2 rounded-sm" style="background: {colorOf(l.kind)};"></span>{l.label}</td>
						<td class="tabular text-right">{formatEUR(l.value)}</td>
						<td class="tabular text-right text-secondary">≈ {formatEUR(l.cost)}</td>
						<td class="tabular text-right">≈ {signed(l.gain)}</td>
					</tr>
				{/each}
				{#if review.lines.length > 1}
					<tr class="border-t border-[var(--border-subtle)] font-medium">
						<td class="py-0.5">Total</td>
						<td class="tabular text-right">{formatEUR(review.value)}</td>
						<td class="tabular text-right">≈ {formatEUR(review.cost)}</td>
						<td class="tabular text-right">≈ {signed(review.gain)}</td>
					</tr>
				{/if}
			</tbody>
		</table>
	{/if}
</div>

<style>
	.perk-bar {
		display: flex;
		gap: 2px;
		height: 8px;
		border-radius: 4px;
		overflow: hidden;
	}
</style>
