<script lang="ts">
	import type { Transaction } from '$lib/types';
	import { isComputedEntry, signedAmount } from '$lib/data';
	import { formatDate, formatEUR } from '$lib/format';
	import { txKey } from '$lib/categories';
	import { addClaim, refundedBy, refundOf, removeClaim, setClaimClosed, settleClaims, shareUi } from '$lib/refunds.svelte';
	import { claimDue, modeOf, shareRange, type RefundSource } from '$lib/refunds';
	import { showSuccess } from '$lib/ui.svelte';
	import ShareForm from './ShareForm.svelte';
	import { resaleText } from '$lib/shareBudget';
	import { getVoucherCostRatio } from '$lib/portage.svelte';

	/**
	 * Refund section of an operation's detail: for an expense, the expected refund (automatic for a
	 * health visit) with what already came back, or a short form to mark it « à rembourser »; for an
	 * incoming credit, the expenses it pays back. « Pour qui ?… » (also in the row's right-click menu)
	 * opens the share form: person, part, refund by transfer, in cash or a gift.
	 */
	let { tx }: { tx: Transaction } = $props();

	const amount = $derived(signedAmount(tx));
	const key = $derived(txKey(tx));
	const status = $derived(amount < 0 ? refundOf(key) : undefined);
	const pays = $derived(amount > 0 ? refundedBy(key) : []);
	let editing = $state(false);
	let source = $state<RefundSource>('personne');
	let who = $state('');
	let expected = $state('');
	let shared = $state(false);

	const STATES = { pending: 'attendu', partial: 'en partie remboursé', refunded: 'remboursé', overdue: 'en retard', closed: 'soldé à la main', gift: 'offert' } as const;
	const sharing = $derived(shareUi.key === key);
	const person = $derived(status?.claim.source === 'personne' ? status.claim : undefined);
	const cashDue = $derived(status && person && modeOf(person) === 'liquide' && (status.state === 'pending' || status.state === 'partial' || status.state === 'overdue') ? status.remaining : 0);

	function openShare() {
		editing = false;
		shareUi.key = key;
	}
	function receivedCash() {
		if (!status || !cashDue) return;
		const { undo } = settleClaims([status], cashDue, 'liquide');
		showSuccess(`${formatEUR(cashDue)} reçus en liquide de ${status.claim.who}, dans le porte-monnaie`, 'Annuler', undo);
	}
	const SOURCES: { id: RefundSource; label: string }[] = [
		{ id: 'sante', label: 'Sécu + mutuelle' },
		{ id: 'personne', label: 'Une personne' },
		{ id: 'magasin', label: 'Le magasin' }
	];

	function open() {
		source = status?.claim.source ?? 'personne';
		who = status?.claim.source === 'sante' ? '' : (status?.claim.who ?? '');
		expected = String(status?.claim.expected ?? Math.abs(amount)).replace('.', ',');
		shared = status ? !!status.claim.shared : tx.source === 'portage';
		editing = true;
	}
	function save() {
		const v = Number(expected.replace(/\s/g, '').replace(',', '.'));
		if (!(v > 0) || (isComputedEntry(tx) && source !== 'sante' && !who.trim())) return;
		addClaim(tx, { source, who, expected: v, shared });
		editing = false;
	}
</script>

{#if amount < 0 || pays.length}
	<div class="mt-3 border-t pt-3 text-sm" style="border-color: var(--border-subtle);" role="group" aria-label="Remboursement">
		{#if pays.length}
			<p class="meta-xs">Remboursement de :</p>
			<ul class="mt-1 space-y-0.5">
				{#each pays as s (s.claim.expenseKey)}
					{@const part = s.payments.find((p) => p.key === key)}
					<li class="flex items-center gap-2"><span class="chip chip-accent">remboursement</span> dépense du {formatDate(s.claim.date)} ({s.claim.who}) · {formatEUR(part?.amount ?? 0)}</li>
				{/each}
			</ul>
		{:else if sharing}
			{#key shareUi.person}<div><ShareForm {tx} person={shareUi.person} onclose={() => (shareUi.key = null)} /></div>{/key}
		{:else if editing}
			<div class="flex flex-wrap items-center gap-2" onclick={(e) => e.stopPropagation()} role="presentation">
				<span class="meta-xs">À rembourser</span>
				<input type="text" inputmode="decimal" class="input-surface tabular w-20 text-right" bind:value={expected} aria-label="Montant attendu (€)" />
				<span class="meta-xs">€ par</span>
				<select class="input-surface" bind:value={source} aria-label="Qui rembourse">
					{#each SOURCES as s (s.id)}<option value={s.id}>{s.label}</option>{/each}
				</select>
				{#if source !== 'sante'}<input type="text" class="input-surface w-36" placeholder={source === 'personne' ? 'Nom de la personne' : 'Magasin'} bind:value={who} aria-label="Nom" />{/if}
				{#if source === 'personne'}<label class="meta-xs flex cursor-pointer items-center gap-1" title="Elle te rend sa part : un virement de 40 % à 110 % de la dépense la solde"><input type="checkbox" bind:checked={shared} /> partagée</label>{/if}
				<button type="button" class="btn btn-primary btn-sm" onclick={save}>Enregistrer</button>
				<button type="button" class="btn btn-secondary btn-sm" onclick={() => (editing = false)}>Annuler</button>
			</div>
		{:else if status}
			<div class="flex flex-wrap items-center gap-2">
				<span class="chip {status.state === 'refunded' ? 'chip-accent' : status.state === 'overdue' ? 'chip-amber' : 'chip-outline'}">{STATES[status.state]}</span>
				{#if status.state === 'gift'}
					<span>offert à {status.claim.who}</span>
				{:else if status.claim.shared && (status.claim.share !== undefined || status.claim.paid?.length || modeOf(status.claim) !== 'virement')}
					<span title={status.claim.resale ? resaleText(status, getVoucherCostRatio()) : `Part de ${status.claim.who} sur une dépense de ${formatEUR(status.claim.expected)}`}>{status.claim.resale ? 'revendu · ' : ''}{formatEUR(status.refunded)} reçus sur {formatEUR(claimDue(status.claim))} de {status.claim.who} · {modeOf(status.claim) === 'liquide' ? 'en liquide' : 'par virement'}</span>
				{:else if status.claim.shared}
					{@const range = shareRange(status.claim.expected)}
					<span>{status.state === 'refunded' ? `${formatEUR(status.refunded)} reçus de ${status.claim.who}` : `part attendue de ${status.claim.who} : ${formatEUR(range.min)} à ${formatEUR(range.max)}`} · dépense partagée</span>
				{:else}
					<span>{formatEUR(status.refunded)} reçus sur {formatEUR(status.claim.expected)} attendus de {status.claim.who}{status.claim.auto ? ' (automatique)' : ''}</span>
				{/if}
				{#each status.payments as p (p.key)}<span class="meta-xs">· {formatDate(p.date)} {formatEUR(p.amount)}</span>{/each}
				<span class="flex-1"></span>
				{#if cashDue}<button type="button" class="btn btn-secondary btn-sm" title="Met {formatEUR(cashDue)} dans le porte-monnaie et solde la dépense" onclick={(e) => { e.stopPropagation(); receivedCash(); }}>Reçu en liquide</button>{/if}
				<button type="button" class="meta-xs cursor-pointer hover:underline" onclick={(e) => { e.stopPropagation(); if (person) openShare(); else open(); }}>modifier</button>
				{#if status.state !== 'refunded' && status.state !== 'gift'}<button type="button" class="meta-xs cursor-pointer hover:underline" onclick={(e) => { e.stopPropagation(); setClaimClosed(key, status.state !== 'closed'); }}>{status.state === 'closed' ? 'rouvrir' : 'soldé'}</button>{/if}
				<button type="button" class="meta-xs cursor-pointer hover:underline" onclick={(e) => { e.stopPropagation(); removeClaim(key); }}>rien à attendre</button>
			</div>
		{:else}
			<button type="button" class="btn btn-secondary btn-sm" onclick={(e) => { e.stopPropagation(); open(); }}>À rembourser…</button>
			<button type="button" class="btn btn-secondary btn-sm" title="Dépense pour quelqu'un : sa part, rendue par virement, en liquide, ou offerte" onclick={(e) => { e.stopPropagation(); openShare(); }}>Pour qui ?…</button>
			<span class="meta-xs ml-2">Sécu, mutuelle, une avance à quelqu'un, un retour en magasin</span>
		{/if}
	</div>
{/if}
