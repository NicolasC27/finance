<script lang="ts">
	import { onMount } from 'svelte';
	import { CHANGELOG } from '$lib/changelog';
	import { LOCAL_HEADERS } from '$lib/localApi';
	import { navigate, route, type RoutePath } from '$lib/router.svelte';
	import { spotlight, staleTargets } from '$lib/spotlight';
	import { showSuccess } from '$lib/ui.svelte';
	import { entryId, fusionPhrase, isTestBuild, newEntries, REAL_SPACE, type TestBuild } from '$lib/testBuild';

	/**
	 * Test banner (#268): on a test app (another branch than main, or the demo database), one thin
	 * line with the branch, the data and how much is tested; opened, the changes against main to
	 * test, each with « Voir › » and a checkbox kept per branch in this browser, the tickets of the
	 * branch, and « ok fusion … » to copy once everything is checked. Nothing on the real app.
	 */

	const ISSUES = 'https://github.com/GrégoireC27/finance/issues/';

	let build = $state<TestBuild | null>(null);
	let open = $state(false);
	let checked = $state<string[]>([]);

	const storeKey = $derived(`budget:test-checks:${build?.branch ?? build?.space ?? ''}`);
	const items = $derived(build ? newEntries(CHANGELOG, build.mainChangelog) : []);
	const done = $derived(items.filter((i) => checked.includes(entryId(i.entry.text))).length);
	const allDone = $derived(items.length > 0 && done === items.length);

	onMount(() => {
		void (async () => {
			try {
				const res = await fetch('/__dev/test-build', { headers: LOCAL_HEADERS, cache: 'no-store' });
				if (!res.ok) return;
				build = (await res.json()) as TestBuild;
				checked = readChecks();
			} catch {
				build = null;
			}
		})();
	});

	function readChecks(): string[] {
		try {
			const raw = JSON.parse(localStorage.getItem(storeKey) ?? '[]') as unknown;
			return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
		} catch {
			return [];
		}
	}

	function toggle(id: string) {
		checked = checked.includes(id) ? checked.filter((x) => x !== id) : [...checked, id];
		try {
			localStorage.setItem(storeKey, JSON.stringify(checked));
		} catch {
			return;
		}
	}

	function see(path: string, target?: string) {
		const stale = route.path === path ? new Set<Element>() : staleTargets(target);
		navigate(path as RoutePath);
		spotlight(target, stale);
	}

	async function copyFusion() {
		const text = fusionPhrase(build?.tickets ?? []);
		try {
			await navigator.clipboard.writeText(text);
			showSuccess(`Copié : « ${text} »`);
		} catch {
			showSuccess(`À envoyer : « ${text} »`);
		}
	}
</script>

{#if build && isTestBuild(build)}
	<div class="test-banner mb-3 rounded-md text-[12px]" role="region" aria-label="App de test">
		<button type="button" class="flex w-full cursor-pointer items-center gap-2 px-3 py-1 text-left" aria-expanded={open} onclick={() => (open = !open)}>
			<span class="test-dot" aria-hidden="true"></span>
			<strong class="shrink-0">App de test</strong>
			<span class="meta-xs min-w-0 truncate">{build.branch ?? '?'} · {build.space === REAL_SPACE ? 'tes vraies données' : 'données de démo'} · :{location.port}</span>
			<span class="tabular ml-auto shrink-0" title="Lignes cochées sur ce qu’il y a à tester">{items.length ? `${done}/${items.length} testé${done > 1 ? 's' : ''}` : 'rien de neuf'}</span>
			<span class="meta-xs shrink-0">{open ? 'Masquer' : 'Quoi tester ▾'}</span>
		</button>
		{#if open}
			<div class="border-t px-3 pt-1 pb-2" style="border-color: var(--test-line);">
				{#if items.length}
					<ul>
						{#each items as item (item.entry.text)}
							{@const id = entryId(item.entry.text)}
							<li class="flex items-start gap-2 py-0.5">
								<input type="checkbox" class="mt-0.5 shrink-0" checked={checked.includes(id)} onchange={() => toggle(id)} aria-label="Testé" />
								<span class="test-text min-w-0 flex-1" class:test-done={checked.includes(id)} title={item.entry.text}>{item.entry.text}</span>
								{#if item.entry.route}<button type="button" class="meta-xs shrink-0 cursor-pointer whitespace-nowrap hover:underline" onclick={() => see(item.entry.route!, item.entry.target)} title="Ouvrir la page et montrer ce qui a changé">Voir ›</button>{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<p class="meta-xs py-1">Rien de neuf par rapport à main sur cette copie.</p>
				{/if}
				<div class="mt-1 flex flex-wrap items-center gap-2">
					{#if build.tickets.length}
						<span class="meta-xs">Tickets</span>
						{#each build.tickets as n (n)}<a class="meta-xs hover:underline" href="{ISSUES}{n}" target="_blank" rel="noreferrer">#{n}</a>{/each}
					{/if}
					{#if allDone}
						<button type="button" class="btn btn-primary btn-sm ml-auto" onclick={copyFusion}>Copier « {fusionPhrase(build.tickets)} »</button>
					{:else if items.length}
						<span class="meta-xs ml-auto">Coche chaque ligne une fois testée</span>
					{/if}
				</div>
			</div>
		{/if}
	</div>
{/if}

<style>
	.test-banner {
		--test-line: color-mix(in srgb, var(--amber) 35%, transparent);
		background: color-mix(in srgb, var(--amber) 9%, transparent);
		border: 1px solid var(--test-line);
	}
	.test-dot {
		width: 7px;
		height: 7px;
		border-radius: 999px;
		background: var(--amber);
		flex-shrink: 0;
	}
	.test-text {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.test-done {
		opacity: 0.55;
	}
</style>
