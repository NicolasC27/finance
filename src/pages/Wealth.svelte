<script lang="ts">
	import { onMount } from 'svelte';
	import WealthEssential from '$lib/components/WealthEssential.svelte';
	import { KIND_COLORS, registerAccounts } from '$lib/accounts.svelte';
	import Block from '$lib/components/Block.svelte';
	import TileCanvas from '$lib/components/TileCanvas.svelte';
	import { blockPrefs, orderedIds } from '$lib/layout.svelte';
	import { isElementShown, type BlockElement, type BlockShow } from '$lib/layoutModel';
	import { getTransactions, txState } from '$lib/store.svelte';
	import { isPlannedInstalment } from '$lib/data';
	import { formatEUR, formatMonth, formatDate, formatDateShort, formatPct } from '$lib/sensitiveFormat';
	import { recentMoves } from '$lib/recentMoves';
	import { txKey } from '$lib/categories';
	import { getLoanViews, setMonthlyOverride, clearMonthlyOverride } from '$lib/loans.svelte';
	import { navigate } from '$lib/router.svelte';
	import { uiState, showToast, setWealthDetail } from '$lib/ui.svelte';
	import {
		krakenState,
		getAssets,
		getCryptoTotal,
		getBankBalances,
		getAccountsView,
		getNetWorth,
		getNetWorthVar30,
		getWealthLayers,
		hasNatixis,
		refreshPrices,
		refreshBalances,
		loadOhlc,
		setManualQty,
		removeManual,
		getCryptoHistory,
		getEmployeeSavingsTotal,
		getEmployeeSavingsEstimate,
		getNatixisCashCounted,
		getKrakenPerformance,
		getTaxProvision,
		syncLedgerFromApi,
		type AccountView
	} from '$lib/wealth.svelte';
	import { krakenLedgerState } from '$lib/krakenLedger.svelte';
	import { natixisState } from '$lib/natixisHoldings.svelte';
	import type { AccountKind } from '$lib/accounts.svelte';
	import { trendFromOhlc, type TrendReading } from '$lib/trends';
	import AccountIcon from '$lib/components/AccountIcon.svelte';
	import Mark from '$lib/components/Mark.svelte';
	import AnimatedAmount from '$lib/components/AnimatedAmount.svelte';
	import BalanceChart from '$lib/components/BalanceChart.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import Skeleton from '$lib/components/Skeleton.svelte';
	import Sparkline from '$lib/components/Sparkline.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import ModuleOptionsButton from '$lib/components/ModuleOptionsButton.svelte';
	import NatixisSavings, { EMPLOYEE_SAVINGS_ELEMENTS } from '$lib/components/NatixisSavings.svelte';
	import TaxCard, { TAX_ELEMENTS } from '$lib/components/TaxCard.svelte';
	import CryptoNews from '$lib/components/CryptoNews.svelte';
	import WealthTimeline from '$lib/components/WealthTimeline.svelte';
	import WealthLadder from '$lib/components/WealthLadder.svelte';
	import { liquidityLadder } from '$lib/wealthTimeline';
	import AssetsCard, { ASSETS_ELEMENTS } from '$lib/components/AssetsCard.svelte';
	import RealReturnCard, { REAL_RETURN_ELEMENTS } from '$lib/components/RealReturnCard.svelte';
	import ProjectionCard, { PROJECTION_ELEMENTS } from '$lib/components/ProjectionCard.svelte';
	import LoanCostCard, { CREDIT_ELEMENTS } from '$lib/components/LoanCostCard.svelte';
	import { amortizedEndMonth } from '$lib/loanCosts.svelte';
	import { getAssetTotals } from '$lib/assets.svelte';
	import { getPendingMoney } from '$lib/portage.svelte';

	/**
	 * Patrimoine page (/patrimoine): the timeline of the net worth, when the money can be reached,
	 * account lines and the detail of each source. Prices refresh
	 * every 60 s while the page is active.
	 */

	let now = $state(Date.now());

	/** The essential view (one screen) unless every block was asked; it needs an account to speak of. */
	const simple = $derived(!uiState.wealthDetail && getAccountsView().length > 0);
	/** The parts of a block left visible in the detailed view, for the same block shown beside the essential table. */
	const shownIn = (block: string, elements: readonly BlockElement[]): BlockShow => (element) => isElementShown(blockPrefs('patrimoine', block), element, elements);
	/** The same, with parts a small tile leaves out by default (`roomy`) drawn in the sheet, which has the room; an explicit choice still wins. */
	const shownInSheet = (block: string, elements: readonly BlockElement[], roomy: readonly string[]): BlockShow => (element) =>
		roomy.includes(element) && typeof blockPrefs('patrimoine', block)?.elements?.[element] !== 'boolean' ? true : isElementShown(blockPrefs('patrimoine', block), element, elements);
	/** Opens the Transactions page on the accounts of a pocket, or on one of their operations. */
	function openMoves(accountIds: string[], openKey?: string) {
		uiState.txFilter = { ...(accountIds.length === 1 ? { accountId: accountIds[0] } : {}), ...(openKey ? { openKey } : {}) };
		navigate('/transactions');
	}
	/** Ledger API sync in progress (progress shown). */
	let syncing = $state<string | null>(null);

	async function syncHistory() {
		if (syncing) return;
		syncing = 'Connexion…';
		try {
			const r = await syncLedgerFromApi(undefined, (n, total) => (syncing = `${n} / ${total} lignes…`));
			showToast(`Historique Kraken : ${r.entries} ligne${r.entries > 1 ? 's' : ''} lue${r.entries > 1 ? 's' : ''}, ${r.fresh} nouvelle${r.fresh > 1 ? 's' : ''}, ${r.transactions} opération${r.transactions > 1 ? 's' : ''} EUR ajoutée${r.transactions > 1 ? 's' : ''} au budget`);
		} catch (e) {
			const msg = e instanceof Error ? e.message : 'Erreur';
			showToast(/permission/i.test(msg) ? 'Kraken refuse : ajoutez la permission « Consulter le registre » à votre clé API' : `Synchronisation Kraken impossible : ${msg}`);
		} finally {
			syncing = null;
		}
	}
	let manualSymbol = $state('');
	let manualQty = $state('');

	const assets = $derived(getAssets());

	/** Trends per asset (SMA20/SMA50 + 30-day momentum), graceful without OHLC. */
	const trends = $derived.by((): Record<string, TrendReading> => {
		const out: Record<string, TrendReading> = {};
		for (const a of assets) {
			const series = krakenState.ohlc[a.symbol];
			if (!series) continue;
			const t = trendFromOhlc(series);
			if (t) out[a.symbol] = t;
		}
		return out;
	});
	const banks = $derived(getBankBalances());
	const var30 = $derived(getNetWorthVar30());

	// ---- v14: Kraken ledger (cashback, CSV balances) + employee savings ----
	const ledger = $derived(krakenLedgerState.ledger);
	/** Cumulative cashback per asset, valued in EUR at the current price when known. */
	const cashbackEntries = $derived(
		Object.entries(ledger.cashbackTotal)
			.filter(([, qty]) => qty > 0)
			.map(([symbol, qty]) => ({ symbol, qty, eur: krakenState.prices[symbol] ? qty * krakenState.prices[symbol]!.price : undefined }))
	);
	/** A year of the Kraken portfolio's value, day by day, for the crypto sheet; empty while the prices are missing. */
	const cryptoYear = $derived.by(() => {
		const history = getCryptoHistory();
		return history.priced ? history.points.slice(-365) : [];
	});
	const employeeSavingsTotal = $derived(getEmployeeSavingsTotal());
	/** Today's estimate (annual performance extended): shown separately, never added to the net. */
	const employeeSavingsEstimate = $derived(getEmployeeSavingsEstimate());
	/** Natixis CSV flows actually counted (0 when a PDF notice already values the savings). */
	const natixisCash = $derived(getNatixisCashCounted());
	/** Top held asset (largest EUR value): feeds the news card. */
	const topAsset = $derived(assets[0]?.symbol ?? '');

	/** Crypto quantity: '0,00030112' (2 to 8 significant decimals). */
	function formatQty(qty: number): string {
		return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 8 }).format(qty);
	}

	/** Full crypto format: '0,00030112 BTC'. */
	function formatCryptoQty(qty: number, symbol: string): string {
		return `${formatQty(qty)} ${symbol}`.trim();
	}

	const cmAccounts = $derived(getAccountsView());
	/** Tracked loans (v13 §D): projections per account (estimated current balance). */
	const loanViews = $derived(getLoanViews());
	const natixisTxCount = $derived(getTransactions().filter((tx) => tx.account === 'natixis').length);

	/** Total of the detected accounts (declared balances take priority over computed ones). */
	const accountsTotal = $derived(Math.round(cmAccounts.reduce((sum, a) => sum + a.balance, 0) * 100) / 100);
	/**
	 * Debts = negative balances (loans): already deducted from the net, shown separately for
	 * readability.
	 */
	const debts = $derived(Math.round(cmAccounts.filter((a) => a.balance < 0).reduce((sum, a) => sum + a.balance, 0) * 100) / 100);
	/** Assets = net + debts + tax provision (the net subtracted them). */
	const grossAssets = $derived(Math.round((getNetWorth() - debts + getTaxProvision()) * 100) / 100);

	interface AccountGroup {
		kind: AccountKind;
		label: string;
		accounts: AccountView[];
		total: number;
	}

	/** Where a balance comes from, for the tooltip of its amount. */
	function accountStatus(acc: AccountView, loan: { estimatedAt: string } | undefined, gap: number): string {
		if (loan) return `Estimé au ${formatDate(loan.estimatedAt)}`;
		const origin = acc.declared !== undefined ? 'Solde déclaré' : acc.computedFrom === 'balance' ? 'Solde du relevé' : 'Solde estimé';
		const pointed = reconciled[acc.id] ? `, pointé le ${formatDate(reconciled[acc.id]!.slice(0, 10))}` : '';
		const before = Math.abs(gap) > 1 && acc.computedFrom === 'flow' ? `, dont ${formatEUR(gap)} avant les opérations importées` : '';
		return `${origin}${pointed}${before}`;
	}

	/** Display order of the account groups. */
	const GROUP_ORDER: [AccountKind, string][] = [
		['courant', 'Comptes courants'],
		['livret', 'Livrets & épargne'],
		['pret', 'Crédits'],
		['crypto', 'Crypto'],
		['autre', 'Autres']
	];

	/**
	 * Reconciliation: the real balance typed in becomes the account's declared balance (same mechanism
	 * as the XLSX summary sheet); the gap with the computed balance and pending operations are
	 * flagged. Dates remembered (`budget:reconcile`).
	 */
	const RECONCILE_KEY = 'budget:reconcile';
	function loadReconciled(): Record<string, string> {
		try {
			const p = JSON.parse(localStorage.getItem(RECONCILE_KEY) ?? '{}') as Record<string, string>;
			return p && typeof p === 'object' ? p : {};
		} catch {
			return {};
		}
	}
	let reconciled = $state<Record<string, string>>(loadReconciled());
	let reconcileId = $state<string | null>(null);
	let reconcileDraft = $state('');
	function commitReconcile(acc: AccountView) {
		const v = Number(reconcileDraft.replace(/\s/g, '').replace(',', '.'));
		if (!Number.isFinite(v)) return;
		const gap = Math.round((v - acc.computed) * 100) / 100;
		const pending = getTransactions().filter((tx) => (tx.account ?? 'cm') === acc.id && !tx.value_date && !isPlannedInstalment(tx)).length;
		registerAccounts([{ id: acc.id, label: acc.label, last4: acc.last4, kind: acc.kind, balance: v, currency: 'EUR' }]);
		reconciled = { ...reconciled, [acc.id]: new Date().toISOString() };
		try {
			localStorage.setItem(RECONCILE_KEY, JSON.stringify(reconciled));
		} catch {
		}
		reconcileId = null;
		showToast(
			Math.abs(gap) < 0.005
				? 'Solde pointé : aucun écart avec le calcul'
				: `Solde pointé : écart de ${gap > 0 ? '+' : '−'}${formatEUR(Math.abs(gap))} vs le calcul${pending > 0 ? ` (${pending} opération${pending > 1 ? 's' : ''} en attente)` : ' : une opération manque sans doute à l’import'}`
		);
	}

	/** Groups by type (empty groups hidden), total per group. */
	const accountGroups = $derived.by((): AccountGroup[] => {
		const out: AccountGroup[] = [];
		for (const [kind, label] of GROUP_ORDER) {
			const list = cmAccounts.filter((a) => a.kind === kind);
			if (list.length === 0) continue;
			out.push({ kind, label, accounts: list, total: Math.round(list.reduce((s, a) => s + a.balance, 0) * 100) / 100 });
		}
		return out;
	});

	/** Price age in seconds ('il y a Xs' badge). */
	const priceAge = $derived(krakenState.pricesAt > 0 ? Math.max(0, Math.round((now - krakenState.pricesAt) / 1000)) : null);

	/**
	 * On mount: first valuation + private balances when keys exist + OHLC backfill (all non-fatal),
	 * then a 60 s price refresh and a 1 s tick of the 'il y a Xs' badge.
	 */
	onMount(() => {
		void refreshPrices();
		if (krakenState.hasKeys) void refreshBalances();
		const ohlcTimer = window.setTimeout(() => {
			for (const a of getAssets().slice(0, 4)) void loadOhlc(a.symbol);
		}, 400);
		const priceTimer = window.setInterval(() => void refreshPrices(), 60_000);
		const tickTimer = window.setInterval(() => (now = Date.now()), 1_000);
		return () => {
			window.clearTimeout(ohlcTimer);
			window.clearInterval(priceTimer);
			window.clearInterval(tickTimer);
		};
	});

	/** Adds an asset by manual entry (fallback without keys / offline). */
	function addManual() {
		const qty = Number(manualQty.replace(',', '.'));
		if (!manualSymbol.trim() || !Number.isFinite(qty) || qty <= 0) return;
		setManualQty(manualSymbol, qty);
		manualSymbol = '';
		manualQty = '';
	}

	// Imports: right-hand panel (format recognised automatically, Natixis included)
	function importNatixis() {
		uiState.importPanelOpen = true;
	}

	function importCm() {
		uiState.importPanelOpen = true;
	}

	/**
	 * Manual correction of a loan's monthly payment (persisted, SPEC §D.1): French number ('160,50');
	 * empty/invalid → back to the detected payment.
	 */
	function commitPayment(accountId: string, raw: string) {
		const value = Number(raw.replace(',', '.').replace(/[^\d.]/g, ''));
		if (Number.isFinite(value) && value > 0) setMonthlyOverride(accountId, value);
		else clearMonthlyOverride(accountId);
	}

	/** Customisable blocks of the page (default order). */
	const WEALTH_BLOCKS = ['networth', 'allocation', 'projection', 'accounts', 'rendement', 'credit', 'natixis', 'crypto', 'biens', 'epargne', 'impots'] as const;

	/** Optional elements of the inline blocks (component cards export their own list). */
	const NETWORTH_ELEMENTS: BlockElement[] = [
		{ id: 'variation', label: 'Variation sur 30 jours' },
		{ id: 'detail', label: 'Actifs, crédits et provision d’impôt' },
		{ id: 'sources', label: 'Banques, épargne salariale et crypto' },
		{ id: 'portage', label: 'À recevoir du portage' },
		{ id: 'biens', label: 'Biens, hors total' }
	];
	const ladder = $derived(
		liquidityLadder({
			netWorth: getNetWorth(),
			debts,
			taxProvision: getTaxProvision(),
			crypto: getCryptoTotal(),
			employeeSavings: employeeSavingsTotal,
			natixisCash,
			availability: natixisState.holdings?.availability ?? []
		})
	);
	const ACCOUNTS_ELEMENTS: BlockElement[] = [
		{ id: 'total', label: 'Total net' },
		{ id: 'groupes', label: 'Total par groupe' },
		{ id: 'variation', label: 'Variation du mois' },
		{ id: 'credits', label: 'Suivi des crédits' }
	];
	const NATIXIS_ELEMENTS: BlockElement[] = [
		{ id: 'compteur', label: 'Opérations importées' },
		{ id: 'reimport', label: 'Bouton « Ré-importer un CSV »' }
	];
	const CRYPTO_ELEMENTS: BlockElement[] = [
		{ id: 'gain', label: 'Gain net, apports et sorties' },
		{ id: 'positions', label: '3 premières positions' },
		{ id: 'parts', label: 'Part de chaque position' },
		{ id: 'lien', label: 'Lien vers la page Crypto' }
	];

	/** Positions listed by the crypto block: a tile keeps to the first ones, the sheet beside the essential table has the room for more. */
	const TILE_POSITIONS = 3;
	const SHEET_POSITIONS = 8;

	/** Loans still running: the 'Coût réel des crédits' card only appears with them. */
	const hasOpenLoans = $derived([...loanViews.values()].some((l) => l.currentBalance < 0));
	/** Possessions (car, instruments, hi-fi…): separate, never in net wealth. */
	const assetTotals = $derived(getAssetTotals());
	/** Portage: money waiting for you (outside net wealth, like possessions). */
	const portagePending = $derived.by(() => {
		const a = getPendingMoney();
		return { reserve: a.reserve ?? 0, frais: a.frais.reduce((s, f) => s + f.montant, 0), salaires: a.salaires.reduce((s, x) => s + x.montant, 0) };
	});

	/**
	 * Sources without data: ONE compact 'Sources à connecter' card instead of large empty states
	 * (density: one page = one screen). Natixis is not listed when a PDF notice is imported (the
	 * Épargne salariale card covers it).
	 */
	type SourceId = 'accounts' | 'natixis' | 'crypto';
	const emptySources = $derived.by(() => {
		const out: { id: SourceId; title: string; text: string; cta: string; action: () => void }[] = [];
		if (cmAccounts.length === 0) out.push({ id: 'accounts', title: 'Comptes bancaires', text: 'relevé Crédit Mutuel (CSV ou XLSX) : comptes, types et soldes détectés', cta: 'Importer un relevé', action: importCm });
		if (!hasNatixis() && !natixisState.holdings) out.push({ id: 'natixis', title: 'Natixis', text: 'relevé CSV Natixis', cta: 'Importer un CSV', action: importNatixis });
		if (assets.length === 0 && !getKrakenPerformance()) out.push({ id: 'crypto', title: 'Crypto · Kraken', text: 'clés API en lecture seule, relevé CSV ou saisie manuelle', cta: 'Ouvrir la page Crypto', action: () => navigate('/crypto') });
		return out;
	});
	const emptyIds = $derived(new Set<string>(emptySources.map((src) => src.id)));
	/** The grouped card takes the place of the first empty block, in the page's chosen order. */
	const firstEmptyBlock = $derived(orderedIds('patrimoine', WEALTH_BLOCKS).find((id) => emptyIds.has(id)));
</script>

<!-- Account rows by group: the « Comptes détectés » block and the detail pane of the essential view -->
{#snippet accountList(show: BlockShow, groups: AccountGroup[])}
						<div class="@container">
							<div class="grid grid-cols-1 gap-x-8 gap-y-4 {groups.length > 1 ? '@3xl:grid-cols-2' : ''}">
								{#each groups as group (group.kind)}
									<div>
										<!-- Group label (wide tracking) + group total on the right -->
										<div class="flex items-baseline justify-between gap-3 border-b pb-2" style="border-color: var(--border-subtle);">
											<p class="meta-xs uppercase" style="letter-spacing: 0.14em;">{group.label}</p>
											{#if show('groupes')}<p class="tabular serif text-sm">{formatEUR(group.total)}</p>{/if}
										</div>
										<ul>
											{#each group.accounts as acc (acc.id)}
												{@const gap = acc.declared !== undefined && acc.txCount > 0 ? acc.declared - acc.computed : 0}
												{@const loan = loanViews.get(acc.id)}
												{@const variation = acc.monthVar !== 0 && show('variation')}
												<li class="account-row border-b py-1.5" style="border-color: var(--border-subtle);">
													<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
														<Mark color={KIND_COLORS[acc.kind]} size={24}>
															<AccountIcon kind={acc.kind} size={15} />
														</Mark>
														<div class="min-w-0 flex-[1_1_9rem]">
															<!-- Only the label is truncated; the ••XXXX mask is NEVER truncated (shrink-0) nor doubled when the label already contains it -->
															<p class="flex items-baseline gap-1.5 text-sm font-medium" title="{acc.label}, {acc.txCount} opération{acc.txCount > 1 ? 's' : ''}">
																<span class="min-w-0 truncate">{acc.label}</span>
																{#if acc.last4 !== '••••' && !acc.label.includes(acc.last4)}<span class="shrink-0 font-normal text-secondary">••{acc.last4}</span>{/if}
															</p>
															</div>
														{#if variation}
															<span class="meta-xs tabular" title="Variation de ce mois" style="color: {acc.monthVar >= 0 ? 'var(--accent)' : 'var(--debit)'};">{acc.monthVar >= 0 ? '+' : '−'}{formatEUR(Math.abs(acc.monthVar))}</span>
														{/if}
														<div class="ml-auto flex max-w-full min-w-0 items-center justify-end gap-2 text-right">
															{#if !loan && acc.kind !== 'pret' && reconcileId !== acc.id}
																<button type="button" class="point-btn meta-xs cursor-pointer hover:underline" title="Saisir le solde affiché par la banque : l'écart avec le calcul est signalé" onclick={() => { reconcileId = acc.id; reconcileDraft = ''; }}>pointer</button>
															{/if}

															<!-- Negative balance (loan) shown as is, in --text, no alert colour; tracked loan: CURRENT estimated balance (projection v13 §D.3) -->
															{#if reconcileId === acc.id}
																<form class="flex items-center gap-1.5" onsubmit={(e) => { e.preventDefault(); commitReconcile(acc); }}>
																	<input type="text" inputmode="decimal" class="input-surface tabular w-28 text-right" placeholder={String(acc.balance)} bind:value={reconcileDraft} aria-label="Solde réel affiché par la banque" />
																	<button type="submit" class="btn btn-primary btn-sm">OK</button>
																	<button type="button" class="btn btn-secondary btn-sm" onclick={() => (reconcileId = null)}>Annuler</button>
																</form>
															{:else}
																<p class="tabular serif text-base" style="color: var(--text);" title={accountStatus(acc, loan, gap)}>{formatEUR(acc.balance)}</p>
															{/if}
															{#if !loan && Math.abs(gap) > 1 && acc.computedFrom !== 'flow'}
<p class="meta-xs" style="color: var(--accent-2);" title="Solde déclaré par la banque ({formatEUR(acc.declared ?? 0)}) vs dernier solde du relevé ({formatEUR(acc.computed)})">
																		écart avec le relevé : {formatEUR(gap)}
																	</p>
{/if}
														</div>
													</div>
													{#if loan && show('credits')}
														<!-- Loan tracking (v13 §D.3): thin track, estimated end, editable monthly payment -->
														<div class="mt-2.5 pl-11">
															<div
																class="h-1 overflow-hidden rounded-full"
																style="background-color: var(--surface-hover);"
																role="progressbar"
																aria-valuenow={Math.round(loan.progress * 100)}
																aria-valuemin={0}
																aria-valuemax={100}
																aria-label="Progression du remboursement"
																title="Remboursé estimé : {Math.round(loan.progress * 100)} % (base temps : le capital initial est inconnu)"
															>
																<div class="h-full rounded-full" style="width: {Math.round(loan.progress * 100)}%; background-color: var(--accent);"></div>
															</div>
															<div class="meta-xs mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
																{#if loan.monthsRemaining > 0}
																	{@const endMonth = amortizedEndMonth(acc.id)}
																	<span title={endMonth ? 'Amortissement réel — Échéance et taux trouvés dans les relevés' : 'Solde ÷ part de capital mensuelle'}>fin estimée : {formatMonth(endMonth ?? loan.endMonth).toLowerCase()}</span>
																{:else}
																	<span style="color: var(--accent);">crédit remboursé (estimation)</span>
																{/if}
																<span aria-hidden="true">·</span>
																<span class="flex items-center gap-1">
																	≈
																	<input
																		type="text"
																		inputmode="decimal"
																		class="input-surface tabular w-16 !px-1.5 !py-0.5 text-xs"
																		value={String(loan.effectivePayment).replace('.', ',')}
																		aria-label="Mensualité du crédit (€ par mois)"
																		title="Corrigez la mensualité si besoin — votre saisie est mémorisée"
																		onchange={(e) => commitPayment(acc.id, (e.target as HTMLInputElement).value)}
																	/>
																	€/mois
																</span>
																{#if loan.isOverride}
																	<button
																		type="button"
																		class="press cursor-pointer font-medium transition-colors hover:underline"
																		style="color: var(--accent);"
																		title="Revenir à la mensualité détectée des relevés"
																		onclick={() => clearMonthlyOverride(acc.id)}
																	>
																		↺ détectée
																	</button>
																{/if}
															</div>
														</div>
													{/if}
												</li>
											{/each}
										</ul>
									</div>
								{/each}
							</div>
						</div>
{/snippet}

{#snippet cryptoBody(show: BlockShow, rows: number)}
					<div class="flex items-center justify-between gap-2">
						<h2 class="label-xs">Crypto · Kraken</h2>
						{#if show('lien')}<a href="/crypto" class="text-xs font-medium transition-colors hover:underline" style="color: var(--accent);">Voir la page Crypto</a>{/if}
					</div>
					<p class="amount-md mt-2.5"><AnimatedAmount sensitive value={getCryptoTotal()} format={formatEUR} /></p>
					{#if getKrakenPerformance() && show('gain')}
						{@const perf = getKrakenPerformance()!}
						<p class="meta-xs mt-1">
							Gain net <span class="tabular font-medium" style="color: {perf.gain >= 0 ? 'var(--gain)' : 'var(--amber)'};">{perf.gain >= 0 ? '+' : '−'}{formatEUR(Math.abs(perf.gain))}</span>
							{#if perf.gainPct !== undefined}({formatPct(perf.gainPct, 1, true)}){/if}
							· apports {formatEUR(perf.invested)} · sorties {formatEUR(perf.withdrawn)}
						</p>
					{/if}
					{#if assets.length > 0}
						{#if show('positions')}
							<!-- The first positions + the rest in one row -->
							<ul class="mt-3 divide-y divide-[var(--border-subtle)] text-[13px]">
								{#each assets.slice(0, rows) as asset (asset.symbol)}
									<li class="flex items-center gap-3 py-1.5">
										<span class="min-w-0 flex-1 truncate font-medium">{asset.symbol}</span>
										{#if show('parts')}<span class="tabular text-secondary">{asset.eur !== undefined && getCryptoTotal() > 0 ? formatPct((asset.eur / getCryptoTotal()) * 100, 0) : ''}</span>{/if}
										<span class="tabular w-24 text-right font-medium">{asset.eur !== undefined ? formatEUR(asset.eur) : '—'}</span>
									</li>
								{/each}
								{#if assets.length > rows}
									<li class="flex items-center gap-3 py-1.5 text-secondary">
										<span class="min-w-0 flex-1 truncate">Autres · {assets.length - rows} actif{assets.length - rows > 1 ? 's' : ''}</span>
										<span class="tabular w-24 text-right">{formatEUR(assets.slice(rows).reduce((sum, a) => sum + (a.eur ?? 0), 0))}</span>
									</li>
								{/if}
							</ul>
						{/if}
					{:else}
						<div class="mt-3 rounded-lg border border-dashed" style="border-color: var(--border);">
							<EmptyState inline icon="key" title={krakenState.hasKeys ? 'Aucun actif crypto' : 'Kraken non configuré'} text="Clés API en lecture seule, relevé CSV ou saisie manuelle sur la page Crypto." ctaLabel="Ouvrir la page Crypto" onCta={() => navigate('/crypto')} />
						</div>
					{/if}
{/snippet}

<!-- What moved the accounts of a pocket last: a row opens the operation in Transactions -->
{#snippet lastMoves(groups: AccountGroup[])}
	{@const accounts = groups.flatMap((g) => g.accounts)}
	{@const moves = recentMoves(getTransactions(), accounts.map((a) => a.id))}
	{#if moves.length > 0}
		<div class="card mt-3 p-4" data-wealth-moves>
			<div class="mb-1 flex items-baseline justify-between gap-3">
				<h3 class="label-xs">Derniers mouvements</h3>
				<button type="button" class="meta-xs cursor-pointer hover:underline" title="Toutes les opérations de {accounts.length > 1 ? 'ces comptes' : 'ce compte'}" onclick={() => openMoves(accounts.map((a) => a.id))}>Transactions →</button>
			</div>
			<ul class="tabular text-[12px]">
				{#each moves as move (txKey(move.tx))}
					<li>
						<button type="button" class="move-row" title="Ouvrir dans Transactions" onclick={() => openMoves([move.account], txKey(move.tx))}>
							<span class="w-[4.5rem] shrink-0 text-secondary">{move.date ? formatDateShort(move.date) : 'en cours'}</span>
							<span class="min-w-0 flex-1 truncate">{move.label}</span>
							{#if accounts.length > 1}<span class="meta-xs max-w-40 shrink-0 truncate">{accounts.find((a) => a.id === move.account)?.label ?? ''}</span>{/if}
							<span class="w-24 shrink-0 text-right font-medium" style={move.amount > 0 ? 'color: var(--accent);' : ''}>{move.amount > 0 ? '+' : '−'}{formatEUR(Math.abs(move.amount))}</span>
						</button>
					</li>
				{/each}
			</ul>
		</div>
	{/if}
{/snippet}

<!-- What the essential view opens beside its table: the very blocks of the detailed view -->
{#snippet pocketDetail(id: string)}
	{#if id === 'courant' || id === 'livret'}
		{@const groups = accountGroups.filter((g) => (id === 'courant' ? g.kind === 'courant' : g.kind === 'livret' || g.kind === 'autre'))}
		<div class="card p-4">{@render accountList(shownIn('accounts', ACCOUNTS_ELEMENTS), groups)}</div>
		{@render lastMoves(groups)}
	{:else if id === 'credits'}
		<div class="card p-4">{@render accountList(shownIn('accounts', ACCOUNTS_ELEMENTS), accountGroups.filter((g) => g.kind === 'pret'))}</div>
		{#if hasOpenLoans}<div class="card mt-3 p-4"><LoanCostCard show={shownIn('credit', CREDIT_ELEMENTS)} /></div>{/if}
	{:else if id === 'crypto'}
		<div class="card p-4">{@render cryptoBody(shownIn('crypto', CRYPTO_ELEMENTS), SHEET_POSITIONS)}</div>
		{#if cryptoYear.length > 1}
			<div class="card mt-3 p-4" data-wealth-crypto-curve>
				<div class="mb-1 flex items-baseline justify-between gap-3">
					<h3 class="label-xs">Valeur par jour</h3>
					<span class="meta-xs">depuis le {formatDate(cryptoYear[0]!.iso)}</span>
				</div>
				<BalanceChart sensitive points={cryptoYear} height={150} />
			</div>
		{/if}
	{:else if id === 'epargne'}
		<NatixisSavings show={shownIn('epargne', EMPLOYEE_SAVINGS_ELEMENTS)} />
	{:else if id === 'impot'}
		<TaxCard show={shownIn('impots', TAX_ELEMENTS)} />
	{:else if id === 'biens'}
		<div class="card @container p-4"><AssetsCard show={shownIn('biens', ASSETS_ELEMENTS)} /></div>
	{:else if id === 'projection'}
		<div class="card p-4"><ProjectionCard show={shownInSheet('projection', PROJECTION_ELEMENTS, ['courbe'])} /></div>
	{:else if id === 'rendement'}
		<div class="card p-4"><RealReturnCard show={shownIn('rendement', REAL_RETURN_ELEMENTS)} /></div>
	{/if}
{/snippet}

{#if !txState.loaded && !txState.loadError}
	<!-- First load: shimmer skeletons -->
	<header class="mb-6">
		<Skeleton h={28} w={180} class="mb-2" />
		<Skeleton h={14} w={260} />
	</header>
	<div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
		<div class="sm:col-span-2 lg:col-span-7"><Skeleton h={220} rounded={8} /></div>
		<div class="sm:col-span-2 lg:col-span-5"><Skeleton h={220} rounded={8} /></div>
		<div class="sm:col-span-2 lg:col-span-12"><Skeleton h={300} rounded={8} /></div>
		<div class="sm:col-span-2 lg:col-span-12"><Skeleton h={220} rounded={8} /></div>
		<div class="lg:col-span-6"><Skeleton h={200} rounded={8} /></div>
		<div class="lg:col-span-6"><Skeleton h={200} rounded={8} /></div>
	</div>
{:else}
<PageHeader title="Patrimoine" class="mb-4">
	{#snippet tools()}
		{#if krakenState.priceStatus === 'loading'}
			<span class="meta-xs">Actualisation des prix…</span>
		{:else if krakenState.priceStatus === 'ok' && priceAge !== null}
			<span
				class="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs"
				style="background-color: var(--accent-soft); color: var(--accent);"
			>
				<span class="inline-block h-1.5 w-1.5 rounded-full" style="background-color: var(--accent);"></span>
				mis à jour il y a {priceAge < 5 ? "quelques secondes" : `${priceAge} s`}
			</span>
		{:else if krakenState.priceStatus === 'offline' || !krakenState.online}
			<span
				class="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs"
				style="background-color: var(--amber-soft); color: var(--amber);"
				title={krakenState.priceError}
			>
				hors ligne{krakenState.pricesAt > 0 ? ' — dernières valeurs en cache' : ''}
			</span>
		{:else if krakenState.priceStatus === 'error'}
			<span
				class="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs"
				style="background-color: var(--amber-soft); color: var(--amber);"
				title={krakenState.priceError}
			>
				prix indisponibles{krakenState.pricesAt > 0 ? ' — cache affiché' : ''}
			</span>
		{/if}
		{#if cmAccounts.length > 0}
			<div class="seg seg-sm" role="group" aria-label="Affichage de la page">
				<button type="button" aria-pressed={simple} title="Le patrimoine net et ce que tu as, poche par poche, en un écran" onclick={() => setWealthDetail(false)}>Essentiel</button>
				<button type="button" aria-pressed={!simple} title="Tous les blocs : comptes, projection, rendement réel, crédits, épargne salariale, impôts" onclick={() => setWealthDetail(true)}>Détails</button>
			</div>
		{/if}
		<ModuleOptionsButton module="patrimoine" />
	{/snippet}
</PageHeader>

{#if simple}
	<WealthEssential detail={pocketDetail} onDetail={() => setWealthDetail(true)} />
{:else}
<TileCanvas page="patrimoine" defaults={WEALTH_BLOCKS}>
	<!-- Customisable blocks: drag, sizes, hidden parts (see Block.svelte) -->
	{#each orderedIds('patrimoine', WEALTH_BLOCKS) as id (id)}
		{#if emptyIds.has(id)}
			{#if id === firstEmptyBlock}
				<!-- Sources without data grouped (one row each) -->
				<Block page="patrimoine" {id} defaults={WEALTH_BLOCKS} title="Sources à connecter" size="XL" class="hero-in-3">
					{#snippet children()}
						<p class="label-xs mb-2">Sources à connecter</p>
						<ul class="divide-y divide-[var(--border-subtle)] text-[13px]">
							{#each emptySources as src (src.id)}
								<li class="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
									<span class="font-medium">{src.title}</span>
									<span class="meta-xs min-w-0 flex-1">{src.text}</span>
									<button type="button" class="btn btn-secondary btn-sm" onclick={src.action}>{src.cta}</button>
								</li>
							{/each}
						</ul>
					{/snippet}
				</Block>
			{/if}
		{:else if id === 'natixis' && natixisState.holdings && !hasNatixis()}
			<!-- PDF notice imported without CSV: the Épargne salariale card covers Natixis -->
		{:else if id === 'rendement'}
			{#if cmAccounts.length > 0}
				<Block page="patrimoine" {id} defaults={WEALTH_BLOCKS} title="Rendement réel" size="M" sizes={['M', 'L', 'XL']} elements={REAL_RETURN_ELEMENTS} class="hero-in-3 lg:self-start">
					{#snippet children(show)}
						<RealReturnCard {show} />
					{/snippet}
				</Block>
			{/if}
		{:else if id === 'projection'}
			{#if cmAccounts.length > 0}
				<Block page="patrimoine" {id} defaults={WEALTH_BLOCKS} title="Projection du patrimoine" size="M" sizes={['M', 'L', 'XL']} elements={PROJECTION_ELEMENTS} class="hero-in-3 lg:self-start">
					{#snippet children(show, _size, box)}
						<ProjectionCard {show} fill={box?.h ?? null} />
					{/snippet}
				</Block>
			{/if}
		{:else if id === 'credit'}
			{#if hasOpenLoans}
				<Block page="patrimoine" {id} defaults={WEALTH_BLOCKS} title="Coût réel des crédits" size="M" sizes={['S', 'M', 'L', 'XL']} elements={CREDIT_ELEMENTS} class="hero-in-3 lg:self-start">
					{#snippet children(show)}
						<LoanCostCard {show} />
					{/snippet}
				</Block>
			{/if}
		{:else if id === 'networth'}
			<Block page="patrimoine" {id} defaults={WEALTH_BLOCKS} title="Patrimoine net" size="XL" sizes={['L', 'XL']} elements={NETWORTH_ELEMENTS} class="networth-glow hero-in-1">
				{#snippet children(show)}
					<WealthTimeline days={getWealthLayers()} netWorth={getNetWorth()} var30={var30} {grossAssets} {debts} taxProvision={getTaxProvision()} {show} />
					{#if (portagePending.reserve + portagePending.frais + portagePending.salaires > 0 && show('portage')) || (assetTotals.estime > 0 && show('biens')) || (employeeSavingsEstimate && show('sources'))}
						<div class="meta-xs tabular mt-3 flex flex-wrap gap-x-6 gap-y-1 border-t pt-2.5" style="border-color: var(--border-subtle);">
							{#if portagePending.reserve + portagePending.frais + portagePending.salaires > 0 && show('portage')}
								<a href="/portage" class="hover:underline" title="Réserve, frais et salaire versé mais pas encore reçu : hors patrimoine net">À recevoir du portage : <span style="color: var(--text);">{formatEUR(portagePending.reserve + portagePending.frais + portagePending.salaires)}</span></a>
							{/if}
							{#if assetTotals.estime > 0 && show('biens')}
								<span title="Voiture, instruments… hors patrimoine net">Avec tes biens ({formatEUR(assetTotals.estime)}) : <span style="color: var(--text);">{formatEUR(getNetWorth() + assetTotals.estime)}</span></span>
							{/if}
							{#if employeeSavingsEstimate && show('sources')}
								<span title="Estimation d’aujourd’hui à partir de la performance annuelle, non comptée dans le patrimoine net">Épargne salariale estimée : {formatEUR(employeeSavingsEstimate.total)}</span>
							{/if}
						</div>
					{/if}
				{/snippet}
			</Block>
		{:else if id === 'allocation'}
			<Block page="patrimoine" {id} defaults={WEALTH_BLOCKS} title="Quand tu peux y toucher" size="M" sizes={['S', 'M', 'L', 'XL']} class="hero-in-2 lg:self-start">
				{#snippet children()}
					<WealthLadder rungs={ladder} netWorth={getNetWorth()} />
				{/snippet}
			</Block>
		{:else if id === 'accounts'}
			<Block page="patrimoine" {id} defaults={WEALTH_BLOCKS} title="Comptes détectés" size="XL" sizes={['M', 'L', 'XL']} elements={ACCOUNTS_ELEMENTS} class="hero-in-3">
				{#snippet children(show)}
					<header class="mb-2 flex flex-wrap items-end justify-between gap-3">
						<div>
							<h2 class="label-xs">{cmAccounts.length > 0 ? `${cmAccounts.length} compte${cmAccounts.length > 1 ? 's' : ''}` : 'Comptes'}</h2>
						</div>
						{#if cmAccounts.length > 0 && show('total')}
							<p class="text-sm text-secondary">
								Total net <span class="tabular serif text-base" style="color: var(--text);">{formatEUR(accountsTotal)}</span>
							</p>
						{/if}
					</header>
					{#if cmAccounts.length === 0}
						<!-- Empty state: no real import (the implicit demo does not count) -->
						<div class="rounded-lg border border-dashed" style="border-color: var(--border);">
							<EmptyState
								inline
								icon="import"
								title="Aucun compte détecté"
								text="Importez un relevé Crédit Mutuel (CSV ou XLSX) : comptes, types et soldes sont détectés automatiquement."
								ctaLabel="Importer un relevé"
								onCta={importCm}
							/>
						</div>
					{:else}
						<!-- Groups side by side once the tile is wide enough, whatever the window width -->
						{@render accountList(show, accountGroups)}
					{/if}
				{/snippet}
			</Block>
		{:else if id === 'natixis'}
			<Block page="patrimoine" {id} defaults={WEALTH_BLOCKS} title="Natixis" size="M" sizes={['S', 'M', 'L']} elements={NATIXIS_ELEMENTS} class="hero-in-3 lg:self-start">
				{#snippet children(show)}
					<div class="flex items-center justify-between gap-2">
						<h2 class="label-xs">Natixis</h2>
						<span class="inline-block h-2.5 w-2.5 rounded-full" style="background-color: var(--debit);" aria-hidden="true"></span>
					</div>
					{#if hasNatixis()}
						<p class="amount-md mt-2.5">
							<AnimatedAmount sensitive value={banks.natixis} format={formatEUR} />
						</p>
						{#if show('compteur')}
							<p class="meta-xs mt-1.5">
								{natixisTxCount} transaction{natixisTxCount > 1 ? 's' : ''} importée{natixisTxCount > 1 ? 's' : ''}
								{#if natixisState.holdings}· non compté au patrimoine : l'avis PDF valorise déjà l'épargne salariale{/if}
							</p>
						{/if}
						{#if show('reimport')}
							<button
								type="button"
								class="press mt-3 cursor-pointer text-left text-xs font-medium transition-colors hover:underline"
								style="color: var(--accent);"
								onclick={importNatixis}
							>
								Ré-importer un CSV
							</button>
						{/if}
					{:else}
						<!-- Illustrated empty state: prompt to import -->
						<div class="mt-3 rounded-lg border border-dashed" style="border-color: var(--border);">
							<EmptyState
								inline
								icon="import"
								title="Aucune donnée Natixis"
								text="Importez un relevé CSV Natixis pour suivre ce compte dans votre patrimoine."
								ctaLabel="Importer un CSV Natixis"
								onCta={importNatixis}
							/>
						</div>
					{/if}
				{/snippet}
			</Block>
		{:else if id === 'crypto'}
			<Block page="patrimoine" {id} defaults={WEALTH_BLOCKS} title="Crypto · Kraken" size="M" sizes={['S', 'M', 'L']} elements={CRYPTO_ELEMENTS} class="hero-in-3 lg:self-start">
				{#snippet children(show)}
					{@render cryptoBody(show, TILE_POSITIONS)}
				{/snippet}
			</Block>
		{:else if id === 'biens'}
			<Block page="patrimoine" {id} defaults={WEALTH_BLOCKS} title="Biens" size="M" sizes={['S', 'M', 'L']} elements={ASSETS_ELEMENTS} class="hero-in-3 lg:self-start">
				{#snippet children(show)}
					<div class="@container">
						<AssetsCard {show} />
					</div>
				{/snippet}
			</Block>
		{:else if id === 'epargne'}
			<Block page="patrimoine" {id} defaults={WEALTH_BLOCKS} title="Épargne salariale Natixis" size="XL" sizes={['L', 'XL']} elements={EMPLOYEE_SAVINGS_ELEMENTS} bare>
				{#snippet children(show, _size, box)}
					<!-- The card stretches to the bottom of a tile whose height is set -->
					<div class="*:min-h-[var(--tile-fill)]" style={box ? `--tile-fill: ${box.h}px;` : ''}>
						<NatixisSavings {show} />
					</div>
				{/snippet}
			</Block>
		{:else if id === 'impots'}
			<Block page="patrimoine" {id} defaults={WEALTH_BLOCKS} title="Impôts" size="XL" sizes={['L', 'XL']} elements={TAX_ELEMENTS} bare>
				{#snippet children(show, _size, box)}
					<div class="*:min-h-[var(--tile-fill)]" style={box ? `--tile-fill: ${box.h}px;` : ''}>
						<TaxCard {show} />
					</div>
				{/snippet}
			</Block>
		{/if}
	{/each}
</TileCanvas>
{/if}
{/if}

<style>
	.seg {
		display: inline-flex;
		overflow: hidden;
		border: 1px solid var(--border);
		border-radius: 6px;
	}
	.seg button {
		display: inline-flex;
		cursor: pointer;
		align-items: center;
		padding: 1px 8px;
		font-size: 11px;
		color: var(--text-secondary);
	}
	.seg button + button {
		border-left: 1px solid var(--border);
	}
	.seg button[aria-pressed='true'] {
		color: var(--text);
		font-weight: 500;
		background-color: var(--surface-2);
	}

	.move-row {
		display: flex;
		width: 100%;
		cursor: pointer;
		align-items: baseline;
		gap: 12px;
		border-top: 1px solid var(--border-subtle);
		padding: 4px 0;
		text-align: left;
	}
	.move-row:hover {
		background-color: var(--surface-hover);
	}

	.point-btn {
		opacity: 0;
		transition: opacity 120ms ease;
	}
	:global(.account-row:hover) .point-btn,
	.point-btn:focus-visible {
		opacity: 1;
	}
	@media (hover: none) {
		.point-btn {
			opacity: 1;
		}
	}
</style>
