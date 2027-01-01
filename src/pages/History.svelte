<script lang="ts">
	import Skeleton from '$lib/components/Skeleton.svelte';
	import { onMount } from 'svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import { formatDate, formatDateShort, sensitiveEUR } from '$lib/format';
	import { getCategory } from '$lib/categories';
	import { pointKind, type PointInfo, type PointKind } from '$lib/restorePoints';
	import { historyDetail, isEmptyDetail, nextPointId, traceOperations, type HistoryDetail, type OpLine, type Trace, type TraceEvent } from '$lib/historyDiff';
	import {
		bringBackOperations,
		currentData,
		hasRestorePoints,
		listRestorePoints,
		readRestorePoint,
		restoreKey,
		restorePoint,
		revertCategories,
		rollbackTo
	} from '$lib/history.svelte';
	import { showSuccess, showToast } from '$lib/ui.svelte';
	import { pageSnapshot } from '$lib/router.svelte';
	import type { CategoryId } from '$lib/types';

	/**
	 * History of the data: restore points grouped by day and filtered by kind. The selected point
	 * shows, operation by operation, what changed since then (« Depuis ce point ») or during the
	 * step that followed it (« Cette étape »: the import, AI action or day); one deleted operation,
	 * one category or one piece of data comes back on its own, or the whole point does after a
	 * confirmation. A restore point is taken before any of them.
	 */

	const KINDS: { id: PointKind | 'all'; label: string }[] = [
		{ id: 'all', label: 'Tous' },
		{ id: 'import', label: 'Imports' },
		{ id: 'bulk', label: 'Modifications groupées' },
		{ id: 'ai', label: 'Actions IA' },
		{ id: 'daily', label: 'Quotidiens' },
		{ id: 'manual', label: 'Manuels' },
		{ id: 'restore', label: 'Retours' }
	];

	const KIND_COLORS: Record<PointKind, string> = {
		import: 'var(--accent)',
		bulk: 'var(--amber)',
		ai: 'var(--violet, var(--accent))',
		daily: 'var(--text-3)',
		manual: 'var(--text-2)',
		restore: 'var(--debit)'
	};

	type Mode = 'since' | 'step';
	const SHOWN = 6;

	let points = $state<PointInfo[]>([]);
	let loading = $state(true);
	let error = $state('');
	let note = $state('');
	let kind = $state<PointKind | 'all'>('all');
	let mode = $state<Mode>('since');
	let selected = $state<number | null>(null);
	let detail = $state<HistoryDetail | null>(null);
	let pointData = $state.raw<Record<string, string> | null>(null);
	let stepEnd = $state<PointInfo | null>(null);
	let open = $state(new Set<string>());
	let confirming = $state(false);
	let confirmKey = $state<string | null>(null);
	let busy = $state(false);
	const cache = new Map<number, Record<string, string>>();
	let traceQuery = $state('');
	let tracing = $state<{ done: number; total: number } | null>(null);
	let traces = $state.raw<{ traces: Trace[]; unchanged: number } | null>(null);
	let tracedFor = $state('');
	pageSnapshot(
		'history',
		() => ({ kind, selected, mode }),
		(saved) => {
			if (KINDS.some((k) => k.id === saved?.kind)) kind = saved.kind;
			if (typeof saved?.selected === 'number') selected = saved.selected;
			if (saved?.mode === 'since' || saved?.mode === 'step') mode = saved.mode;
		}
	);

	const counts = $derived.by(() => {
		const c = new Map<string, number>([['all', points.length]]);
		for (const p of points) c.set(pointKind(p.raison), (c.get(pointKind(p.raison)) ?? 0) + 1);
		return c;
	});
	const totalBytes = $derived(points.reduce((s, p) => s + p.octets, 0));
	const shown = $derived(kind === 'all' ? points : points.filter((p) => pointKind(p.raison) === kind));
	const days = $derived.by(() => {
		const out: { day: string; items: PointInfo[] }[] = [];
		for (const p of shown) {
			const day = p.cree_le.slice(0, 10);
			if (out.at(-1)?.day === day) out.at(-1)!.items.push(p);
			else out.push({ day, items: [p] });
		}
		return out;
	});
	const current = $derived(points.find((p) => p.id === selected) ?? null);

	async function refresh() {
		loading = true;
		try {
			points = await listRestorePoints();
			error = '';
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
		}
	}
	/**
	 * On open: the points. A type or a point restored by Back or a reload is dropped once the list
	 * says it is gone (the type's chip would be hidden over an empty list); a point still there shows
	 * its comparison again.
	 */
	onMount(() => {
		if (!hasRestorePoints()) return void (loading = false);
		void refresh().then(() => {
			if (error) return;
			if (!counts.get(kind)) kind = 'all';
			if (selected === null) return;
			if (points.some((p) => p.id === selected)) void compare(selected);
			else selected = null;
		});
	});

	async function create() {
		busy = true;
		const p = await restorePoint(note.trim() || 'point manuel');
		busy = false;
		note = '';
		if (p) showSuccess('Point de restauration créé');
		await refresh();
	}

	async function select(p: PointInfo) {
		confirming = false;
		confirmKey = null;
		if (selected === p.id) return void (selected = null);
		selected = p.id;
		open = new Set();
		await compare(p.id);
	}

	async function read(id: number): Promise<Record<string, string>> {
		const hit = cache.get(id);
		if (hit) return hit;
		const data = await readRestorePoint(id);
		cache.set(id, data);
		return data;
	}

	/** What changed since point `id` (or during its step), kept only if that point is still the selected one. */
	async function compare(id: number) {
		detail = null;
		const m = mode;
		try {
			const older = await read(id);
			const endId = m === 'step' ? nextPointId(points, id) : null;
			const newer = endId === null ? currentData() : await read(endId);
			if (selected !== id || mode !== m) return;
			pointData = older;
			stepEnd = endId === null ? null : (points.find((p) => p.id === endId) ?? null);
			detail = historyDetail(older, newer);
		} catch (e) {
			showToast(e instanceof Error ? e.message : String(e));
			selected = null;
		}
	}

	function setMode(m: Mode) {
		if (mode === m) return;
		mode = m;
		open = new Set();
		if (selected !== null) void compare(selected);
	}

	function toggle(section: string) {
		const next = new Set(open);
		if (!next.delete(section)) next.add(section);
		open = next;
	}

	async function goBack(p: PointInfo) {
		busy = true;
		try {
			await rollbackTo(p.id);
			showToast('Données revenues au point choisi : rechargement…');
			setTimeout(() => location.reload(), 600);
		} catch (e) {
			busy = false;
			showToast(e instanceof Error ? e.message : String(e));
		}
	}

	async function afterPartial(message: string) {
		cache.clear();
		showSuccess(message);
		await refresh();
		if (selected !== null) await compare(selected);
	}

	async function bringBack(ops: OpLine[]) {
		await bringBackOperations(
			ops.map((o) => o.tx),
			ops.map((o) => o.key)
		);
		await afterPartial(ops.length > 1 ? `${ops.length} opérations rétablies` : `« ${ops[0]!.label} » rétablie`);
	}

	async function undoCategories(list: { key: string; before: string | null }[]) {
		await revertCategories(Object.fromEntries(list.map((c) => [c.key, c.before as CategoryId | null])));
		await afterPartial(list.length > 1 ? `${list.length} catégories remises comme avant` : 'Catégorie remise comme avant');
	}

	async function putBack(key: string, name: string) {
		if (!pointData) return;
		busy = true;
		await restoreKey(key, pointData[key], name);
		showToast(`« ${name} » remis comme au point choisi : rechargement…`);
		setTimeout(() => location.reload(), 600);
	}

	/**
	 * Follows the operations holding the typed text through every point, oldest first, then the
	 * data now: when each appeared, changed, changed category or was deleted.
	 */
	async function trace() {
		const q = traceQuery.trim();
		if (!q || tracing) return;
		const ordered = [...points].sort((a, b) => a.cree_le.localeCompare(b.cree_le) || a.id - b.id);
		tracing = { done: 0, total: ordered.length };
		try {
			const snapshots: { id: number | null; at: string; data: Record<string, string> }[] = new Array(ordered.length);
			let next = 0;
			let done = 0;
			const worker = async () => {
				while (next < ordered.length) {
					const i = next++;
					const p = ordered[i]!;
					snapshots[i] = { id: p.id, at: p.cree_le, data: cache.get(p.id) ?? (await readRestorePoint(p.id)) };
					tracing = { done: ++done, total: ordered.length };
				}
			};
			await Promise.all(Array.from({ length: 4 }, worker));
			snapshots.push({ id: null, at: new Date().toISOString(), data: currentData() });
			traces = traceOperations(snapshots, q, (id) => catLabel(id));
			tracedFor = q;
		} catch (e) {
			showToast(e instanceof Error ? e.message : String(e));
		} finally {
			tracing = null;
		}
	}

	/** An event of a trace opens the step it happened in. */
	function openEvent(ev: TraceEvent) {
		const from = points.find((p) => p.id === ev.fromId);
		if (!from) return;
		mode = 'step';
		kind = 'all';
		selected = null;
		void select(from);
	}

	const EVENT_WORDS: Record<TraceEvent['kind'], string> = { appeared: 'ajoutée', changed: 'modifiée', category: 'catégorie', deleted: 'retirée', back: 'revenue' };

	const hour = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
	const size = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo` : `${Math.round(n / 1024)} Ko`);
	const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`;
	const catLabel = (id: string | null) => (id ? (getCategory(id as CategoryId)?.label ?? id) : 'automatique');
	const dataCounts = (d: { added: number; removed: number; changed: number }) =>
		[d.added && `+${d.added}`, d.removed && `−${d.removed}`, d.changed && plural(d.changed, 'modif')].filter(Boolean).join(' · ');
</script>

{#snippet more(section: string, total: number)}
	{#if total > SHOWN}
		<button type="button" class="meta-xs mt-1 cursor-pointer hover:underline" onclick={() => toggle(section)}>
			{open.has(section) ? 'Moins' : `Voir les ${total - SHOWN} autres`}
		</button>
	{/if}
{/snippet}

{#snippet opRow(o: OpLine)}
	<span class="tabular min-w-14 shrink-0 whitespace-nowrap text-secondary">{o.date ? formatDateShort(o.date) : '—'}</span>
	<span class="min-w-0 flex-1 truncate" title={o.label}>{o.label}</span>
	<span class="tabular shrink-0" style={o.amount > 0 ? 'color: var(--accent);' : ''}>{sensitiveEUR(o.amount)}</span>
{/snippet}

<PageHeader title="Historique des données" freshness={false}>
	{#snippet tools()}
		{#if hasRestorePoints()}
			<form
				class="flex items-center gap-1.5"
				onsubmit={(e) => {
					e.preventDefault();
					void create();
				}}
			>
				<input type="text" class="input-surface w-56" placeholder="Note (facultatif)" maxlength="120" bind:value={note} aria-label="Note du point de restauration" />
				<button type="submit" class="btn btn-secondary btn-sm shrink-0" disabled={busy}>Créer un point</button>
			</form>
		{/if}
	{/snippet}
</PageHeader>

{#if !hasRestorePoints()}
	<p class="card p-4 text-[13px] text-secondary">Disponible quand les données sont dans la base chiffrée du projet.</p>
{:else}
	<p class="meta-xs mb-2">
		Un point est pris avant chaque import, modification groupée, action IA ou restauration, et une fois par jour. Les plus anciens sont espacés
		automatiquement (un par jour sur 30 jours, un par semaine sur 6 mois, un par mois sur 2 ans).
		{#if points.length}<span class="tabular">{plural(points.length, 'point')} · {size(totalBytes)}</span>{/if}
	</p>
	<form
		class="mb-3 flex flex-wrap items-center gap-1.5"
		onsubmit={(e) => {
			e.preventDefault();
			void trace();
		}}
	>
		<input
			type="search"
			class="input-surface w-72"
			placeholder="Suivre une opération (ex. spotify)…"
			bind:value={traceQuery}
			aria-label="Suivre une opération dans l’historique"
			title="Suivre une opération point par point — Son arrivée, ce qui a changé, sa suppression"
		/>
		<button type="submit" class="btn btn-secondary btn-sm" disabled={!!tracing || !traceQuery.trim()}>Suivre</button>
		{#if tracing}<span class="meta-xs tabular">lecture des points {tracing.done}/{tracing.total}…</span>{/if}
	</form>

	{#if traces}
		<section class="card mb-3 p-4 text-[12px]" aria-live="polite">
			<div class="flex items-center justify-between gap-2">
				<h2 class="label-xs">Parcours de « {tracedFor} »</h2>
				<button type="button" class="meta-xs cursor-pointer hover:underline" onclick={() => (traces = null)}>Fermer</button>
			</div>
			{#if traces.traces.length === 0 && traces.unchanged === 0}
				<p class="meta-xs mt-2">Aucune opération ne contient « {tracedFor} » dans l’historique.</p>
			{:else}
				<ul class="mt-2 space-y-2">
					{#each traces.traces as t (t.op.key)}
						<li>
							<div class="flex items-center gap-2">
								<span class="tabular min-w-14 shrink-0 whitespace-nowrap text-secondary">{t.op.date ? formatDateShort(t.op.date) : '—'}</span>
								<span class="min-w-0 flex-1 truncate font-medium" title={t.op.label}>{t.op.label}</span>
								<span class="tabular shrink-0">{sensitiveEUR(t.op.amount)}</span>
							</div>
							<ol class="trace mt-0.5 pl-4">
									{#each t.events as ev, i (i)}
										<li>
											<button
												type="button"
												class="meta-xs cursor-pointer text-left hover:underline disabled:cursor-default disabled:no-underline"
												disabled={ev.fromId === null}
												title={ev.fromId === null ? '' : 'Voir cette étape'}
												onclick={() => openEvent(ev)}
											>
												<span class="tabular">{ev.pointId === null ? 'depuis le dernier point' : `vu le ${formatDateShort(ev.at.slice(0, 10))} ${hour(ev.at)}`}</span>
												· <span style="color: var(--text);">{EVENT_WORDS[ev.kind]}</span>{ev.kind === 'changed' || ev.kind === 'category' ? ` : ${ev.detail}` : ev.kind === 'deleted' ? ` (${ev.detail})` : ''}
											</button>
										</li>
									{/each}
								</ol>
						</li>
					{/each}
				</ul>
				{#if traces.unchanged}
					<p class="meta-xs mt-2">{traces.traces.length ? 'Et ' : ''}{plural(traces.unchanged, 'opération')} inchangée{traces.unchanged > 1 ? 's' : ''} depuis le premier point.</p>
				{/if}
			{/if}
		</section>
	{/if}

	<div class="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Type de point">
		{#each KINDS as k (k.id)}
			{#if k.id === 'all' || counts.get(k.id)}
				<button type="button" class="chip {kind === k.id ? 'chip-accent' : 'chip-outline'}" aria-pressed={kind === k.id} onclick={() => (kind = k.id)}>
					{k.label} <span class="tabular opacity-70">{counts.get(k.id) ?? 0}</span>
				</button>
			{/if}
		{/each}
	</div>

	{#if loading}
		<div class="space-y-2" aria-busy="true" aria-label="Chargement"><Skeleton h={18} w="40%" /><Skeleton h={120} /><Skeleton h={18} w="70%" /></div>
	{:else if error}
		<p class="meta-xs" style="color: var(--amber);">{error}</p>
	{:else if points.length === 0}
		<p class="meta-xs">Aucun point pour l'instant.</p>
	{:else}
		<div class="grid items-start gap-3 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
			<div class="card p-0">
				{#each days as d (d.day)}
					<section>
						<h2 class="label-plain sticky top-0 border-b px-4 py-1.5" style="border-color: var(--border-subtle); background-color: var(--surface);">{formatDate(d.day)}</h2>
						<ul class="divide-y divide-[var(--border-subtle)] text-[12px]">
							{#each d.items as p (p.id)}
								<li>
									<button
										type="button"
										class="flex w-full cursor-pointer items-center gap-2.5 px-4 py-1.5 text-left hover:bg-[var(--surface-hover)]"
										style={selected === p.id ? 'background-color: var(--surface-2);' : ''}
										aria-pressed={selected === p.id}
										onclick={() => select(p)}
									>
										<span class="tabular w-10 shrink-0 text-secondary">{hour(p.cree_le)}</span>
										<span class="h-1.5 w-1.5 shrink-0 rounded-full" style="background-color: {KIND_COLORS[pointKind(p.raison)]};" aria-hidden="true"></span>
										<span class="min-w-0 flex-1 truncate" title={p.raison}>{p.raison}</span>
										<span class="meta-xs shrink-0">{size(p.octets)}</span>
									</button>
								</li>
							{/each}
						</ul>
					</section>
				{/each}
			</div>

			<aside class="history-detail card p-4 text-[13px] lg:sticky lg:top-3" aria-live="polite">
				{#if !current}
					<p class="meta-xs">Choisis un point pour voir, opération par opération, ce qui a changé depuis, et remettre une seule chose comme avant.</p>
				{:else}
					<div class="flex flex-wrap items-start justify-between gap-2">
						<div class="min-w-0">
							<p class="label-plain">{formatDate(current.cree_le.slice(0, 10))} · {hour(current.cree_le)}</p>
							<p class="mt-0.5">{current.raison}</p>
						</div>
						<div class="flex gap-1" role="group" aria-label="Comparer">
							<button
								type="button"
								class="chip {mode === 'since' ? 'chip-accent' : 'chip-outline'}"
								aria-pressed={mode === 'since'}
								title="Tout ce qui a changé entre ce point et maintenant"
								onclick={() => setMode('since')}>Depuis ce point</button
							>
							<button
								type="button"
								class="chip {mode === 'step' ? 'chip-accent' : 'chip-outline'}"
								aria-pressed={mode === 'step'}
								title="Ce qu'a fait l'étape après ce point — L'import, l'action IA ou la journée, jusqu'au point suivant"
								onclick={() => setMode('step')}>Cette étape</button
							>
						</div>
					</div>
					<p class="meta-xs mt-1">
						{#if mode === 'step'}
							De ce point {stepEnd ? `au suivant (${formatDateShort(stepEnd.cree_le.slice(0, 10))} ${hour(stepEnd.cree_le)} · ${stepEnd.raison})` : 'à maintenant (c’est le dernier point)'}.
						{:else}
							De ce point à maintenant.
						{/if}
					</p>

					{#if !detail}
						<p class="meta-xs mt-3">Comparaison…</p>
					{:else if isEmptyDetail(detail)}
						<p class="meta-xs mt-3">Aucune donnée changée{detail.quiet.length ? ` (seulement l’affichage : ${detail.quiet.join(', ')})` : ''}.</p>
					{:else}
						{@const d = detail}
						<p class="mt-3 text-[12px] text-secondary">
							{[
								d.added.length && `${d.added.length} ajoutée${d.added.length > 1 ? 's' : ''}`,
								d.removed.length && `${d.removed.length} supprimée${d.removed.length > 1 ? 's' : ''}`,
								d.replaced && `${d.replaced} remplacée${d.replaced > 1 ? 's' : ''} par l’app`,
								d.changed.length && `${d.changed.length} modifiée${d.changed.length > 1 ? 's' : ''}`,
								d.categories.length && plural(d.categories.length, 'catégorie'),
								d.data.length && `${d.data.length} autre${d.data.length > 1 ? 's' : ''} donnée${d.data.length > 1 ? 's' : ''}`
							]
								.filter(Boolean)
								.join(' · ')}
						</p>

						{#if d.removed.length}
							<section class="mt-3">
								<div class="flex items-center justify-between gap-2">
									<h3 class="label-xs">Supprimées</h3>
									{#if d.removed.length > 1}
										<button type="button" class="btn btn-secondary btn-sm" onclick={() => bringBack(d.removed)}>Tout rétablir</button>
									{/if}
								</div>
								<ul class="mt-1 text-[12px]">
									{#each open.has('removed') ? d.removed : d.removed.slice(0, SHOWN) as o (o.key)}
										<li class="group flex items-center gap-2 py-0.5">
											{@render opRow(o)}
											<button type="button" class="hist-action" title="Remettre cette opération, sans rien changer d'autre" onclick={() => bringBack([o])}>Rétablir</button>
										</li>
									{/each}
								</ul>
								{@render more('removed', d.removed.length)}
							</section>
						{/if}

						{#if d.categories.length}
							<section class="mt-3">
								<div class="flex items-center justify-between gap-2">
									<h3 class="label-xs">Catégories changées</h3>
									{#if d.categories.length > 1}
										<button type="button" class="btn btn-secondary btn-sm" onclick={() => undoCategories(d.categories)}>Tout remettre</button>
									{/if}
								</div>
								<ul class="mt-1 text-[12px]">
									{#each open.has('categories') ? d.categories : d.categories.slice(0, SHOWN) as c (c.key)}
										<li class="group flex items-center gap-2 py-0.5">
											<span class="tabular min-w-14 shrink-0 whitespace-nowrap text-secondary">{c.op?.date ? formatDateShort(c.op.date) : '—'}</span>
											<span class="min-w-0 flex-1 truncate" title={c.op?.label}>{c.op?.label ?? 'opération de démo ou supprimée'}</span>
											<span class="shrink-0 text-secondary">{catLabel(c.before)} → <span style="color: var(--text);">{catLabel(c.after)}</span></span>
											<button type="button" class="hist-action" title="Remettre « {catLabel(c.before)} » sur cette opération" onclick={() => undoCategories([c])}>Annuler</button>
										</li>
									{/each}
								</ul>
								{@render more('categories', d.categories.length)}
							</section>
						{/if}

						{#if d.changed.length}
							<section class="mt-3">
								<h3 class="label-xs">Modifiées</h3>
								<ul class="mt-1 text-[12px]">
									{#each open.has('changed') ? d.changed : d.changed.slice(0, SHOWN) as o (o.key)}
										<li class="py-0.5">
											<div class="flex items-center gap-2">{@render opRow(o)}</div>
											<p class="meta-xs pl-4">
												{#each o.fields as f, i (f.field)}{i ? ' · ' : ''}{f.field}{#if f.before || f.after} : <s class="opacity-70">{f.before}</s> → {f.after}{/if}{/each}
											</p>
										</li>
									{/each}
								</ul>
								{@render more('changed', d.changed.length)}
							</section>
						{/if}

						{#if d.added.length}
							<section class="mt-3">
								<h3 class="label-xs">Ajoutées</h3>
								<ul class="mt-1 text-[12px]">
									{#each open.has('added') ? d.added : d.added.slice(0, SHOWN) as o (o.key)}
										<li class="flex items-center gap-2 py-0.5">{@render opRow(o)}</li>
									{/each}
								</ul>
								{@render more('added', d.added.length)}
							</section>
						{/if}

						{#if d.data.length}
							<section class="mt-3">
								<h3 class="label-xs">Autres données</h3>
								<ul class="mt-1 text-[12px]">
									{#each d.data as x (x.key)}
										<li class="group flex items-center gap-2 py-0.5">
											<span class="min-w-0 flex-1 truncate">{x.name}</span>
											<span class="tabular shrink-0 text-secondary">{dataCounts(x)}</span>
											{#if confirmKey === x.key}
												<button type="button" class="hist-action hist-action-on" disabled={busy} onclick={() => putBack(x.key, x.name)}>Confirmer</button>
											{:else}
												<button type="button" class="hist-action" title="Remettre seulement « {x.name} » comme au point choisi (la page se recharge)" onclick={() => (confirmKey = x.key)}>Remettre</button>
											{/if}
										</li>
									{/each}
								</ul>
							</section>
						{/if}

						{#if d.quiet.length}
							<p class="meta-xs mt-3">Affichage aussi changé : {d.quiet.join(', ')}.</p>
						{/if}

						<div class="mt-4 border-t pt-3" style="border-color: var(--border-subtle);">
							{#if mode === 'step'}
								<p class="meta-xs">Pour tout remettre comme à ce point (avec ce qui a changé après cette étape), passe à « Depuis ce point ».</p>
							{:else if confirming}
								<p class="meta-xs" style="color: var(--amber);">Tout revient à ce point. L'état actuel est sauvegardé d'abord : tu pourras revenir ici.</p>
								<div class="mt-1.5 flex gap-1.5">
									<button type="button" class="btn btn-primary btn-sm" disabled={busy} onclick={() => goBack(current)}>Confirmer le retour</button>
									<button type="button" class="btn btn-secondary btn-sm" onclick={() => (confirming = false)}>Annuler</button>
								</div>
							{:else}
								<button type="button" class="btn btn-secondary btn-sm" onclick={() => (confirming = true)}>Tout remettre à ce point…</button>
							{/if}
						</div>
					{/if}
				{/if}
			</aside>
		</div>
	{/if}
{/if}

<style>
	.trace {
		border-left: 1px solid var(--border-subtle);
	}
	.trace li {
		padding-left: 0.5rem;
	}
	.history-detail {
		max-height: calc(100vh - 1.5rem);
		overflow-y: auto;
	}
	.hist-action {
		flex-shrink: 0;
		cursor: pointer;
		border-radius: 0.375rem;
		padding: 0 0.375rem;
		font-size: 11px;
		color: var(--accent);
		opacity: 0;
		transition: opacity 120ms ease;
	}
	.group:hover .hist-action,
	.hist-action:focus-visible,
	.hist-action-on {
		opacity: 1;
	}
	.hist-action:hover {
		background-color: var(--surface-hover);
	}
	@media (hover: none) {
		.hist-action {
			opacity: 1;
		}
	}
</style>
