<script lang="ts">
	import { CONNECTORS, anyReading, connectorUi, isConnected, lastRead, openConnector, readAllConnectors, type ConnectorId } from '$lib/connectors.svelte';
	import { relativeAge } from '$lib/cryptoNews';
	import { infoPortageState } from '$lib/infoportage.svelte';
	import { portageState } from '$lib/portage.svelte';
	import { formatEUR } from '$lib/sensitiveFormat';
	import BankLogo from './BankLogo.svelte';

	/**
	 * « Comptes reliés » of the Portage options (#309): one card per account (InfoPortage, Swile,
	 * Wawashi, Lucca) with what it brings and how fresh it is; a dashed card when not connected.
	 * « Tout relire » reads every connected one at once, each card showing its own result.
	 */

	const KIND_LABEL = { paie: 'paie', compte: 'compte d’activité', ndf: 'note de frais' } as const;
	const connectedCount = $derived(CONNECTORS.filter((c) => isConnected(c.id)).length);

	/** Main line of a connected card: a figure when one is reliable, else what it brings. */
	function headline(id: ConnectorId): string | null {
		if (id === 'swile') {
			const wallets = portageState.data.swileSync?.wallets ?? [];
			return wallets.length ? formatEUR(wallets.reduce((a, w) => a + w.balance, 0)) : null;
		}
		return null;
	}

	/** Status line: the read just made, the missing documents, else how old the last read is. */
	function status(id: ConnectorId): { text: string; warn: boolean } {
		const r = connectorUi.results[id];
		if (r) return { text: r.text, warn: r.state === 'error' };
		if (id === 'infoportage') {
			const missing = infoPortageState.status?.missing ?? [];
			if (infoPortageState.status?.error) return { text: infoPortageState.status.error, warn: true };
			if (missing.length) return { text: `manque : ${missing.map((k) => KIND_LABEL[k]).join(', ')}`, warn: true };
		}
		const at = lastRead(id);
		return { text: at ? `lu ${relativeAge(at)}` : 'pas encore lu', warn: false };
	}
</script>

<section class="mt-4" aria-labelledby="portage-accounts">
	<div class="mb-2 flex items-baseline gap-2">
		<h3 id="portage-accounts" class="label-plain">Comptes reliés</h3>
		<span class="meta-xs">{connectedCount}/{CONNECTORS.length}</span>
		<span class="min-w-0 flex-1"></span>
		{#if connectedCount}
			<button type="button" class="refresh meta-xs" disabled={anyReading()} title="Relit tous les comptes reliés en même temps" onclick={() => void readAllConnectors()}>
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class:spin={anyReading()} aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" /></svg>
				Tout relire
			</button>
		{/if}
	</div>
	<div class="grid grid-cols-2 gap-2">
		{#each CONNECTORS as c (c.id)}
			{@const on = isConnected(c.id)}
			{@const s = on ? status(c.id) : null}
			{@const big = on ? headline(c.id) : null}
			{@const run = connectorUi.results[c.id]?.state === 'run'}
			<button type="button" class="card" class:off={!on} title="{c.name} · {c.brings}" onclick={() => openConnector(c.id)}>
				<span class="logo" class:pulse={run}><BankLogo name={c.name} size={24} /></span>
				<span class="min-w-0 flex-1 text-left">
					<span class="block truncate text-[12px] font-medium text-[var(--text-2)]">{c.name}</span>
					{#if big}<span class="tabular block truncate text-[14px]">{big}</span>{/if}
					<span class="meta-xs line-clamp-2 block">{c.brings}</span>
					{#if s}
						<span class="meta-xs mt-0.5 flex items-center gap-1 truncate" style={s.warn ? 'color: var(--amber);' : ''}><span class="dot" class:warn={s.warn} aria-hidden="true"></span>{s.text}</span>
					{:else}
						<span class="meta-xs mt-0.5 block text-[var(--accent)]">Connecter ›</span>
					{/if}
				</span>
			</button>
		{/each}
	</div>
</section>

<style>
	.card {
		display: flex;
		align-items: flex-start;
		gap: 0.6rem;
		min-width: 0;
		padding: 0.6rem;
		border: 1px solid var(--hairline);
		border-radius: 10px;
		background-color: var(--surface);
		cursor: pointer;
		transition:
			border-color var(--motion-fast, 120ms) ease,
			box-shadow var(--motion-fast, 120ms) ease,
			transform var(--motion-fast, 120ms) ease;
	}
	.card:hover {
		border-color: color-mix(in srgb, var(--accent) 45%, var(--hairline));
		box-shadow: var(--shadow-soft);
		transform: translateY(-1px);
	}
	.card.off {
		border-style: dashed;
		background-color: transparent;
	}
	.card.off .logo {
		opacity: 0.55;
		filter: grayscale(1);
	}
	.dot {
		flex-shrink: 0;
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background-color: var(--accent);
	}
	.dot.warn {
		background-color: var(--amber);
	}
	.pulse {
		animation: pulse 1.1s ease-in-out infinite;
	}
	@keyframes pulse {
		50% {
			opacity: 0.4;
		}
	}
	.refresh {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 2px 6px;
		border-radius: 6px;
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
		.spin,
		.pulse {
			animation: none;
		}
		.card:hover {
			transform: none;
		}
	}
</style>
