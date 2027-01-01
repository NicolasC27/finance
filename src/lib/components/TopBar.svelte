<script lang="ts">
	import { route } from '$lib/router.svelte';
	import { uiState, togglePrivacy } from '$lib/ui.svelte';
	import { isRouteEnabled } from '$lib/modules.svelte';
	import { visibleGroups, type NavHref } from '$lib/sidebarNav';
	import { getSortQueue } from '$lib/sortQueue.svelte';
	import { getDueSoon, getEnvelopesLeft, getMonthSpent, getOverEnvelopes } from '$lib/sidebar.svelte';
	import { getAccountsView, getNetWorth } from '$lib/wealth.svelte';
	import { getCategory } from '$lib/categories';
	import { sensitiveEUR } from '$lib/format';
	import { isNewRoute } from '$lib/changelog.svelte';
	import { usageAtLoad } from '$lib/navUsage';
	import { visibleTabs } from '$lib/tabsFit';
	import VersionLabel from './VersionLabel.svelte';

	/**
	 * Top bar of the Instrument design (desktop): the brand, the pages as text tabs in their three
	 * groups separated by rules (same data as the sidebar), search / privacy / import / settings at
	 * the right; under it a one-line ticker: current balance, spent this month, what is left of the
	 * envelopes, the first thing to do, net worth. Below 1024 px the mobile tab bar keeps the job.
	 */
	const groups = $derived(visibleGroups((href) => isRouteEnabled(href)));

	/** Priority menu (#363): tabs are measured in a hidden copy, those without room move under « Plus ». */
	const MORE_WIDTH = 64;
	/** A rule between groups: 1 px and its margins in the styles below. */
	const RULE_WIDTH = 21;
	/** Right margin of a group name, in the styles below. */
	const LABEL_GAP = 6;
	let navEl = $state<HTMLElement | null>(null);
	let copyEl = $state<HTMLElement | null>(null);
	let moreEl = $state<HTMLElement | null>(null);
	let moreOpen = $state(false);
	let room = $state(0);
	let widths = $state<number[]>([]);
	let labelsFit = $state(true);
	$effect(() => {
		if (!navEl || !copyEl) return;
		const nav = navEl;
		const copy = copyEl;
		const measure = () => {
			room = nav.clientWidth;
			const next: number[] = [];
			let end = 0;
			let labels = 0;
			for (const el of copy.children as HTMLCollectionOf<HTMLElement>) {
				if (el.classList.contains('group-label')) labels += el.offsetWidth + LABEL_GAP;
				else if (el.classList.contains('tab')) {
					next.push(el.offsetWidth);
					end = el.offsetLeft + el.offsetWidth;
				}
			}
			labelsFit = end <= room;
			widths = next;
		};
		const observer = new ResizeObserver(measure);
		observer.observe(nav);
		observer.observe(copy);
		return () => observer.disconnect();
	});
	const links = $derived(groups.flatMap((g) => g.links.map((l) => ({ ...l, group: g.id }))));
	const kept = $derived(visibleTabs(links.map((l, i) => ({ width: widths[i] ?? 0, group: l.group, score: usageAtLoad[l.href] ?? 0 })), room, MORE_WIDTH, RULE_WIDTH));
	const out = $derived(links.filter((_, i) => !kept.has(i)));
	const outHrefs = $derived(new Set<string>(out.map((l) => l.href)));
	const outActive = $derived(outHrefs.has(route.path));
	const firstGroup = $derived(groups.findIndex((g) => g.links.some((l) => !outHrefs.has(l.href))));
	const outFresh = $derived(out.some((l) => isNewRoute(l.href)));

	function closeMore(e: Event) {
		if (moreOpen && !(e.target instanceof Node && moreEl?.contains(e.target))) moreOpen = false;
	}

	/** Balance of the current accounts (declared by the statement, else computed), null without a register. */
	const balance = $derived.by((): number | null => {
		const view = getAccountsView();
		if (view.length === 0) return null;
		const current = view.filter((a) => a.kind === 'courant');
		const pick = current.length > 0 ? current : view.filter((a) => a.kind !== 'pret' && a.kind !== 'livret');
		return (pick.length > 0 ? pick : view).reduce((sum, a) => sum + (a.declared ?? a.computed), 0);
	});
	const spent = $derived(getMonthSpent());
	const left = $derived(getEnvelopesLeft());
	const netWorth = $derived(getNetWorth());

	/** The one thing to do: operations to sort, then an envelope past its budget, then a deadline within 3 days. */
	const todo = $derived.by((): { text: string; href: NavHref; alert: boolean } | null => {
		const toSort = getSortQueue().length;
		if (toSort > 0) return { text: `${toSort} à trier`, href: '/trier', alert: true };
		const over = getOverEnvelopes();
		if (over.length > 0) return { text: over.length === 1 ? `${getCategory(over[0]!).label} dépassée` : `${over.length} enveloppes dépassées`, href: '/budget', alert: true };
		const due = getDueSoon().length;
		if (due > 0) return { text: `${due} échéance${due > 1 ? 's' : ''} sous 3 j`, href: '/echeancier', alert: false };
		return null;
	});
</script>

<svelte:window onclick={closeMore} onkeydown={(e) => e.key === 'Escape' && (moreOpen = false)} />

<div class="topbar fixed inset-x-0 top-0 z-30 hidden lg:block" role="banner">
	<div class="topbar-row flex h-11 items-center gap-4 px-5">
		<a href="/" class="brand flex items-center gap-2" aria-label="Budget — accueil">
			<span class="brand-dot" aria-hidden="true"></span>
			<span class="brand-name">Budget</span>
		</a>
		<nav class="tabs relative flex min-w-0 flex-1 items-center" class:no-labels={!labelsFit} aria-label="Pages" bind:this={navEl}>
			{#each groups as group, gi (group.id)}
				{@const shown = group.links.filter((l) => !outHrefs.has(l.href))}
				{#if shown.length > 0}
					{#if gi > firstGroup}<span class="rule" aria-hidden="true"></span>{/if}
					<span class="group-label" aria-hidden="true">{group.label}</span>
					{#each shown as link (link.href)}
						{@const active = route.path === link.href}
						<a href={link.href} class="tab" class:active aria-current={active ? 'page' : undefined} title="G {link.key}">{link.label}{#if !active && isNewRoute(link.href)}<span class="tab-fresh" title="Nouveau depuis ta dernière visite"></span><span class="sr-only">(nouveau)</span>{/if}</a>
					{/each}
				{/if}
			{/each}
			{#if out.length > 0}
				<div class="more" bind:this={moreEl}>
					<button type="button" class="tab" class:active={outActive} aria-expanded={moreOpen} aria-haspopup="true" onclick={() => (moreOpen = !moreOpen)}>Plus ▾{#if !outActive && outFresh}<span class="tab-fresh" aria-hidden="true"></span>{/if}</button>
					{#if moreOpen}
						<div class="more-menu">
							{#each out as link (link.href)}
								{@const active = route.path === link.href}
								<a href={link.href} class="more-link" class:active aria-current={active ? 'page' : undefined} title="G {link.key}" onclick={() => (moreOpen = false)}>{link.label}{#if !active && isNewRoute(link.href)}<span class="tab-fresh" aria-hidden="true"></span>{/if}</a>
							{/each}
						</div>
					{/if}
				</div>
			{/if}
			<div class="tabs-copy" aria-hidden="true" bind:this={copyEl}>
				{#each groups as group, gi (group.id)}
					{#if gi > 0}<span class="rule"></span>{/if}
					<span class="group-label">{group.label}</span>
					{#each group.links as link (link.href)}<span class="tab" class:active={route.path === link.href}>{link.label}</span>{/each}
				{/each}
			</div>
		</nav>
		<div class="flex shrink-0 items-center gap-1">
			<VersionLabel class="ver" />
			<button type="button" class="icon" onclick={() => (uiState.paletteOpen = true)} aria-label="Rechercher : ouvrir la palette de commandes" title="Rechercher (/ · Ctrl K)">
				<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
			</button>
			<button type="button" class="icon" class:on={uiState.privacy} onclick={togglePrivacy} aria-pressed={uiState.privacy} aria-label={uiState.privacy ? 'Afficher les montants' : 'Masquer les montants'} title="Masquer les montants (H)">
				<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{#if uiState.privacy}<path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A9.8 9.8 0 0 1 12 5c5 0 9 4.5 10 7a13 13 0 0 1-3.1 4.2M6.3 6.3C4.1 7.7 2.6 9.8 2 12c1 2.5 5 7 10 7a9.6 9.6 0 0 0 4.2-1" />{:else}<path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z" /><circle cx="12" cy="12" r="3" />{/if}</svg>
			</button>
			<button type="button" class="icon" onclick={() => (uiState.importPanelOpen = true)} aria-label="Importer un relevé" title="Importer (I)">
				<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M4 19h16" /></svg>
			</button>
			<button type="button" class="icon" class:on={uiState.settingsOpen} onclick={() => (uiState.settingsOpen = !uiState.settingsOpen)} aria-expanded={uiState.settingsOpen} aria-label="Réglages" title="Réglages (S · Ctrl ,)" data-panel-toggle>
				<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" /></svg>
			</button>
		</div>
	</div>
	<div class="ticker flex h-7 items-center gap-6 px-5" aria-label="État du jour">
		{#if balance !== null}
			<span class="item"><span class="k">Solde</span><span class="v tabular">{sensitiveEUR(balance)}</span></span>
		{/if}
		<span class="item"><span class="k">Dépensé ce mois</span><span class="v tabular">{sensitiveEUR(spent)}</span></span>
		{#if left}
			<span class="item"><span class="k">Reste</span><span class="v tabular" class:neg={left.left < 0}>{sensitiveEUR(left.left)}</span></span>
		{/if}
		{#if todo}
			<a href={todo.href} class="item todo" class:alert={todo.alert}><span class="k">À faire</span><span class="v">{todo.text}</span></a>
		{:else}
			<span class="item"><span class="k">À faire</span><span class="v muted">rien</span></span>
		{/if}
		<span class="item ml-auto"><span class="k">Patrimoine net</span><span class="v tabular">{sensitiveEUR(netWorth)}</span></span>
	</div>
</div>

<style>
	.topbar {
		background-color: var(--bg);
		border-bottom: 1px solid var(--hairline);
		font-size: 12px;
	}

	.topbar-row {
		border-bottom: 1px solid var(--border-subtle);
	}

	.brand-dot {
		width: 8px;
		height: 8px;
		background-color: var(--accent);
	}

	.brand-name {
		font-weight: 600;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		font-size: 11px;
	}

	/* Group names go first when the width is short, then the last tabs move under « Plus » */
	.tabs.no-labels > .group-label {
		display: none;
	}

	.tabs-copy {
		position: absolute;
		top: 0;
		left: 0;
		display: flex;
		width: max-content;
		height: 0;
		overflow: hidden;
		visibility: hidden;
		pointer-events: none;
	}

	.more {
		position: relative;
		flex-shrink: 0;
	}

	.more .tab {
		cursor: pointer;
	}

	.more-menu {
		position: absolute;
		top: 100%;
		left: 0;
		min-width: 9rem;
		padding: 4px;
		border: 1px solid var(--hairline);
		background-color: var(--bg);
		box-shadow: var(--shadow-soft);
	}

	.more-link {
		position: relative;
		display: block;
		padding: 5px 16px 5px 8px;
		font-size: 11.5px;
		color: var(--text-2);
		white-space: nowrap;
	}

	.more-link:hover,
	.more-link.active {
		color: var(--text);
		background-color: var(--surface-2);
	}

	.more-link .tab-fresh {
		top: 10px;
		right: 6px;
	}

	.rule {
		width: 1px;
		height: 16px;
		margin: 0 10px;
		background-color: var(--hairline);
		flex-shrink: 0;
	}

	.group-label {
		margin-right: 6px;
		font-size: 9px;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--text-3);
		white-space: nowrap;
	}

	.tab {
		position: relative;
		padding: 0 7px;
		font-size: 11.5px;
		line-height: 44px;
		color: var(--text-2);
		white-space: nowrap;
		transition: color 150ms ease;
	}

	.tab:hover {
		color: var(--text);
	}

	.tab.active {
		color: var(--text);
		font-weight: 500;
	}

	/* Active page: a 2 px line on the bottom edge of the bar */
	.tab.active::after {
		content: '';
		position: absolute;
		inset: auto 8px -1px;
		height: 2px;
		background-color: var(--accent);
	}

	.tab-fresh {
		position: absolute;
		top: 12px;
		right: 1px;
		width: 5px;
		height: 5px;
		border-radius: 9999px;
		box-shadow: inset 0 0 0 1.5px var(--accent);
	}

	:global(.version-label.ver) {
		padding: 0 6px;
		font-size: 11px;
		color: var(--text-2);
	}

	:global(.version-label.ver:hover),
	:global(.version-label.ver.on) {
		color: var(--text);
	}

	.icon {
		display: flex;
		width: 28px;
		height: 28px;
		align-items: center;
		justify-content: center;
		color: var(--text-2);
		cursor: pointer;
		border-radius: 2px;
		transition:
			color 150ms ease,
			background-color 150ms ease;
	}

	.icon:hover,
	.icon.on {
		color: var(--text);
		background-color: var(--surface-2);
	}

	.ticker {
		font-size: 11px;
		font-variant-numeric: tabular-nums;
	}

	.item {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
		white-space: nowrap;
	}

	.k {
		color: var(--text-3);
		font-size: 9.5px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}

	.v {
		color: var(--text);
		font-weight: 500;
	}

	.v.neg {
		color: var(--accent-2);
	}

	.v.muted {
		color: var(--text-3);
		font-weight: 400;
	}

	.todo .v {
		padding-left: 6px;
		border-left: 2px solid var(--accent);
	}

	.todo.alert .v {
		border-left-color: var(--accent-2);
		color: var(--accent-2);
	}
</style>
