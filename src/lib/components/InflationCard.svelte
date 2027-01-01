<script lang="ts">
	import { RECENT_INFLATION, SECTOR_INFLATION, INFLATION_SOURCES } from '$lib/inflation';
	import { comparePriceItems, PRICE_ITEM_LABELS } from '$lib/personalInflation';
	import { getPriceItemSpends, monthsBefore, byPriceItem } from '$lib/priceItems.svelte';
	import { todayIso } from '$lib/rangeCalendar';

	/**
	 * One line: your inflation over the last 12 complete months (the inflation of each INSEE main item
	 * weighted by your spending) next to the INSEE one-year rate. The per-item breakdown and the
	 * sources sit in the tooltips.
	 */

	const SHORT_MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
	const currentMonth = todayIso().slice(0, 7);

	/**
	 * Last 12 complete months against the 12 before, at the prices of the latest known year-on-year
	 * change.
	 */
	const itemsYear = Math.max(...Object.keys(SECTOR_INFLATION).map(Number));
	const recentMonths = monthsBefore(currentMonth, 12);
	const previousMonths = monthsBefore(currentMonth, 12, 12);
	/** Change computed over the months whose same month of the previous year is known. */
	const items = $derived.by(() => {
		const spends = getPriceItemSpends();
		const r = new Set(recentMonths);
		const known = new Set(spends.map((d) => d.mois));
		const idx = recentMonths.map((_, i) => i).filter((i) => known.has(previousMonths[i]!));
		const recentKnown = new Set(idx.map((i) => recentMonths[i]!));
		const previousKnown = new Set(idx.map((i) => previousMonths[i]!));
		return comparePriceItems(byPriceItem(spends, (m) => r.has(m)), idx.length >= 3 ? byPriceItem(spends, (m) => previousKnown.has(m)) : new Map(), itemsYear, byPriceItem(spends, (m) => recentKnown.has(m)));
	});
	const personal12 = $derived(items.length ? Math.round(items.reduce((s, l) => s + l.part * l.inflation, 0) * 10) / 10 : null);

	const recentMonth = SHORT_MONTHS[Number(RECENT_INFLATION.mois.slice(5, 7)) - 1];
	const rangeLabel = (ms: string[]) => `${SHORT_MONTHS[Number(ms[0]!.slice(5, 7)) - 1]} ${ms[0]!.slice(2, 4)} – ${SHORT_MONTHS[Number(ms[ms.length - 1]!.slice(5, 7)) - 1]} ${ms[ms.length - 1]!.slice(2, 4)}`;
	const pct = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;

	const personalTitle = $derived(
		`Ton inflation par poste, ${rangeLabel(recentMonths)}\n` +
			items.map((p) => `${PRICE_ITEM_LABELS[p.poste]} : ${Math.round(p.part * 100)} % de tes dépenses × ${pct(p.inflation)}`).join('\n') +
			'\nHausse des prix de chaque grand poste INSEE pondérée par ce que tu y dépenses ; crédits, achat de véhicule et impôts exclus'
	);
	const inseeTitle = `Prix à la consommation, INSEE — Glissement sur un an à fin ${recentMonth} ${RECENT_INFLATION.mois.slice(0, 4)}${RECENT_INFLATION.provisoire ? ' (provisoire)' : ''}`;
</script>

<div class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
	<h2 class="label-xs">Inflation</h2>
	<span class="meta-xs">12 derniers mois</span>
</div>
<p class="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
	{#if personal12 !== null}
		<span title={personalTitle}><span class="meta-xs">Ton inflation</span> <span class="amount-md">{pct(personal12)}</span></span>
	{/if}
	<a class="hover:underline" href={INFLATION_SOURCES.recente} target="_blank" rel="noopener noreferrer" title={inseeTitle}><span class="meta-xs">INSEE</span> <span class="amount-md">{pct(RECENT_INFLATION.taux)}</span></a>
</p>
