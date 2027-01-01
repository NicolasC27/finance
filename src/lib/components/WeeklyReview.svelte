<script lang="ts">
	import { modal } from '$lib/actions/modal';
	import { categorize, getCategory } from '$lib/categories';
	import { formatDateShort } from '$lib/format';
	import { inboxCount } from '$lib/inbox.svelte';
	import { listLabel } from '$lib/merchantSearch';
	import { todayIso } from '$lib/rangeCalendar';
	import { navigate } from '$lib/router.svelte';
	import { getSchedule } from '$lib/schedule.svelte';
	import { addDays, isInflow } from '$lib/schedule';
	import { formatEUR, sensitiveEUR } from '$lib/sensitiveFormat';
	import { budgetState } from '$lib/budget.svelte';
	import { getMerchantCategoryMap } from '$lib/store.svelte';
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { weekSpend } from '$lib/weeklyReview';
	import { isPrivateTx, PRIVATE_LABEL } from '$lib/txPrivate.svelte';
	import type { Transaction } from '$lib/types';

	/**
	 * « Revue de la semaine » (#320): five full-screen cards read like stories, moved with the arrows,
	 * a click on the right or left half, or the bars on top: the week against the usual week, the
	 * biggest spend, the category that moved, next week's debits, the decisions waiting.
	 */
	let { onClose }: { onClose: () => void } = $props();

	const today = todayIso();
	const catOf = (tx: Transaction) => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());
	const week = $derived(weekSpend(getBudgetTransactions(), catOf, today));
	const weekEnd = addDays(today, 7);
	/** Debits of the next 7 days (the expected pay and other inflows left out, like the Upcoming card). */
	const next = $derived(
		getSchedule(9)
			.filter((i) => i.date > today && i.date <= weekEnd && i.amount !== undefined && !isInflow(i))
			.sort((a, b) => a.date.localeCompare(b.date))
	);
	const nextTotal = $derived(next.reduce((a, i) => a + (i.amount ?? 0), 0));
	const waiting = $derived(inboxCount());
	const delta = $derived(week.usual > 0 ? (week.total - week.usual) / week.usual : null);
	const maxDay = $derived(Math.max(1, ...week.days.map((d) => d.amount)));
	const weekday = (d: string) => new Intl.DateTimeFormat('fr-FR', { weekday: 'narrow', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));

	const COUNT = 5;
	let step = $state(0);
	const go = (k: number) => {
		if (step + k >= COUNT) return onClose();
		step = Math.max(0, step + k);
	};

	function onKey(e: KeyboardEvent) {
		if (e.key === 'ArrowRight') {
			e.preventDefault();
			go(1);
		} else if (e.key === 'ArrowLeft') {
			e.preventDefault();
			go(-1);
		}
	}
</script>

<svelte:window onkeydown={onKey} />

<div class="review-overlay fixed inset-0 z-50 flex items-center justify-center p-4" role="presentation">
	<div class="review" role="dialog" aria-modal="true" aria-label="Revue de la semaine" use:modal={{ onEscape: onClose }}>
		<div class="bars" aria-hidden="true">
			{#each Array.from({ length: COUNT }, (_, i) => i) as i (i)}<button type="button" tabindex="-1" class="seg" class:done={i < step} class:now={i === step} onclick={() => (step = i)} aria-label="Carte {i + 1}"></button>{/each}
		</div>
		<button type="button" class="close" aria-label="Fermer" onclick={onClose}>×</button>
		<p class="kicker">Revue de la semaine · du {formatDateShort(week.from)} au {formatDateShort(week.to)}</p>

		<div class="card-body" aria-live="polite">
			{#if step === 0}
				<p class="label">Dépensé cette semaine</p>
				<p class="big tabular">{formatEUR(week.total)}</p>
				{#if delta !== null}
					<p class="line" style={delta > 0.15 ? 'color: var(--amber);' : ''}>{Math.abs(delta) < 0.05 ? 'Comme une semaine habituelle' : `${delta > 0 ? '+' : '−'}${Math.round(Math.abs(delta) * 100)} % par rapport à ta semaine habituelle`} <span class="soft">({formatEUR(week.usual)})</span></p>
				{/if}
				<div class="days" aria-hidden="true">
					{#each week.days as d (d.date)}
						<span class="day"><span class="col" style="height: {Math.max(3, (d.amount / maxDay) * 100)}%;" class:today={d.date === today}></span><span class="wd">{weekday(d.date)}</span></span>
					{/each}
				</div>
			{:else if step === 1}
				<p class="label">La plus grosse dépense</p>
				{#if week.biggest}
					{@const c = getCategory(catOf(week.biggest.tx))}
					<p class="big tabular">{formatEUR(week.biggest.amount)}</p>
					<p class="line">{isPrivateTx(week.biggest.tx) ? PRIVATE_LABEL : listLabel(week.biggest.tx)}</p>
					<p class="soft">{formatDateShort(week.biggest.tx.booking_date)} · <span style="color: {c.color};">●</span> {c.label}</p>
				{:else}
					<p class="line">Aucune dépense cette semaine.</p>
				{/if}
			{:else if step === 2}
				<p class="label">La catégorie qui bouge</p>
				{#if week.drift}
					{@const c = getCategory(week.drift.id)}
					<p class="big"><span style="color: {c.color};">●</span> {c.label}</p>
					<p class="line tabular">{formatEUR(week.drift.amount)} cette semaine <span class="soft">· {week.drift.usual > 0 ? `${formatEUR(week.drift.usual)} d’habitude` : 'presque rien d’habitude'}</span></p>
				{:else}
					<p class="big">Rien ne dérape</p>
					<p class="line soft">Aucune catégorie au-dessus de sa semaine habituelle.</p>
				{/if}
			{:else if step === 3}
				<p class="label">La semaine prochaine</p>
				{#if next.length}
					<p class="big tabular">{sensitiveEUR(nextTotal)}</p>
					<ul class="list">
						{#each next.slice(0, 5) as i (i.id)}<li><span>{formatDateShort(i.date)} · {i.label}</span><span class="tabular">{i.sensitive ? sensitiveEUR(i.amount ?? 0) : formatEUR(i.amount ?? 0)}</span></li>{/each}
						{#if next.length > 5}<li class="soft">et {next.length - 5} autre{next.length - 5 > 1 ? 's' : ''}</li>{/if}
					</ul>
				{:else}
					<p class="big">Rien de prévu</p>
					<p class="line soft">Aucun prélèvement attendu d’ici 7 jours.</p>
				{/if}
			{:else}
				<p class="label">À décider</p>
				{#if waiting}
					<p class="big tabular">{waiting}</p>
					<p class="line">décision{waiting > 1 ? 's' : ''} en attente : opérations à trier, achats à préciser, montants inhabituels…</p>
					<button type="button" class="btn btn-primary btn-sm mt-4" onclick={() => { onClose(); navigate('/trier'); }}>Ouvrir « À traiter »</button>
				{:else}
					<p class="big">Tout est à jour ✓</p>
					<p class="line soft">Rien n’attend de décision. Bonne semaine.</p>
				{/if}
			{/if}
		</div>

		<button type="button" class="nav prev" aria-label="Carte précédente" disabled={step === 0} onclick={() => go(-1)}></button>
		<button type="button" class="nav next" aria-label={step === COUNT - 1 ? 'Terminer' : 'Carte suivante'} onclick={() => go(1)}></button>
		<p class="hint">← → ou clic à droite / à gauche · Échap pour fermer</p>
	</div>
</div>

<style>
	.review-overlay {
		background-color: rgba(0, 0, 0, 0.55);
		backdrop-filter: blur(3px);
	}
	.review {
		position: relative;
		display: flex;
		flex-direction: column;
		width: min(100%, 420px);
		height: min(92vh, 640px);
		padding: 18px 24px 16px;
		border-radius: 20px;
		background: linear-gradient(160deg, color-mix(in srgb, var(--accent) 14%, var(--surface)) 0%, var(--surface) 55%);
		box-shadow: var(--shadow-soft);
		overflow: hidden;
	}
	.bars {
		display: flex;
		gap: 4px;
	}
	.seg {
		flex: 1;
		height: 3px;
		border-radius: 999px;
		background-color: var(--chart-spend-soft);
		cursor: pointer;
	}
	.seg.done,
	.seg.now {
		background-color: var(--accent);
	}
	.close {
		position: absolute;
		top: 14px;
		right: 16px;
		z-index: 2;
		font-size: 22px;
		line-height: 1;
		color: var(--text-2);
		cursor: pointer;
	}
	.kicker {
		margin-top: 14px;
		font-size: 11px;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--text-2);
	}
	.card-body {
		position: relative;
		z-index: 1;
		display: flex;
		flex: 1;
		flex-direction: column;
		justify-content: center;
		pointer-events: none;
	}
	.card-body :global(button) {
		pointer-events: auto;
		align-self: flex-start;
	}
	.label {
		font-size: 13px;
		color: var(--text-2);
	}
	.big {
		margin-top: 6px;
		font-family: var(--font-serif, inherit);
		font-size: 40px;
		line-height: 1.1;
	}
	.line {
		margin-top: 10px;
		font-size: 15px;
	}
	.soft {
		color: var(--text-2);
	}
	.days {
		display: flex;
		align-items: flex-end;
		gap: 8px;
		height: 120px;
		margin-top: 28px;
	}
	.day {
		display: flex;
		flex: 1;
		flex-direction: column;
		align-items: center;
		justify-content: flex-end;
		gap: 6px;
		height: 100%;
	}
	.col {
		width: 100%;
		border-radius: 4px 4px 0 0;
		background-color: var(--chart-spend);
	}
	.col.today {
		background-color: var(--chart-focus);
	}
	.wd {
		font-size: 11px;
		color: var(--text-2);
	}
	.list {
		margin-top: 14px;
		font-size: 13px;
	}
	.list li {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		padding: 5px 0;
		border-bottom: 1px solid var(--border-subtle);
	}
	.nav {
		position: absolute;
		top: 60px;
		bottom: 40px;
		width: 50%;
		cursor: pointer;
	}
	.nav.prev {
		left: 0;
		cursor: w-resize;
	}
	.nav.next {
		right: 0;
		cursor: e-resize;
	}
	.nav:disabled {
		cursor: default;
	}
	.hint {
		font-size: 11px;
		color: var(--text-3, var(--text-2));
		text-align: center;
	}
</style>
