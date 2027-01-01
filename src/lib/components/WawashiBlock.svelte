<script lang="ts">
	import HeadingMark, { HEADING_CATEGORY } from '$lib/components/HeadingMark.svelte';
	import MerchantMark from '$lib/components/MerchantMark.svelte';
	import { getCategory } from '$lib/categories';
	import { formatDate, formatDateShort, formatEUR, formatMonth } from '$lib/sensitiveFormat';
	import { portageState } from '$lib/portage.svelte';
	import { getWawashiView, isWawashiConnected, syncWawashi, wawashiIsStale, wawashiState } from '$lib/wawashi.svelte';
	import { advantageLabel, claimValue, explainVoucherLine, yearlyUse, YEARLY_FEES, type ClaimStep, type ClaimView } from '$lib/wawashi';
	import { showToast, uiState } from '$lib/ui.svelte';
	import { todayIso } from '$lib/rangeCalendar';

	/**
	 * « Wawashi » block of the Portage page (#264): what is still to be paid back and when, the
	 * money's path (sent → validated → transferred → on the account), the last claims with their
	 * status, the year's use of each advantage against its limit, and the activity statement's
	 * « chèques » line explained month by month (tooltips).
	 */

	const data = $derived(portageState.data);
	const sync = $derived(data.wawashi);
	const view = $derived(getWawashiView());
	const year = $derived(todayIso().slice(0, 4));
	const uses = $derived(yearlyUse(view.claims, year));
	const lines = $derived(explainVoucherLine(data.compte?.mois ?? [], view.claims, data.cheques.credits));
	const nextRefund = $derived(view.refunds[0]);
	const readAt = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

	const sum = (list: readonly ClaimView[]) => Math.round(list.reduce((s, c) => s + claimValue(c), 0) * 100) / 100;
	/** The money's path this year: sent and waiting, validated, transferred, on the account. */
	const path = $derived.by(() => {
		const mine = view.claims.filter((c) => c.date.startsWith(year) || c.step !== 'paid');
		const of = (steps: ClaimStep[]) => mine.filter((c) => steps.includes(c.step));
		return [
			{ id: 'pending', label: 'Envoyé', list: of(['pending', 'unknown']), tip: 'En attente de validation par l’employeur' },
			{ id: 'accepted', label: 'Validé', list: of(['accepted']), tip: 'Validé, part au prochain virement Wawashi' },
			{ id: 'sent', label: 'Viré', list: of(['sent']), tip: 'Virement Wawashi parti, pas encore vu sur ton compte' },
			{ id: 'paid', label: 'Reçu', list: of(['paid']).filter((c) => c.date.startsWith(year)), tip: `Remboursé sur ton compte (dépenses de ${year})` }
		].map((s) => ({ ...s, total: sum(s.list) }));
	});

	const CHIPS: Record<ClaimStep, { text: string; cls: string }> = {
		paid: { text: 'remboursé', cls: 'chip-muted' },
		sent: { text: 'validé', cls: 'chip-accent' },
		accepted: { text: 'validé', cls: 'chip-accent' },
		pending: { text: 'en attente', cls: 'chip-outline' },
		rejected: { text: 'refusé', cls: 'chip-amber' },
		unknown: { text: 'en cours', cls: 'chip-outline' }
	};

	function claimTitle(c: ClaimView): string {
		const refund = view.refunds.find((r) => r.claims.some((x) => x.id === c.id));
		return [
			`${c.name} · ${advantageLabel(c.advantage)}${c.category ? ` › ${c.category}` : ''}`,
			`Dépense du ${formatDate(c.date)}, envoyée le ${formatDate(c.createdAt.slice(0, 10))}`,
			c.accepted !== undefined && Math.abs(c.accepted - c.amount) >= 0.01 ? `${formatEUR(c.amount)} envoyés, ${formatEUR(c.accepted)} acceptés` : '',
			c.step === 'paid' && c.paidOn ? (c.onStatement ? `Remboursé : virement reçu sur ton compte le ${formatDate(c.paidOn)}` : `Remboursé : virement Wawashi terminé le ${formatDate(c.paidOn)}`) : '',
			c.step === 'sent' && c.withdrawal ? `Virement Wawashi parti le ${formatDate(c.withdrawal.createdAt.slice(0, 10))}` : '',
			refund ? `Attendu vers le ${formatDateShort(refund.date)}` : '',
			c.step === 'unknown' ? `Statut Wawashi : ${c.status}` : ''
		]
			.filter(Boolean)
			.join('\n');
	}

	const useTitle = (u: (typeof uses)[number]) =>
		[`${u.label} en ${year}`, `${formatEUR(u.used)} validés${u.limit !== undefined ? ` sur ${formatEUR(u.limit)} par an, reste ${formatEUR(Math.max(0, u.limit - u.used))}` : ''}`, u.pending ? `+ ${formatEUR(u.pending)} en attente de validation` : ''].filter(Boolean).join('\n');

	const linesTitle = $derived(
		[
			'Ligne « Chèques cadeaux, CESU, culture, vacances » du compte d’activité (prise sur ton chiffre d’affaires) :',
			...lines.map((l) => {
				const parts = [l.wawashi ? `Wawashi ${formatEUR(l.wawashi)} + 5 % ${formatEUR(l.fee)}` : '', l.culture ? `chèques culture ${formatEUR(l.culture)}` : '', l.yearly ? `frais annuels ${formatEUR(l.yearly)}` : ''].filter(Boolean);
				return `${formatMonth(l.mois)} : ${formatEUR(l.line)}${parts.length ? ` = ${parts.join(' + ')}` : ''}${l.rest ? `${parts.length ? ' + ' : ' — '}${formatEUR(l.rest)} non expliqués` : ' ✓'}`;
			}),
			`Wawashi : dépenses validées du mois (remboursées par le virement du mois suivant) + 5 % de frais. Frais annuels : ${formatEUR(YEARLY_FEES.culture)} culture, ${formatEUR(YEARLY_FEES.wawashi)} Wawashi.`
		].join('\n')
	);
	const explained = $derived(lines.filter((l) => !l.rest).length);

	async function refresh() {
		const n = await syncWawashi();
		if (n !== null) showToast(`Wawashi : ${n} dépense${n > 1 ? 's' : ''} lue${n > 1 ? 's' : ''}`);
	}
	function connect() {
		uiState.moduleOptions = 'portage';
		setTimeout(() => (document.querySelector('[aria-label="Numéro de portable Wawashi"]') as HTMLInputElement | null)?.focus(), 350);
	}
	let wawashiTried = false;
	$effect(() => {
		if (!wawashiTried && isWawashiConnected() && wawashiIsStale()) {
			wawashiTried = true;
			void syncWawashi();
		}
	});
</script>

<div class="flex items-center justify-between gap-2">
	<h2 class="label-xs label-marked" title={sync ? `Avantages Wawashi : dépenses envoyées, validées par l’employeur puis remboursées par virement (dernière lecture le ${readAt(sync.at)})` : 'Avantages Wawashi : dépenses envoyées, validées par l’employeur puis remboursées par virement'}><HeadingMark kind="wawashi" />Wawashi</h2>
	{#if isWawashiConnected()}
		<button type="button" class="wawashi-refresh grid place-items-center" aria-label="Récupérer les dépenses Wawashi" title={sync ? `Lire Wawashi maintenant (dernière lecture le ${readAt(sync.at)})` : 'Lire Wawashi maintenant'} disabled={wawashiState.syncing} onclick={() => void refresh()}>
			<svg class:wawashi-spin={wawashiState.syncing} width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
		</button>
	{:else}
		<button type="button" class="meta-xs underline" onclick={connect}>Connecter Wawashi</button>
	{/if}
</div>

{#if sync}
	<p class="amount-md tabular mt-2" style="color: color-mix(in oklab, {getCategory(HEADING_CATEGORY.wawashi).color} 80%, var(--text));" title="Dépenses validées pas encore arrivées sur ton compte">{formatEUR(view.toRefund.accepted)}</p>
	<p class="meta-xs mt-0.5">
		{#if nextRefund}
			<span title="≈ {nextRefund.how}">à rembourser vers le {formatDateShort(nextRefund.date)}</span>
		{:else if view.toRefund.accepted}
			à rembourser
		{:else}
			rien à rembourser
		{/if}
		{#if view.toRefund.pending}<span title="Pas encore validé par l’employeur : rejoint le virement suivant sa validation"> · {formatEUR(view.toRefund.pending)} en attente</span>{/if}
	</p>

	<ol class="wawashi-path mt-2" aria-label="Où en est l’argent">
		{#each path as s (s.id)}
			<li class:is-empty={!s.total} title="{s.tip}{s.list.length ? ` : ${s.list.length} dépense${s.list.length > 1 ? 's' : ''}` : ''}">
				<span class="block text-[10px] text-secondary">{s.label}</span>
				<span class="tabular block text-[12px]">{formatEUR(s.total)}</span>
			</li>
		{/each}
	</ol>

	{#if view.claims.length}
		<ul class="mt-2 divide-y divide-[var(--border-subtle)] text-[12px]">
			{#each view.claims.slice(0, 5) as c (c.id)}
				<li class="flex items-center gap-2 py-1" title={claimTitle(c)}>
					<span class="tabular w-14 shrink-0 whitespace-nowrap text-secondary">{formatDateShort(c.date)}</span>
					<MerchantMark label={c.name} id={c.advantage === 'HOLIDAYS' ? 'vacances' : HEADING_CATEGORY.wawashi} size={18} />
					<span class="min-w-0 flex-1 truncate">{c.name}</span>
					<span class="chip {CHIPS[c.step].cls}">{CHIPS[c.step].text}</span>
					<span class="tabular" class:line-through={c.step === 'rejected'}>{formatEUR(claimValue(c))}</span>
				</li>
			{/each}
		</ul>
	{/if}

	{#if uses.length}
		<ul class="mt-2 space-y-1 text-[11px]">
			{#each uses as u (u.type)}
				<li title={useTitle(u)}>
					<div class="flex items-center gap-2">
						<span class="min-w-0 flex-1 truncate text-secondary">{u.label}</span>
						<span class="tabular">{formatEUR(u.used)}{#if u.limit !== undefined}<span class="text-secondary">{` / ${formatEUR(u.limit)}`}</span>{/if}</span>
					</div>
					{#if u.limit}
						<div class="wawashi-gauge mt-0.5" aria-hidden="true"><span style="width: {Math.min(100, (u.used / u.limit) * 100)}%"></span></div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	{#if lines.length}
		<p class="meta-xs mt-2" title={linesTitle}>Ligne « chèques » du compte d’activité : {explained}/{lines.length} mois expliqué{explained > 1 ? 's' : ''}</p>
	{/if}
{:else if !isWawashiConnected()}
	<p class="meta-xs mt-2">Connecte Wawashi pour suivre tes dépenses envoyées, leur validation et leur remboursement.</p>
{/if}
{#if wawashiState.error}<p class="meta-xs mt-1" style="color: var(--amber);" role="alert">{wawashiState.error}</p>{/if}

<style>
	.wawashi-refresh {
		width: 1.4rem;
		height: 1.4rem;
		border-radius: 9999px;
		color: var(--text-2);
		cursor: pointer;
	}
	.wawashi-refresh:hover {
		background: var(--surface-2);
		color: var(--text);
	}
	.wawashi-spin {
		animation: wawashi-turn 0.9s linear infinite;
	}
	@keyframes wawashi-turn {
		to {
			transform: rotate(360deg);
		}
	}
	.wawashi-path {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 2px;
	}
	.wawashi-path li {
		position: relative;
		padding: 3px 6px;
		background: var(--surface-2);
	}
	.wawashi-path li:first-child {
		border-radius: 6px 0 0 6px;
	}
	.wawashi-path li:last-child {
		border-radius: 0 6px 6px 0;
	}
	.wawashi-path li.is-empty {
		opacity: 0.55;
	}
	.wawashi-gauge {
		height: 3px;
		border-radius: 9999px;
		background: var(--surface-2);
		overflow: hidden;
	}
	.wawashi-gauge span {
		display: block;
		height: 100%;
		background: var(--accent);
	}
	@media (prefers-reduced-motion: reduce) {
		.wawashi-spin {
			animation: none;
		}
	}
</style>
