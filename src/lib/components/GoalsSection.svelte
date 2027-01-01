<script lang="ts">
	import DateField from '$lib/components/DateField.svelte';
	import { goalsState, addGoal, updateGoal, removeGoal, adjustGoal, monthlyNeeded, monthlySuggested, type Goal } from '$lib/goals.svelte';
	import { uiState } from '$lib/ui.svelte';
	import { formatEUR, formatDate, formatMonth } from '$lib/format';
	import { forecastGoal, monthKeyAfter, monthsUntil, mulberry32, type GoalForecast } from '$lib/goalForecast';
	import { getSavingsHistory } from '$lib/goalForecast.svelte';
	import { todayIso } from '$lib/rangeCalendar';
	import BudgetRing from './BudgetRing.svelte';

	/**
	 * 'Objectifs' section (Budget page block): progress rings, CRUD, quick +/−. The optional parts
	 * (monthly pace, ring, quick buttons) follow the block's « Éléments affichés »; `columns` sets the
	 * cards per row (the Budget page passes container-query classes that follow the tile width).
	 * Without any goal the page mounts it only to create one (a `uiState.goalPrefill` from its menu or
	 * the Conseils card): it then shows the form alone, and `onclose` tells the page when it closes.
	 * With four complete months of savings or more, each goal says when it is reached at that
	 * rhythm (#237): the median month, the odds before the target date, and a thin band from the
	 * 10 % to the 90 % month.
	 */
	let {
		showPace = true,
		showRing = true,
		showAdjust = true,
		columns = 'sm:grid-cols-2 xl:grid-cols-4',
		onclose
	}: { showPace?: boolean; showRing?: boolean; showAdjust?: boolean; columns?: string; onclose?: () => void } = $props();

	let formOpen = $state(false);
	let editingId = $state<string | null>(null);
	let fName = $state('');
	let fTarget = $state('');
	let fDate = $state('');

	const goals = $derived(goalsState.goals);

	/** Opens the form (create or edit). */
	function openForm(goal?: Goal, prefill?: { name: string; targetAmount: number }) {
		editingId = goal?.id ?? null;
		fName = goal?.name ?? prefill?.name ?? '';
		fTarget = String(goal?.targetAmount ?? (prefill?.targetAmount || ''));
		fDate = goal?.targetDate ?? '';
		formOpen = true;
	}

	// Prefill requested from the Conseils card (savings capacity)
	$effect(() => {
		if (uiState.goalPrefill) {
			openForm(undefined, uiState.goalPrefill);
			uiState.goalPrefill = null;
		}
	});

	function saveForm() {
		const target = Number(fTarget.replace(',', '.').replace(/[^\d.]/g, ''));
		if (!fName.trim() || !Number.isFinite(target) || target <= 0) return;
		if (editingId) {
			updateGoal(editingId, { name: fName, targetAmount: target, targetDate: fDate || undefined });
		} else {
			addGoal({ name: fName, targetAmount: target, targetDate: fDate || undefined });
		}
		closeForm();
	}

	function closeForm() {
		formOpen = false;
		editingId = null;
		onclose?.();
	}

	function confirmRemove(goal: Goal) {
		if (window.confirm(`Supprimer l'objectif « ${goal.name} » ?`)) removeGoal(goal.id);
	}

	/** Progress 0..1 of a goal. */
	function ratio(goal: Goal): number {
		return goal.targetAmount > 0 ? goal.currentAmount / goal.targetAmount : 0;
	}

	const today = todayIso();
	const history = $derived(getSavingsHistory());

	/** A stable seed per goal: the card keeps its date between renders. */
	function seedOf(id: string): number {
		let h = 2166136261;
		for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
		return h >>> 0;
	}

	/** Forecast of each goal at the rhythm of the last months (null under four months of history). */
	const forecasts = $derived(new Map(goals.map((g) => [g.id, forecastGoal(g.targetAmount - g.currentAmount, history, { rng: mulberry32(seedOf(g.id)) })])));

	/** « avril 2027 » for a number of months from now. */
	function monthAfter(months: number): string {
		return formatMonth(monthKeyAfter(today, months)).toLowerCase();
	}

	/** « avr. 2027 »: the short form of the card line. */
	function monthShortAfter(months: number): string {
		return shortMonth(monthKeyAfter(today, months));
	}

	function shortMonth(key: string): string {
		return new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 15).toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' });
	}

	/** Odds before the target date in tenths, never rounded up to certainty. */
	function tenthsBefore(f: GoalForecast, targetDate: string): number {
		const chance = f.chanceWithin(monthsUntil(today, targetDate));
		return chance >= 0.995 ? 10 : Math.min(9, Math.round(chance * 10));
	}

	/** One line: when the goal is reached, and the odds before the target date when there is one. */
	function forecastText(goal: Goal, f: GoalForecast): string {
		if (f.p50 === Infinity) return `Pas atteint à ce rythme (${f.reached > 0 ? `${Math.round(f.reached * 100)} % de chances en 10 ans` : 'épargne nette négative'})`;
		const when = `Vers ${monthShortAfter(f.p50)}`;
		if (goal.targetDate) return `${when} · ${tenthsBefore(f, goal.targetDate)}/10 avant ${shortMonth(goal.targetDate.slice(0, 7))}`;
		return f.p10 === f.p90 ? when : `${when} (${monthShortAfter(f.p10)} – ${f.p90 === Infinity ? 'plus tard' : monthShortAfter(f.p90)})`;
	}

	function forecastTitle(f: GoalForecast): string {
		const spread = f.p50 === Infinity ? '' : ` — 1 chance sur 10 avant ${monthAfter(f.p10)}, 5 sur 10 avant ${monthAfter(f.p50)}, 9 sur 10 avant ${f.p90 === Infinity ? 'un horizon de 10 ans' : monthAfter(f.p90)}`;
		return `Quand l'objectif est atteint, au rythme des ${f.basis} derniers mois complets (épargne nette médiane ${formatEUR(f.median)}/mois) tirés au sort 2 000 fois${spread}. « 8/10 avant juin » : 8 tirages sur 10 y arrivent avant la date cible`;
	}

	/** Band geometry: the span in months, the 10–90 % segment and the median and target ticks, in %. */
	function band(goal: Goal, f: GoalForecast): { from: number; to: number; median: number; target: number | null } | null {
		if (f.p50 === Infinity) return null;
		const target = goal.targetDate ? monthsUntil(today, goal.targetDate) : null;
		const end = Math.max(f.p90 === Infinity ? f.p50 * 2 : f.p90, target ?? 0, 6) + 1;
		const pct = (m: number) => Math.min(100, (m / end) * 100);
		return { from: pct(f.p10), to: pct(f.p90 === Infinity ? end : f.p90), median: pct(f.p50), target: target === null ? null : pct(target) };
	}
</script>

<!-- Header: title and the '+ Objectif' action (collapsing is done by the block); pt-3 keeps it clear of the block's hover toolbar -->
<section class="pt-3">
	<div class="mb-2 flex items-center justify-between gap-3">
		<h2 class="card-title">Objectifs d'épargne{#if goals.length > 0}<span class="text-secondary tabular"> · {goals.length}</span>{/if}</h2>
		{#if goals.length > 0 && !formOpen}
			<button type="button" class="btn btn-secondary btn-sm" onclick={() => openForm()}>+ Objectif</button>
		{/if}
	</div>

	{#if formOpen}
		<!-- Create / edit form -->
		<form
			class="card fade-slide mb-4 flex flex-wrap items-end gap-3 p-4"
			style="--stagger: 0ms;"
			onsubmit={(e) => {
				e.preventDefault();
				saveForm();
			}}
		>
			<label class="min-w-36 flex-1">
				<span class="meta-xs">Nom</span>
				<input type="text" class="input-surface mt-1 w-full" placeholder="Vacances" maxlength="40" bind:value={fName} aria-label="Nom de l'objectif" />
			</label>
			<label class="w-32">
				<span class="meta-xs">Montant cible</span>
				<input type="text" inputmode="decimal" class="input-surface tabular mt-1 w-full" placeholder="2 000" bind:value={fTarget} aria-label="Montant cible (€)" />
			</label>
			<label class="w-40">
				<span class="meta-xs">Date cible (optionnel)</span>
				<DateField bind:value={fDate} label="Date cible" class="mt-1 w-full" />
			</label>
			<div class="flex gap-2">
				<button
					type="submit"
					class="btn btn-primary"
				>
					{editingId ? 'Enregistrer' : 'Créer'}
				</button>
				<button
					type="button"
					class="btn btn-secondary"
					onclick={closeForm}
				>
					Annuler
				</button>
			</div>
		</form>
	{/if}

	{#if goals.length > 0}
		<div class="grid gap-3 {columns}">
			{#each goals as goal, i (goal.id)}
				{@const done = goal.currentAmount >= goal.targetAmount}
				{@const needed = monthlyNeeded(goal)}
				{@const forecast = forecasts.get(goal.id) ?? null}
				{@const geo = !done && forecast ? band(goal, forecast) : null}
				<article class="card card-hover fade-slide p-4" style="--stagger: {i * 60}ms;">
					<div class="flex items-start justify-between gap-3">
						<div class="min-w-0">
							<p class="truncate text-sm font-medium">{goal.name}</p>
							<p class="amount-md mt-1.5">
								{formatEUR(goal.currentAmount)}
								<span class="meta-xs font-normal">/ {formatEUR(goal.targetAmount)}</span>
							</p>
							{#if showPace || done}
							<p class="meta-xs mt-2">
								{#if done}
									<span class="font-medium" style="color: var(--accent);">Objectif atteint — bravo</span>
								{:else if needed !== null}
									Il faut <span class="tabular font-medium" style="color: var(--text);">{formatEUR(needed)}/mois</span>
									d'ici le {formatDate(goal.targetDate ?? '')}
								{:else}
									Reste {formatEUR(goal.targetAmount - goal.currentAmount)} · rythme suggéré
									<span class="tabular">{formatEUR(monthlySuggested(goal))}/mois</span>
								{/if}
							</p>
							{/if}
						</div>
						{#if showRing}
							<BudgetRing ratio={ratio(goal)} color={goal.color ?? '#c9a86c'} size={48} stroke={6} delay={i * 60}>
								{`${Math.min(999, Math.round(ratio(goal) * 100))} %`}
							</BudgetRing>
						{/if}
					</div>
					{#if !done && forecast}
						<p class="meta-xs mt-2 truncate" title={forecastTitle(forecast)}>{forecastText(goal, forecast)}</p>
					{/if}
					{#if geo && forecast}
						<!-- From now to the far edge: the 10–90 % months, the median tick, the target date tick -->
						<div class="forecast-band mt-1.5" style="--goal-color: {goal.color ?? '#c9a86c'};" title={forecastTitle(forecast)} aria-hidden="true">
							<div class="forecast-range" style="left: {geo.from}%; width: {Math.max(0.8, geo.to - geo.from)}%;"></div>
							<div class="forecast-median" style="left: {geo.median}%;"></div>
							{#if geo.target !== null}
								<div class="forecast-target" style="left: {geo.target}%;"></div>
							{/if}
						</div>
					{/if}
					<!-- Quick adjustment of the saved amount -->
					<div class="mt-3 flex flex-wrap items-center gap-1.5">
						{#each showAdjust ? [-50, 10, 50, 100] : [] as delta (delta)}
							<button
								type="button"
								class="btn btn-secondary btn-sm tabular"
								style={delta > 0 ? 'color: var(--accent);' : 'color: var(--amber);'}
								aria-label="{delta > 0 ? 'Ajouter' : 'Retirer'} {Math.abs(delta)} € à {goal.name}"
								onclick={() => adjustGoal(goal.id, delta)}
							>
								{delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`}
							</button>
						{/each}
						<span class="flex-1"></span>
						<button
							type="button"
							class="press cursor-pointer text-xs text-secondary transition-colors hover:text-[var(--text)] hover:underline"
							onclick={() => openForm(goal)}
						>
							Modifier
						</button>
						<button
							type="button"
							class="press link-danger text-xs transition-colors hover:underline"
							onclick={() => confirmRemove(goal)}
						>
							Supprimer
						</button>
					</div>
				</article>
			{/each}
		</div>
	{/if}
</section>

<style>
	.forecast-band {
		position: relative;
		height: 4px;
		border-radius: 9999px;
		background-color: var(--surface-hover);
		overflow: visible;
	}

	.forecast-range {
		position: absolute;
		inset-block: 0;
		border-radius: 9999px;
		background-color: color-mix(in srgb, var(--goal-color) 45%, transparent);
	}

	.forecast-median {
		position: absolute;
		top: -2px;
		width: 2px;
		height: 8px;
		border-radius: 1px;
		transform: translateX(-50%);
		background-color: var(--goal-color);
	}

	.forecast-target {
		position: absolute;
		top: -3px;
		width: 1px;
		height: 10px;
		transform: translateX(-50%);
		background-color: var(--text);
		opacity: 0.6;
	}
</style>
