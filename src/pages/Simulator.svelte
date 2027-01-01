<script lang="ts">
	import PageHeader from '$lib/components/PageHeader.svelte';
	import { formatEUR, formatEURCompact } from '$lib/sensitiveFormat';
	import { goalsState } from '$lib/goals.svelte';
	import { getBudgetAverages } from '$lib/projectionBase.svelte';
	import { getBaseline, getStudyDefaults, profileState, removeScenario, saveScenario, scenariosState, setProfile } from '$lib/whatIf.svelte';
	import { goalReach, simulate, type Change, type ChangeType, type Scenario, type StudySettings } from '$lib/whatIf';
	import LoanRowEditor from '$lib/components/LoanRowEditor.svelte';
	import LoanStudyPanel from '$lib/components/LoanStudyPanel.svelte';
	import { showSuccess } from '$lib/ui.svelte';
	import { pageSnapshot } from '$lib/router.svelte';
	import { todayIso as localToday } from '$lib/rangeCalendar';
	import { segmented } from '$lib/actions/segmented';
	import SavingsPlanSimulator from '$lib/components/SavingsPlanSimulator.svelte';
	import { isRouteEnabled } from '$lib/modules.svelte';
	import { portageState } from '$lib/portage.svelte';
	import { simulatorView, type SimulatorView } from '$lib/simulatorView.svelte';
	import ProjectionChart from '$lib/components/ProjectionChart.svelte';
	import { projectionCaption } from '$lib/captions';

	/**
	 * What-if simulator: a scenario of monthly and one-off changes edited on the left, compared side
	 * by side with today's situation (monthly budget, savings rate, net worth at 5 / 10 / 20 years,
	 * savings goals) and on a 20-year chart; new loans get a full study (real cost, bank acceptance,
	 * borrowing capacity). Only saved scenarios are stored; the real data never changes.
	 * Resting on an example previews it in the table and on the chart before it is added; the year
	 * read on the chart is also the one the page sentence and the table rows speak about.
	 * With the Portage module and its documents, a « Portage salarial » view holds the savings plan
	 * simulator instead.
	 */

	const VIEWS: [SimulatorView, string, string][] = [
		['budget', 'Budget', 'Un scénario de revenus, dépenses et crédits comparé à aujourd’hui'],
		['portage', 'Portage salarial', 'Le plan d’épargne : salaire ou abondement']
	];
	const hasPortage = $derived(isRouteEnabled('/portage') && (!!portageState.data.compte || portageState.data.paies.length > 0));
	const view = $derived<SimulatorView>(hasPortage ? simulatorView.v : 'budget');

	const TYPES: { id: ChangeType; label: string; hint: string }[] = [
		{ id: 'income', label: 'Revenu', hint: '€/mois en plus (négatif = baisse)' },
		{ id: 'expense', label: 'Dépense', hint: '€/mois en plus (négatif = en moins)' },
		{ id: 'loan', label: 'Crédit', hint: 'montant emprunté' },
		{ id: 'oneoff', label: 'Ponctuel', hint: '€ dépensés une fois (négatif = reçus)' }
	];
	const PRESETS: { label: string; changes: Omit<Change, 'id'>[] }[] = [
		{ label: 'Achat immobilier', changes: [{ type: 'loan', label: 'Prêt immobilier', amount: 0, kind: 'mortgage', price: 250000, downPayment: 25000, rate: 3.4, months: 240, insurance: { mode: 'crd', rate: null }, replacesRent: true, mainResidence: true, firstTime: true }, { type: 'expense', label: 'Taxe foncière et charges', amount: 150 }] },
		{ label: 'Voiture à crédit', changes: [{ type: 'loan', label: 'Crédit auto', amount: 20000, kind: 'car', rate: 4.2, months: 60, insurance: { mode: 'none', rate: null } }, { type: 'expense', label: 'Assurance et entretien', amount: 90 }] },
		{ label: 'Déménagement', changes: [{ type: 'expense', label: 'Loyer en plus', amount: 250 }, { type: 'oneoff', label: 'Frais de déménagement', amount: 1500 }] },
		{ label: 'Baisse de revenu', changes: [{ type: 'income', label: 'Revenu en moins', amount: -300 }] },
		{ label: 'Abonnement', changes: [{ type: 'expense', label: 'Nouvel abonnement', amount: 15 }] }
	];
	const SHORT_MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
	const YEARS = 20;
	const now = new Date();

	const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2));
	const blank = (): Scenario => ({ id: newId(), name: '', changes: [] });

	let draft = $state<Scenario>(blank());
	const saved = $derived(scenariosState.list.find((s) => s.id === draft.id) ?? null);
	const dirty = $derived(!saved || JSON.stringify(saved) !== JSON.stringify($state.snapshot(draft)));

	const base = $derived(getBaseline());
	const months = $derived(getBudgetAverages().months);
	const todayIso = localToday();
	const defaults = $derived(getStudyDefaults());
	const study = $derived(profileState.study);
	const today = $derived(simulate(base, [], YEARS * 12));
	const simulateOptions = $derived({ age: study.age, rent: study.rent ?? defaults.rent, today: todayIso });
	const withScenario = $derived(simulate(base, draft.changes, YEARS * 12, simulateOptions));

	let previewed = $state<number | null>(null);
	const preview = $derived(previewed === null ? null : (PRESETS[previewed] ?? null));
	const shown = $derived(preview ? simulate(base, [...draft.changes, ...preview.changes.map((c, i) => ({ ...c, id: `preview-${i}` }))], YEARS * 12, simulateOptions) : withScenario);
	const compare = $derived(draft.changes.length > 0 || preview !== null);

	function setStudy(patch: Partial<StudySettings>) {
		setProfile(patch);
	}

	function add(type: ChangeType) {
		draft.changes.push({ id: newId(), type, label: '', amount: type === 'loan' ? 10000 : 0, ...(type === 'loan' ? { kind: 'personal' as const, rate: 5, months: 48, insurance: { mode: 'none' as const, rate: null } } : {}) });
	}
	function applyPreset(p: (typeof PRESETS)[number]) {
		previewed = null;
		draft.changes.push(...p.changes.map((c) => ({ ...c, id: newId() })));
		if (!draft.name) draft.name = p.label;
	}
	function remove(id: string) {
		draft.changes = draft.changes.filter((c) => c.id !== id);
	}
	function save() {
		if (!draft.name.trim()) draft.name = `Scénario ${scenariosState.list.length + 1}`;
		saveScenario($state.snapshot(draft));
		showSuccess('Scénario enregistré');
	}
	function load(s: Scenario) {
		draft = JSON.parse(JSON.stringify(s));
	}
	function drop() {
		removeScenario(draft.id);
		draft = blank();
	}

	/** Back, Forward and a reload reopen the saved scenario on screen (unsaved edits are not kept). */
	pageSnapshot(
		'simulator',
		() => ({ scenario: saved?.id ?? null, view: simulatorView.v }),
		(snap) => {
			if (snap.view) simulatorView.v = snap.view;
			const s = scenariosState.list.find((x) => x.id === snap.scenario);
			if (s) load(s);
		}
	);

	function dateIn(m: number): string {
		const d = new Date(now.getFullYear(), now.getMonth() + m, 15);
		return `${SHORT_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
	}
	const money = (n: number, compact = false) => (compact ? formatEURCompact(n) : formatEUR(n));
	const signed = (n: number, compact = false) => (n > 0 ? `+${money(n, compact)}` : money(n, compact));
	const pct = (n: number | null) => (n === null ? '—' : `${n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`);

	const previewRent = $derived(preview && shown.rentSaved && !withScenario.rentSaved ? `sans loyer (${formatEUR(shown.rentSaved)})` : undefined);
	const previewOneOff = $derived(preview && shown.oneOff && !withScenario.oneOff ? `ponctuel ${shown.oneOff > 0 ? formatEUR(-shown.oneOff) : signed(-shown.oneOff)}` : null);

	interface Row {
		label: string;
		a: number;
		b: number;
		good: number;
		compact: boolean;
		strong?: boolean;
		/** Horizon of a net-worth row: resting on it reads that year on the chart. */
		year?: number;
		/** What a preview counts in this row without showing its own row. */
		note?: string;
	}
	const rows = $derived<Row[]>([
		{ label: 'Revenus / mois', a: today.income, b: shown.income, good: 1, compact: false },
		{ label: 'Dépenses / mois', a: today.expenses, b: shown.expenses, good: -1, compact: false },
		{ label: 'Nouvelles mensualités', a: 0, b: shown.loanPayments, good: -1, compact: false },
		...(withScenario.rentSaved ? [{ label: 'Loyer qui disparaît', a: 0, b: shown.rentSaved, good: 1, compact: false }] : []),
		{ label: 'Épargne / mois', a: today.savings, b: shown.savings, good: 1, compact: false, strong: true, note: previewRent },
		...[5, 10, 20].map((y) => ({ label: `Patrimoine dans ${y} ans`, a: today.path[y * 12]!, b: shown.path[y * 12]!, good: 1, compact: true, year: y }))
	]);

	const goals = $derived(
		goalsState.goals
			.filter((g) => g.targetAmount > g.currentAmount)
			.slice(0, 4)
			.map((g) => ({ g, a: goalReach(g.currentAmount, g.targetAmount, today.schedule, base.realRate), b: goalReach(g.currentAmount, g.targetAmount, shown.schedule, base.realRate) }))
	);

	const yearly = (path: number[]) => Array.from({ length: YEARS + 1 }, (_, y) => path[y * 12]!);
	const seriesA = $derived(yearly(today.path));
	const seriesB = $derived(yearly(shown.path));

	let hover = $state<number | null>(null);
	const sentence = $derived(projectionCaption({ years: hover ?? YEARS, value: seriesB[hover ?? YEARS]!, gap: seriesB[hover ?? YEARS]! - seriesA[hover ?? YEARS]!, savings: compare ? null : today.savings }));
	const assumptions = $derived(
		`Moyenne de ${months} mois complets : ${formatEUR(base.income)} de revenus, ${formatEUR(base.expenses)} de dépenses.\nUne voiture ou un achat ponctuel est compté comme dépensé ; un logement acheté reste dans le patrimoine à son prix (seuls notaire et frais sont perdus).\nRien n’est modifié dans tes données : seuls les scénarios enregistrés sont gardés.`
	);
</script>

<PageHeader title="Simulateur" freshness={false} sentence={view === 'budget' ? sentence : null} sentenceTitle="Projection en euros d’aujourd’hui ; survole la courbe pour lire une autre année">
	{#snippet tools()}
		{#if hasPortage}
			<div class="flex items-center gap-1" role="group" aria-label="Simulateur" use:segmented>
				{#each VIEWS as [v, label, hint] (v)}
					<button type="button" class="chip cursor-pointer {view === v ? 'chip-accent' : 'chip-muted'}" aria-pressed={view === v} title={hint} onclick={() => (simulatorView.v = v)}>{label}</button>
				{/each}
			</div>
		{/if}
		{#if view === 'budget'}
			{#each scenariosState.list as s (s.id)}
				<button type="button" class="chip cursor-pointer {s.id === draft.id ? 'chip-accent' : 'chip-outline'}" aria-pressed={s.id === draft.id} onclick={() => load(s)}>{s.name}</button>
			{/each}
			<button type="button" class="btn btn-secondary btn-sm" onclick={() => (draft = blank())}>Nouveau scénario</button>
		{/if}
	{/snippet}
</PageHeader>

{#if view === 'portage'}
	<SavingsPlanSimulator />
{:else}
<div class="grid grid-cols-[minmax(0,1fr)] items-start gap-3 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
	<div class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
	<section class="card p-4" aria-label="Scénario">
		<div class="flex items-center gap-1.5">
			<input type="text" class="input-surface min-w-0 flex-1" placeholder="Nom du scénario" maxlength="60" bind:value={draft.name} aria-label="Nom du scénario" />
			<button type="button" class="btn btn-primary btn-sm shrink-0" disabled={!dirty || !draft.changes.length} onclick={save}>{saved ? 'Mettre à jour' : 'Enregistrer'}</button>
			{#if saved}<button type="button" class="btn btn-secondary btn-sm shrink-0" onclick={drop} title="Supprimer ce scénario enregistré">Supprimer</button>{/if}
		</div>

		<div class="mt-2 flex flex-wrap items-center gap-1.5">
			<span class="meta-xs">Exemples :</span>
			{#each PRESETS as p, i (p.label)}
				<button
					type="button"
					class="chip chip-outline cursor-pointer"
					class:is-previewed={previewed === i}
					onpointerenter={() => (previewed = i)}
					onpointerleave={() => (previewed = null)}
					onfocus={() => (previewed = i)}
					onblur={() => (previewed = null)}
					onclick={() => applyPreset(p)}>{p.label}</button
				>
			{/each}
		</div>

		{#if draft.changes.length === 0}
			<p class="meta-xs mt-3">Ajoute un changement : revenu, dépense, crédit ou montant ponctuel.</p>
		{:else}
			<ul class="mt-3 space-y-2 text-[12px]">
				{#each draft.changes as c, i (c.id)}
					{@const t = TYPES.find((x) => x.id === c.type)!}
					<li class="rounded-md p-2" style="background-color: var(--surface-2);">
						<div class="flex items-center gap-1.5">
							<span class="chip chip-muted shrink-0">{t.label}</span>
							<input type="text" class="input-surface min-w-0 flex-1 !py-0.5 text-xs" placeholder="Libellé" maxlength="60" bind:value={c.label} aria-label="Libellé" />
							<button type="button" class="meta-xs shrink-0 cursor-pointer px-1 hover:text-[var(--text)]" onclick={() => remove(c.id)} aria-label="Retirer ce changement">×</button>
						</div>
						{#if c.type === 'loan'}
							<LoanRowEditor bind:change={draft.changes[i]!} analysis={withScenario.loans.find((x) => x.loan.id === c.id)} age={study.age} endLabel={dateIn} />
						{:else}
							<div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
								<label class="flex items-center gap-1" title={t.hint}>
									<input type="number" step="any" class="input-surface tabular w-24 !px-1.5 !py-0.5 text-right text-xs" bind:value={c.amount} aria-label="Montant ({t.hint})" />
									{c.type === 'income' || c.type === 'expense' ? '€/mois' : '€'}
								</label>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		<div class="mt-3 flex flex-wrap gap-1.5">
			{#each TYPES as t (t.id)}
				<button type="button" class="btn btn-secondary btn-sm" title={t.hint} onclick={() => add(t.id)}>+ {t.label}</button>
			{/each}
		</div>
	</section>
	<p class="assumptions meta-xs" title={assumptions}>
		<span class="assumptions-key">Hypothèses</span> : moyenne de {months} mois complets · patrimoine {formatEUR(base.netWorth)} · rendement réel {base.realRate.toLocaleString('fr-FR').replace('-', '−')} %/an · euros d’aujourd’hui
	</p>
	</div>

	<div class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
		<section class="card overflow-x-auto p-4" aria-label="Comparaison">
			<table class="compare w-full text-[12px]">
				<thead>
					<tr class="meta-xs text-left">
						<th class="col-label pb-1.5 font-normal">{#if preview}<em>Aperçu : {preview.label}</em>{#if previewOneOff}{' · '}{previewOneOff}{/if}{/if}</th>
						<th class="col-figure pb-1.5 pl-3 text-right font-normal">Aujourd'hui</th>
						<th class="col-figure pb-1.5 pl-3 text-right font-normal">Avec le scénario</th>
						<th class="col-gap pb-1.5 pl-3 text-right font-normal">Écart</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-[var(--border-subtle)]">
					{#each rows as r, i (r.label)}
						{@const d = Math.round((r.b - r.a) * 100) / 100}
						<tr class:font-medium={r.strong} class:is-read={r.year !== undefined && hover === r.year} onpointerenter={r.year === undefined ? undefined : () => (hover = r.year ?? null)} onpointerleave={r.year === undefined ? undefined : () => (hover = null)}>
							<td class="py-1">{r.label}{#if r.note}<span class="meta-xs font-normal">{' · '}{r.note}</span>{/if}</td>
							<td class="tabular py-1 pl-3 text-right text-secondary">{money(r.a, r.compact)}</td>
							<td class="tabular py-1 pl-3 text-right">{money(r.b, r.compact)}</td>
							{#if compare}
								<td class="tabular py-1 pl-3 text-right" style={d === 0 ? 'color: var(--text-secondary);' : `color: ${d * r.good > 0 ? 'var(--gain)' : 'var(--amber)'};`}>{d === 0 ? '—' : signed(d, r.compact)}</td>
							{:else if i === 0}
								<td class="invite pl-3" rowspan={rows.length + 1}><p>Survole un exemple : l’écart s’écrit ici. Clique pour le garder.</p></td>
							{/if}
						</tr>
					{/each}
					<tr>
						<td class="py-1">Taux d'épargne</td>
						<td class="tabular py-1 pl-3 text-right text-secondary">{pct(today.savingsRate)}</td>
						<td class="tabular py-1 pl-3 text-right">{pct(shown.savingsRate)}</td>
						{#if compare}
							<td class="tabular py-1 pl-3 text-right text-secondary">{today.savingsRate !== null && shown.savingsRate !== null && shown.savingsRate !== today.savingsRate ? `${(shown.savingsRate - today.savingsRate).toLocaleString('fr-FR', { maximumFractionDigits: 1, signDisplay: 'always' }).replace('-', '−')} pt` : '—'}</td>
						{/if}
					</tr>
					{#if withScenario.oneOff}
						<tr>
							<td class="py-1">Ponctuel (une fois)</td>
							<td class="tabular py-1 pl-3 text-right text-secondary">—</td>
							<td class="tabular py-1 pl-3 text-right">{shown.oneOff > 0 ? formatEUR(-shown.oneOff) : signed(-shown.oneOff)}</td>
							<td></td>
						</tr>
					{/if}
				</tbody>
			</table>
			{#if goals.length}
				<h2 class="label-xs mt-3 mb-1">Objectifs d'épargne <span class="meta-xs normal-case">(toute l'épargne du mois dedans)</span></h2>
				<ul class="space-y-0.5 text-[12px]">
					{#each goals as o (o.g.id)}
						<li class="flex flex-wrap items-baseline gap-x-2">
							<span>{o.g.name}</span>
							<span class="meta-xs">{formatEURCompact(o.g.targetAmount)}</span>
							<span class="ml-auto tabular text-secondary">{o.a === null ? 'jamais à ce rythme' : dateIn(o.a)}</span>
							<span aria-hidden="true" class="meta-xs">→</span>
							<span class="tabular" style={o.a !== o.b ? `color: ${o.b === null || (o.a !== null && o.b > o.a) ? 'var(--amber)' : 'var(--gain)'};` : ''}>{o.b === null ? 'jamais à ce rythme' : dateIn(o.b)}</span>
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<section class="card p-4" aria-label="Patrimoine projeté">
			<ProjectionChart before={seriesA} after={seriesB} {compare} startYear={now.getFullYear()} bind:hover />
		</section>
	</div>
</div>

{#if withScenario.loans.length}
	<div class="mt-3">
		<LoanStudyPanel loans={withScenario.loans} {study} {defaults} oneOff={withScenario.oneOff} today={todayIso} onChange={setStudy} />
	</div>
{/if}
{/if}

<style>
	.assumptions {
		padding-inline: 4px;
		line-height: 1.45;
		text-wrap: pretty;
	}
	.assumptions-key {
		text-decoration: underline dotted;
		text-underline-offset: 3px;
		cursor: help;
	}
	.is-previewed {
		border-color: var(--accent);
		color: var(--accent);
	}
	.compare .col-label {
		max-width: 0;
		overflow: visible;
		white-space: nowrap;
	}
	.compare .col-figure {
		width: 7.75rem;
	}
	.compare .col-gap {
		width: 8.5rem;
	}
	.compare tr.is-read td {
		background-color: var(--surface-2);
	}
	.invite {
		vertical-align: middle;
	}
	.invite p {
		margin-left: auto;
		max-width: 7.2rem;
		border-left: 1px dashed var(--border);
		padding: 6px 0 6px 10px;
		font-size: 12px;
		line-height: 1.4;
		color: var(--text-2);
		text-wrap: balance;
	}
</style>
