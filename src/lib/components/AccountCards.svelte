<script lang="ts">
	import BankLogo from './BankLogo.svelte';

	/**
	 * Linked accounts of a settings panel as cards (#314), the language of the banks (#307) and the
	 * Portage accounts (#309): logo, what it brings, its state (dot, amber when something is wrong),
	 * dashed when not linked. A click opens the account's own settings.
	 */
	export interface AccountCard {
		id: string;
		name: string;
		brings: string;
		connected: boolean;
		/** State when linked (« 3 capteurs », « lu il y a 2 h »). */
		status?: string;
		warn?: boolean;
		onOpen: () => void;
	}

	let { items, title = 'Comptes reliés', bare = false }: { items: readonly AccountCard[]; title?: string; /** No title line (the section has its own). */ bare?: boolean } = $props();
</script>

<section aria-label={title}>
	{#if !bare}<p class="label-xs mb-2">{title} <span class="font-normal">· {items.filter((i) => i.connected).length}/{items.length}</span></p>{/if}
	<div class="grid grid-cols-2 gap-2">
		{#each items as a (a.id)}
			<button type="button" class="acct" class:off={!a.connected} title="{a.name} · {a.brings}" onclick={a.onOpen}>
				<span class="logo"><BankLogo name={a.name} size={22} /></span>
				<span class="min-w-0 flex-1 text-left">
					<span class="block truncate text-[12px] font-medium text-[var(--text-2)]">{a.name}</span>
					<span class="meta-xs line-clamp-2 block">{a.brings}</span>
					{#if a.connected}
						<span class="meta-xs mt-0.5 flex items-center gap-1 truncate" style={a.warn ? 'color: var(--amber);' : ''}><span class="dot" class:warn={a.warn} aria-hidden="true"></span>{a.status ?? 'relié'}</span>
					{:else}
						<span class="meta-xs mt-0.5 block text-[var(--accent)]">Relier ›</span>
					{/if}
				</span>
			</button>
		{/each}
	</div>
</section>

<style>
	.acct {
		display: flex;
		align-items: flex-start;
		gap: 0.55rem;
		min-width: 0;
		padding: 0.55rem;
		border: 1px solid var(--hairline);
		border-radius: 10px;
		background-color: var(--surface);
		cursor: pointer;
		transition:
			border-color var(--motion-fast, 120ms) ease,
			box-shadow var(--motion-fast, 120ms) ease;
	}
	.acct:hover {
		border-color: color-mix(in srgb, var(--accent) 45%, var(--hairline));
		box-shadow: var(--shadow-soft);
	}
	.acct.off {
		border-style: dashed;
		background-color: transparent;
	}
	.acct.off .logo {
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
</style>
