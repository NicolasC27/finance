<script lang="ts">
	import { formatDate, formatEUR } from '$lib/sensitiveFormat';
	import { isPrivate } from '$lib/format';
	import { merchantLogo } from '$lib/merchantLogos';
	import { merchantInitial } from '$lib/merchant';
	import { giftCards, openVaultPdf, readGiftCard } from '$lib/giftCards.svelte';
	import { portageState, setGiftCardUsed } from '$lib/portage.svelte';
	import { groupCode, walletCards, type WalletCard } from '$lib/swileOrders';
	import { showSuccess, showToast } from '$lib/ui.svelte';
	import BrandMark from './BrandMark.svelte';

	/**
	 * Wallet of the gift cards bought in the Swile shop with culture vouchers (#277): one card per
	 * order, in its brand colour, with its value, code and PIN grouped for the till, the expiry and
	 * the e-ticket. Code and PIN are read from the e-ticket by the local server and stay in memory;
	 * they show masked until the card is turned (click), and never in privacy mode. One card shows
	 * large, the others are listed beside it (a click shows one): nothing to scroll sideways. A
	 * spent card is marked « utilisée » and goes under a folded list.
	 */

	let {
		picked = $bindable(null),
		list = true
	}: {
		/** Order whose card shows large (null: the first card left). */
		picked?: string | null;
		/** false: the large card only, the page lists the orders itself (culture voucher history). */
		list?: boolean;
	} = $props();

	const FALLBACK = '#5b6b8c';
	const SOON_MS = 30 * 86_400_000;

	const orders = $derived(portageState.data.swileOrders ?? []);
	const cards = $derived(walletCards(orders, giftCards, portageState.data.cartesUtilisees ?? []));
	const left = $derived(cards.filter((c) => !c.used));
	const spent = $derived(cards.filter((c) => c.used));
	let turned = $state<string | null>(null);
	let showSpent = $state(false);
	const shown = $derived(cards.find((c) => c.order.id === picked) ?? left[0] ?? cards[0]);
	const expShort = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' });

	$effect(() => {
		for (const o of orders.slice(0, 24)) if (o.documents[0]) void readGiftCard(o.documents[0]);
	});

	const brandOf = (w: WalletCard) => merchantLogo(w.order.lines.map((l) => l.name).join(' '));
	const nameOf = (w: WalletCard) => brandOf(w)?.name ?? w.order.lines[0]?.name ?? 'Carte cadeau';
	const soon = (w: WalletCard) => !!w.card.expires && Date.parse(`${w.card.expires}T00:00:00Z`) - Date.now() < SOON_MS;
	const masked = (code: string) => groupCode(code).map((g, i, all) => (i === all.length - 1 ? g : '•'.repeat(g.length)));

	async function copy(text: string, what: string) {
		try {
			await navigator.clipboard.writeText(text);
			showSuccess(`${what} copié`);
		} catch {
			showToast(`${what} : copie refusée par le navigateur, sélectionne-le à la main`);
		}
	}

	function toggleUsed(w: WalletCard) {
		setGiftCardUsed(w.order.id, !w.used);
		showSuccess(w.used ? `${nameOf(w)} remise dans les cartes à utiliser` : `${nameOf(w)} marquée utilisée`, 'Annuler', () => setGiftCardUsed(w.order.id, w.used));
		if (!w.used && turned === w.order.id) turned = null;
	}

	async function openTicket(w: WalletCard) {
		if (!(await openVaultPdf(w.order.documents[0]!))) showToast('E-billet introuvable dans le coffre');
	}
</script>

{#snippet giftCard(w: WalletCard)}
	{@const brand = brandOf(w)}
	{@const open = turned === w.order.id && !isPrivate()}
	<article class="gift" class:is-used={w.used} style="--brand: {brand?.color ?? FALLBACK};" aria-label="Carte cadeau {nameOf(w)}">
		<header class="gift-head">
			<span class="gift-logo">
				{#if brand}<BrandMark logo={brand} color={brand.color} size={22} />{:else}<span class="mark-initial">{merchantInitial(nameOf(w))}</span>{/if}
			</span>
			<span class="gift-name">{nameOf(w)}</span>
			<span class="gift-value tabular">{formatEUR(w.card.value ?? w.order.total)}</span>
		</header>
		<button type="button" class="gift-code" aria-expanded={open} title={isPrivate() ? 'Mode discret : code masqué' : open ? 'Cliquer pour masquer' : 'Cliquer pour afficher le code et le PIN'} onclick={() => (turned = open ? null : w.order.id)}>
			<span class="gift-label">Code</span>
			<span class="gift-digits tabular">
				{#each open ? groupCode(w.card.code) : masked(w.card.code) as g, i (i)}<span>{g}</span>{/each}
			</span>
		</button>
		<div class="gift-row">
			{#if w.card.pin}
				<span class="gift-label">PIN</span>
				<span class="gift-pin tabular">{open ? w.card.pin : '•'.repeat(w.card.pin.length)}</span>
			{/if}
			{#if open}
				<button type="button" class="gift-act" onclick={() => void copy(w.card.code, 'Code')}>copier le code</button>
				{#if w.card.pin}<button type="button" class="gift-act" onclick={() => void copy(w.card.pin!, 'PIN')}>copier le PIN</button>{/if}
			{/if}
		</div>
		<footer class="gift-foot">
			{#if w.card.expires}<span class:gift-soon={soon(w) && !w.used} title="Date d’expiration écrite sur le e-billet">expire le {formatDate(w.card.expires)}</span>{/if}
			<span class="ml-auto flex items-center gap-2">
				<button type="button" class="gift-act" title="Ouvrir le e-billet (avec son code-barres)" onclick={() => void openTicket(w)}>e-billet</button>
				<button type="button" class="gift-act" aria-pressed={w.used} title={w.used ? 'Remettre dans les cartes à utiliser' : 'Carte dépensée : la ranger avec les cartes utilisées'} onclick={() => toggleUsed(w)}>{w.used ? 'à utiliser' : 'utilisée'}</button>
			</span>
		</footer>
	</article>
{/snippet}

{#snippet line(w: WalletCard)}
	{@const brand = brandOf(w)}
	<li>
		<button type="button" class="gift-line" class:is-on={shown?.order.id === w.order.id} class:is-used={w.used} style="--brand: {brand?.color ?? FALLBACK};" aria-pressed={shown?.order.id === w.order.id} onclick={() => {
			picked = w.order.id;
			turned = null;
		}}>
			<span class="gift-line-mark" aria-hidden="true"></span>
			<span class="min-w-0 flex-1 truncate">{nameOf(w)}</span>
			{#if w.card.expires}<span class="meta-xs tabular" class:gift-line-soon={soon(w) && !w.used}>{expShort(w.card.expires)}</span>{/if}
			<span class="tabular w-16 text-right">{formatEUR(w.card.value ?? w.order.total)}</span>
		</button>
	</li>
{/snippet}

{#if cards.length && shown}
	<div class="wallet-box">
	<div class="wallet">
		<div class="wallet-card">{@render giftCard(shown)}</div>
		{#if list}
		<div class="wallet-list">
			<ul>
				{#each left as w (w.order.id)}{@render line(w)}{/each}
			</ul>
			{#if !left.length}<p class="meta-xs">Toutes tes cartes sont utilisées.</p>{/if}
			{#if spent.length}
				<button type="button" class="meta-xs mt-1 cursor-pointer hover:underline" aria-expanded={showSpent} onclick={() => (showSpent = !showSpent)}>{showSpent ? 'Masquer' : 'Voir'} {spent.length} carte{spent.length > 1 ? 's' : ''} utilisée{spent.length > 1 ? 's' : ''}</button>
				{#if showSpent}
					<ul class="mt-1">
						{#each spent as w (w.order.id)}{@render line(w)}{/each}
					</ul>
				{/if}
			{/if}
		</div>
		{/if}
	</div>
	</div>
{:else if orders.some((o) => o.documents.length)}
	<p class="meta-xs">Lecture des e-billets…</p>
{/if}

<style>
	.wallet-box {
		container-type: inline-size;
	}
	.wallet {
		display: grid;
		grid-template-columns: 1fr;
		gap: 0.75rem;
	}
	@container (min-width: 34rem) {
		.wallet:has(.wallet-list) {
			grid-template-columns: 17rem 1fr;
			align-items: start;
		}
	}
	.wallet-card {
		max-width: 20rem;
	}
	.wallet-list ul {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.gift-line {
		display: flex;
		width: 100%;
		align-items: center;
		gap: 0.5rem;
		padding: 0.3rem 0.5rem;
		border-radius: 0.5rem;
		font-size: 12px;
		text-align: left;
		cursor: pointer;
	}
	.gift-line:hover {
		background: var(--surface-2);
	}
	.gift-line.is-on {
		background: color-mix(in srgb, var(--brand) 14%, transparent);
	}
	.gift-line.is-used {
		opacity: 0.55;
	}
	.gift-line-mark {
		width: 0.9rem;
		height: 0.6rem;
		flex: none;
		border-radius: 2px;
		background: linear-gradient(135deg, color-mix(in srgb, var(--brand) 78%, #111), color-mix(in srgb, var(--brand) 48%, #0b0b0f));
	}
	.gift-line-soon {
		color: var(--amber);
	}
	.gift {
		--ink: #fff;
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		width: 100%;
		aspect-ratio: 1.62;
		padding: 0.7rem 0.85rem 0.6rem;
		border-radius: 0.9rem;
		color: var(--ink);
		overflow: hidden;
		background:
			radial-gradient(14rem 9rem at 115% -20%, rgb(255 255 255 / 0.22), transparent 60%),
			radial-gradient(10rem 8rem at -15% 120%, rgb(0 0 0 / 0.28), transparent 70%),
			linear-gradient(135deg, color-mix(in srgb, var(--brand) 78%, #111) 0%, color-mix(in srgb, var(--brand) 48%, #0b0b0f) 100%);
		box-shadow:
			0 0 0 1px rgb(255 255 255 / 0.08) inset,
			0 1px 0 rgb(255 255 255 / 0.18) inset,
			0 10px 24px -14px color-mix(in srgb, var(--brand) 70%, #000);
		transition: transform 160ms ease, opacity 160ms ease;
	}
	.gift::after {
		content: '';
		position: absolute;
		inset: 0;
		background: repeating-linear-gradient(115deg, rgb(255 255 255 / 0.035) 0 2px, transparent 2px 9px);
		pointer-events: none;
	}
	.gift:hover {
		transform: translateY(-1px);
	}
	.gift.is-used {
		opacity: 0.55;
		filter: saturate(0.4);
	}
	.gift-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.gift-logo {
		display: grid;
		place-items: center;
		width: 1.9rem;
		height: 1.9rem;
		border-radius: 999px;
		background: rgb(255 255 255 / 0.92);
		color: #111;
		flex: none;
	}
	.gift-name {
		min-width: 0;
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 13px;
		font-weight: 600;
		letter-spacing: 0.01em;
	}
	.gift-value {
		font-size: 18px;
		font-weight: 650;
		letter-spacing: -0.01em;
	}
	.gift-code {
		position: relative;
		z-index: 1;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.1rem;
		margin-top: auto;
		text-align: left;
		cursor: pointer;
	}
	.gift-label {
		font-size: 9.5px;
		text-transform: uppercase;
		letter-spacing: 0.12em;
		opacity: 0.72;
	}
	.gift-digits {
		display: flex;
		flex-wrap: wrap;
		gap: 0.2rem 0.55rem;
		font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, monospace;
		font-size: 14px;
		letter-spacing: 0.05em;
		text-shadow: 0 1px 0 rgb(0 0 0 / 0.25);
	}
	.gift-row,
	.gift-foot {
		position: relative;
		z-index: 1;
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 11px;
	}
	.gift-pin {
		font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, monospace;
		font-size: 13px;
		letter-spacing: 0.12em;
	}
	.gift-foot {
		opacity: 0.9;
		white-space: nowrap;
	}
	.gift-soon {
		padding: 0 0.35rem;
		border-radius: 999px;
		background: rgb(255 196 0 / 0.9);
		color: #231a00;
		font-weight: 600;
	}
	.gift-act {
		white-space: nowrap;
		padding: 0.05rem 0.45rem;
		border-radius: 999px;
		background: rgb(255 255 255 / 0.16);
		color: var(--ink);
		font-size: 10.5px;
		cursor: pointer;
	}
	.gift-act:hover,
	.gift-act[aria-pressed='true'] {
		background: rgb(255 255 255 / 0.3);
	}
	@media (prefers-reduced-motion: reduce) {
		.gift {
			transition: none;
		}
	}
</style>
