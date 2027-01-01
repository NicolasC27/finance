<script lang="ts">
	import { route } from '$lib/router.svelte';
	import { uiState, togglePrivacy } from '$lib/ui.svelte';
	import { isRouteEnabled } from '$lib/modules.svelte';
	import { visibleGroups, type NavHref } from '$lib/sidebarNav';
	import { getSortQueue } from '$lib/sortQueue.svelte';
	import { getDueSoon, getEnvelopesLeft, getOverEnvelopes, getUnreadReport } from '$lib/sidebar.svelte';
	import { getCryptoTotal, getNetWorth } from '$lib/wealth.svelte';
	import { categorize, getCategory } from '$lib/categories';
	import { budgetState } from '$lib/budget.svelte';
	import { getMerchantCategoryMap } from '$lib/store.svelte';
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { isPending } from '$lib/data';
	import { isBudgetFlow, monthSpend } from '$lib/totals';
	import { monthName } from '$lib/report';
	import { todayIso } from '$lib/forecast';
	import { spentTeaser } from '$lib/captions';
	import { monthKeyOf, sensitiveEURCompact } from '$lib/format';
	import { isNewRoute } from '$lib/changelog.svelte';
	import VersionLabel from './VersionLabel.svelte';
	import type { CategoryId, Transaction } from '$lib/types';

	/**
	 * Table of contents of the « Magazine » design (desktop): the pages as numbered entries, each
	 * with a one-line teaser taken from the live figures (« Budget — 2 682 € restants »), like the
	 * contents page of a magazine. Below 1024 px the mobile tab bar keeps the job.
	 */
	const groups = $derived(visibleGroups((href) => isRouteEnabled(href)));

	const dateline = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

	const catOf = (tx: Transaction): CategoryId => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());

	/** The month the Accueil shows: the ‹ › selection when it has flows, else the latest month of the data (Dashboard's rule). */
	const homeMonth = $derived.by((): string => {
		const confirmed = getBudgetTransactions().filter((tx) => !isPending(tx));
		const flows = confirmed.filter(isBudgetFlow);
		const months = [...new Set((flows.length > 0 ? flows : confirmed).map((tx) => monthKeyOf(tx.booking_date)))].sort();
		return months.includes(budgetState.selectedMonth) ? budgetState.selectedMonth : (months[months.length - 1] ?? '');
	});

	/** « 178 € dépensés en octobre »: the hero's figure and month, « ce mois » for the calendar month. */
	const homeTeaser = $derived(
		homeMonth
			? spentTeaser({ amount: sensitiveEURCompact(monthSpend(getBudgetTransactions(), homeMonth, catOf).total), monthName: monthName(homeMonth), current: homeMonth === todayIso().slice(0, 7) })
			: ''
	);

	/** Teaser of a page, '' when the page has no live figure worth a line. */
	function teaser(href: NavHref): string {
		switch (href) {
			case '/':
				return homeTeaser;
			case '/budget': {
				const over = getOverEnvelopes();
				if (over.length === 1) return `${getCategory(over[0]!).label} dépassée`;
				if (over.length > 1) return `${over.length} enveloppes dépassées`;
				const left = getEnvelopesLeft();
				return left ? `${sensitiveEURCompact(left.left)} restants` : '';
			}
			case '/echeancier': {
				const due = getDueSoon().length;
				return due > 0 ? `${due} échéance${due > 1 ? 's' : ''} sous 3 jours` : 'rien sous 3 jours';
			}
			case '/trier': {
				const n = getSortQueue().length;
				return n > 0 ? `${n} opération${n > 1 ? 's' : ''} à ranger` : 'tout est rangé';
			}
			case '/rapport':
				return getUnreadReport() ? 'nouveau numéro' : '';
			case '/patrimoine':
				return `${sensitiveEURCompact(getNetWorth())} nets`;
			case '/crypto': {
				const total = getCryptoTotal();
				return total > 0 ? sensitiveEURCompact(total) : '';
			}
			default:
				return '';
		}
	}

	/** The one entry that asks for attention today: operations to sort, then an envelope over. */
	const urgent = $derived.by((): NavHref | null => {
		if (getSortQueue().length > 0) return '/trier';
		if (getOverEnvelopes().length > 0) return '/budget';
		return null;
	});
</script>

<aside class="contents fixed inset-y-0 left-0 z-30 hidden flex-col lg:flex" aria-label="Sommaire">
	<a href="/" class="masthead" aria-label="Budget — accueil">
		<span class="masthead-name serif">Budget</span>
		<span class="masthead-date">{dateline}</span>
	</a>
	<nav class="toc min-h-0 flex-1 overflow-y-auto" aria-label="Pages">
		{#each groups as group (group.id)}
			<p class="toc-group">{group.label}</p>
			<ol class="toc-list">
				{#each group.links as link (link.href)}
					{@const active = route.path === link.href}
					{@const hint = teaser(link.href)}
					<li>
						<a href={link.href} class="toc-entry" class:active class:urgent={urgent === link.href} aria-current={active ? 'page' : undefined} title="G {link.key}">
							<span class="toc-title serif">{link.label}{#if !active && isNewRoute(link.href)}<span class="toc-fresh" title="Nouveau depuis ta dernière visite"></span><span class="sr-only">(nouveau)</span>{/if}</span>
							{#if hint}<span class="toc-teaser">{hint}</span>{/if}
						</a>
					</li>
				{/each}
			</ol>
		{/each}
	</nav>
	<div class="colophon">
		<button type="button" class="colophon-link" onclick={() => (uiState.paletteOpen = true)} title="Rechercher (/ · Ctrl K)">Rechercher</button>
		<button type="button" class="colophon-link" class:on={uiState.privacy} onclick={togglePrivacy} aria-pressed={uiState.privacy} title="Masquer les montants (H)">{uiState.privacy ? 'Montants masqués' : 'Masquer'}</button>
		<button type="button" class="colophon-link" onclick={() => (uiState.importPanelOpen = true)} title="Importer (I)">Importer</button>
		<button type="button" class="colophon-link" class:on={uiState.settingsOpen} onclick={() => (uiState.settingsOpen = !uiState.settingsOpen)} aria-expanded={uiState.settingsOpen} title="Réglages (S · Ctrl ,)" data-panel-toggle>Réglages</button>
		<VersionLabel class="colophon-link" />
	</div>
</aside>

<style>
	.contents {
		width: var(--contents-w, 236px);
		padding: 28px 22px 20px 28px;
		background-color: var(--bg);
		border-right: 1px solid var(--hairline);
	}

	.masthead {
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin-bottom: 26px;
		text-decoration: none;
		color: inherit;
	}

	.masthead-name {
		font-size: 30px;
		line-height: 1;
		letter-spacing: -0.02em;
	}

	.masthead-date {
		font-size: 11px;
		font-style: italic;
		color: var(--text-2);
		text-transform: lowercase;
	}

	.toc {
		counter-reset: toc;
		scrollbar-width: none;
	}

	.toc::-webkit-scrollbar {
		display: none;
	}

	.toc-group {
		margin: 14px 0 6px;
		font-size: 9.5px;
		font-weight: 500;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--text-3);
	}

	.toc-group:first-child {
		margin-top: 0;
	}

	.toc-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.toc-entry {
		display: grid;
		grid-template-columns: 22px minmax(0, 1fr);
		column-gap: 6px;
		align-items: baseline;
		padding: 5px 0;
		border-top: 1px solid var(--border-subtle);
		text-decoration: none;
		color: var(--text);
	}

	.toc-entry::before {
		counter-increment: toc;
		content: counter(toc, decimal-leading-zero);
		grid-row: 1 / span 2;
		font-size: 10px;
		font-variant-numeric: tabular-nums;
		color: var(--text-3);
		padding-top: 3px;
	}

	.toc-fresh {
		display: inline-block;
		width: 6px;
		height: 6px;
		margin-left: 6px;
		vertical-align: middle;
		border-radius: 9999px;
		box-shadow: inset 0 0 0 1.5px var(--accent);
	}

	.toc-title {
		font-size: 16px;
		line-height: 1.2;
		letter-spacing: -0.01em;
	}

	.toc-teaser {
		font-size: 11px;
		line-height: 1.3;
		color: var(--text-2);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.toc-entry:hover .toc-title {
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-underline-offset: 3px;
	}

	.toc-entry.active .toc-title {
		font-style: italic;
	}

	.toc-entry.active::before {
		color: var(--accent);
		font-weight: 600;
	}

	.toc-entry.urgent .toc-teaser {
		color: var(--accent-2);
	}

	.colophon {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 10px;
		padding-top: 12px;
		border-top: 1px solid var(--hairline);
	}

	.colophon-link {
		font-size: 11px;
		color: var(--text-2);
		cursor: pointer;
		background: none;
		border: 0;
		padding: 0;
	}

	.colophon :global(.version-label) {
		font-size: 11px;
		color: var(--text-2);
		background: none;
		border: 0;
		padding: 0;
	}

	.colophon :global(.version-label:hover),
	.colophon :global(.version-label.on),
	.colophon-link:hover,
	.colophon-link.on {
		color: var(--text);
		text-decoration: underline;
		text-underline-offset: 3px;
	}
</style>
