<script lang="ts">
	import { untrack } from 'svelte';
	import type { Transaction } from '$lib/types';
	import { signedAmount } from '$lib/data';
	import { formatEUR } from '$lib/format';
	import { txKey } from '$lib/categories';
	import { addClaim, knownPeople, refundOf, removeClaim, settleClaims } from '$lib/refunds.svelte';
	import { claimDue, modeOf, type RefundMode } from '$lib/refunds';
	import { shareAmount, sharePercent } from '$lib/peopleTab';
	import { showSuccess } from '$lib/ui.svelte';
	import { getVoucherCostRatio } from '$lib/portage.svelte';
	import { RESALE_RATE, resaleText } from '$lib/shareBudget';

	/**
	 * « Pour qui ? » on a spend: the person it was for (names already used offered), their part in %
	 * or €, and how they pay back (transfer matched on the statement, cash, or nothing: a gift). On a
	 * claim paid back in cash, « Reçu en liquide » puts what is still owed into the wallet. Culture
	 * vouchers can also be sold, in full or in part, at a price (« part 75 % · prix 55 % »): the friend
	 * owes that price on the part sold, and the form tells the rate below which selling loses money
	 * against the salary they stood for.
	 */
	let { tx, onclose, person }: { tx: Transaction; onclose: () => void; /** Name to start with (a person already known, picked in one click). */ person?: string } = $props();

	const key = $derived(txKey(tx));
	const spend = $derived(Math.abs(signedAmount(tx)));
	const status = $derived(refundOf(key));
	const people = knownPeople();
	const listId = `share-people-${Math.random().toString(36).slice(2, 8)}`;

	const MODES: { id: RefundMode; label: string; title: string }[] = [
		{ id: 'virement', label: 'virement', title: 'Rendu par virement : trouvé tout seul sur le relevé' },
		{ id: 'liquide', label: 'liquide', title: 'Rendu en espèces : « Reçu en liquide » les met dans le porte-monnaie' },
		{ id: 'cadeau', label: 'cadeau', title: 'Offert : rien à attendre, pas compté dans « À recevoir »' }
	];

	const start = untrack(() => refundOf(txKey(tx)));
	const fromPerson = start?.claim.source === 'personne' ? start.claim : undefined;
	let who = $state(fromPerson?.who ?? untrack(() => person) ?? '');
	let unit = $state<'%' | '€'>('%');
	let value = $state(String(fromPerson ? sharePercent(fromPerson) : 100).replace('.', ','));
	let mode = $state<RefundMode>(fromPerson ? modeOf(fromPerson) : 'virement');
	const voucher = $derived(tx.source === 'portage' && !!tx.remittance_information[0]?.startsWith('Payé en chèques culture'));
	let resale = $state(!!fromPerson?.resale);
	let soldPart = $state(String(fromPerson?.sold ? Math.round((fromPerson.sold / fromPerson.expected) * 1000) / 10 : 100).replace('.', ','));
	const ratio = $derived(getVoucherCostRatio());

	function setResale(on: boolean) {
		if (on === resale) return;
		resale = on;
		if (unit === '%') value = String(on ? Math.round(RESALE_RATE * 100) : 100);
		if (on && mode === 'cadeau') mode = 'virement';
	}

	const toNumber = (text: string) => Number(text.replace(/\s/g, '').replace(',', '.'));
	const typed = $derived(toNumber(value));
	const reselling = $derived(voucher && resale);
	const sold = $derived(reselling ? shareAmount(spend, toNumber(soldPart), '%') : spend);
	const share = $derived(sold === null ? null : shareAmount(sold, typed, unit));
	const kept = $derived(reselling && sold !== null ? Math.round((spend - sold) * 100) / 100 : 0);
	const ready = $derived(who.trim() !== '' && share !== null);
	const resaleGain = $derived(reselling && ratio && share !== null && sold !== null ? Math.round((share - sold * ratio.beforeTax) * 100) / 100 : null);
	const cashDue = $derived(status && status.claim.source === 'personne' && modeOf(status.claim) === 'liquide' && status.remaining > 0.005 && status.state !== 'closed' ? status.remaining : 0);

	function switchUnit() {
		if (share !== null && sold !== null) value = String(unit === '%' ? share : Math.round((share / sold) * 1000) / 10).replace('.', ',');
		unit = unit === '%' ? '€' : '%';
	}

	function save() {
		if (!ready || share === null || sold === null) return;
		addClaim(tx, { source: 'personne', who, expected: spend, shared: true, share, mode, resale: reselling, sold: reselling ? sold : undefined });
		showSuccess(voucher && resale ? `Revendu à ${who.trim()} : ${formatEUR(share)} à recevoir` : mode === 'cadeau' ? `Offert à ${who.trim()}` : `${formatEUR(share)} à recevoir de ${who.trim()}`);
		onclose();
	}

	function receivedCash() {
		if (!status || !cashDue) return;
		const { undo } = settleClaims([status], cashDue, 'liquide');
		showSuccess(`${formatEUR(cashDue)} reçus en liquide de ${status.claim.who}, dans le porte-monnaie`, 'Annuler', undo);
		onclose();
	}

	function drop() {
		removeClaim(key);
		onclose();
	}
</script>

<div
	role="presentation"
	onclick={(e) => e.stopPropagation()}
	onkeydown={(e) => {
		if (e.key === 'Escape') {
			e.stopPropagation();
			onclose();
		}
	}}
>
<form
	class="flex flex-wrap items-center gap-1.5 text-[12px]"
	aria-label="Pour qui ?"
	onsubmit={(e) => {
		e.preventDefault();
		save();
	}}
>
	{#if voucher}
		<span class="modes" role="radiogroup" aria-label="Partagé ou revendu">
			<button type="button" role="radio" aria-checked={!resale} class:is-on={!resale} title="Sa part d’une dépense faite pour lui" onclick={() => setResale(false)}>partagé</button>
			<button type="button" role="radio" aria-checked={resale} class:is-on={resale} title="Chèques revendus : il paie ce % de leur valeur ; la dépense sort des catégories et la décote baisse tes revenus" onclick={() => setResale(true)}>revendu</button>
		</span>
	{/if}
	<span class="meta-xs">{resale && voucher ? 'À' : 'Pour'}</span>
	<input type="text" class="input-surface w-28 !py-0.5" placeholder="Prénom" list={listId} bind:value={who} aria-label="Pour qui" maxlength="40" />
	<datalist id={listId}>{#each people as p (p)}<option value={p}></option>{/each}</datalist>
	{#each people.filter((p) => p !== who).slice(0, 3) as p (p)}
		<button type="button" class="chip chip-outline cursor-pointer" title="Pour {p}" onclick={() => (who = p)}>{p}</button>
	{/each}
	{#if reselling}
		<span class="meta-xs" title="Ce que tu cèdes de la carte ; le reste compte comme ta dépense">part</span>
		<input type="text" inputmode="decimal" class="input-surface tabular w-12 !py-0.5 text-right" bind:value={soldPart} aria-label="Part revendue (%)" />
		<span class="meta-xs">% · prix</span>
	{/if}
	<input type="text" inputmode="decimal" class="input-surface tabular w-14 !py-0.5 text-right" bind:value aria-label={reselling ? (unit === '%' ? 'Prix (%)' : 'Prix (€)') : unit === '%' ? 'Part (%)' : 'Part (€)'} />
	<button type="button" class="unit" title={unit === '%' ? 'Part en pourcentage : passer en euros' : 'Part en euros : passer en pourcentage'} onclick={switchUnit}>{unit}</button>
	<span class="meta-xs tabular" title={reselling ? `Ce qu’il te doit pour ${formatEUR(sold ?? 0)} revendus` : `Part de la dépense de ${formatEUR(spend)}`}>{share !== null && unit === '%' ? `= ${formatEUR(share)}` : share === null ? 'part invalide' : ''}{share !== null && kept > 0.005 ? ` · tu gardes ${formatEUR(kept)}` : ''}</span>
	{#if reselling}
		<span
			class="meta-xs tabular"
			style={resaleGain !== null && resaleGain < 0 ? 'color: var(--amber);' : ''}
			title={ratio
				? `1 € de chèque ≈ ${ratio.beforeTax.toLocaleString('fr-FR', { maximumFractionDigits: 3 })} € de net avant impôt (paie de ${ratio.month}) : revendre au-dessus de ≈ ${Math.round(ratio.beforeTax * 100)} % rapporte plus que le salaire qu’ils remplacent${ratio.taxRate ? ` ; ≈ ${Math.round(ratio.afterTax * 100)} % après impôt` : ''}`
				: 'Coût réel inconnu : importe une fiche de paie et le compte d’activité du même mois'}
			>{ratio ? `rentable dès ≈ ${Math.round(ratio.beforeTax * 100)} %${resaleGain !== null ? ` · gain ≈ ${resaleGain >= 0 ? '+' : '−'}${formatEUR(Math.abs(resaleGain))}` : ''}` : ''}</span
		>
	{/if}
	<span class="modes" role="radiogroup" aria-label="Comment il rend">
		{#each MODES.filter((m) => !(resale && voucher && m.id === 'cadeau')) as m (m.id)}
			<button type="button" role="radio" aria-checked={mode === m.id} class:is-on={mode === m.id} title={m.title} onclick={() => (mode = m.id)}>{m.label}</button>
		{/each}
	</span>
	<button type="submit" class="btn btn-primary btn-sm" disabled={!ready}>OK</button>
	{#if cashDue}
		<button type="button" class="btn btn-secondary btn-sm" title="Met {formatEUR(cashDue)} dans le porte-monnaie et solde la dépense" onclick={receivedCash}>Reçu en liquide</button>
	{/if}
	{#if fromPerson}
		<button type="button" class="meta-xs cursor-pointer hover:underline" title="Plus rien à attendre de personne pour cette dépense" onclick={drop}>retirer</button>
	{/if}
	<button type="button" class="meta-xs cursor-pointer hover:underline" onclick={onclose}>annuler</button>
	{#if status && fromPerson && status.state !== 'gift'}
		<span class="meta-xs w-full" title={[...(status.claim.resale ? [resaleText(status, ratio)] : []), ...status.payments.map((p) => `${p.date} · ${formatEUR(p.amount)} · ${p.label}`)].join('\n')}>{formatEUR(status.refunded)} rendus sur {formatEUR(claimDue(status.claim))}</span>
	{/if}
</form>
</div>

<style>
	.unit {
		min-width: 1.5rem;
		padding: 1px 6px;
		border-radius: 6px;
		background: var(--surface-2);
		cursor: pointer;
	}
	.modes {
		display: inline-flex;
		gap: 2px;
		font-size: 11px;
	}
	.modes button {
		padding: 2px 8px;
		border-radius: 9999px;
		color: var(--text-2);
		cursor: pointer;
	}
	.modes button.is-on {
		background: var(--surface-2);
		color: var(--text);
		font-weight: 500;
	}
</style>
