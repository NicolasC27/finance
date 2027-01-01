<script lang="ts">
	import { untrack } from 'svelte';
	import { uiState } from '$lib/ui.svelte';
	import { navigate, route, type RoutePath } from '$lib/router.svelte';
	import { isRouteEnabled } from '$lib/modules.svelte';
	import { CHANGELOG } from '$lib/changelog';
	import { VERSION, markSeen, unseen, visitRoute } from '$lib/changelog.svelte';
	import { sidePanelState } from '$lib/sidePanel.svelte';
	import { spotlight, staleTargets } from '$lib/spotlight';
	import { prepareSimulator } from '$lib/simulatorView.svelte';
	import SidePanel from './SidePanel.svelte';

	/**
	 * « Nouveautés » (#242): every version newest first, each line written for the user, with a
	 * « Voir » link to the page it changed. The versions unread when the panel opened keep their
	 * « nouveau » mark until it closes; opening it marks the running version as read. It slides in on
	 * the right edge like Réglages and replaces the other right-edge panels; it stays open across page
 * changes and outside clicks until closed (× or Escape), except on a phone where « Voir » closes it.
	 */

	let freshAtOpen = $state<ReadonlySet<string>>(new Set());

	const dateFmt = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

	function close() {
		uiState.changelogOpen = false;
	}

	function open(path: string, target?: string) {
		const stale = route.path === path ? new Set<Element>() : staleTargets(target);
		if (!sidePanelState.wide) close();
		if (path === '/simulateur') prepareSimulator(target);
		navigate(path as RoutePath);
		spotlight(target, stale);
	}

	/** Opening: the unread versions keep their mark while it is open, and it replaces the other right-edge panels. */
	$effect(() => {
		if (!uiState.changelogOpen) return;
		untrack(() => {
			freshAtOpen = new Set(unseen().map((r) => r.version));
			markSeen();
			uiState.settingsOpen = false;
			uiState.moduleOptions = null;
			uiState.importPanelOpen = false;
			uiState.rulesPanelOpen = false;
		});
	});

	/** Another right-edge panel opening closes this one. */
	$effect(() => {
		if (!uiState.settingsOpen && !uiState.moduleOptions && !uiState.importPanelOpen && !uiState.rulesPanelOpen) return;
		untrack(() => {
			if (uiState.changelogOpen) close();
		});
	});

	/** Each page reached clears its « nouveau » dot. */
	$effect(() => {
		const path = route.path;
		untrack(() => visitRoute(path));
	});
</script>

<SidePanel open={uiState.changelogOpen} title="Nouveautés" onClose={close} width={400}>
	<p class="meta-xs mb-3">Tu utilises la version <b class="font-semibold" style="color: var(--text);">{VERSION}</b>. Les pages marquées d’un point dans la navigation ont changé depuis ta dernière visite.</p>
	{#each CHANGELOG as release (release.version)}
		<section class="cl-release" aria-labelledby="cl-{release.version}">
			<header class="flex items-baseline gap-2">
				<h3 id="cl-{release.version}" class="text-[13px] font-semibold tabular">{release.version}</h3>
				<span class="min-w-0 flex-1 truncate text-[13px]">{release.title}</span>
				{#if freshAtOpen.has(release.version)}<span class="chip chip-accent px-1.5 py-0 text-[10px]">nouveau</span>{/if}
				<span class="meta-xs tabular whitespace-nowrap">{dateFmt(release.date)}</span>
			</header>
			<ul class="cl-list mt-1.5">
				{#each release.entries as entry, i (i)}
					<li class="cl-item flex items-start gap-2 text-[12.5px] leading-snug">
						<span class="cl-bullet mt-[7px] h-1 w-1 shrink-0 rounded-full" aria-hidden="true"></span>
						<span class="min-w-0 flex-1">{entry.text}</span>
						{#if entry.route && isRouteEnabled(entry.route as RoutePath)}
							<button type="button" class="cl-see shrink-0 cursor-pointer whitespace-nowrap" onclick={() => open(entry.route!, entry.target)} title="Ouvrir la page et montrer ce qui a changé">Voir ›</button>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/each}
</SidePanel>

<style>
	.cl-release {
		padding: 12px 0 10px;
		border-top: 2px solid var(--text-3);
	}
	.cl-release:first-of-type {
		border-top-color: var(--accent);
	}
	.cl-item {
		padding: 6px 0;
	}
	.cl-item + .cl-item {
		border-top: 1px solid var(--hairline);
	}
	:global(.cl-spot) {
		position: relative;
		z-index: 2;
		border-radius: 10px;
		outline: 2px solid var(--accent) !important;
		outline-offset: 4px;
		animation: cl-spot 3.2s ease-out forwards !important;
	}
	@keyframes -global-cl-spot {
		0%,
		40%,
		80% {
			box-shadow: 0 0 0 8px color-mix(in srgb, var(--accent) 22%, transparent);
		}
		20%,
		60% {
			box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 10%, transparent);
		}
		100% {
			outline-color: transparent;
			box-shadow: 0 0 0 0 transparent;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		:global(.cl-spot) {
			animation: none !important;
		}
	}
	.cl-bullet {
		background-color: var(--text-3);
	}
	.cl-see {
		color: var(--accent);
		font-size: 11.5px;
	}
	.cl-see:hover {
		text-decoration: underline;
	}
</style>
