<script lang="ts">
	import DateField from '$lib/components/DateField.svelte';
	import type { CategoryId, Transaction } from '$lib/types';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import { isSwileConnected, swileIsStale, swileState, syncSwile } from '$lib/swile.svelte';
	import { isImportedSwile, mealDaysLeft, mealMonthEnd, walletOfKind } from '$lib/swile';
	import { orderDocumentName, orderOfSpend, swileOrderUrl, walletCards, type SwileOrder } from '$lib/swileOrders';
	import { giftCards, openVaultPdf, readGiftCard } from '$lib/giftCards.svelte';
	import GiftCardWallet from '$lib/components/GiftCardWallet.svelte';
	import { storeDocument } from '$lib/vault';
	import ModuleOptionsButton from '$lib/components/ModuleOptionsButton.svelte';
	import Block from '$lib/components/Block.svelte';
	import TileCanvas from '$lib/components/TileCanvas.svelte';
	import WawashiBlock from '$lib/components/WawashiBlock.svelte';
	import CultureRequestStrip from '$lib/components/CultureRequestStrip.svelte';
	import PerksBlock from '$lib/components/PerksBlock.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import HeadingMark, { HEADING_CATEGORY, headingColor, type HeadingKind } from '$lib/components/HeadingMark.svelte';
	import MerchantMark from '$lib/components/MerchantMark.svelte';
	import { getWawashiView, isWawashiConnected } from '$lib/wawashi.svelte';
	import type { BlockElement } from '$lib/layoutModel';
	import { orderedIds } from '$lib/layout.svelte';
	import { clearModuleActions, setModuleActions } from '$lib/sidePanel.svelte';
	import { CATEGORIES, getCategory, txKey } from '$lib/categories';
	import { formatDate, formatDateShort, formatEUR, formatMonth } from '$lib/sensitiveFormat';
	import { showToast, uiState } from '$lib/ui.svelte';
	import { BENEFIT_CONNECTORS, connectorMeta, connectorUi, isConnected, lastRead, oldestReadOf, readConnectors } from '$lib/connectors.svelte';
	import { relativeAge } from '$lib/cryptoNews';
	import { voucherSpendEntry, voucherSpendRank } from '$lib/portage';
	import { dropClaim, knownPeople, moveClaim, refundOf } from '$lib/refunds.svelte';
	import { merchantLogo } from '$lib/merchantLogos';
	import ShareForm from '$lib/components/ShareForm.svelte';
	import { resaleText } from '$lib/shareBudget';
	import { keptValue } from '$lib/refunds';
	import PeopleTab from '$lib/components/PeopleTab.svelte';
	import { todayIso } from '$lib/rangeCalendar';
	import { benefitsSummary } from '$lib/benefits';
	import BenefitsHero from '$lib/components/BenefitsHero.svelte';
	import {
		portageState,
		addCultureVouchers,
		addVoucherSpend,
		removeVoucher,
		cultureVoucherBalance,
		removeSwileSpend,
		swileCap,
		setSwileCap,
		hasSwile,
		attachOrderDocument,
		getVoucherCostRatio
	} from '$lib/portage.svelte';

	/**
	 * Avantages page (#278): the money earmarked for some spending, apart from the salary of the
	 * Portage page. Swile meal vouchers, culture vouchers with what each friend owes, the gift cards
	 * bought with them, Wawashi and the year's review of the benefits. The header adds up what is
	 * left to spend and names the next expiry. Same module as Portage.
	 */

	const data = $derived(portageState.data);
	const statement = $derived(data.compte);

	/**
	 * Deletes a typed Swile or culture voucher spend with the refund it was waiting for; the
	 * identical spends typed after it move up one rank and their refunds follow.
	 */
	function deleteVoucherSpend(id: string, voucher: 'swile' | 'culture') {
		const list = voucher === 'swile' ? (data.swile ?? []) : data.cheques.depenses;
		const spend = list.find((x) => x.id === id);
		const twins = spend ? list.filter((x) => x.date === spend.date && x.montant === spend.montant && x.libelle === spend.libelle) : [];
		const keys = twins.map((x) => txKey(voucherSpendEntry(x, voucher, voucherSpendRank(list, x))));
		const at = twins.findIndex((x) => x.id === id);
		if (at >= 0) dropClaim(keys[at]!);
		if (voucher === 'swile') removeSwileSpend(id);
		else removeVoucher(id);
		for (let j = at + 1; at >= 0 && j < keys.length; j++) moveClaim(keys[j]!, keys[j - 1]!);
	}

	let cDate = $state(todayIso());
	let cAmount = $state('');
	let cLabel = $state('');
	let cCat = $state<CategoryId>('loisirs');
	/** The form behind « + »: a spend paid with vouchers, or vouchers received. */
	let voucherForm = $state<'spend' | 'credit' | null>(null);
	const vouchers = $derived(data.cheques);
	const voucherMoves = $derived(
		[
			...vouchers.credits.map((c) => ({ ...c, signe: 1, categoryId: undefined as CategoryId | undefined })),
			...vouchers.depenses.map((d) => ({ ...d, signe: -1, categoryId: d.categoryId as CategoryId | undefined }))
		].sort((a, b) => b.date.localeCompare(a.date))
	);
	const voucherTitle = $derived.by(() => {
		const received = vouchers.credits.reduce((s, x) => s + x.montant, 0);
		const spent = vouchers.depenses.reduce((s, x) => s + x.montant, 0);
		const lines = (statement?.mois ?? []).filter((m) => m.cheques).map((m) => `${formatMonth(m.mois)} : ${formatEUR(Math.abs(m.cheques ?? 0))}`);
		return [`Solde disponible — reçus ${formatEUR(received)}, dépensés ${formatEUR(spent)}`, ...(lines.length ? ['Ligne « chèques » du compte d’activité (leur coût, prélevé sur ton chiffre d’affaires) :', ...lines] : [])].join('\n');
	});

	function typedAmount(): number | null {
		const n = Number(cAmount.replace(/\s/g, '').replace(',', '.'));
		return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
	}

	function submitVoucher() {
		const m = typedAmount();
		if (!m) return;
		if (voucherForm === 'credit') addCultureVouchers({ date: cDate, montant: m, libelle: cLabel.trim() || formatMonth(cDate.slice(0, 7)) });
		else if (cLabel.trim()) addVoucherSpend({ date: cDate, montant: m, libelle: cLabel.trim(), categoryId: cCat });
		else return;
		cAmount = '';
		cLabel = '';
		voucherForm = null;
	}

	const swileSync = $derived(data.swileSync);
	/** Meal days a full Swile card stands for: the meal-block icon is full at that many days left. */
	const MEAL_DAYS_FULL = 20;
	const tintOf = (kind: HeadingKind) => `--tint: ${headingColor(kind)};`;
	/** Text colour of a category, readable on the card (as the marks' icons). */
	const inkOf = (id: CategoryId) => `color-mix(in oklab, ${getCategory(id).color} 80%, var(--text))`;
	const mealWallet = $derived(walletOfKind(swileSync?.wallets, 'meal') ?? undefined);
	const cultureWallet = $derived(walletOfKind(swileSync?.wallets, 'culture') ?? undefined);
	/** Each culture wallet with money and its own expiry, when Swile holds several (one per grant). */
	const cultureParts = $derived((swileSync?.wallets ?? []).filter((w) => w.kind === 'culture' && w.balance > 0));
	const culturePartsTitle = $derived(cultureParts.length > 1 ? `\n${cultureParts.map((w) => `${formatEUR(w.balance)}${w.expireOn ? ` jusqu’au ${formatDate(w.expireOn)}` : ''}`).join(' · ')}` : '');
	const swileReadAt = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

	/** « Synchroniser » in the header (#429): every connected account that feeds the page, read at once. */
	const syncIds = $derived(BENEFIT_CONNECTORS.filter(isConnected));
	const syncing = $derived(syncIds.some((id) => connectorUi.results[id]?.state === 'run'));
	const syncAge = $derived.by(() => {
		const at = oldestReadOf(BENEFIT_CONNECTORS);
		return at === null ? null : relativeAge(at);
	});
	const syncTitle = $derived(
		['Lire maintenant tous les comptes de la page', ...syncIds.map((id) => `${connectorMeta(id).name} : ${lastRead(id) === null ? 'pas encore lu' : `lu ${relativeAge(lastRead(id)!)}`}`)].join('\n')
	);
	async function syncAll() {
		if (syncing) return;
		const r = await readConnectors(BENEFIT_CONNECTORS);
		if (r) showToast(r.text);
	}

	/** « Récupérer » on the Swile block: one read now, then a toast with what it brought. */
	async function fetchSwile() {
		const r = await syncSwile();
		if (!r) return;
		showToast(r.added ? `Swile : ${r.added} opération${r.added > 1 ? 's' : ''} ajoutée${r.added > 1 ? 's' : ''}${r.replaced ? `, ${r.replaced} saisie${r.replaced > 1 ? 's' : ''} à la main remplacée${r.replaced > 1 ? 's' : ''}` : ''}` : 'Swile : rien de nouveau');
	}
	/** The gift-shop order behind a culture spend (« Avantage Swile »). */
	const orderOf = (m: { date: string; montant: number; signe: number }): SwileOrder | undefined => (m.signe < 0 ? orderOfSpend(data.swileOrders ?? [], m.date, m.montant) : undefined);
	const orderTitle = (o: SwileOrder) => [`Commande Swile du ${formatDate(o.date)} · ${o.code}`, ...o.lines.map((l) => `${l.quantity} × ${l.name} · ${formatEUR(l.unit)}`), o.documents.length ? `📄 : ouvrir le e-billet${o.documents.length > 1 ? ' · 🧾 : la facture' : ''}` : '📎 : joindre le PDF reçu par e-mail ou téléchargé sur Swile (↗)'].join('\n');
	async function openOrderPdf(name: string) {
		if (!(await openVaultPdf(name))) showToast('PDF introuvable dans le coffre');
	}
	function attachOrderPdf(order: SwileOrder) {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = 'application/pdf';
		input.onchange = async () => {
			const file = input.files?.[0];
			if (!file) return;
			const name = orderDocumentName(order, order.documents.length);
			if (await storeDocument(name, file)) {
				attachOrderDocument(order.id, name);
				showToast('PDF rangé dans le coffre chiffré');
			} else showToast('Le PDF n’a pas pu être rangé');
		};
		input.click();
	}
	function connectSwile() {
		uiState.moduleOptions = 'portage';
		setTimeout(() => (document.querySelector('[aria-label="Adresse e-mail Swile"]') as HTMLInputElement | null)?.focus(), 350);
	}
	let swileTried = false;
	$effect(() => {
		if (!swileTried && isSwileConnected() && swileIsStale()) {
			swileTried = true;
			void syncSwile();
		}
	});
	/** The page hands its settings to the « ⚙ Portage » panel while it is shown. */
	$effect(() => {
		setModuleActions('portage', { render: benefitsActions });
		return () => clearModuleActions('portage');
	});

	/** Customisable blocks of the page (default order). */
	const BLOCKS = ['cheques', 'titres', 'wawashi', 'avantages'] as const;
	const CULTURE_VOUCHERS_ELEMENTS: BlockElement[] = [
		{ id: 'cartes', label: 'Cartes cadeaux achetées avec' },
		{ id: 'mouvements', label: 'Historique des chèques' },
		{ id: 'ardoise', label: 'Ardoise (ce que chacun te doit)' }
	];
	/** What 1 € of culture voucher stands for in net salary (newest payslip with its charges). */
	const voucherRatio = $derived(getVoucherCostRatio());

	/** Culture-voucher spend whose « Pour qui ? » form is open. */
	let shareFor = $state<string | null>(null);

	/** Budget entry of a culture-voucher spend (the key its claim hangs on). */
	function cultureSpendTx(id: string): Transaction | null {
		const list = data.cheques.depenses;
		const spend = list.find((x) => x.id === id);
		return spend ? voucherSpendEntry(spend, 'culture', voucherSpendRank(list, spend)) : null;
	}

	const spendable = $derived(
		benefitsSummary({
			meal: mealWallet?.balance,
			culture: cultureWallet ? { balance: cultureWallet.balance, expires: cultureWallet.expireOn } : { balance: cultureVoucherBalance() },
			cards: walletCards(data.swileOrders ?? [], giftCards, data.cartesUtilisees ?? []),
			wawashiToCome: isWawashiConnected() || data.wawashi ? getWawashiView().toRefund.accepted + getWawashiView().toRefund.pending : 0
		})
	);
	const hasCards = $derived((data.swileOrders ?? []).some((o) => o.documents.length));
	const walletList = $derived(walletCards(data.swileOrders ?? [], giftCards, data.cartesUtilisees ?? []));
	let pickedCard = $state<string | null>(null);
	const shownCard = $derived(pickedCard ?? walletList.find((c) => !c.used)?.order.id ?? walletList[0]?.order.id ?? null);
	const cardOfOrder = (id: string) => walletList.find((c) => c.order.id === id);
	const expShort = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' });
	/** The five newest moves, plus every order whose gift card is still to use (its row shows the card). */
	const historyRows = $derived(
		voucherMoves.filter((m, i) => {
			if (i < 5) return true;
			const o = orderOf(m);
			const c = o ? cardOfOrder(o.id) : undefined;
			return !!c && !c.used;
		})
	);
	$effect(() => {
		for (const o of (data.swileOrders ?? []).slice(0, 24)) if (o.documents[0]) void readGiftCard(o.documents[0]);
	});
	let selectedId = $state<string | null>(null);
	const selectedMove = $derived(voucherMoves.find((m) => m.id === selectedId) ?? voucherMoves.find((m) => orderOf(m)?.id === shownCard) ?? voucherMoves[0] ?? null);
	let sharePerson = $state<string | undefined>(undefined);
	const people = $derived(knownPeople());
	function select(id: string) {
		selectedId = id;
		shareFor = null;
	}
	function openShare(id: string, name?: string) {
		sharePerson = name;
		shareFor = shareFor === id && !name ? null : id;
	}
	const expiresSoon = (iso: string) => Date.parse(`${iso}T00:00:00Z`) - Date.now() < 30 * 86_400_000;
	const isEmpty = $derived(!(data.swile ?? []).length && !isSwileConnected() && !hasSwile() && !data.cheques.credits.length && !data.cheques.depenses.length && !data.wawashi && !isWawashiConnected());
</script>

{#snippet benefitsActions()}
	<div class="space-y-3 text-[13px]">
		{#if data.paies.some((p) => p.titresRestaurant)}
			<label class="flex items-center justify-between gap-3">
				<span class="min-w-0">
					<span class="block">Plafond Swile par jour</span>
					<span class="meta-xs mt-0.5 block">Au-delà, la saisie rapide met le reste sur ta carte.</span>
				</span>
				<span class="flex shrink-0 items-center gap-1.5">
					<input type="text" inputmode="decimal" class="input-surface tabular w-16 text-right" value={String(swileCap()).replace('.', ',')} aria-label="Plafond Swile par jour (€)" onchange={(e) => { const v = Number((e.target as HTMLInputElement).value.replace(',', '.')); setSwileCap(Number.isFinite(v) && v > 0 ? v : null); }} />
					€
				</span>
			</label>
		{/if}
		<p class="meta-xs">Titres-restaurant : crédit Swile en revenu et repas en Alimentation, chaque mois. Chèques culture : crédit en revenu, puis chaque dépense dans sa catégorie. Rien ne touche tes soldes bancaires.</p>
	</div>
{/snippet}

<section class="min-h-[60vh]" aria-label="Avantages">
	<PageHeader title="Avantages" class="mb-4">
		{#snippet tools()}
			{#if syncIds.length}
				<button type="button" class="btn btn-secondary btn-sm inline-flex items-center gap-1.5" disabled={syncing} title={syncTitle} onclick={() => void syncAll()} data-benefits-sync>
					<svg class:portal-spin={syncing} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
					Synchroniser{#if syncAge && !syncing}<span class="meta-xs">{syncAge}</span>{/if}
				</button>
			{/if}
			<ModuleOptionsButton module="portage" />
		{/snippet}
	</PageHeader>

	{#if !isEmpty && spendable.total > 0}<BenefitsHero summary={spendable} />{/if}

	{#if isEmpty}
		<div class="card p-4">
			<EmptyState icon="import" title="Connecte Swile ou Wawashi" text="Titres-restaurant, chèques culture, cartes cadeaux et Wawashi arrivent ici dès que le compte est connecté (⚙ Portage)." ctaLabel="Connecter Swile" onCta={connectSwile} />
		</div>
	{:else}
		<TileCanvas page="avantages" defaults={BLOCKS}>
			{#each orderedIds('avantages', BLOCKS) as id (id)}
				{#if id === 'titres'}
					{#if (data.swile ?? []).length || isSwileConnected() || hasSwile()}
						<Block page="avantages" {id} defaults={BLOCKS} class="block-tint" style={tintOf('repas')} title="Repas Swile" size="S">
							{#snippet children()}
								<div class="flex items-center justify-between gap-2">
									<h2 class="label-xs label-marked" title={swileSync ? `Repas payés avec la carte Swile, lus sur ton compte Swile (dernière lecture le ${swileReadAt(swileSync.at)})` : 'Repas payés avec la carte Swile, saisis un par un — Ils réduisent d’autant le forfait « repas Swile » du mois'}><HeadingMark kind="repas" fill={mealWallet ? Math.min(1, mealDaysLeft(mealWallet.balance, swileCap()) / MEAL_DAYS_FULL) : undefined} />Repas Swile</h2>
									{#if isSwileConnected()}
										<button type="button" class="voucher-add grid place-items-center" aria-label="Récupérer les opérations Swile" title={swileSync ? `Lire Swile maintenant (dernière lecture le ${swileReadAt(swileSync.at)})` : 'Lire Swile maintenant'} disabled={swileState.syncing} onclick={() => void fetchSwile()}>
											<svg class:portal-spin={swileState.syncing} width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
										</button>
									{:else}
										<button type="button" class="meta-xs underline" onclick={connectSwile}>Connecter Swile</button>
									{/if}
								</div>
								{#if mealWallet}
									{@const days = mealDaysLeft(mealWallet.balance, swileCap())}
									{@const end = mealMonthEnd(data.swile ?? [], mealWallet.balance, swileCap(), todayIso())}
									{@const mark = end ? Math.ceil(end.need / swileCap() - 1e-9) : 0}
									<div class="mt-2 flex items-end gap-3">
										<p class="amount-md tabular" style="color: {inkOf(HEADING_CATEGORY.repas)};" title="Solde des titres-restaurant sur ton compte Swile">{formatEUR(mealWallet.balance)}</p>
										{#if days > 0 || mark > 0}<span class="day-pips mb-1" style="--pip: {getCategory(HEADING_CATEGORY.repas).color};" title="Un point par jour de repas au plafond de {formatEUR(swileCap())}{end ? `\nLe trait : fin du mois, ${end.workdays} jour${end.workdays > 1 ? 's' : ''} ouvré${end.workdays > 1 ? 's' : ''} à ≈ ${formatEUR(end.perDay)} (ton rythme sur 4 semaines), soit ≈ ${formatEUR(end.need)}` : ''}">{#each Array.from({ length: Math.min(Math.max(days, mark), 22) }, (_, k) => k) as k (k)}<i class:is-missing={k >= days} class:is-end={k === mark - 1}></i>{/each}{#if days > 22}<span class="meta-xs ml-1">+{days - 22}</span>{/if}</span>{/if}
									</div>
									<p class="meta-xs mt-0.5" title="Solde divisé par le plafond de {formatEUR(swileCap())} par jour">≈ {mealDaysLeft(mealWallet.balance, swileCap())} jours de repas{#if mealWallet.today !== undefined} · reste aujourd’hui <span class="tabular">{formatEUR(mealWallet.today)}</span>{/if}{#if end} · {#if end.short > 0}<span style="color: var(--amber);">manque ≈ {formatEUR(end.short)} pour finir le mois</span>{:else}tient jusqu’à la fin du mois{/if}{/if}</p>
								{/if}
								{#if swileState.error}<p class="meta-xs mt-1" style="color: var(--amber);" role="alert">{swileState.error}</p>{/if}
								<ul class="mt-2 divide-y divide-[var(--border-subtle)] text-[12px]">
									{#each [...(data.swile ?? [])].reverse().slice(0, 6) as m (m.id)}
										<li class="flex items-center gap-2 py-1">
											<span class="tabular w-14 shrink-0 text-secondary">{formatDateShort(m.date)}</span>
											<MerchantMark label={m.libelle} id={m.categoryId} size={18} />
											<span class="min-w-0 flex-1 truncate">{m.libelle}</span>
											<span class="tabular">{m.montant < 0 ? '+' : ''}{formatEUR(Math.abs(m.montant))}</span>
											{#if !isImportedSwile(m.id)}<button type="button" class="cursor-pointer text-secondary hover:text-[var(--amber)]" aria-label="Supprimer le repas {m.libelle}" onclick={() => deleteVoucherSpend(m.id, 'swile')}>×</button>{/if}
										</li>
									{/each}
								</ul>
							{/snippet}
						</Block>
					{/if}
				{:else if id === 'cheques'}
					<Block page="avantages" {id} defaults={BLOCKS} class="block-tint" style={tintOf('culture')} title="Chèques culture" size="L" elements={CULTURE_VOUCHERS_ELEMENTS}>
						{#snippet children(show)}
							<div class="@container">
								<div class="flex items-center justify-between gap-2">
									<h2 class="label-xs label-marked"><HeadingMark kind="culture" />Chèques culture</h2>
									{#if voucherRatio}
										<span class="meta-xs tabular ml-auto" title="Payés sur ton chiffre d’affaires sans charges : 1 € de chèque aurait donné ≈ {voucherRatio.beforeTax.toLocaleString('fr-FR', { maximumFractionDigits: 3 })} € de net avant impôt (≈ {voucherRatio.afterTax.toLocaleString('fr-FR', { maximumFractionDigits: 3 })} € après {voucherRatio.taxRate.toLocaleString('fr-FR')} % d’impôt), d’après la paie de {voucherRatio.month}. Les revendre au-dessus de ≈ {Math.round(voucherRatio.beforeTax * 100)} % rapporte plus que ce salaire.">1 € ≈ {voucherRatio.beforeTax.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} € de net</span>
									{/if}
									<button type="button" class="voucher-add" aria-label={voucherForm ? 'Fermer' : 'Ajouter'} aria-expanded={voucherForm !== null} title={voucherForm ? 'Fermer' : 'Dépense payée en chèques, ou chèques reçus'} onclick={() => (voucherForm = voucherForm ? null : 'spend')}>{voucherForm ? '×' : '+'}</button>
								</div>
								<p class="amount-md tabular mt-2" style="color: {inkOf(HEADING_CATEGORY.culture)};" title={cultureWallet && swileSync ? `Solde Culture sur ton compte Swile au ${swileReadAt(swileSync.at)}${cultureWallet.expireOn ? `, ${cultureParts.length > 1 ? 'première échéance le' : 'valable jusqu’au'} ${formatDate(cultureWallet.expireOn)}` : ''}${culturePartsTitle}\n${voucherTitle}` : voucherTitle}>{formatEUR(cultureWallet?.balance ?? cultureVoucherBalance())}</p>
								<CultureRequestStrip ink={inkOf(HEADING_CATEGORY.culture)} netRatio={voucherRatio?.beforeTax ?? null} balance={cultureWallet?.balance ?? cultureVoucherBalance()} expireOn={cultureWallet?.expireOn ?? null} />
								{#if voucherForm}
									<form
										class="mt-3 flex flex-wrap items-end gap-2"
										onsubmit={(e) => {
											e.preventDefault();
											submitVoucher();
										}}
									>
										<div class="voucher-mode w-full" role="radiogroup" aria-label="Type d’ajout">
											<button type="button" role="radio" aria-checked={voucherForm === 'spend'} class:is-on={voucherForm === 'spend'} onclick={() => (voucherForm = 'spend')}>Dépense</button>
											<button type="button" role="radio" aria-checked={voucherForm === 'credit'} class:is-on={voucherForm === 'credit'} onclick={() => (voucherForm = 'credit')}>Chèques reçus</button>
										</div>
										<DateField bind:value={cDate} label="Date" clearable={false} class="w-full min-w-0 @min-[17rem]:w-36" />
										<input type="text" inputmode="decimal" class="input-surface tabular w-full min-w-0 @min-[17rem]:w-24" placeholder="€" bind:value={cAmount} aria-label="Montant (€)" />
										<input type="text" class="input-surface w-full min-w-0 flex-1 @min-[17rem]:w-auto @min-[17rem]:min-w-32" placeholder={voucherForm === 'credit' ? 'ex. septembre 2026' : 'ex. Livres, concert'} maxlength="80" bind:value={cLabel} aria-label="Libellé" />
										{#if voucherForm === 'spend'}
											<select class="input-surface w-full min-w-0 cursor-pointer @min-[17rem]:w-auto" bind:value={cCat} aria-label="Catégorie">
												{#each CATEGORIES.filter((c) => c.id !== 'revenus' && c.id !== 'epargne') as c (c.id)}
													<option value={c.id}>{c.label}</option>
												{/each}
											</select>
										{/if}
										<button type="submit" class="btn btn-primary btn-sm">Ajouter</button>
									</form>
								{/if}
								{#if !voucherForm && (show('mouvements') || show('cartes')) && voucherMoves.length}
									{@const sel = selectedMove}
									<div class="mt-3 grid items-start gap-x-4 gap-y-3 @min-[33rem]:grid-cols-[16rem_1fr]">
										<div class="min-w-0">
											{#if sel}
												{@const order = orderOf(sel)}
												{@const wc = order ? cardOfOrder(order.id) : undefined}
												{@const spendTx = sel.signe < 0 ? cultureSpendTx(sel.id) : null}
												{@const share = spendTx ? refundOf(txKey(spendTx)) : undefined}
												{#if wc}
													<GiftCardWallet picked={wc.order.id} list={false} />
												{:else}
													<div class="move-sheet">
														<div class="flex items-center gap-2">
															{#if sel.signe < 0}<MerchantMark label={order ? `${sel.libelle} ${order.lines[0]?.name ?? ''}` : sel.libelle} id={sel.categoryId ?? HEADING_CATEGORY.culture} size={26} />{:else}<HeadingMark kind="culture" size={26} />{/if}
															<div class="min-w-0">
																<p class="truncate text-[13px] font-medium">{order ? order.lines.map((l) => l.name).join(', ') : sel.libelle}</p>
																<p class="meta-xs">{formatDate(sel.date)}{#if sel.categoryId} · {getCategory(sel.categoryId).label}{/if}{#if sel.signe > 0} · chèques reçus{/if}</p>
															</div>
														</div>
														<p class="amount-md tabular mt-3" style={sel.signe > 0 ? 'color: var(--accent);' : ''}>{sel.signe > 0 ? '+' : '−'}{formatEUR(sel.montant)}</p>
													</div>
												{/if}
												<div class="move-actions">
													{#if spendTx}
														{#if share?.claim.source === 'personne'}
															<button type="button" class="chip {share.state === 'refunded' ? 'chip-accent' : share.state === 'overdue' ? 'chip-amber' : 'chip-outline'} cursor-pointer" title={share.state === 'gift' ? `Offert à ${share.claim.who}` : `${share.claim.resale ? `${resaleText(share, voucherRatio)}\n` : ''}${share.remaining > 0.005 && share.state !== 'closed' ? `${share.claim.who} te doit ${formatEUR(share.remaining)} (${share.claim.mode === 'liquide' ? 'en liquide' : 'par virement'}), ${formatEUR(share.refunded)} déjà rendus` : `${formatEUR(share.refunded)} rendus par ${share.claim.who}, plus rien à attendre`} · cliquer pour modifier`} onclick={() => openShare(sel.id)}>{share.state === 'gift' ? 'offert à ' : share.claim.resale ? 'revendu à ' : 'pour '}{share.claim.who}{share.remaining > 0.005 && share.state !== 'closed' && share.state !== 'gift' ? ` · doit ${formatEUR(share.remaining)}` : ''}{share.claim.resale && keptValue(share.claim) > 0.005 ? ` · tu gardes ${formatEUR(keptValue(share.claim))}` : ''}</button>
														{:else}
															<span class="meta-xs">Pour qui ?</span>
															{#each people.slice(0, 4) as name (name)}<button type="button" class="chip chip-outline cursor-pointer" title="Une part pour {name} : le formulaire s’ouvre avec son nom" onclick={() => openShare(sel.id, name)}>{name}</button>{/each}
															<button type="button" class="chip chip-outline cursor-pointer" title="Une part à te rendre (virement, liquide) ou un cadeau" onclick={() => openShare(sel.id)}>{people.length ? 'autre…' : 'quelqu’un…'}</button>
														{/if}
													{/if}
													{#if order}
														{#if order.documents[1]}<button type="button" class="move-act" title="Ouvrir la facture (PDF du coffre)" onclick={() => void openOrderPdf(order.documents[1]!)}>facture</button>{/if}
														{#if !order.documents.length}<button type="button" class="move-act" title="Joindre le PDF (reçu par e-mail ou téléchargé sur Swile)" onclick={() => attachOrderPdf(order)}>joindre le PDF</button>{/if}
														<a class="move-act" href={swileOrderUrl(order.id)} target="_blank" rel="noopener noreferrer" title="Voir la commande sur Swile">Swile ↗</a>
													{/if}
													{#if !isImportedSwile(sel.id)}<button type="button" class="move-act hover:text-[var(--amber)]" title="Supprimer cette ligne" onclick={() => (sel.signe < 0 ? deleteVoucherSpend(sel.id, 'culture') : removeVoucher(sel.id))}>supprimer</button>{/if}
												</div>
												{#if spendTx && shareFor === sel.id}
													{#key sharePerson}<div class="pt-2"><ShareForm tx={spendTx} person={sharePerson} onclose={() => (shareFor = null)} /></div>{/key}
												{/if}
											{/if}
										</div>
										<div class="min-w-0">
											<ul class="move-list">
												{#each historyRows as m (m.id)}
													{@const order = orderOf(m)}
													{@const wc = order ? cardOfOrder(order.id) : undefined}
													{@const spendTx = m.signe < 0 ? cultureSpendTx(m.id) : null}
													{@const share = spendTx ? refundOf(txKey(spendTx)) : undefined}
													{@const brand = wc ? merchantLogo(wc.order.lines.map((l) => l.name).join(' ')) : null}
													<li>
														<button type="button" class="move-line" class:is-on={selectedMove?.id === m.id} class:is-used={!!wc?.used} aria-pressed={selectedMove?.id === m.id} title={order ? orderTitle(order) : m.libelle} onclick={() => select(m.id)}>
															{#if wc}<span class="move-swatch" style="--brand: {brand?.color ?? '#5b6b8c'};" aria-hidden="true"></span>{:else if m.signe < 0}<MerchantMark label={m.libelle} id={m.categoryId ?? HEADING_CATEGORY.culture} size={16} />{:else}<HeadingMark kind="culture" size={16} />{/if}
															<span class="min-w-0 flex-1 truncate">{order ? (brand?.name ?? order.lines[0]?.name ?? m.libelle) : m.libelle}{#if share?.claim.source === 'personne'}<span class="meta-xs ml-1.5">· {share.claim.who}</span>{/if}</span>
															{#if wc?.card.expires}<span class="meta-xs tabular" class:soon={expiresSoon(wc.card.expires) && !wc.used}>{wc.used ? 'utilisée' : `exp. ${expShort(wc.card.expires)}`}</span>{:else}<span class="meta-xs tabular">{formatDateShort(m.date)}</span>{/if}
															<span class="tabular w-[4.5rem] text-right" style={m.signe > 0 ? 'color: var(--accent);' : ''}>{m.signe > 0 ? '+' : '−'}{formatEUR(m.montant)}</span>
														</button>
													</li>
												{/each}
											</ul>
											{#if show('ardoise')}<div class="mt-2"><PeopleTab only="cheques" /></div>{/if}
										</div>
									</div>
								{/if}
							</div>
						{/snippet}
					</Block>
				{:else if id === 'wawashi'}
					{#if data.wawashi || isWawashiConnected() || (statement?.mois ?? []).some((m) => m.cheques)}
						<Block page="avantages" {id} defaults={BLOCKS} class="block-tint" style={tintOf('wawashi')} title="Wawashi" size="S">
							{#snippet children()}
								<WawashiBlock />
							{/snippet}
						</Block>
					{/if}
				{:else if id === 'avantages'}
					{#if data.paies.some((p) => p.titresRestaurant?.nombre) || data.cheques.credits.length || data.wawashi}
						<Block page="avantages" {id} defaults={BLOCKS} class="block-tint" style={tintOf('avantages')} title="Avantages" size="S">
							{#snippet children()}
								<PerksBlock />
							{/snippet}
						</Block>
					{/if}
				{/if}
			{/each}
		</TileCanvas>
	{/if}
</section>

<style>
	/* One pip per meal day left on the Swile card */
	.day-pips {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 3px;
		max-width: 12rem;
	}
	.day-pips i {
		position: relative;
		width: 6px;
		height: 6px;
		border-radius: 2px;
		background: var(--pip);
	}
	.day-pips i.is-missing {
		background: transparent;
		box-shadow: inset 0 0 0 1px var(--pip);
	}
	.day-pips i.is-end::after {
		content: '';
		position: absolute;
		top: -3px;
		right: -3px;
		width: 1.5px;
		height: 12px;
		background: var(--text);
	}
	.voucher-add {
		width: 1.4rem;
		height: 1.4rem;
		border-radius: 9999px;
		color: var(--text-2);
		font-size: 15px;
		line-height: 1;
		cursor: pointer;
	}
	.voucher-add:hover {
		background: var(--surface-2);
		color: var(--text);
	}
	.voucher-mode {
		display: inline-flex;
		gap: 2px;
		font-size: 11px;
	}
	.voucher-mode button {
		padding: 2px 8px;
		border-radius: 9999px;
		color: var(--text-2);
		cursor: pointer;
	}
	.voucher-mode button.is-on {
		background: var(--surface-2);
		color: var(--text);
		font-weight: 500;
	}
	.portal-spin {
		animation: portal-spin 0.9s linear infinite;
	}
	.move-sheet {
		padding: 0.85rem 0.95rem;
		border-radius: 0.9rem;
		background: var(--surface-2);
	}
	.move-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem 0.4rem;
		margin-top: 0.6rem;
		font-size: 12px;
	}
	.move-act {
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		color: var(--text-2);
		cursor: pointer;
	}
	.move-act:hover {
		background: var(--surface-2);
		color: var(--text);
	}
	.move-list {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	.move-line {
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
	.move-line:hover {
		background: var(--surface-2);
	}
	.move-line.is-on {
		background: color-mix(in srgb, var(--accent) 12%, var(--surface-2));
	}
	.move-line.is-used {
		opacity: 0.6;
	}
	.move-swatch {
		width: 16px;
		height: 11px;
		flex: none;
		border-radius: 3px;
		background: linear-gradient(135deg, color-mix(in srgb, var(--brand) 78%, #111), color-mix(in srgb, var(--brand) 48%, #0b0b0f));
	}
	.soon {
		color: var(--amber);
	}
	@keyframes portal-spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.portal-spin {
			animation: none;
		}
	}
</style>
