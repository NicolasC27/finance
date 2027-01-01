<script lang="ts">
	import CashWalletCheck from './CashWalletCheck.svelte';
	import { refundsState, getRefundStatuses } from '$lib/refunds.svelte';
	import { getOverEnvelopes } from '$lib/sidebar.svelte';
	import { getOverdue } from '$lib/schedule.svelte';
	import { envelopeUse, getCurrentMonth } from '$lib/envelopes.svelte';
	import { getSortQueue } from '$lib/sortQueue.svelte';
	import { getDueSoon } from '$lib/sidebar.svelte';
	import { getAttention, attentionNoteOf, attentionToneOf } from '$lib/attention.svelte';
	import { getCategory } from '$lib/categories';
	import { formatDate, formatDateShort, formatEUR, sensitiveEUR } from '$lib/format';
	import { forecastPrefs, getBalanceForecast, getDailySpendEstimate, getOverdraftDate } from '$lib/balanceForecast.svelte';
	import { getPendingAnomalies } from '$lib/anomaly.svelte';
	import { deviationText } from '$lib/anomaly';
	import { navigate } from '$lib/router.svelte';
	import { walletNeedsCheck } from '$lib/wallet.svelte';
	import type { AttentionKind } from '$lib/attention';

	/**
	 * « À faire » strip of the home page: the attention queue in order (attention.ts), one chip per
	 * pending item with its count, the detail in its tooltip and the page one click away. Only the
	 * first thing to do is amber, the others wait in a neutral tone. The freshness of the data has
	 * its own chip in the page header, the cash wallet check its own line. Nothing when nothing is due.
	 */
	let { onRefunds }: { onRefunds: () => void } = $props();

	const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

	const overdue = $derived(getRefundStatuses().filter((s) => s.state === 'overdue'));
	const overEnvelopes = $derived(getOverEnvelopes());
	const lateDebits = $derived(getOverdue());
	const items = $derived(getAttention().filter((i) => i.kind !== 'freshness' && i.kind !== 'cash' && i.kind !== 'report'));

	const refundsTitle = $derived(`Pas remboursé après ${refundsState.dueDays} jours\n${overdue.map((s) => `${s.claim.who} ${formatEUR(s.remaining)} (${formatDate(s.claim.date)})`).join(' · ')}`);
	const envelopesTitle = $derived(
		`Enveloppe${overEnvelopes.length > 1 ? 's' : ''} dépassée${overEnvelopes.length > 1 ? 's' : ''} ce mois\n${overEnvelopes.map((id) => `${getCategory(id).label} ${envelopeUse(id, getCurrentMonth())?.pct ?? ''} %`).join(' · ')}`
	);

	/** Text, tooltip and destination of a chip. */
	function chip(kind: AttentionKind, count: number): { text: string; title: string; go: () => void } {
		switch (kind) {
			case 'overdue':
				return { text: `${plural(count, 'prélèvement')} pas passé${count > 1 ? 's' : ''}`, title: `Attendu${count > 1 ? 's' : ''} et absent${count > 1 ? 's' : ''} du relevé\n${lateDebits.map((i) => `${i.label} (${formatDate(i.date)})`).join(' · ')}`, go: () => navigate('/echeancier') };
			case 'portage':
				return { text: 'prélèvement à la source', title: 'Alerte sur ton prélèvement à la source : voir l’onglet Portage', go: () => navigate('/portage') };
			case 'envelopes':
				return { text: count === 1 ? `${getCategory(overEnvelopes[0]!).label} : enveloppe dépassée` : `${count} enveloppes dépassées`, title: envelopesTitle, go: () => navigate('/budget') };
			case 'refunds':
				return { text: `${plural(count, 'remboursement')} en retard`, title: refundsTitle, go: onRefunds };
			case 'sort':
				return { text: `${count} à trier`, title: `${plural(count, 'opération')} en « Autre » à classer`, go: () => navigate('/trier') };
			case 'dueSoon':
				return { text: `${plural(count, 'échéance')} sous 3 jours`, title: getDueSoon().map((i) => `${i.label} ${formatDate(i.date)}`).join(' · '), go: () => navigate('/echeancier') };
			case 'forecast': {
				const f = getBalanceForecast();
				const low = f ? `Solde prévu ${sensitiveEUR(f.low.balance)} au plus bas le ${formatDate(f.low.date)}` : '';
				const basis = forecastPrefs.spend ? `dépenses du quotidien ≈ ${formatEUR(getDailySpendEstimate())} par jour comprises` : 'hors dépenses du quotidien';
				return { text: `découvert prévu le ${formatDateShort(getOverdraftDate() ?? '')}`, title: `${low}\nPrélèvements, crédits et paie attendus, ${basis}`, go: () => navigate('/echeancier') };
			}
			case 'anomaly': {
				const list = getPendingAnomalies();
				const first = list[0]!;
				return {
					text: count === 1 ? `${first.label} : ${formatEUR(first.amount)} au lieu de ~${formatEUR(first.usual)}` : `${count} montants inhabituels`,
					title: `${list.map((a) => `${a.label} ${formatEUR(a.amount)} au lieu de ~${formatEUR(a.usual)} d'habitude (${deviationText(a.deviation)})`).join(' · ')}\nSur l'échéancier : « Vu » pour ne plus le signaler`,
					go: () => navigate('/echeancier')
				};
			}
			default:
				return { text: kind, title: '', go: () => {} };
		}
	}
</script>

{#if items.length > 0 || walletNeedsCheck()}
	<div class="flex flex-wrap items-center gap-x-2 gap-y-1.5" role="group" aria-label="À faire">
		{#if items.length > 0}<span class="label-plain">À faire</span>{/if}
		{#each items as item (item.kind)}
			{@const c = chip(item.kind, item.count)}
			{@const note = attentionNoteOf(item.kind)}
			<button type="button" class="chip cursor-pointer {attentionToneOf(item.kind) === 'amber' ? 'chip-amber' : 'chip-muted'}" title={note ? `${c.title}\n${note}` : c.title} onclick={c.go}>{c.text}</button>
		{/each}
		<CashWalletCheck />
	</div>
{/if}
