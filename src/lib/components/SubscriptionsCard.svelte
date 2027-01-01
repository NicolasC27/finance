<script lang="ts">
	import type { Transaction } from '$lib/types';
	import { signedAmount } from '$lib/data';
	import { normalizeLabel, type RecurringItem } from '$lib/forecast';
	import { latestMerchantQuery } from '$lib/merchantSearch';
	import { getCategory } from '$lib/categories';
	import { formatDate, formatEUR, formatEURCompact } from '$lib/format';
	import { uiState } from '$lib/ui.svelte';
	import { navigate } from '$lib/router.svelte';
	import { priceRise, abnormalRise, periodsPerYear, type PriceRise, type Occurrence } from '$lib/priceRises';
	import { sectorInflation, RECENT_INFLATION } from '$lib/inflation';
	import { PRICE_ITEM_BY_CATEGORY, PRICE_ITEM_LABELS } from '$lib/personalInflation';

	/**
	 * Subscriptions & direct debits: the detected FIXED CHARGES (regular interval, stable amount or
	 * SEPA direct debit, see RecurringItem.fixed), monthly equivalent, and alerts:
	 * - 'a changé': the last occurrence deviates by more than 5 % from the median (fixed amounts only:
	 *   a variable debit such as a toll is expected to move);
	 * - 'en retard': the expected date is exceeded by more than half an interval compared to the LAST
	 *   BANK OPERATION (`lastIso`, not today: a two-month-old import marked everything late);
	 * - 'hausse': the price rose faster than the inflation of its item over a year (last amount vs the
	 *   one 10 to 14 months ago).
	 * Late charges stay listed but out of the count and the monthly total. Regular buying habits and
	 * ended subscriptions are named in the summary tooltip. The page detects the recurring items once
	 * (`items`, also used to keep fixed charges out of the merchants) and gives the operations they
	 * come from (`confirmed`).
	 */
	let {
		items,
		confirmed,
		lastIso,
		showSummary = true,
		showAlerts = true
	}: { items: RecurringItem[]; confirmed: Transaction[]; lastIso: string; showSummary?: boolean; showAlerts?: boolean } = $props();

	interface Row extends RecurringItem {
		lastAmount: number;
		changedPct: number | null;
		late: boolean;
		/** One-year increase and reference inflation (item of the category). */
		hausse: PriceRise | null;
		inflation: number;
		posteLabel: string;
		anormale: boolean;
	}
	const recentYear = Number(RECENT_INFLATION.mois.slice(0, 4));
	/**
	 * One-year inflation of a category's item (energy for electricity…), otherwise the average
	 * inflation.
	 */
	function inflationFor(categoryId: RecurringItem['categoryId']): { taux: number; label: string } {
		const priceItem = PRICE_ITEM_BY_CATEGORY[categoryId];
		const t = priceItem && priceItem !== 'ensemble' ? sectorInflation(recentYear, priceItem) : null;
		return t !== null && priceItem ? { taux: t, label: PRICE_ITEM_LABELS[priceItem].toLowerCase() } : { taux: RECENT_INFLATION.taux, label: 'ensemble des prix' };
	}
	/** Last real occurrence per key (amount paid last time). */
	const rows = $derived.by((): Row[] => {
		const lastByKey = new Map<string, { date: string; amount: number }>();
		const occByKey = new Map<string, Occurrence[]>();
		for (const tx of confirmed) {
			if (signedAmount(tx) >= 0) continue;
			const k = normalizeLabel(tx);
			const prev = lastByKey.get(k);
			if (!prev || tx.booking_date >= prev.date) lastByKey.set(k, { date: tx.booking_date, amount: Math.abs(signedAmount(tx)) });
			const occ = occByKey.get(k) ?? [];
			occ.push({ date: tx.booking_date, montant: Math.abs(signedAmount(tx)) });
			occByKey.set(k, occ);
		}
		const ref = new Date(`${lastIso}T00:00:00`).getTime();
		return items
			.filter((r) => r.fixed && r.active)
			.map((r) => {
				const lastAmount = lastByKey.get(r.key)?.amount ?? r.medianAmount;
				const changedPct = r.medianAmount > 0 ? Math.round(((lastAmount - r.medianAmount) / r.medianAmount) * 100) : null;
				const expected = new Date(`${r.expectedDate}T00:00:00`).getTime();
				const late = ref - expected > (r.intervalDays * 86_400_000) / 2;
				const rise = priceRise(occByKey.get(r.key) ?? [], periodsPerYear(r.cadence));
				const infl = inflationFor(r.categoryId);
				return { ...r, lastAmount, changedPct: changedPct !== null && Math.abs(changedPct) >= 5 && r.stableShare >= 0.75 ? changedPct : null, late, hausse: rise, inflation: infl.taux, posteLabel: infl.label, anormale: !late && !!rise && abnormalRise(rise, infl.taux) };
			})
			.sort((a, b) => b.monthly - a.monthly);
	});
	const onTime = $derived(rows.filter((r) => !r.late));
	const monthlyTotal = $derived(onTime.reduce((s, r) => s + r.monthly, 0));
	const lateCount = $derived(rows.length - onTime.length);
	const alerts = $derived(rows.filter((r) => r.late || r.changedPct !== null || r.anormale).length);
	/** Increases faster than inflation: count and yearly extra cost. */
	const rises = $derived(rows.filter((r) => r.anormale));
	const extraCost = $derived(Math.round(rises.reduce((s, r) => s + (r.hausse?.coutAn ?? 0), 0)));
	const SHORT_MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
	const monthYear = (iso: string) => `${SHORT_MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
	const pct = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
	function riseTitle(r: Row): string {
		const h = r.hausse!;
		return `${formatEUR(h.avant)} (${monthYear(h.dateAvant)}) → ${formatEUR(h.apres)} (${monthYear(h.dateApres)}) : ${pct(h.hausse)} — soit ${pct(h.parAn)} par an et ${h.coutAn >= 0 ? '+' : '−'}${formatEUR(Math.abs(h.coutAn))} par an. Inflation (${r.posteLabel}) : ${pct(r.inflation)} sur un an.`;
	}
	/** Regular buying habits: real, but not subscriptions. */
	const habits = $derived(items.filter((r) => !r.fixed && r.active).sort((a, b) => b.monthly - a.monthly));
	/** Fixed charges that no longer occur (cancelled / ended). */
	const ended = $derived(items.filter((r) => r.fixed && !r.active));
	const summaryTitle = $derived(
		[
			`Charges fixes en cours, détectées sur tout l'historique${lateCount > 0 ? ` (hors ${lateCount} en retard)` : ''}`,
			rises.length > 0 ? `${rises.length} hausse${rises.length > 1 ? 's' : ''} plus rapide${rises.length > 1 ? 's' : ''} que l'inflation : +${formatEURCompact(extraCost)} / an` : '',
			habits.length > 0 ? `Hors liste, ${habits.length} dépense${habits.length > 1 ? 's' : ''} régulière${habits.length > 1 ? 's' : ''} non fixe${habits.length > 1 ? 's' : ''} : ${habits.map((h) => `${h.label} ≈ ${formatEURCompact(h.monthly)} / mois`).join(', ')}` : '',
			ended.length > 0 ? `${ended.length} terminé${ended.length > 1 ? 's' : ''} : ${ended.map((e) => `${e.label} (${formatDate(e.lastDate)})`).join(', ')}` : ''
		]
			.filter(Boolean)
			.join('\n')
	);
	const rowTitle = (r: Row) => `${getCategory(r.categoryId).label} · ${CADENCE[r.cadence] ?? r.cadence} · ${formatEUR(r.lastAmount)} le ${formatDate(r.lastDate)}${r.stableShare < 0.75 ? ' · montant variable, médiane' : ''}`;

	function open(r: Row) {
		uiState.txSearch = latestMerchantQuery(confirmed.filter((tx) => normalizeLabel(tx) === r.key)) || r.label;
		navigate('/transactions');
	}
	const CADENCE: Record<string, string> = { hebdomadaire: 'hebdo', mensuelle: 'mensuel', trimestrielle: 'trimestriel', annuelle: 'annuel' };
</script>

<div class="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
	<h2 class="label-xs">Abonnements & prélèvements</h2>
	{#if showSummary}<p class="meta-xs" title={summaryTitle}>{onTime.length} en cours · ≈ <span class="font-medium" style="color: var(--text);">{formatEUR(monthlyTotal)}</span> / mois{#if alerts > 0}&nbsp;· <span style="color: var(--amber);">{alerts} à vérifier</span>{/if}</p>{/if}
</div>
{#if rows.length === 0}
	<p class="meta-xs">Aucun abonnement ni prélèvement détecté.</p>
{:else}
	<table class="w-full text-xs">
		<thead>
			<tr class="text-left" style="color: var(--text-secondary);">
				<th class="py-1 pr-3 font-medium">Libellé</th>
				<th class="tabular py-1 pr-3 text-right font-medium">/ mois</th>
				{#if showAlerts}<th class="w-px py-1 font-medium"><span class="sr-only">Alerte</span></th>{/if}
			</tr>
		</thead>
		<tbody class="rows">
			{#each rows as r (r.key)}
				<tr class="row row-hover border-t" style="border-color: var(--border-subtle);" title={rowTitle(r)}>
					<td class="max-w-0 truncate py-1 pr-3"><button type="button" class="block w-full cursor-pointer truncate text-left font-medium hover:underline" onclick={() => open(r)}><span class="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style="background-color: {getCategory(r.categoryId).color};"></span>{r.label}</button></td>
					<td class="tabular py-1 pr-3 text-right font-medium whitespace-nowrap {r.late ? 'text-secondary' : ''}">{formatEUR(r.monthly)}{#if r.stableShare < 0.75}<span class="meta-xs"> ~</span>{/if}</td>
					{#if showAlerts}
						<td class="py-1 text-right whitespace-nowrap">
							{#if r.late}
								<span class="chip chip-amber" title="Attendue le {formatDate(r.expectedDate)}, absente des imports — Arrêté ou résilié ?">en retard</span>
							{:else if r.hausse && r.anormale}
								<span class="chip chip-amber tabular" title={riseTitle(r)}>{pct(r.hausse.hausse)}</span>
							{:else if r.changedPct !== null}
								<span class="chip chip-amber tabular" title="Dernier montant {formatEUR(r.lastAmount)} — Médiane {formatEUR(r.medianAmount)}">{r.changedPct > 0 ? '+' : ''}{r.changedPct} %</span>
							{/if}
						</td>
					{/if}
				</tr>
			{/each}
		</tbody>
	</table>
{/if}
