<script lang="ts">
	import { navigate } from '$lib/router.svelte';
	import { prepareSimulator } from '$lib/simulatorView.svelte';
	import { ensureAmeliLoaded, ensureLuccaDrafts, finishTask, getMonthTasks } from '$lib/monthTasks.svelte';
	import { teleworkPreset, type MonthTask } from '$lib/monthTasks';
	import { openLuccaDraft } from '$lib/lucca.svelte';
	import { portageState } from '$lib/portage.svelte';
	import { showToast, uiState } from '$lib/ui.svelte';
	import { sensitiveEUR } from '$lib/sensitiveFormat';
	import { openImportPanel } from '$lib/importPanelState.svelte';
	import type { RoutePath } from '$lib/router.svelte';

	/**
	 * « À faire ce mois » on the home page (#292): the month's admin tasks as a checklist. The first
	 * two show, « + N » in the title opens the rest (folded again on the next visit, so the month
	 * chart stays on the first screen). The circle ticks what the app cannot see done; the verb at the
	 * end of the row goes to the action.
	 */

	const FOLDED_ROWS = 2;
	const tasks = $derived(getMonthTasks());
	let open = $state(false);
	const hidden = $derived(Math.max(0, tasks.length - FOLDED_ROWS));
	const shown = $derived(open ? tasks : tasks.slice(0, FOLDED_ROWS));
	$effect(() => {
		ensureAmeliLoaded();
		ensureLuccaDrafts();
	});

	function act(t: MonthTask) {
		const a = t.action;
		if (a.kind === 'go') {
			const [path, hash] = a.href.split('#') as [string, string | undefined];
			if (path === '/simulateur') prepareSimulator(hash);
			navigate(path as RoutePath);
			if (hash) setTimeout(() => document.getElementById(hash)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 400);
		} else if (a.kind === 'external') window.open(a.href, '_blank', 'noopener');
		else if (a.kind === 'telework') openLuccaDraft(null, teleworkPreset(portageState.data.notes)?.nature ?? null);
		else if (a.kind === 'import') openImportPanel();
		else uiState.backupDialogOpen = true;
	}

	function finish(t: MonthTask) {
		const undo = finishTask(t);
		if (undo) showToast(`${sensitiveEUR(t.setAside!.amount)} retirés du reste du budget`, 'Annuler', undo);
	}

	const verb: Record<MonthTask['action']['kind'], string> = { go: 'Y aller', external: 'Ouvrir ↗', telework: 'Préparer', backup: 'Voir', import: 'Importer' };
</script>

{#if tasks.length}
	<section class="card mb-3 p-3" aria-label="À faire ce mois">
		<div class="flex items-center gap-2">
			<h2 class="label-xs">À faire ce mois · {tasks.length}</h2>
			{#if hidden > 0}
				<button
					type="button"
					class="more"
					aria-expanded={open}
					aria-controls="month-tasks-list"
					title={open ? 'Ne garder que les deux premières' : `Afficher ${hidden === 1 ? 'la tâche suivante' : `les ${hidden} autres`}`}
					onclick={() => (open = !open)}
				>
					{open ? 'Replier' : `+ ${hidden}`}
				</button>
			{/if}
		</div>
		<ul id="month-tasks-list" class="mt-1 divide-y divide-[var(--border-subtle)] text-[13px]">
			{#each shown as t (t.id)}
				<li class="task">
					<button type="button" class="tick" title="Marquer comme fait pour ce mois" aria-label="Marquer comme fait : {t.label}" onclick={() => finish(t)}>
						<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 8.3 2.4 2.4 4.6-5.2" /></svg>
					</button>
					<span class="min-w-0 flex-1">{t.label}{#if t.detail}{' '}<span class="meta-xs">· {t.detail}</span>{/if}</span>
					<button type="button" class="go" aria-label="{verb[t.action.kind]} : {t.label}" onclick={() => act(t)}>{verb[t.action.kind]}{#if t.action.kind !== 'external'}<span aria-hidden="true">→</span>{/if}</button>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	.task {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 5px 0;
	}

	/* The « fait » of each row: an empty circle that shows its check under the hand */
	.tick {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 18px;
		height: 18px;
		border-radius: 9999px;
		border: 1.5px solid color-mix(in srgb, var(--text) 35%, transparent);
		color: transparent;
		cursor: pointer;
		transition:
			border-color var(--motion-base) ease,
			background-color var(--motion-base) ease,
			color var(--motion-base) ease;
	}

	.tick svg {
		width: 12px;
		height: 12px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.tick:hover,
	.tick:focus-visible {
		border-color: var(--gain);
		background-color: color-mix(in srgb, var(--gain) 12%, transparent);
		color: var(--gain);
	}

	/* The action of each row: a quiet link, the arrow steps forward under the hand */
	.go {
		display: inline-flex;
		flex: none;
		align-items: center;
		gap: 4px;
		min-height: 24px;
		padding: 0 6px;
		border-radius: 6px;
		font-size: 12px;
		font-weight: 500;
		color: var(--accent);
		cursor: pointer;
		white-space: nowrap;
	}

	.go span {
		transition: transform var(--motion-fast) var(--ease-out);
	}

	.go:hover,
	.go:focus-visible {
		background-color: var(--accent-soft);
	}

	.go:hover span,
	.go:focus-visible span {
		transform: translateX(2px);
	}

	.more {
		min-height: 20px;
		padding: 0 7px;
		border-radius: 9999px;
		font-size: 11px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		color: color-mix(in srgb, var(--accent) 62%, var(--text));
		background-color: var(--accent-soft);
		cursor: pointer;
	}

	.more:hover,
	.more:focus-visible {
		background-color: color-mix(in srgb, var(--accent) 22%, transparent);
	}

	@media (prefers-reduced-motion: reduce) {
		.tick,
		.go span {
			transition: none;
		}
	}
</style>
