<script lang="ts">
	import { walletOfKind } from '$lib/swile';
	import { onMount } from 'svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import LeadAmount from '$lib/components/LeadAmount.svelte';
	import { budgetState } from '$lib/budget.svelte';
	import { CATEGORIES, getCategory } from '$lib/categories';
	import { cultureVoucherBalance, portageState } from '$lib/portage.svelte';
	import { todayIso } from '$lib/rangeCalendar';
	import { formatEUR, formatDateShort } from '$lib/sensitiveFormat';
	import { showToast } from '$lib/ui.svelte';
	import type { CategoryId } from '$lib/types';
	import { COOLING_DAYS, cooling, matchesBrand, netPerDay, priceChange, sortCooling, totalOf, type Wish } from '$lib/wishes';
	import { addManualWish, fetchWishThumbnail, installWishScript, loadWishToken, loadWishes, removeWish, updateWish, wishState } from '$lib/wishes.svelte';
	import { readCaptureHash, wishBookmarklet } from '$lib/wishBookmarklet';
	import { parsePrice, parseProduct, type ParsedProduct } from '../../extension/envies/parse.js';

	/**
	 * Envies (#404): what was saved while browsing rests here. Frost climbs over each wish for thirty
	 * days, then the page asks whether it is still wanted; each one is weighed in budget and in days of work.
	 * The installation notice is a quiet well shown while no wish was ever received; after the first
	 * one it folds into the « Plugin » chip of the header.
	 */

	const today = todayIso();
	let showPlugin = $state(false);
	let showManual = $state(false);
	let manualUrl = $state('');
	let manualTitle = $state('');
	let manualPrice = $state('');
	let copied = $state(false);

	const cooled = $derived(sortCooling(wishState.wishes));
	const dropped = $derived(wishState.wishes.filter((w) => w.status === 'dropped'));
	const bought = $derived(wishState.wishes.filter((w) => w.status === 'bought'));
	const ripeCount = $derived(cooled.filter((w) => cooling(w.addedOn, today).ripe).length);
	const started = $derived(wishState.wishes.length > 0);
	const kept = $derived(totalOf(dropped));
	const categories = CATEGORIES.filter((c) => c.id !== 'revenus' && c.id !== 'epargne');

	const dayValue = $derived.by(() => {
		const data = portageState.data;
		const last = [...data.paies].sort((a, b) => a.mois.localeCompare(b.mois)).at(-1);
		if (!last) return null;
		return netPerDay(last.netPaye, last.rembFrais, data.compte?.mois.find((m) => m.mois === last.mois)?.jours);
	});
	const voucherBrands = $derived([...new Set((portageState.data.swileOrders ?? []).flatMap((o) => o.lines.map((l) => l.name.split(/\s+/)[0] ?? '')))]);
	const voucherBalance = $derived(walletOfKind(portageState.data.swileSync?.wallets, 'culture')?.balance ?? cultureVoucherBalance());

	const bookmarklet = typeof location !== 'undefined' ? wishBookmarklet(location.origin) : '';
	let bookmarkHint = $state(false);

	let captured = $state<ParsedProduct | null>(null);
	let capturedTitle = $state('');
	let capturedPrice = $state('');
	let saving = $state(false);
	let captureDialog = $state<HTMLDialogElement | null>(null);

	onMount(() => {
		void loadWishes();
		const raw = readCaptureHash(location.hash);
		if (!raw) return;
		history.replaceState(history.state, '', location.pathname);
		const product = parseProduct(raw);
		if (!/^https?:\/\//i.test(product.url ?? '')) return;
		captured = product;
		capturedTitle = product.title;
		capturedPrice = product.price === null ? '' : String(product.price).replace('.', ',');
	});

	$effect(() => {
		if (captured && captureDialog && !captureDialog.open) captureDialog.showModal();
	});

	let capturedDone = $state(false);

	/** Back to the shop when the app replaced its tab; otherwise the small window closes, if the browser lets it. */
	function leaveCapture() {
		if (history.length > 1) {
			captured = null;
			captureDialog?.close();
			history.back();
			return;
		}
		window.close();
	}

	async function saveCaptured() {
		if (!captured || saving || !capturedTitle.trim()) return;
		saving = true;
		const image = await fetchWishThumbnail(captured.imageUrl);
		const saved = await addManualWish(captured.url, capturedTitle.trim(), parsePrice(capturedPrice), captured.currency, image);
		saving = false;
		if (!saved) return;
		capturedDone = true;
		setTimeout(leaveCapture, 600);
	}

	function explainDrag(e: MouseEvent) {
		e.preventDefault();
		bookmarkHint = true;
	}

	function budgetShare(w: Wish): number | null {
		const budget = budgetState.budgets[w.categoryId as CategoryId] ?? 0;
		return w.price !== null && budget > 0 ? Math.round((w.price / budget) * 100) : null;
	}

	const workDays = (price: number) => (dayValue ? (price / dayValue).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) : null);

	async function decide(w: Wish, status: 'bought' | 'dropped') {
		if (await updateWish(w.id, { status })) showToast(status === 'bought' ? 'Marqué comme acheté' : 'Envie abandonnée', 'Annuler', () => void updateWish(w.id, { status: 'cooling' }));
	}

	async function addManual(e: SubmitEvent) {
		e.preventDefault();
		const price = Number(manualPrice.replace(/\s/g, '').replace(',', '.'));
		if (await addManualWish(manualUrl.trim(), manualTitle.trim(), manualPrice && price > 0 ? price : null)) {
			manualUrl = manualTitle = manualPrice = '';
			showManual = false;
		}
	}

	async function togglePlugin() {
		showPlugin = !showPlugin;
		if (showPlugin) await loadWishToken();
	}

	async function copyToken() {
		await navigator.clipboard.writeText(wishState.token);
		copied = true;
		setTimeout(() => (copied = false), 1500);
	}

	const left = (n: number) => `encore ${n} jour${n > 1 ? 's' : ''}`;
</script>

<section aria-label="Envies">
	<PageHeader title="Envies" freshness={false} class="mb-3">
		{#snippet tools()}
			<button type="button" class="chip cursor-pointer {showPlugin ? 'chip-accent' : 'chip-outline'}" aria-expanded={showPlugin} title="Installer le cœur des pages produit, le bouton des favoris ou l’extension" onclick={togglePlugin} data-wish-plugin>Plugin</button>
			<button type="button" class="btn btn-secondary btn-sm" aria-expanded={showManual} onclick={() => (showManual = !showManual)}>Ajouter à la main</button>
		{/snippet}
	</PageHeader>

	{#if wishState.error}<p class="meta-xs mb-2" style="color: var(--amber);" role="alert">{wishState.error}</p>{/if}

	{#if showManual}
		<form class="card manual mb-3 p-4" onsubmit={addManual}>
			<input class="input-surface" type="url" required placeholder="https://… lien du produit" bind:value={manualUrl} aria-label="Lien du produit" />
			<input class="input-surface" required maxlength="300" placeholder="Nom" bind:value={manualTitle} aria-label="Nom du produit" />
			<input class="input-surface tabular" inputmode="decimal" placeholder="Prix" bind:value={manualPrice} aria-label="Prix" />
			<button type="submit" class="btn btn-primary big">Ajouter</button>
		</form>
	{/if}

	{#if showPlugin || (wishState.loaded && !started)}
		<div class="plugin mb-3" data-wish-setup>
			<h2>Garde un produit sans quitter la page</h2>
			<div class="bookmark-row">
				<button type="button" class="btn btn-primary big" onclick={installWishScript} data-wish-install>Installer dans Tampermonkey</button>
				<p class="install-note">Tampermonkey s’ouvre : clique sur « Installer ». Ensuite, un petit cœur apparaît en bas à droite des pages produit, et un clic suffit.</p>
			</div>
			<details class="mt-2">
				<summary>Sans Tampermonkey : un bouton dans les favoris</summary>
				<div class="bookmark-row mt-2">
					<a class="bookmark" href={bookmarklet} draggable="true" onclick={explainDrag} data-wish-bookmark title="Glisse ce bouton dans ta barre de favoris">♡ Garder dans mes envies</a>
					<ol>
						<li>Affiche ta barre de favoris : <kbd>Ctrl</kbd> + <kbd>Maj</kbd> + <kbd>B</kbd>.</li>
						<li>Glisse le bouton dessus, une seule fois.</li>
						<li>Sur une page produit, clique dessus : une petite fenêtre s’ouvre, tu confirmes.</li>
					</ol>
				</div>
				{#if bookmarkHint}<p class="meta-xs mt-2" style="color: var(--amber);" role="status">Ne clique pas ici : glisse-le dans ta barre de favoris.</p>{/if}
			</details>
			{#if showPlugin}
				<details class="mt-2">
					<summary>Extension complète (Chrome)</summary>
					<ol class="mt-2">
						<li>Ouvre <code>chrome://extensions</code>, active le mode développeur, puis « Charger l’extension non empaquetée » et choisis <code>app/extension/envies</code>.</li>
						<li>Clique sur l’icône du plugin, puis colle ce jeton :</li>
					</ol>
					<div class="token"><code data-wish-token>{wishState.token || '…'}</code><button type="button" class="btn btn-secondary btn-sm" onclick={copyToken}>{copied ? 'Copié' : 'Copier'}</button></div>
				</details>
			{/if}
		</div>
	{/if}

	{#if started}
		<div class="summary tabular mb-3">
			<div><strong class="stat-amount" data-wish-count>{cooled.length}</strong><span>au frais, {formatEUR(totalOf(cooled))}</span></div>
			{#if ripeCount > 0}<div class="ripe"><strong class="stat-amount">{ripeCount}</strong><span>à décider</span></div>{/if}
			<div class:kept={kept > 0} title="Prix des envies abandonnées"><strong class="stat-amount"><LeadAmount value={kept} sensitive /></strong><span>pas dépensés</span></div>
			{#if bought.length > 0}<div><strong class="stat-amount"><LeadAmount value={totalOf(bought)} sensitive /></strong><span>achetés</span></div>{/if}
		</div>
	{/if}

	{#if wishState.loaded && cooled.length === 0}
		<p class="serif invite" data-wish-empty>
			Rien au frais : le prochain produit qui te tente, garde-le d’un clic sur le cœur — <em>il attendra ici {COOLING_DAYS} jours, <button type="button" class="invite-link" onclick={() => (showManual = true)}>ou colle son lien</button>.</em>
		</p>
	{/if}

	<div class="grid-wishes">
		{#each cooled as w (w.id)}
			{@const state = cooling(w.addedOn, today)}
			{@const change = priceChange(w)}
			{@const share = budgetShare(w)}
			{@const days = w.price !== null ? workDays(w.price) : null}
			<article class="card wish" class:is-ripe={state.ripe} data-wish style="--frost: {state.progress * 100}%;">
				<a class="thumb" href={w.url} target="_blank" rel="noreferrer noopener" title="Ouvrir la page du produit">
					{#if w.image}<img src={w.image} alt="" />{:else}<span class="site-letter">{w.site.charAt(0).toUpperCase()}</span>{/if}
					<i class="frost"></i>
					<span class="cold tabular">{state.ripe ? 'Toujours envie ?' : left(state.left)}</span>
				</a>
				<div class="body">
					<h2 title={w.title}>{w.title}</h2>
					<p class="meta-xs">{w.site}, depuis le {formatDateShort(w.addedOn)}</p>
					<p class="price tabular">
						{w.price === null ? 'Prix à compléter' : formatEUR(w.price)}
						{#if change !== null}<span class:down={change < 0} title={change < 0 ? 'Le prix a baissé depuis que tu l’as gardé' : 'Le prix a monté depuis que tu l’as gardé'}>{change > 0 ? '+' : '−'}{formatEUR(Math.abs(change))}</span>{/if}
					</p>
					<ul class="weigh tabular">
						{#if days}<li title="D’après ta dernière fiche de paie et ses jours facturés">≈ {days} jour{Number(days.replace(',', '.')) >= 2 ? 's' : ''} de salaire net</li>{/if}
						{#if share !== null}<li>{share} % d’un mois de {getCategory(w.categoryId as CategoryId).label}</li>{/if}
						{#if matchesBrand(w.site, voucherBrands) && voucherBalance > 0}<li class="voucher" data-wish-voucher title="Tu as déjà acheté des cartes de cette enseigne avec tes chèques culture">Payable en chèques culture ({formatEUR(voucherBalance)})</li>{/if}
					</ul>
					<select class="input-surface cat" value={w.categoryId} aria-label="Catégorie" onchange={(e) => updateWish(w.id, { categoryId: e.currentTarget.value })}>
						{#each categories as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
					</select>
					<div class="actions">
						<button type="button" class="btn btn-secondary big" onclick={() => decide(w, 'dropped')}>Plus envie</button>
						<button type="button" class="btn big" class:btn-primary={state.ripe} class:btn-secondary={!state.ripe} onclick={() => decide(w, 'bought')}>{state.ripe ? 'Je l’achète' : 'Déjà acheté'}</button>
					</div>
				</div>
			</article>
		{/each}
	</div>

	{#if dropped.length + bought.length > 0}
		<details class="history mt-4">
			<summary>Historique ({dropped.length + bought.length})</summary>
			<ul>
				{#each [...dropped, ...bought].sort((a, b) => (b.decidedOn ?? '').localeCompare(a.decidedOn ?? '')) as w (w.id)}
					<li class="tabular">
						<a href={w.url} target="_blank" rel="noreferrer noopener">{w.title}</a>
						<span class="meta-xs">{w.status === 'bought' ? 'acheté' : 'abandonné'}{w.decidedOn ? ` le ${formatDateShort(w.decidedOn)}` : ''}</span>
						<span class:text-gain={w.status === 'dropped' && w.price !== null} title={w.status === 'dropped' && w.price !== null ? 'Pas dépensé' : undefined}>{w.price === null ? '—' : formatEUR(w.price)}</span>
						<button type="button" class="btn btn-secondary btn-sm" onclick={() => updateWish(w.id, { status: 'cooling' })}>Remettre</button>
						<button type="button" class="btn btn-secondary btn-sm" aria-label="Effacer {w.title}" onclick={() => removeWish(w.id)}>Effacer</button>
					</li>
				{/each}
			</ul>
		</details>
	{/if}
	{#if cooled.length > 0}<p class="meta-xs mt-3">Chaque envie reste au frais {COOLING_DAYS} jours.</p>{/if}

	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<dialog bind:this={captureDialog} class="capture" aria-label="Garder ce produit" onclose={() => (captured = null)}>
		{#if captured}
			{#if capturedDone}
				<div class="capture-form" role="status" data-capture-done>
					<h2>Gardé dans tes envies</h2>
					<p class="meta-xs">Tu peux fermer cette fenêtre.</p>
				</div>
			{:else}
			<form method="dialog" class="capture-form" onsubmit={(e) => { e.preventDefault(); void saveCaptured(); }}>
				<h2>Garder ce produit ?</h2>
				<p class="meta-xs">{captured.site}</p>
				<label>Nom<input class="input-surface" bind:value={capturedTitle} maxlength="300" required data-capture-title /></label>
				<label>Prix<input class="input-surface tabular" inputmode="decimal" bind:value={capturedPrice} placeholder="à compléter" data-capture-price /></label>
				{#if wishState.error}<p class="meta-xs" style="color: var(--amber);" role="alert">{wishState.error}</p>{/if}
				<button type="submit" class="btn btn-primary capture-save" disabled={saving} data-capture-save>{saving ? 'Enregistrement…' : 'Garder dans mes envies'}</button>
				<button type="button" class="btn btn-secondary capture-cancel" onclick={leaveCapture}>Annuler</button>
			</form>
			{/if}
		{/if}
	</dialog>
</section>

<style>
	.big {
		min-height: 34px;
		padding-inline: 14px;
		font-size: 12px;
	}
	.manual {
		display: grid;
		grid-template-columns: minmax(0, 2fr) minmax(0, 2fr) 90px auto;
		gap: 8px;
	}
	@media (max-width: 760px) {
		.manual {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	.plugin {
		border-radius: 10px;
		padding: 10px 14px;
		background-color: var(--surface-2);
	}
	.plugin h2 {
		margin-bottom: 8px;
		font-size: 12px;
		font-weight: 600;
	}
	.plugin summary {
		font-size: 12px;
		color: var(--text-2);
		cursor: pointer;
	}
	.plugin summary:hover {
		color: var(--text);
	}
	.bookmark-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
	}
	.install-note {
		flex: 1 1 260px;
		font-size: 12px;
		color: var(--text-2);
	}
	.bookmark {
		display: inline-flex;
		align-items: center;
		min-height: 34px;
		padding-inline: 14px;
		font-size: 12px;
		font-weight: 500;
		color: var(--text);
		cursor: grab;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: 8px;
	}
	kbd {
		padding: 1px 6px;
		font: inherit;
		font-size: 12px;
		background: var(--surface);
		border-radius: 5px;
	}
	.capture {
		width: min(440px, calc(100vw - 24px));
		margin: auto;
		padding: 20px;
		color: var(--text);
		background: var(--surface);
		border: 0;
		border-radius: 16px;
		box-shadow: 0 24px 80px rgb(0 0 0 / 0.35);
	}
	.capture::backdrop {
		background: rgb(10 12 20 / 0.55);
	}
	.capture-form {
		display: grid;
		gap: 10px;
	}
	.capture-form h2 {
		font-family: 'DM Serif Display', Georgia, 'Times New Roman', serif;
		font-size: 22px;
		font-weight: 500;
	}
	.capture-form label {
		display: grid;
		gap: 3px;
		font-size: 12px;
		color: var(--text-2);
	}
	.capture-form input {
		min-height: 40px;
		font-size: 14px;
	}
	.capture-save,
	.capture-cancel {
		min-height: 44px;
	}
	.plugin ol {
		display: grid;
		gap: 4px;
		padding-left: 18px;
		font-size: 12px;
		list-style: decimal;
	}
	.token {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin-top: 10px;
	}
	.token code {
		min-width: 0;
		padding: 6px 10px;
		overflow-wrap: anywhere;
		font-size: 12px;
		background: var(--surface);
		border-radius: 6px;
	}
	.summary {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 28px;
	}
	.summary div {
		display: flex;
		align-items: baseline;
		gap: 6px;
		font-size: 12px;
		color: var(--text-2);
	}
	.summary strong {
		color: var(--text);
	}
	.summary .ripe strong {
		color: var(--amber);
	}
	.summary .kept strong,
	.summary .kept strong :global(.lead-cents) {
		color: var(--gain);
	}
	.invite {
		max-width: 64rem;
		font-size: clamp(15px, 1.4vw, 17px);
		line-height: 1.3;
		color: var(--text);
		text-wrap: balance;
	}
	.invite em {
		font-style: italic;
		color: var(--text-2);
	}
	.invite-link {
		font: inherit;
		color: inherit;
		text-decoration: underline dotted;
		text-underline-offset: 3px;
		cursor: pointer;
	}
	.invite-link:hover {
		color: var(--accent);
	}
	.grid-wishes {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
		gap: 12px;
	}
	.wish {
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	.wish.is-ripe {
		box-shadow: 0 0 0 2px color-mix(in oklab, var(--accent) 45%, transparent);
	}
	.thumb {
		position: relative;
		display: grid;
		place-items: center;
		height: 170px;
		overflow: hidden;
		background: #fff;
	}
	.thumb img {
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
	}
	.site-letter {
		font-family: 'DM Serif Display', Georgia, 'Times New Roman', serif;
		font-size: 56px;
		color: #9aa3b5;
	}
	.frost {
		position: absolute;
		inset: auto 0 0 0;
		height: var(--frost);
		background:
			repeating-linear-gradient(115deg, rgb(255 255 255 / 0.55) 0 2px, transparent 2px 9px),
			linear-gradient(to top, rgb(190 220 245 / 0.9), rgb(205 230 250 / 0.45));
		backdrop-filter: blur(2px) saturate(0.6);
		transition: height 400ms ease;
	}
	.cold {
		position: absolute;
		right: 8px;
		top: 8px;
		padding: 3px 10px;
		font-size: 11px;
		color: #fff;
		background: rgb(20 30 50 / 0.68);
		border-radius: 999px;
	}
	.is-ripe .frost {
		opacity: 0.22;
		backdrop-filter: none;
	}
	.is-ripe .cold {
		color: var(--surface);
		background: var(--accent);
	}
	.body {
		display: grid;
		flex: 1;
		align-content: start;
		gap: 5px;
		padding: 12px;
	}
	.body h2 {
		display: -webkit-box;
		overflow: hidden;
		font-size: 14px;
		font-weight: 500;
		line-height: 1.3;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}
	.price {
		font-size: 18px;
		font-weight: 600;
	}
	.price span {
		margin-left: 6px;
		font-size: 12px;
		font-weight: 500;
		color: var(--amber);
	}
	.price span.down {
		color: var(--gain);
	}
	.weigh {
		display: grid;
		gap: 2px;
		font-size: 12px;
		color: var(--text-2);
	}
	.voucher {
		color: var(--accent);
	}
	.cat {
		min-height: 34px;
		margin-top: 4px;
	}
	.actions {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 6px;
		margin-top: 6px;
	}
	.history summary {
		font-size: 12px;
		color: var(--text-2);
		cursor: pointer;
	}
	.history ul {
		display: grid;
		gap: 6px;
		margin-top: 8px;
	}
	.history li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		font-size: 13px;
	}
	.history a {
		flex: 1 1 220px;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	@media (prefers-reduced-motion: reduce) {
		.frost {
			transition: none;
		}
	}
</style>
