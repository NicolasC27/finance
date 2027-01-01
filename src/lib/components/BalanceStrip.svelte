<script lang="ts">
	import { withBreakdown } from '$lib/breakdown';
	import { getAccountsView } from '$lib/wealth.svelte';
	import { ACCOUNT_DEBIT_KINDS, beforePay } from '$lib/payday';
	import { getExpectedPay, getOverdue, getSchedule } from '$lib/schedule.svelte';
	import { getCurrentBalance, monthFigures } from '$lib/islands.svelte';
	import { navigate, route } from '$lib/router.svelte';
	import { todayIso } from '$lib/rangeCalendar';
	import { formatEUR, sensitiveEUR } from '$lib/sensitiveFormat';
	import { showToast, toggleBalanceStrip, uiState } from '$lib/ui.svelte';

	/**
	 * Balance strip (#316): the three figures of the home page on every other page, in one quiet line:
	 * balance today, what is left on the eve of the next pay, the budget left this month. Each figure
	 * leads to its page; « × » hides the strip (Réglages › Apparence brings it back).
	 */

	const balance = $derived(getCurrentBalance());
	/** Current accounts behind the balance (same pick as getCurrentBalance). */
	const currentAccounts = $derived.by(() => {
		const all = getAccountsView();
		const cur = all.filter((a) => a.kind === 'courant');
		const pick = cur.length ? cur : all.filter((a) => a.kind !== 'pret' && a.kind !== 'livret');
		return pick.length ? pick : all;
	});
	/** Same « avant la paie » as the home page: the balance less the debits until the pay, late ones included. */
	const plan = $derived.by(() => {
		const pay = getExpectedPay();
		if (balance === null || !pay) return null;
		const debits = [...getOverdue(), ...getSchedule(62)].filter((i) => ACCOUNT_DEBIT_KINDS.has(i.kind));
		return beforePay(balance, debits, todayIso(), pay);
	});
	const figures = $derived(monthFigures(todayIso().slice(0, 7)));
	const shown = $derived(uiState.balanceStrip && route.path !== '/' && balance !== null);
	const short = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });

	function hide() {
		toggleBalanceStrip();
		showToast('Bandeau du solde masqué', 'Annuler', toggleBalanceStrip);
	}
</script>

{#if shown}
	<div class="strip" role="status" aria-label="Solde et budget" data-tx-strip={route.path === '/transactions' ? '' : undefined}>
		<button type="button" class="seg" title={withBreakdown('Solde des comptes courants — Accueil', currentAccounts.map((a) => ({ label: a.label, amount: a.declared ?? a.computed })), 6, sensitiveEUR)} onclick={() => navigate('/')}>
			<span class="k">Solde</span><span class="v tabular">{sensitiveEUR(balance!)}</span>
		</button>
		{#if plan && plan.days >= 1}
			<span class="sep" aria-hidden="true"></span>
			<button type="button" class="seg" title={withBreakdown(`Ce qu’il restera le jour de la paie : ${sensitiveEUR(plan.balance)} moins ${plan.debits.length} prélèvement${plan.debits.length > 1 ? 's' : ''} prévu${plan.debits.length > 1 ? 's' : ''} — Échéancier`, plan.debits.map((d) => ({ label: `${short(d.date)} ${d.label}`, amount: -d.amount })), 6, sensitiveEUR)} onclick={() => navigate('/echeancier')}>
				<span class="k">{plan.left < 0 ? 'il manquera' : 'il restera'} le {short(plan.pay.date)}</span><span class="v tabular" style={plan.left < 0 ? 'color: var(--amber);' : ''}>{sensitiveEUR(Math.abs(plan.left))}</span>
			</button>
		{/if}
		{#if figures.left}
			<span class="sep" aria-hidden="true"></span>
			<button type="button" class="seg" title={withBreakdown(`Enveloppes du mois (${formatEUR(figures.left.total)}) moins les dépenses${figures.aside > 0 ? ` et ${formatEUR(figures.aside)} mis de côté pour l’impôt` : ''} — Budget ; par enveloppe :`, figures.envelopes.map((e) => ({ label: e.label, amount: Math.round((e.budget - e.used) * 100) / 100 })), 6)} onclick={() => navigate('/budget')}>
				<span class="k">{figures.left.left < 0 ? 'budget dépassé de' : 'reste du budget'}</span><span class="v tabular" style={figures.left.left < 0 ? 'color: var(--amber);' : ''}>{formatEUR(Math.abs(figures.left.left))}</span>
				<span class="bar" aria-hidden="true"><span style="width: {Math.min(100, Math.max(0, (1 - figures.left.left / figures.left.total) * 100))}%;" class:over={figures.left.left < 0}></span></span>
			</button>
		{/if}
		<span class="min-w-0 flex-1"></span>
		<button type="button" class="x" aria-label="Masquer le bandeau du solde" title="Masquer (Réglages › Apparence pour le remettre)" onclick={hide}>×</button>
	</div>
{/if}

<style>
	.strip {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		margin-bottom: 0.75rem;
		padding: 0.3rem 0.75rem;
		border: 1px solid var(--hairline);
		border-radius: 999px;
		background-color: var(--surface);
		font-size: 12px;
		overflow-x: auto;
		white-space: nowrap;
	}
	.seg {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		cursor: pointer;
		border-radius: 6px;
	}
	.seg:hover .v {
		color: var(--accent);
	}
	.k {
		color: var(--text-2);
	}
	.v {
		font-weight: 600;
	}
	.sep {
		width: 1px;
		height: 12px;
		background-color: var(--hairline);
	}
	.bar {
		position: relative;
		width: 44px;
		height: 4px;
		border-radius: 999px;
		background-color: var(--surface-2);
		overflow: hidden;
	}
	.bar > span {
		position: absolute;
		inset: 0 auto 0 0;
		background-color: var(--chart-spend);
		border-radius: 999px;
	}
	.bar > span.over {
		background-color: var(--amber);
	}
	.x {
		color: var(--text-3, var(--text-2));
		cursor: pointer;
		font-size: 14px;
		line-height: 1;
	}
	.x:hover {
		color: var(--text);
	}
</style>
