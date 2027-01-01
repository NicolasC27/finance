<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import DateField from '$lib/components/DateField.svelte';
	import { EMPTY_CRA_MONTH, absencesText, canEditDay, craBody, craHtml, halvesOf, monthDays, paintHalves, parseAbsences, workableCount, workedHalves, type CraIdentity, type CraMonth } from '$lib/cra';
	import { craIdentity, craMonth, craState, downloadCraPdf, loadCraSetup, persistCra, setCraField, setCraMonth } from '$lib/cra.svelte';
	import { todayIso } from '$lib/rangeCalendar';
	import { portageState } from '$lib/portage.svelte';
	import { formatEUR, formatMonth } from '$lib/sensitiveFormat';
	import { showToast } from '$lib/ui.svelte';

	/**
	 * Activity report (#393). The month opens fully worked: a slide across the days wipes them off
	 * or puts them back, a tap on a half changes only that half, and the absences can be typed. The
	 * calendar and the text are one state, next to the real document updating as the days change.
	 */

	const WEEK_LABELS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
	const FIELDS: { key: keyof CraIdentity; label: string }[] = [
		{ key: 'name', label: 'Nom du consultant' },
		{ key: 'initials', label: 'Initiales' },
		{ key: 'project', label: 'Projet' },
		{ key: 'client', label: 'Client' },
		{ key: 'contactName', label: 'Contact client' },
		{ key: 'contactEmail', label: 'Mail du contact' }
	];

	let month = $state(todayIso().slice(0, 7));
	let date = $state(todayIso());
	const data = $derived(craMonth(month));
	const days = $derived(monthDays(month));
	const visible = $derived(days.filter((d) => data.weekends || !d.weekend));
	const worked = $derived(workedHalves(month, data));
	const total = $derived(worked.size / 2);
	const open = $derived(workableCount(month));
	const rate = $derived(portageState.data.compte?.tjm ?? null);
	const identity = $derived(craIdentity());
	const missing = $derived(FIELDS.filter((f) => !identity[f.key]).map((f) => f.label));
	const doc = $derived({ month, data, date, identity, signature: craState.signature });

	let absences = $state('');
	let typing = $state(false);
	let unknown = $state<string[]>([]);
	let frame = $state<HTMLIFrameElement | null>(null);
	const firstPage = untrack(() => craHtml(doc));

	onMount(() => void loadCraSetup());

	$effect(() => {
		const text = absencesText(month, data);
		if (!untrack(() => typing)) {
			absences = text;
			unknown = [];
		}
	});

	function refreshPreview() {
		const body = frame?.contentDocument?.body;
		if (body) body.innerHTML = craBody(doc);
	}

	$effect(refreshPreview);

	function shift(by: number) {
		const [y, m] = month.split('-').map(Number) as [number, number];
		const next = new Date(y, m - 1 + by, 1);
		month = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
	}

	function typed() {
		const parsed = parseAbsences(absences, month);
		unknown = parsed.unknown;
		setCraMonth(month, { ...data, off: parsed.off });
	}

	interface Stroke {
		desired: boolean;
		before: CraMonth;
		origin: number;
		halfOnly: boolean;
		touched: Set<number>;
	}
	let stroke: Stroke | null = null;
	let painting = $state(false);

	const dayOf = (n: number) => days.find((d) => d.day === n);
	const editable = (n: number) => {
		const d = dayOf(n);
		return d !== undefined && canEditDay(d, data);
	};
	const paint = (halves: readonly string[], desired: boolean, save = false) => setCraMonth(month, paintHalves(month, data, halves, desired), save);

	function targetOf(el: Element | null): { day: number; half: string | null } | null {
		const tile = el?.closest<HTMLElement>('[data-day]');
		if (!tile) return null;
		return { day: Number(tile.dataset.day), half: el?.closest<HTMLElement>('[data-half]')?.dataset.half ?? null };
	}

	function startStroke(e: PointerEvent) {
		if (e.button !== 0) return;
		const target = targetOf(e.target as Element);
		if (!target || !editable(target.day)) return;
		e.preventDefault();
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		const halves = target.half ? [`${target.day}${target.half}`] : halvesOf(target.day);
		const desired = !halves.every((h) => worked.has(h));
		stroke = { desired, before: data, origin: target.day, halfOnly: target.half !== null, touched: new Set([target.day]) };
		painting = true;
		paint(halves, desired);
	}

	function moveStroke(e: PointerEvent) {
		if (!stroke) return;
		const target = targetOf(document.elementFromPoint(e.clientX, e.clientY));
		if (!target || stroke.touched.has(target.day) || !editable(target.day)) return;
		const finish = stroke.halfOnly ? halvesOf(stroke.origin) : [];
		stroke.halfOnly = false;
		stroke.touched.add(target.day);
		paint([...finish, ...halvesOf(target.day)], stroke.desired);
	}

	function endStroke() {
		if (!stroke) return;
		stroke = null;
		painting = false;
		persistCra();
	}

	function cancelStroke(e: KeyboardEvent) {
		if (e.key !== 'Escape' || !stroke) return;
		setCraMonth(month, stroke.before, false);
		stroke = null;
		painting = false;
	}

	function keyboardToggle(e: MouseEvent) {
		if (e.detail !== 0) return;
		const target = targetOf(e.target as Element);
		if (!target || !editable(target.day)) return;
		const halves = target.half ? [`${target.day}${target.half}`] : halvesOf(target.day);
		paint(halves, !halves.every((h) => worked.has(h)), true);
	}

	function reset() {
		const before = data;
		setCraMonth(month, { ...EMPTY_CRA_MONTH, weekends: data.weekends });
		showToast('Mois remis à plein', 'Annuler', () => setCraMonth(month, before));
	}

	async function generate() {
		if (await downloadCraPdf(month, date)) showToast('CRA téléchargé');
	}

	const countLabel = (n: number) => n.toLocaleString('fr-FR');
</script>

<svelte:window onkeydown={cancelStroke} />

<section class="min-h-[60vh]" aria-label="CRA">
	<PageHeader title="CRA" freshness={false} class="mb-3">
		{#snippet tools()}
			<div class="month-nav">
				<button type="button" class="nav" aria-label="Mois précédent" onclick={() => shift(-1)}>‹</button>
				<span class="tabular">{formatMonth(month)}</span>
				<button type="button" class="nav" aria-label="Mois suivant" onclick={() => shift(1)}>›</button>
			</div>
		{/snippet}
	</PageHeader>

	<div class="layout">
		<div class="card p-4">
			<div class="count">
				<strong class="tabular" data-cra-worked>{countLabel(total)}</strong>
				<span>jour{total > 1 ? 's' : ''} sur {open}</span>
				{#if rate}<em class="tabular" title="{countLabel(total)} × TJM de {formatEUR(rate)}, d’après ton dernier compte d’activité">≈ {formatEUR(total * rate)} à facturer</em>{/if}
			</div>

			<div class="heads" style="--cols: {data.weekends ? 7 : 5};" aria-hidden="true">
				{#each WEEK_LABELS.slice(0, data.weekends ? 7 : 5) as label, i (i)}<span>{label}</span>{/each}
			</div>
			<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
			<div class="cal" class:painting style="--cols: {data.weekends ? 7 : 5};" onpointerdown={startStroke} onpointermove={moveStroke} onpointerup={endStroke} onpointercancel={endStroke} onclick={keyboardToggle}>
				{#each visible as d (d.iso)}
					{@const [morning, afternoon] = halvesOf(d.day)}
					{@const am = worked.has(morning)}
					{@const pm = worked.has(afternoon)}
					{@const inert = !canEditDay(d, data)}
					<div class="tile" class:is-inert={inert} class:is-off={!am && !pm} style="grid-column: {d.weekday};" data-day={d.day}>
						<button type="button" class="num tabular" disabled={inert} aria-pressed={am && pm} aria-label="Journée du {d.day}" title={d.holiday ? 'Férié' : 'Journée entière'}>{d.day}</button>
						{#if inert}
							<span class="closed">{d.holiday ? 'férié' : ''}</span>
						{:else}
							<div class="halves">
								<button type="button" class="half" class:on={am} data-half="m" aria-pressed={am} aria-label="Matin du {d.day}" title="Matin"></button>
								<button type="button" class="half" class:on={pm} data-half="a" aria-pressed={pm} aria-label="Après-midi du {d.day}" title="Après-midi"></button>
							</div>
						{/if}
					</div>
				{/each}
			</div>

			<label class="absences">
				<span>Absences</span>
				<input bind:value={absences} oninput={typed} onfocus={() => (typing = true)} onblur={() => (typing = false)} placeholder="du 12 au 16, 24a, vendredis" autocomplete="off" spellcheck="false" lang="fr" data-cra-absences />
			</label>
			<p class="meta-xs mt-1" class:warn={unknown.length > 0}>{unknown.length > 0 ? `Pas compris : ${unknown.join(', ')}` : 'Glisse sur les jours pour les enlever ou les remettre. Une moitié de case, c’est une demi-journée.'}</p>

			<div class="row mt-3">
				<label class="check"><input type="checkbox" checked={data.weekends} onchange={(e) => setCraMonth(month, { ...data, weekends: e.currentTarget.checked })} /> Week-ends et fériés</label>
				<button type="button" class="link" onclick={reset}>Tout remettre</button>
			</div>

			<details class="infos mt-3" open={craState.loaded && missing.length > 0}>
				<summary>Mes infos{#if craState.loaded && missing.length > 0}<span class="meta-xs warn ml-1">à compléter : {missing.join(', ').toLowerCase()}</span>{/if}</summary>
				<div class="fields">
					{#each FIELDS as f (f.key)}
						<label><span class="meta-xs">{f.label}</span><input class="input-surface w-full" value={identity[f.key]} onchange={(e) => setCraField(f.key, e.currentTarget.value)} /></label>
					{/each}
				</div>
			</details>
		</div>

		<aside class="desk">
			<div class="paper">
				<iframe bind:this={frame} srcdoc={firstPage} sandbox="allow-same-origin" title="Aperçu du CRA" tabindex="-1" onload={refreshPreview}></iframe>
			</div>
			<div class="row">
				<DateField bind:value={date} label="Date du document" clearable={false} class="min-w-0 flex-1" />
				<button type="button" class="btn btn-primary btn-sm" disabled={craState.busy} onclick={generate} data-cra-generate>{craState.busy ? 'Création…' : 'Générer le PDF'}</button>
			</div>
			{#if !craState.signature && craState.loaded}<p class="meta-xs warn">Signature introuvable : le PDF sortira sans.</p>{/if}
			{#if craState.error}<p class="meta-xs warn" role="alert">{craState.error}</p>{/if}
		</aside>
	</div>
</section>

<style>
	.layout {
		display: grid;
		gap: 12px;
		align-items: start;
	}
	@media (min-width: 900px) {
		.layout {
			grid-template-columns: minmax(0, 1fr) 340px;
		}
	}
	.month-nav {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 12px;
		color: var(--text);
	}
	.nav {
		width: 24px;
		height: 24px;
		border-radius: 6px;
		color: var(--text-2);
	}
	.nav:hover {
		background: var(--surface-2);
		color: var(--text);
	}
	.count {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin-bottom: 12px;
		color: var(--text-2);
		font-size: 12px;
	}
	.count strong {
		font-family: var(--font-display, serif);
		font-size: 34px;
		font-weight: 500;
		line-height: 1;
		color: var(--text);
	}
	.count em {
		margin-left: auto;
		font-style: normal;
		color: var(--text);
	}
	.heads,
	.cal {
		display: grid;
		grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
		gap: 4px;
	}
	.heads {
		margin-bottom: 4px;
		font-size: 10px;
		text-align: center;
		color: var(--text-2);
	}
	.cal {
		touch-action: none;
		user-select: none;
	}
	.tile {
		display: grid;
		grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
		height: 54px;
		overflow: hidden;
		border-radius: 6px;
		background: color-mix(in oklab, var(--accent) 7%, transparent);
		transition: transform 110ms ease;
	}
	.painting .tile {
		cursor: grabbing;
	}
	.num {
		font-size: 13px;
		font-weight: 500;
		color: var(--text);
	}
	.halves {
		display: grid;
		grid-template-rows: 1fr 1fr;
		gap: 1px;
	}
	.half {
		background: repeating-linear-gradient(135deg, color-mix(in oklab, var(--text-2) 22%, transparent) 0 1px, transparent 1px 5px);
		transition: background-color 90ms ease;
	}
	.half.on {
		background: color-mix(in oklab, var(--accent) 62%, var(--surface));
	}
	.half:hover {
		filter: brightness(1.08);
	}
	.tile.is-off {
		background: transparent;
		box-shadow: inset 0 0 0 1px var(--border);
		transform: scale(0.97);
	}
	.tile.is-off .num {
		color: var(--text-2);
	}
	.tile.is-inert {
		background: transparent;
		box-shadow: none;
		transform: none;
		opacity: 0.55;
	}
	.closed {
		align-self: center;
		font-size: 10px;
		color: var(--text-2);
	}
	.absences {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: 10px;
		margin-top: 12px;
		font-size: 12px;
		font-weight: 500;
	}
	.absences input {
		width: 100%;
		min-width: 0;
		padding: 5px 8px;
		font-size: 13px;
		font-weight: 400;
		color: var(--text);
		background: transparent;
		border: 1px solid var(--border);
		border-radius: 6px;
	}
	.absences input:focus {
		outline: none;
		border-color: var(--accent);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		justify-content: space-between;
		gap: 10px;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 11px;
		color: var(--text-2);
	}
	.link {
		font-size: 11px;
		color: var(--text-2);
	}
	.link:hover {
		color: var(--text);
	}
	.warn {
		color: var(--amber);
	}
	.infos summary {
		font-size: 11px;
		color: var(--text-2);
		cursor: pointer;
	}
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
		gap: 8px;
		margin-top: 8px;
	}
	.desk {
		display: grid;
		gap: 10px;
	}
	.paper {
		position: relative;
		width: 340px;
		max-width: 100%;
		height: 481px;
		justify-self: center;
		overflow: hidden;
		background: #fff;
		border-radius: 2px;
		box-shadow:
			0 0 0 1px var(--border),
			4px 5px 0 color-mix(in oklab, var(--accent) 18%, transparent);
	}
	.paper iframe {
		position: absolute;
		top: 0;
		left: 0;
		width: 794px;
		height: 1123px;
		border: 0;
		pointer-events: none;
		transform: scale(0.428);
		transform-origin: 0 0;
	}
	@media (prefers-reduced-motion: reduce) {
		.tile,
		.half {
			transition: none;
		}
	}
</style>
