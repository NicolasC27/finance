<script lang="ts">
	import { ALMA_COUNTS } from '$lib/alma';
	import { activeAlmaPurchases, almaSummary, getAlmaPurchases, setAlmaCount } from '$lib/alma.svelte';
	import { formatDateShort } from '$lib/format';
	import { formatEUR } from '$lib/sensitiveFormat';
	import BankLogo from './BankLogo.svelte';

	/**
	 * Alma in the bank dialog (#308): the purchases found in the « ALMA » card debits of the
	 * statements. A running one whose count is unknown asks « en combien de fois ? » once; the others
	 * show their instalments (paid ✓, to come). Nothing is read at Alma.
	 */

	const summary = $derived(almaSummary());
	const active = $derived(activeAlmaPurchases());
	const over = $derived(getAlmaPurchases().filter((p) => !p.active).slice(0, 6));
	let changing = $state<string | null>(null);
	let showOver = $state(false);
</script>

<div class="flex items-center gap-3">
	<BankLogo name="Alma" size={40} />
	<div class="min-w-0">
		<h2 id="bank-dialog-title" class="serif text-xl">Alma</h2>
		<p class="meta-xs">Lu dans tes relevés bancaires · rien n’est demandé à Alma</p>
	</div>
	<span class="min-w-0 flex-1"></span>
	{#if summary.remaining > 0}
		<span class="text-right">
			<span class="amount-md tabular block">{formatEUR(summary.remaining)}</span>
			<span class="meta-xs block">reste à payer</span>
		</span>
	{/if}
</div>

{#if !active.length}
	<p class="mt-4 text-[13px]">Aucun paiement Alma en cours dans tes relevés.</p>
	<p class="meta-xs mt-1">Dès qu’un prélèvement « ALMA » arrive par ta banque, il apparaît ici et l’app prévoit les suivants.</p>
{:else}
	<ul class="mt-4 divide-y divide-[var(--border-subtle)] border-y" style="border-color: var(--border-subtle);">
		{#each active as p (p.id)}
			<li class="py-2.5">
				<div class="flex items-baseline gap-2">
					<span class="min-w-0 flex-1 truncate text-[13px] font-medium">{p.merchant || `Achat du ${formatDateShort(p.paid[0]!.date)}`}</span>
					<span class="meta-xs shrink-0">{formatEUR(p.instalment)} / mois{#if p.count && changing !== p.id} · en {p.count} fois · <button type="button" class="cursor-pointer underline-offset-2 hover:underline" onclick={() => (changing = p.id)}>changer</button>{/if}</span>
				</div>
				{#if p.count === null || changing === p.id}
					<div class="ask mt-1.5 flex flex-wrap items-center gap-1.5" role="group" aria-label="En combien de fois">
						<span class="text-[12px]">En combien de fois ?</span>
						{#each ALMA_COUNTS.filter((c) => c >= p.paid.at(-1)!.n) as c (c)}
							<button type="button" class="chip px-2 py-0.5 text-[11px] {p.count === c ? 'chip-accent' : 'chip-outline'}" onclick={() => { setAlmaCount(p.id, c); changing = null; }}>{c === 1 ? 'une fois' : `${c} fois`}</button>
						{/each}
					</div>
				{/if}
				<ol class="mt-1.5 flex flex-wrap gap-1.5">
					{#each p.paid as i (i.n)}
						<li class="pill tabular paid" title="Prélevée"><span class="opacity-70">{i.n}{p.count ? `/${p.count}` : ''}</span> {formatDateShort(i.date)} · {formatEUR(i.amount)} ✓</li>
					{/each}
					{#each p.left as i (i.n)}
						<li class="pill tabular" title="À venir"><span class="opacity-70">{i.n}/{i.of}</span> {formatDateShort(i.date)} · {formatEUR(i.amount)}</li>
					{/each}
				</ol>
			</li>
		{/each}
	</ul>
{/if}
{#if over.length}
	<button type="button" class="meta-xs mt-3 cursor-pointer underline-offset-2 hover:underline" onclick={() => (showOver = !showOver)}>{showOver ? 'Masquer' : 'Voir'} les achats terminés</button>
	{#if showOver}
		<ul class="meta-xs mt-1 space-y-0.5">
			{#each over as p (p.id)}<li>{p.merchant || 'Achat'} · {formatDateShort(p.paid[0]!.date)} · {p.paid.length} × {formatEUR(p.instalment)}</li>{/each}
		</ul>
	{/if}
{/if}
<p class="meta-xs mt-4">Un report d’échéance fait chez Alma se voit au prélèvement suivant.</p>

<style>
	.pill {
		padding: 0.1rem 0.45rem;
		border: 1px solid var(--hairline);
		border-radius: 999px;
		font-size: 11px;
	}
	.pill.paid {
		color: var(--text-secondary);
		background-color: var(--surface-2);
		border-color: transparent;
	}
	.ask {
		padding: 0.35rem 0.5rem;
		border-radius: 8px;
		background-color: var(--amber-soft, var(--surface-2));
	}
</style>
