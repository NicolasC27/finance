<script lang="ts">
	import Skeleton from './Skeleton.svelte';
	import { onMount } from 'svelte';
	import { anyValid, bankState, loadBankStatus, openBankDialog, sessionValid, syncBank } from '$lib/bank.svelte';
	import { consentShare, daysLeft, sessionBalance } from '$lib/bankApi';
	import { bankCheck } from '$lib/bankCheck.svelte';
	import { relativeAge } from '$lib/cryptoNews';
	import { formatDate } from '$lib/format';
	import { formatEUR } from '$lib/sensitiveFormat';
	import { navigate } from '$lib/router.svelte';
	import { uiState } from '$lib/ui.svelte';
	import BankLogo from './BankLogo.svelte';
	import { activeAlmaPurchases, almaSummary } from '$lib/alma.svelte';
	import { formatDateShort } from '$lib/format';

	/**
	 * « Banques connectées » in the Imports panel (#306, #307): one card per connected bank (logo
	 * ringed by the consent left, balance, validity) and a « + » card. Everything else (detail,
	 * adding a bank, first registration) happens in BankDialog.
	 */

	const connected = $derived(anyValid(bankState.sessions));

	onMount(() => {
		if (!bankState.loaded) void loadBankStatus();
	});

	const alma = $derived(activeAlmaPurchases().length ? almaSummary() : null);

	async function readNow() {
		if ((await syncBank()) === null) return;
		uiState.importPanelOpen = false;
		navigate('/transactions');
	}
</script>

<section class="mt-3 border-t pt-3" style="border-color: var(--border-subtle);" aria-labelledby="imports-banque">
	<div class="mb-2 flex items-baseline gap-2">
		<h3 id="imports-banque" class="label-plain">Banques connectées</h3>
		<span class="min-w-0 flex-1"></span>
		{#if connected}
			<span class="meta-xs" title={bankState.mark ? `Dernière lecture le ${new Date(bankState.mark.at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · relue seule toutes les 6 h à l’ouverture de Transactions` : 'Relue seule toutes les 6 h à l’ouverture de Transactions'}>{bankState.busy ? 'lecture…' : bankState.mark ? `lu ${relativeAge(bankState.mark.at)}` : 'pas encore lu'}</span>
			<button type="button" class="refresh" disabled={bankState.busy} title="Récupérer maintenant" aria-label="Récupérer les opérations maintenant" onclick={() => void readNow()}>
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class:spin={bankState.busy} aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" /></svg>
			</button>
		{/if}
	</div>
	{#if !bankState.loaded}
		<div class="grid grid-cols-2 gap-2" aria-busy="true"><Skeleton h={62} /><Skeleton h={62} /></div>
	{:else if !bankState.app}
		{#if alma}<div class="mb-2 grid grid-cols-2 gap-2">{@render almaCard(alma)}</div>{/if}
		<button type="button" class="bank-card bank-card-add w-full" onclick={() => openBankDialog('setup')}>
			<span class="plus" aria-hidden="true">+</span>
			<span class="min-w-0 text-left">
				<span class="block text-[13px] font-medium">Connecter ta banque</span>
				<span class="meta-xs block">Tes opérations arrivent seules, sans export (lecture seule)</span>
			</span>
		</button>
	{:else}
		<div class="grid grid-cols-2 gap-2">
			{#each bankState.sessions as s (s.aspsp)}
				{@const left = daysLeft(s.validUntil)}
				{@const valid = sessionValid(s)}
				{@const balance = sessionBalance(s, bankState.mark)}
				{@const check = bankCheck(s)}
				<button type="button" class="bank-card" title="{s.aspsp} · {s.accounts.length} compte{s.accounts.length > 1 ? 's' : ''}{check ? (check.ok ? '\nSolde de la banque et solde de l’app identiques' : `\nÉcart de ${formatEUR(check.gap)} avec le solde de l’app : une opération manque ou est en double`) : ''}" onclick={() => openBankDialog('bank', s.aspsp)}>
					<BankLogo name={s.aspsp} size={24} share={consentShare(s.validUntil)} warn={!valid || left <= 14} />
					<span class="min-w-0 flex-1 text-left">
						<span class="block truncate text-[12px] text-[var(--text-2)]">{s.aspsp.replace(/\s+Banque$/i, '')}</span>
						<span class="tabular block truncate text-[14px]">{balance === null ? '—' : formatEUR(balance)}{#if check}{' '}<span class="text-[12px]" style="color: {check.ok ? 'var(--gain)' : 'var(--amber)'};" aria-label={check.ok ? 'solde vérifié' : 'écart avec l’app'}>{check.ok ? '✓' : '≠'}</span>{/if}</span>
						<span class="meta-xs block truncate" style={!valid || left <= 14 || (check && !check.ok) ? 'color: var(--amber);' : ''}>{!valid ? 'accès expiré' : left <= 14 ? `plus que ${left} j` : check && !check.ok ? `écart ${formatEUR(check.gap)}` : `jusqu’au ${formatDate(s.validUntil.slice(0, 10))}`}</span>
					</span>
				</button>
			{/each}
			{#if alma}{@render almaCard(alma)}{/if}
			<button type="button" class="bank-card bank-card-add" onclick={() => openBankDialog('add')}>
				<span class="plus" aria-hidden="true">+</span>
				<span class="text-left text-[12px]">Ajouter une banque</span>
			</button>
		</div>
	{/if}
	{#if bankState.error && !uiState.dialogDepth}<p class="meta-xs mt-1" style="color: var(--amber);" role="alert">{bankState.error}</p>{/if}
</section>

{#snippet almaCard(a: NonNullable<typeof alma>)}
	<button type="button" class="bank-card" title="Alma · paiements en plusieurs fois lus dans tes relevés{a.running ? ` · ${a.running} en cours` : ''}" onclick={() => openBankDialog('alma')}>
		<BankLogo name="Alma" size={24} />
		<span class="min-w-0 flex-1 text-left">
			<span class="block truncate text-[12px] text-[var(--text-2)]">Alma</span>
			<span class="tabular block truncate text-[14px]">{a.remaining > 0 ? formatEUR(a.remaining) : '—'}</span>
			{#if a.toSay}<span class="meta-xs block truncate" style="color: var(--amber);">{a.toSay} achat{a.toSay > 1 ? 's' : ''} à préciser</span>{:else}<span class="meta-xs block truncate">{a.next ? `prochaine le ${formatDateShort(a.next.date)} · ${formatEUR(a.next.amount)}` : 'paiements en plusieurs fois'}</span>{/if}
		</span>
	</button>
{/snippet}

<style>
	.bank-card {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-width: 0;
		padding: 0.55rem 0.6rem;
		border: 1px solid var(--hairline);
		border-radius: 10px;
		background-color: var(--surface);
		cursor: pointer;
		transition:
			border-color var(--motion-fast, 120ms) ease,
			transform var(--motion-fast, 120ms) ease,
			box-shadow var(--motion-fast, 120ms) ease;
	}
	.bank-card:hover {
		border-color: color-mix(in srgb, var(--accent) 45%, var(--hairline));
		box-shadow: var(--shadow-soft);
		transform: translateY(-1px);
	}
	.bank-card-add {
		border-style: dashed;
		color: var(--text-secondary);
		background-color: transparent;
	}
	.bank-card-add:hover {
		color: var(--accent);
	}
	.plus {
		display: inline-flex;
		flex-shrink: 0;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		border-radius: 50%;
		border: 1px dashed currentColor;
		font-size: 18px;
		line-height: 1;
	}
	.refresh {
		display: inline-flex;
		padding: 2px;
		border-radius: 6px;
		color: var(--text-secondary);
		cursor: pointer;
	}
	.refresh:hover:not(:disabled) {
		color: var(--accent);
		background-color: var(--surface-hover, var(--surface-2));
	}
	.spin {
		animation: spin 0.9s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.spin {
			animation: none;
		}
		.bank-card:hover {
			transform: none;
		}
	}
</style>
