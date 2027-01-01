<script lang="ts">
	import { ALMA_COUNTS } from '$lib/alma';
	import { setAlmaCount } from '$lib/alma.svelte';
	import { acknowledgeAnomaly, getPendingAnomalies } from '$lib/anomaly.svelte';
	import { deviationText } from '$lib/anomaly';
	import { txKey } from '$lib/categories';
	import { signedAmount } from '$lib/data';
	import { formatDateShort } from '$lib/format';
	import { getAlmaToSay, getStaleEntries, otherDecisions } from '$lib/inbox.svelte';
	import { listLabel } from '$lib/merchantSearch';
	import { getProPurchases, ignorePurchase } from '$lib/monthTasks.svelte';
	import { navigate } from '$lib/router.svelte';
	import { formatEUR } from '$lib/sensitiveFormat';
	import { deleteTransactions, restoreTransactions } from '$lib/store.svelte';
	import { showToast } from '$lib/ui.svelte';
	import type { Transaction } from '$lib/types';

	/**
	 * Decisions other than sorting on the « À traiter » page (#313), one block per kind, each item
	 * settled in one click: the Alma count, an unusual amount seen, a purchase that is not
	 * professional, a quick entry the bank never showed.
	 */

	const alma = $derived(getAlmaToSay());
	const unusual = $derived(getPendingAnomalies());
	const pro = $derived(getProPurchases());
	const stale = $derived(getStaleEntries());
	const total = $derived(otherDecisions());

	function removeEntry(tx: Transaction) {
		const key = txKey(tx);
		const { backup } = deleteTransactions([key]);
		showToast('Saisie supprimée', 'Annuler', () => restoreTransactions(backup, [key]));
	}

	function declare() {
		navigate('/portage');
		setTimeout(() => document.getElementById('a-declarer')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 400);
	}
</script>

{#if total > 0}
	<section class="inbox mb-4" aria-label="Autres décisions">
		<p class="label-plain mb-2">Autres décisions · {total}</p>
		<div class="grid gap-2 md:grid-cols-2">
			{#if alma.length}
				<div class="card p-3">
					<p class="kind">Alma · en combien de fois ?</p>
					<ul class="space-y-2">
						{#each alma as p (p.id)}
							<li>
								<p class="text-[13px]">{p.merchant || 'Achat'} <span class="meta-xs">· {formatEUR(p.instalment)} le {formatDateShort(p.paid[0]!.date)}</span></p>
								<div class="mt-1 flex flex-wrap gap-1">
									{#each ALMA_COUNTS.filter((c) => c >= p.paid.at(-1)!.n) as c (c)}
										<button type="button" class="chip chip-outline press cursor-pointer px-2 py-0.5 text-[11px]" onclick={() => setAlmaCount(p.id, c)}>{c === 1 ? 'une fois' : `${c} fois`}</button>
									{/each}
								</div>
							</li>
						{/each}
					</ul>
				</div>
			{/if}
			{#if unusual.length}
				<div class="card p-3">
					<p class="kind">Montants inhabituels</p>
					<ul class="divide-y divide-[var(--border-subtle)]">
						{#each unusual.slice(0, 5) as a (a.series + a.date)}
							<li class="flex items-center gap-2 py-1.5 text-[13px]">
								<span class="min-w-0 flex-1 truncate">{a.label} <span class="meta-xs">· {formatEUR(a.amount)} au lieu de ~{formatEUR(a.usual)}</span></span>
								<span class="meta-xs tabular shrink-0" style="color: var(--amber);">{deviationText(a.deviation)}</span>
								<button type="button" class="btn btn-ghost btn-sm shrink-0" title="Je l’ai vu : plus de rappel" onclick={() => acknowledgeAnomaly(a)}>Vu</button>
							</li>
						{/each}
					</ul>
				</div>
			{/if}
			{#if pro.length}
				<div class="card p-3">
					<p class="kind">Achats pro à déclarer</p>
					<ul class="divide-y divide-[var(--border-subtle)]">
						{#each pro.slice(0, 5) as tx (txKey(tx))}
							<li class="flex items-center gap-2 py-1.5 text-[13px]">
								<span class="min-w-0 flex-1 truncate">{listLabel(tx)} <span class="meta-xs">· {formatDateShort(tx.booking_date)}</span></span>
								<span class="tabular shrink-0">{formatEUR(-signedAmount(tx))}</span>
								<button type="button" class="btn btn-ghost btn-sm shrink-0" title="Pas un achat professionnel : ne plus le proposer" onclick={() => ignorePurchase(txKey(tx))}>Pas pro</button>
							</li>
						{/each}
					</ul>
					<button type="button" class="meta-xs mt-1 cursor-pointer underline-offset-2 hover:underline" onclick={declare}>Déclarer dans Portage ›</button>
				</div>
			{/if}
			{#if stale.length}
				<div class="card p-3">
					<p class="kind">Saisies absentes du relevé</p>
					<ul class="divide-y divide-[var(--border-subtle)]">
						{#each stale.slice(0, 5) as tx (txKey(tx))}
							<li class="flex items-center gap-2 py-1.5 text-[13px]">
								<span class="min-w-0 flex-1 truncate">{listLabel(tx)} <span class="meta-xs">· {formatDateShort(tx.booking_date)}</span></span>
								<span class="tabular shrink-0">{formatEUR(Math.abs(signedAmount(tx)))}</span>
								<button type="button" class="btn btn-ghost btn-sm shrink-0" title="La banque ne l’a jamais montrée : la retirer (annulable)" onclick={() => removeEntry(tx)}>Supprimer</button>
							</li>
						{/each}
					</ul>
					<p class="meta-xs mt-1">Montant, compte ou date différents ? Corrige-la dans Transactions.</p>
				</div>
			{/if}
		</div>
	</section>
{/if}

<style>
	.kind {
		margin-bottom: 0.4rem;
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--text-2);
	}
</style>
