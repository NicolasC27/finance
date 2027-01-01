<script lang="ts">
	import { formatDateShort, formatEUR } from '$lib/format';
	import { getCategory } from '$lib/categories';
	import { getTab, settleClaims, settleUp, transferGivenBack } from '$lib/refunds.svelte';
	import { modeOf } from '$lib/refunds';
	import { settleOldestFirst, type SpendOrigin, type TabLine } from '$lib/peopleTab';
	import { resaleView, shareKind } from '$lib/shareBudget';
	import { getVoucherCostRatio } from '$lib/portage.svelte';
	import { showSuccess } from '$lib/ui.svelte';

	/**
	 * « Ardoise »: one line per person with what they still owe across all their spends (card,
	 * culture vouchers, cash). « Il m'a rendu… » takes an amount and settles their oldest spends
	 * first, in cash (into the wallet) or by transfer (tied to the bank credit of that amount when one
	 * fits, so it is not counted twice); while typing, the line tells how many spends that amount
	 * clears and which transfer it is. « On est quittes » turns what is left into a gift (my expense).
	 * `only` keeps the people owing on one kind of spend.
	 */
	let { only, title = true }: { only?: SpendOrigin; title?: boolean } = $props();

	const ORIGINS: Record<SpendOrigin, string> = { carte: 'carte', cheques: 'chèques', liquide: 'liquide' };
	const lines = $derived(getTab().filter((l) => !only || (l.byOrigin[only] ?? 0) > 0));
	let openWho = $state<string | null>(null);
	let amountText = $state('');

	const typed = $derived(Number(amountText.replace(/\s/g, '').replace(',', '.')));
	const openLine = $derived(lines.find((l) => l.who === openWho));
	const preview = $derived(openLine && typed > 0 ? settleOldestFirst(openLine.claims, typed) : null);
	const transfer = $derived.by(() => {
		if (!openLine || !preview?.parts.length) return null;
		const keys = new Set(preview.parts.map((p) => p.expenseKey));
		const since = openLine.claims.filter((s) => keys.has(s.claim.expenseKey)).reduce((min, s) => (s.claim.date < min ? s.claim.date : min), '9999-12-31');
		return transferGivenBack(openLine.who, Math.round((typed - preview.left) * 100) / 100, since);
	});

	function detail(l: TabLine): string {
		const parts = Object.entries(l.byOrigin).map(([o, v]) => `${ORIGINS[o as SpendOrigin]} ${formatEUR(v ?? 0)}`);
		const ratio = getVoucherCostRatio();
		const claims = l.claims.map((s) => {
			const resale = shareKind(s.claim) === 'resale' ? resaleView(s, ratio) : null;
			const gain = resale && resale.gain !== null ? ` · gain réel ≈ ${resale.gain >= 0 ? '+' : '−'}${formatEUR(Math.abs(resale.gain))}${resale.gainAfterTax !== null ? ` (≈ ${resale.gainAfterTax >= 0 ? '+' : '−'}${formatEUR(Math.abs(resale.gainAfterTax))} après impôt)` : ''}` : '';
			const what = resale ? `chèques revendus à ${Math.round(resale.rate * 1000) / 10} %${gain}` : getCategory(s.claim.categoryId).label;
			return `${formatDateShort(s.claim.date)} · ${what} · reste ${formatEUR(s.remaining)}${modeOf(s.claim) === 'liquide' ? ' (liquide)' : ''}${s.state === 'overdue' ? ' · en retard' : ''}`;
		});
		return [`${l.who} te doit ${formatEUR(l.owed)} depuis le ${formatDateShort(l.since)} (${parts.join(', ')})`, ...claims].join('\n');
	}

	function toggle(l: TabLine) {
		openWho = openWho === l.who ? null : l.who;
		amountText = String(l.owed).replace('.', ',');
	}

	function previewText(): string {
		if (!openLine || !preview) return '';
		const full = preview.parts.filter((p) => p.amount >= (openLine.claims.find((s) => s.claim.expenseKey === p.expenseKey)?.remaining ?? 0) - 0.005).length;
		const total = openLine.claims.length;
		if (preview.left > 0.005) return `solde tout, ${formatEUR(preview.left)} de trop`;
		return full === total ? 'solde tout' : `solde ${full} sur ${total}${preview.parts.length > full ? ', une en partie' : ''}`;
	}

	function quits(l: TabLine) {
		const { forgiven, undo } = settleUp(l.claims);
		showSuccess(`On est quittes avec ${l.who} : ${formatEUR(forgiven)} offerts, comptés dans tes dépenses`, 'Annuler', undo);
		if (openWho === l.who) openWho = null;
	}

	function pay(how: 'liquide' | 'virement') {
		if (!openLine || !(typed > 0)) return;
		const who = openLine.who;
		const { settled, left, credit, undo } = settleClaims(openLine.claims, typed, how);
		const paid = Math.round((typed - left) * 100) / 100;
		const where = how === 'liquide' ? ', dans le porte-monnaie' : credit ? `, virement du ${formatDateShort(credit.date)} relié` : '';
		showSuccess(`${formatEUR(paid)} rendus par ${who}${where} · ${settled} dépense${settled > 1 ? 's' : ''} soldée${settled > 1 ? 's' : ''}`, 'Annuler', undo);
		openWho = null;
	}
</script>

{#if lines.length}
	<div class="people-tab text-[12px]">
		{#if title}<p class="meta-xs" title="Ce que chacun te doit sur toutes ses dépenses (carte, chèques, liquide), cadeaux exclus">Ardoise</p>{/if}
		<ul class="divide-y divide-[var(--border-subtle)]">
			{#each lines as l (l.who)}
				<li class="py-1">
					<div class="flex items-center gap-2">
						<span class="min-w-0 flex-1 truncate" title={detail(l)}>{l.who} <span class="meta-xs">· {l.claims.length} dépense{l.claims.length > 1 ? 's' : ''}</span></span>
						<span class="tabular shrink-0" style={l.overdue ? 'color: var(--amber);' : ''} title={l.overdue ? `${l.overdue} en retard` : `Depuis le ${formatDateShort(l.since)}`}>{formatEUR(l.owed)}</span>
						<button type="button" class="meta-xs shrink-0 cursor-pointer hover:underline" aria-expanded={openWho === l.who} title="Noter ce que {l.who} t'a rendu : les dépenses les plus anciennes sont soldées d'abord" onclick={() => toggle(l)}>{l.mode === 'liquide' ? 'Reçu en liquide…' : 'Il m’a rendu…'}</button>
					</div>
					{#if openWho === l.who}
						<form
							class="mt-1 flex flex-wrap items-center gap-1.5"
							onsubmit={(e) => {
								e.preventDefault();
								pay(l.mode === 'liquide' ? 'liquide' : 'virement');
							}}
						>
							<span class="meta-xs">Il m’a rendu</span>
							<input type="text" inputmode="decimal" class="input-surface tabular w-20 !py-0.5 text-right" bind:value={amountText} aria-label="Montant rendu (€)" onkeydown={(e) => e.key === 'Escape' && (openWho = null)} />
							<span class="meta-xs">€</span>
							<button type="button" class="btn btn-sm {l.mode === 'liquide' ? 'btn-primary' : 'btn-secondary'}" disabled={!(typed > 0)} title="Met l'argent dans le porte-monnaie et solde ses dépenses" onclick={() => pay('liquide')}>en liquide</button>
							<button type="button" class="btn btn-sm {l.mode === 'liquide' ? 'btn-secondary' : 'btn-primary'}" disabled={!(typed > 0)} title={transfer ? `Solde ses dépenses et relie le virement du ${formatDateShort(transfer.date)} (${transfer.label}) : il ne compte pas une seconde fois` : 'Solde ses dépenses ; le virement de ce montant sera relié dès qu’il est importé'} onclick={() => pay('virement')}>par virement</button>
							<span class="meta-xs tabular">{previewText()}</span>
							{#if l.mode !== 'liquide' && preview?.parts.length}<span class="meta-xs truncate" title={transfer ? transfer.label : 'Aucun virement de ce montant pour l’instant, ou plusieurs : il sera relié dès qu’un seul correspond'}>{transfer ? `relié au virement du ${formatDateShort(transfer.date)}` : 'virement pas encore là'}</span>{/if}
							<button type="button" class="meta-xs cursor-pointer hover:underline" title="Fermer sans rien noter (Échap)" onclick={() => (openWho = null)}>annuler</button>
							<button type="button" class="meta-xs ml-auto cursor-pointer hover:underline" title="Ce qu’il reste ({formatEUR(l.owed)}) ne viendra pas : il devient un cadeau, compté dans tes dépenses le jour de chaque dépense" onclick={() => quits(l)}>On est quittes</button>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
	</div>
{/if}
