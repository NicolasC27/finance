<script lang="ts">
	import PageHeader from '$lib/components/PageHeader.svelte';
	import BalanceForecastCard from '$lib/components/BalanceForecastCard.svelte';
	import { forecastPrefs, getBalanceForecast, getDailySpendEstimate, setForecastSpend } from '$lib/balanceForecast.svelte';
	import { acknowledgeAnomaly, anomalyOfSeries, getPendingAnomalies, isAnomalySeen } from '$lib/anomaly.svelte';
	import { deviationText } from '$lib/anomaly';
	import Caption from '$lib/components/Caption.svelte';
	import { scheduleCaption } from '$lib/captions';
	import ScheduleMark from '$lib/components/ScheduleMark.svelte';
	import { segmented } from '$lib/actions/segmented';
	import { formatDate, formatDateShort, formatEUR, formatMonth, sensitiveEUR } from '$lib/format';
	import {
		addDays,
		daysBetween,
		GROUP_ORDER,
		groupColor,
		groupLabel,
		isBusinessDay,
		isDoubtful,
		isOutflow,
		monthlyCharges,
		scheduleChanges,
		scheduleGroup,
		scheduleTotal,
		type ScheduleChange,
		type ScheduleGroup,
		type ScheduleItem
	} from '$lib/schedule';
	import { getDataEnd, getExpectedPay, getMonthSchedule, getNetPay, getOverdue, getSchedule, getScheduleFrom, getSeriesFacts, getTentativeDeadlines } from '$lib/schedule.svelte';
	import { isPayPeriods, nextPeriodKeyOf, periodBoundsOf, periodKeyOf } from '$lib/period.svelte';
	import { navigate, pageSnapshot } from '$lib/router.svelte';
	import { uiState } from '$lib/ui.svelte';
	import { contextActions, type MenuInput } from '$lib/contextMenu.svelte';
	import { isComputedEntry, isPending } from '$lib/data';
	import { normalizeLabel } from '$lib/forecast';
	import { latestMerchantQuery } from '$lib/merchantSearch';
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { todayIso } from '$lib/rangeCalendar';
	import { stripBalance, stripLevel } from '$lib/scheduleStrip';

	/**
	 * Schedule, one month at a glance. Header: the fixed charges brought back to one month (share of
	 * the usual net pay when that pay is reliable) and what is left to leave the account this month.
	 * « Mois type »: the days of the month as one strip, every deadline on its business day in the
	 * colour of its group (plain once on the statements, hatched while only expected), income as a
	 * « + », a cursor on today, the day's total and deadlines in the tooltip. Over it, the projected
	 * balance from today to the eve of the pay (the series of « Solde prévu », on a scale from zero).
	 * The strip and the lists answer each other: a day under the mouse lights its rows, a row under
	 * the mouse or the keyboard lights its day and moves the balance tag onto it. Below, « Ce
	 * mois » (late debits first, then what is still to come; the part of the month gone by takes the
	 * height left under it, never more) and either « Mois prochain » or, over
	 * 12 months, only « Ce qui change »: late, new, stopped, price steps, yearly and one-off
	 * deadlines, last instalments. Group chips filter the lists and give each group's € per month.
	 * Right click on a deadline: the operations of its merchant (direct debits), its group alone. A
	 * deadline below the reliability bar is listed muted with its amount dashed, the reason in its
	 * tooltip. The next pay date (when reliably detected) marks the strip.
	 */
	const payday = $derived(getExpectedPay()?.date ?? null);
	/** Projected balance (« Solde prévu ») and the fixed charges whose last amount is unusual, not acknowledged yet. */
	const forecast = $derived(getBalanceForecast());
	const unusual = $derived(getPendingAnomalies());

	type Horizon = 'month' | 'year';
	const HORIZONS: [Horizon, string, string][] = [
		['month', 'Ce mois', 'Ce mois et le mois prochain'],
		['year', '12 mois', 'Ce mois, puis seulement ce qui change sur 12 mois']
	];

	let horizon = $state<Horizon>('month');
	let group = $state<ScheduleGroup | 'all'>('all');

	/** Back, Forward and a reload keep the horizon and the group chosen. */
	pageSnapshot(
		'schedule',
		() => ({ horizon, group }),
		(snap) => {
			if (HORIZONS.some(([h]) => h === snap.horizon)) horizon = snap.horizon;
			if (snap.group === 'all' || GROUP_ORDER.includes(snap.group)) group = snap.group;
		}
	);

	const from = $derived(getScheduleFrom());
	const today = todayIso();
	const periodKey = $derived(from ? periodKeyOf(from) : '');
	const monthStart = $derived(periodKey ? periodBoundsOf(periodKey)[0] : '');
	const nextKey = $derived(periodKey ? nextPeriodKeyOf(periodKey) : '');
	const nextStart = $derived(nextKey ? periodBoundsOf(nextKey)[0] : '');
	const afterNext = $derived(nextKey ? periodBoundsOf(nextPeriodKeyOf(nextKey))[0] : '');
	const upcoming = $derived(getSchedule());
	const overdue = $derived(getOverdue());
	const charges = $derived(monthlyCharges(upcoming));
	const netPay = $derived(getNetPay());
	const share = $derived(netPay ? Math.round((charges.total / netPay) * 100) : null);
	const changes = $derived(from ? scheduleChanges([...overdue, ...upcoming], getSeriesFacts(), from, addDays(from, 365)) : []);

	const inGroup = (i: ScheduleItem) => group === 'all' || scheduleGroup(i) === group;
	const tentative = $derived(getTentativeDeadlines());
	/** Deadlines of [a, b) with the tentative ones slotted in by date (shown muted, left out of every total). */
	const between = (a: string, b: string) => [...upcoming, ...tentative].filter((i) => i.date >= a && i.date < b).sort((x, y) => x.date.localeCompare(y.date));
	const thisMonth = $derived([...overdue, ...between('', nextStart)].filter(inGroup));
	const nextMonth = $derived(between(nextStart, afterNext).filter(inGroup));
	const shownChanges = $derived(changes.filter((c) => inGroup(c.item)));
	const left = $derived([...overdue, ...upcoming.filter((i) => i.date < nextStart)].filter(isOutflow));
	/** Part of the month gone by (on the statements, or its date passed), the latest first. */
	const gone = $derived(
		getMonthSchedule()
			.filter((i) => (i.done || i.date < from) && !i.overdue && i.date >= monthStart && i.date < nextStart && inGroup(i))
			.sort((x, y) => y.date.localeCompare(x.date))
	);

	const groups = $derived.by(() => {
		const present = new Set<ScheduleGroup>([...overdue, ...between('', afterNext), ...changes.map((c) => c.item)].map(scheduleGroup));
		return GROUP_ORDER.filter((g) => present.has(g) || g === group);
	});

	const anySensitive = (items: readonly ScheduleItem[]) => items.some((i) => i.sensitive && i.amount !== undefined);
	const eur = (n: number, sensitive: boolean) => (sensitive ? sensitiveEUR(n) : formatEUR(n));
	const totalText = (items: readonly ScheduleItem[]) => eur(scheduleTotal(items), anySensitive(items));
	const money = (i: ScheduleItem) => (i.amount === undefined ? '' : `${i.kind === 'income' ? '+ ' : ''}${i.estimate ? '≈ ' : ''}${eur(i.amount, !!i.sensitive)}`);
	const chargesSensitive = $derived(anySensitive(upcoming.filter((i) => i.cadence && isOutflow(i))));

	const weekday = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
	const calendarName = (d: string) => new Date(`${d.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
	/** « novembre 2026 », or « la paie du 29 oct. » when the budget runs from pay to pay. */
	const monthName = (d: string) => (isPayPeriods() ? formatMonth(periodKeyOf(d)).replace(/^Paie/, 'la paie') : calendarName(d));
	const daysTo = (d: string) => daysBetween(today, d);
	const inDays = (n: number) => (n === 0 ? "aujourd'hui" : n === 1 ? 'demain' : `dans ${n} j`);
	const pct = (n: number) => `${n > 0 ? '+' : '−'}${Math.abs(n).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
	/** Magazine caption under the typical month (#229). */
	const scheduleText = $derived(from ? scheduleCaption({ monthName: monthName(from).replace(/ \d{4}$/, ''), charges: charges.total, left: scheduleTotal(left), count: left.length, overdue: overdue.length, payShare: share }) : null);
	const CADENCE_TEXT: Record<string, string> = { hebdomadaire: 'chaque semaine', mensuelle: 'chaque mois', trimestrielle: 'chaque trimestre', annuelle: 'une fois par an' };

	/** Labels carried by two commitments or more (two lines of one provider): their tooltips tell them apart. */
	const twins = $derived.by(() => {
		const bySeries = new Map<string, string>();
		for (const i of [...overdue, ...upcoming]) if (i.series) bySeries.set(i.series, i.label);
		const count = new Map<string, string[]>();
		for (const [s, label] of bySeries) count.set(label, [...(count.get(label) ?? []), s]);
		return new Map([...count].filter(([, s]) => s.length > 1));
	});

	/** Change carried by a deadline of the month bands: price step or new commitment of its series, yearly, last instalment. */
	const changeBySeries = $derived(new Map(changes.filter((c) => c.kind === 'price' || c.kind === 'new').map((c) => [c.item.series, c])));
	function tag(i: ScheduleItem): { text: string; warn?: boolean } | null {
		if (i.overdue) return { text: 'en retard', warn: true };
		if (i.tentative) return { text: 'nouveau' };
		const a = i.series ? anomalyOfSeries(i.series) : null;
		if (a) return { text: deviationText(a.deviation), warn: !isAnomalySeen(a) };
		const c = i.series ? changeBySeries.get(i.series) : undefined;
		if (c?.kind === 'price' && c.was) return { text: pct(((c.item.amount! - c.was) / c.was) * 100), warn: c.item.amount! > c.was };
		if (c?.kind === 'new') return { text: 'nouveau' };
		if (i.final) return { text: 'dernière' };
		if (i.cadence === 'annuelle') return { text: 'annuel' };
		if (i.cadence === 'trimestrielle') return { text: 'trimestriel' };
		return null;
	}

	/** Tooltip of a deadline: its label, then group, rhythm and the facts behind it. */
	function tip(i: ScheduleItem, change?: ScheduleChange): string {
		const g = scheduleGroup(i);
		const parts = [groupLabel(g) + (i.cadence ? `, ${CADENCE_TEXT[i.cadence]}` : '')];
		if (i.overdue) parts.push(`attendu le ${formatDate(i.date)}, absent des relevés jusqu'au ${formatDate(getDataEnd())}`);
		if (change?.kind === 'price' && change.was) parts.push(`${formatEUR(change.was)} → ${formatEUR(change.item.amount!)} depuis le ${formatDate(change.item.date)}`);
		if (change?.kind === 'new') parts.push(`premier prélèvement le ${formatDate(change.item.date)}`);
		if (change?.kind === 'ended') parts.push(`plus prélevé depuis le ${formatDate(change.item.date)}`);
		if (change?.later?.length) parts.push(`puis ${change.later.map((d) => formatDateShort(d)).join(', ')}`);
		if (i.seen) parts.push(`dernier : ${eur(i.seen.amount, !!i.sensitive)} le ${formatDate(i.seen.date)}${i.seen.count ? ` · ${i.seen.count} prélèvements` : ''}`);
		const a = i.series ? anomalyOfSeries(i.series) : null;
		if (a) parts.push(`montant inhabituel : ${formatEUR(a.amount)} au lieu de ~${formatEUR(a.usual)} d'habitude sur ${a.count} prélèvements${isAnomalySeen(a) ? ' (vu)' : ''}`);
		if (i.detail && i.detail !== i.cadence) parts.push(i.detail);
		if (i.series && twins.has(i.label)) parts.push(`libellé ${i.series.replace(/^debit:/, '')}`);
		if (i.doubt) parts.push(i.doubt);
		if (i.estimate) parts.push(i.estimate);
		if (i.done) parts.push('passé, au relevé');
		else if (i.date < from && !i.overdue) parts.push(`date passée, relevé arrêté au ${formatDate(getDataEnd())}`);
		const n = daysTo(i.date);
		const when = i.overdue || n < 0 ? '' : ` · ${inDays(n)}`;
		return `${i.label}${when}\n${parts.join(' · ')}`;
	}

	/** Strip of the month: each day, its deadlines, its total; weekends and holidays tinted. */
	const monthItems = $derived(getMonthSchedule());
	const stripDays = $derived.by(() => {
		if (!monthStart) return [];
		const length = daysBetween(monthStart, nextStart);
		const byDay = new Map<string, ScheduleItem[]>();
		for (const i of monthItems) byDay.set(i.date, [...(byDay.get(i.date) ?? []), i]);
		return Array.from({ length }, (_, k) => {
			const date = addDays(monthStart, k);
			const items = byDay.get(date) ?? [];
			const debits = items.filter((i) => isOutflow(i) && i.amount);
			return { date, items, debits, income: items.some((i) => i.kind === 'income'), total: scheduleTotal(items.filter(isOutflow)), off: !isBusinessDay(date) };
		});
	});
	const stripMax = $derived(Math.max(1, ...stripDays.map((d) => d.total)));
	const barShare = (total: number) => Math.round(Math.sqrt(total / stripMax) * 100);
	/** Projected balance over the strip: the series of « Solde prévu », from today to the eve of the pay. */
	const balance = $derived(forecast && stripDays.length ? stripBalance(stripDays.map((d) => d.date), forecast) : null);
	function dayTip(d: (typeof stripDays)[number], k: number): string {
		const head = `${formatDate(d.date)}${d.total ? ` · ${totalText(d.items.filter(isOutflow))}` : ''}`;
		const after = balance?.values[k];
		const tail = after == null ? '' : `\nSolde prévu en fin de journée : ${sensitiveEUR(after)}`;
		if (!d.items.length) return (d.off ? `${head}\nJour non ouvré : les prélèvements passent le jour ouvré suivant` : head) + tail;
		if (d.items.length === 1) return `${formatDate(d.date)} · ${d.items[0]!.label}${d.items[0]!.amount !== undefined ? ` ${money(d.items[0]!)}` : ''}${d.items[0]!.overdue ? ' (en retard)' : ''}${tail}`;
		const lines = d.items.map((i) => `${i.label}${i.amount !== undefined ? ` ${money(i)}` : ''}${i.overdue ? ' (en retard)' : i.done ? ' (passé)' : ''}`);
		return `${head}\n${lines.join(' · ')}${tail}`;
	}

	/**
	 * Day under the hand, from the strip or from a row (mouse or keyboard focus). Read by the class
	 * of the days and rows and by the balance tag only: no list or total is computed from it.
	 */
	let lit = $state<string | null>(null);
	/** The part of the month gone by stays folded to one line until asked for. */
	let goneOpen = $state(false);
	const inStrip = (date: string) => date >= monthStart && date < nextStart;
	const dateUnder = (e: Event) => (e.target as Element).closest<HTMLElement>('[data-date]')?.dataset.date ?? null;
	function lightRow(e: Event) {
		lit = dateUnder(e);
	}
	const lightDay = lightRow;
	function unlight() {
		lit = null;
	}
	/**
	 * Marks of the balance line: its end (where the line is named) and the knob, which slides onto
	 * the day in focus when the line covers it; that day's balance is then written on the day axis,
	 * under the mouse, where the tooltip never comes.
	 */
	const balanceMarks = $derived.by(() => {
		if (!balance) return null;
		const share = (n: number) => ((n / stripDays.length) * 100).toFixed(2);
		const level = (v: number) => (stripLevel(balance, v) * 100).toFixed(2);
		const end = balance.values[balance.last]!;
		const k = lit && inStrip(lit) ? daysBetween(monthStart, lit) : -1;
		const on = k >= balance.first && k <= balance.last;
		const value = on ? balance.values[k]! : end;
		return { end: { x: share(balance.last + 1), y: level(end) }, knob: { x: share(on ? k + 0.5 : balance.last + 1), y: level(value) }, day: on ? { x: share(k + 0.5), number: Number(lit!.slice(8)), value } : null };
	});

	/**
	 * Search listing the operations of a detected direct debit: its series (`debit:<key>`) carries
	 * the grouping key of its occurrences, and the search of the latest one is found in it, unlike its
	 * short name (« Streamflix Com » for « PRLV SEPA STREAMFLIX.COM »). Its name when none is left.
	 */
	function debitQuery(i: ScheduleItem): string {
		const key = i.series!.slice('debit:'.length);
		return latestMerchantQuery(getBudgetTransactions().filter((t) => !isPending(t) && !isComputedEntry(t) && normalizeLabel(t) === key)) || i.label;
	}

	/** Right-click entries of a deadline; the group toggles back to the whole list. */
	function itemActions(i: ScheduleItem): MenuInput[] {
		const g = scheduleGroup(i);
		const a = i.series ? anomalyOfSeries(i.series) : null;
		return [
			!!a && !isAnomalySeen(a) && { label: `Montant inhabituel vu (${formatEUR(a.amount)})`, onSelect: () => acknowledgeAnomaly(a) },
			!!i.series?.startsWith('debit:') && {
				label: 'Voir les opérations de ce marchand',
				onSelect: () => {
					uiState.txSearch = debitQuery(i);
					navigate('/transactions');
				}
			},
			group === g ? { label: 'Afficher tous les groupes', onSelect: () => (group = 'all') } : { label: `Filtrer ce groupe (${groupLabel(g)})`, onSelect: () => (group = g) }
		];
	}

	const CHANGE_TEXT: Record<ScheduleChange['kind'], string> = { overdue: 'en retard', price: '', new: 'nouveau', ended: 'plus prélevé', end: 'dernière', yearly: 'annuel', quarterly: 'trimestriel', oneoff: '' };
</script>

{#snippet row(i: ScheduleItem, showDate: boolean, change?: ScheduleChange)}
	{@const g = scheduleGroup(i)}
	{@const n = daysTo(i.date)}
	{@const t = change ? (change.kind === 'price' && change.was ? { text: pct(((i.amount! - change.was) / change.was) * 100), warn: i.amount! > change.was } : CHANGE_TEXT[change.kind] ? { text: CHANGE_TEXT[change.kind], warn: change.kind === 'overdue' } : null) : tag(i)}
	<li class="row" class:doubtful={isDoubtful(i)} class:ended={change?.kind === 'ended'} class:lit={lit === i.date} data-date={inStrip(i.date) ? i.date : undefined} use:contextActions={() => itemActions(i)}>
		<a href={i.href} class="flex items-center gap-3 px-4 py-1.5 select-none hover:bg-[var(--surface-hover)]" title={tip(i, change ?? (i.series ? changeBySeries.get(i.series) : undefined))}>
			<span class="flex w-36 shrink-0 items-baseline gap-1.5 whitespace-nowrap tabular {i.overdue || n === 0 ? 'font-medium' : n <= 7 ? '' : 'text-secondary'}">
				{#if showDate}
					<span>{change || i.overdue ? formatDateShort(i.date) : weekday(i.date)}</span>
					{#if !change && !i.overdue && n >= 0 && n <= 7}<span class="meta-xs">{inDays(n)}</span>{/if}
				{/if}
			</span>
			<ScheduleMark group={g} size={22} label={i.series?.startsWith('debit:') ? i.label : ''} />
			<span class="min-w-0 flex-1 truncate">{i.label}</span>
			{#if t}<span class="meta-xs shrink-0 tabular" style={t.warn ? 'color: var(--amber);' : ''}>{t.text}</span>{/if}
			<span class="row-amount tabular min-w-20 shrink-0 whitespace-nowrap text-right font-medium" style={i.kind === 'income' ? 'color: var(--gain);' : undefined}>{money(i)}</span>
		</a>
	</li>
{/snippet}

{#snippet band(title: string, hint: string, items: readonly ScheduleItem[], empty: string)}
	<section>
		<h2 class="flex items-baseline justify-between gap-3 border-b px-4 py-1.5" style="border-color: var(--border-subtle);" title={hint}>
			<span class="label-plain" style="color: var(--text);">{title}</span>
			{#if items.some((i) => i.amount !== undefined && isOutflow(i) && !i.tentative)}<span class="tabular text-[11px] font-medium">{totalText(items.filter(isOutflow))}</span>{/if}
		</h2>
		{#if items.length}
			<ul class="rows divide-y divide-[var(--border-subtle)] text-[12px]">
				{#each items as i, k (i.id)}
					{@render row(i, k === 0 || items[k - 1]!.date !== i.date || !!items[k - 1]!.overdue !== !!i.overdue)}
				{/each}
			</ul>
		{:else}
			<p class="meta-xs px-4 py-2">{empty}</p>
		{/if}
	</section>
{/snippet}

<PageHeader title="Échéancier" sentence={scheduleText}>
	{#snippet tools()}
		<div class="flex items-center gap-1" role="group" aria-label="Horizon" use:segmented>
			{#each HORIZONS as [h, label, hint] (h)}
				<button type="button" class="chip cursor-pointer {horizon === h ? 'chip-accent' : 'chip-muted'}" aria-pressed={horizon === h} title={hint} onclick={() => (horizon = h)}>{label}</button>
			{/each}
		</div>
	{/snippet}
</PageHeader>

{#if !from}
	<p class="card p-4 text-[13px] text-secondary">Importe un relevé pour voir les échéances à venir.</p>
{:else}
	<!-- Mois type: the two figures, then the month as one strip -->
	<section class="card mb-3 flex flex-col gap-4 p-4 md:flex-row md:items-stretch" aria-label="Mois type">
		<div class="flex shrink-0 gap-6 md:w-[17rem] md:flex-col md:justify-between md:gap-3">
			<div title="Prélèvements, loyer et crédits qui reviennent, ramenés à un mois — Annuel ÷ 12, trimestriel ÷ 3{netPay ? ` · paie nette habituelle ${formatEUR(netPay)}` : ''}">
				<p class="meta-xs">Charges fixes / mois</p>
				<p class="mt-1 flex items-baseline gap-2">
					<span class="amount-md tabular">{eur(charges.total, chargesSensitive)}</span>
					{#if share !== null}<span class="meta-xs tabular">{share} % de la paie</span>{/if}
				</p>
			</div>
			<div title="Encore à passer d'ici la fin de {monthName(from)}{overdue.length ? `, dont ${overdue.length} en retard` : ''}">
				<p class="meta-xs">Reste à passer ce mois</p>
				<p class="mt-1 flex items-baseline gap-2">
					<span class="amount-md tabular">{totalText(left)}</span>
					{#if overdue.length}<span class="meta-xs tabular" style="color: var(--amber);">{overdue.length} en retard</span>{/if}
				</p>
			</div>
		</div>
		<div class="strip min-w-0 flex-1" style="--days: {stripDays.length};" role="img" aria-label="Échéances de {monthName(from)}, jour par jour{balance ? `, et solde prévu jusqu’au ${formatDate(stripDays[balance.last]!.date)}` : ''}" onpointerover={lightDay} onpointerleave={unlight}>
			{#each stripDays as d, k (d.date)}
				<div class="day" class:off={d.off} class:past={d.date < today} class:today={d.date === today} class:lit={lit === d.date} data-date={d.date} title={dayTip(d, k)}>
					<div class="bars">
						{#if d.income}<span class="plus" aria-hidden="true">+</span>{/if}
						{#if d.debits.length}
							<span class="bar" style="height: {barShare(d.total)}%;">
								{#each d.debits as i (i.id)}
									<span style="flex-grow: {i.amount}; --c: {groupColor(scheduleGroup(i))};" class:ahead={!i.done} class:late={i.overdue}></span>
								{/each}
							</span>
						{:else if d.items.length && !d.income}
							<span class="dot" style="background-color: {groupColor(scheduleGroup(d.items[0]!))};"></span>
						{/if}
					</div>
					<span class="num tabular" class:minor={Number(d.date.slice(8)) % 5 !== 0 && d.date !== today && d.date !== monthStart}>{Number(d.date.slice(8))}</span>
					{#if payday === d.date}<span class="pay" aria-label="Paie"></span>{/if}
				</div>
			{/each}
			{#if balance && balanceMarks}
				<div class="balance" class:short={balance.floor < 0} aria-hidden="true">
					<svg viewBox="0 0 {stripDays.length} 1" preserveAspectRatio="none">
						{#if balance.zero !== null}<line class="zero" x1={balance.first} x2={balance.last + 1} y1={1 - balance.zero} y2={1 - balance.zero} />{/if}
						<path class="halo" d={balance.path} />
						<path class="ink" d={balance.path} />
					</svg>
					<span class="knob" style="left: {balanceMarks.knob.x}%; bottom: {balanceMarks.knob.y}%;"></span>
					<span class="tag" style="--x: {balanceMarks.end.x}%; bottom: {balanceMarks.end.y}%;">solde prévu</span>
				</div>
				{#if balanceMarks.day}
					<span class="tag on-axis tabular" class:low={balanceMarks.day.value < 0} style="--x: {balanceMarks.day.x}%;" aria-hidden="true"><i>{balanceMarks.day.number}</i> solde <b>{sensitiveEUR(balanceMarks.day.value)}</b></span>
				{/if}
			{/if}
		</div>
	</section>
	<Caption text={scheduleText} />

	{#if forecast}
		<BalanceForecastCard {forecast} dailySpend={getDailySpendEstimate()} spend={forecastPrefs.spend} onToggleSpend={setForecastSpend} />
	{/if}

	{#if unusual.length}
		<div class="card mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2 text-[12px]" role="group" aria-label="Montants inhabituels">
			<span class="label-plain">Montant inhabituel</span>
			{#each unusual as a (a.series)}
				<span class="flex items-center gap-2" title="{a.count} prélèvements d'habitude autour de {formatEUR(a.usual)} · le dernier, le {formatDate(a.date)}, s'en écarte de {deviationText(a.deviation)}">
					<span>{a.label} : <span class="tabular font-medium">{formatEUR(a.amount)}</span> au lieu de ~{formatEUR(a.usual)} <span class="tabular" style="color: var(--amber);">{deviationText(a.deviation)}</span></span>
					<button type="button" class="chip chip-outline cursor-pointer" title="Ne plus signaler ce montant" onclick={() => acknowledgeAnomaly(a)}>Vu</button>
				</span>
			{/each}
		</div>
	{/if}

	<!-- Groups: filter of the lists and legend of the colours at once, in € per month -->
	<div class="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Groupe d'échéances">
		<button type="button" class="chip {group === 'all' ? 'chip-accent' : 'chip-outline'}" aria-pressed={group === 'all'} onclick={() => (group = 'all')}>Tout</button>
		{#each groups as g (g)}
			{@const m = charges.byGroup.get(g)}
			<button type="button" class="chip {group === g ? 'chip-accent' : 'chip-outline'}" aria-pressed={group === g} title={m ? `${groupLabel(g)} : ${formatEUR(m)} par mois` : groupLabel(g)} onclick={() => (group = group === g ? 'all' : g)}>
				<span class="h-[7px] w-[7px] rounded-full" style="background-color: {groupColor(g)};" aria-hidden="true"></span>
				{groupLabel(g)}{#if m}<span class="tabular opacity-70">{eur(m, g === 'loan')}</span>{/if}
			</button>
		{/each}
	</div>

	<div class="grid grid-cols-1 items-start gap-3 lg:grid-cols-2" role="presentation" onpointerover={lightRow} onpointerleave={unlight} onfocusin={lightRow} onfocusout={unlight}>
		<div class="card month-card overflow-hidden p-0">
			{@render band('Ce mois', `Reste de ${monthName(from)}${overdue.length ? ', les retards en tête' : ''}`, thisMonth, 'Plus rien ce mois-ci.')}
			{#if gone.length}
				<!-- The part of the month gone by: one line, opened on demand (no list scrolling inside the card) -->
				<section class="gone">
					<h2>
						<button type="button" class="gone-toggle" aria-expanded={goneOpen} title="Échéances de {monthName(from)} dont la date est passée, la plus récente en tête" onclick={() => (goneOpen = !goneOpen)}>
							<span class="label-plain">Passé · {gone.length}</span>
							<span class="meta-xs tabular">{#if gone.some((i) => i.amount !== undefined && isOutflow(i))}{totalText(gone.filter(isOutflow))}{/if}<span class="gone-chevron" class:open={goneOpen} aria-hidden="true">›</span></span>
						</button>
					</h2>
					{#if goneOpen}
						<ul class="rows gone-rows divide-y divide-[var(--border-subtle)] border-t text-[12px]" style="border-color: var(--border-subtle);">
							{#each gone as i, k (i.id)}
								{@render row(i, k === 0 || gone[k - 1]!.date !== i.date)}
							{/each}
						</ul>
					{/if}
				</section>
			{/if}
		</div>
		<div class="card overflow-hidden p-0">
			{#if horizon === 'month'}
				{@render band(isPayPeriods() ? 'Paie prochaine' : 'Mois prochain', monthName(nextStart), nextMonth, 'Aucune échéance.')}
			{:else}
				<section>
					<h2 class="flex items-baseline justify-between gap-3 border-b px-4 py-1.5" style="border-color: var(--border-subtle);" title="Seulement ce qui sort du mois habituel — Retards, nouveaux et arrêtés, hausses ou baisses de prix, annuels et ponctuels, dernières échéances">
						<span class="label-plain" style="color: var(--text);">Ce qui change · 12 mois</span>
					</h2>
					{#if shownChanges.length}
						<ul class="rows divide-y divide-[var(--border-subtle)] text-[12px]">
							{#each shownChanges as c (c.item.id)}
								{@render row(c.item, true, c)}
							{/each}
						</ul>
					{:else}
						<p class="meta-xs px-4 py-2">Rien ne change : chaque mois ressemble au précédent.</p>
					{/if}
				</section>
			{/if}
		</div>
	</div>
{/if}

<style>
	.doubtful a,
	.ended a {
		color: var(--text-secondary);
	}

	.doubtful .row-amount {
		font-weight: 400;
		text-decoration: underline dashed;
		text-underline-offset: 3px;
		text-decoration-color: var(--text-3);
	}

	.ended .row-amount {
		font-weight: 400;
		text-decoration: line-through;
		text-decoration-color: var(--text-3);
	}

	.row.lit a {
		background-color: var(--accent-soft);
		box-shadow: inset 2px 0 0 var(--accent);
	}

	.gone {
		border-top: 1px solid var(--border-subtle);
	}

	.gone-toggle {
		display: flex;
		width: 100%;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.375rem 1rem;
		cursor: pointer;
		text-align: left;
	}

	.gone-toggle:hover {
		background-color: var(--surface-hover, var(--surface-2));
	}

	.gone-toggle:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}

	.gone-chevron {
		display: inline-block;
		margin-left: 0.5rem;
		transition: transform 140ms ease;
	}

	.gone-chevron.open {
		transform: rotate(90deg);
	}

	.gone-rows :global(a) {
		color: var(--text-2);
	}

	.gone-rows .row-amount {
		font-weight: 400;
	}

	@media (prefers-reduced-motion: reduce) {
		.gone-chevron {
			transition: none;
		}
	}

	.strip {
		--top: 4px;
		--foot: 17px;
		position: relative;
		display: grid;
		grid-template-columns: repeat(var(--days), minmax(0, 1fr));
		align-items: stretch;
		container: strip / inline-size;
		min-height: 4.5rem;
	}

	/* Beside the two figures, the strip takes the height of its tile and a little of its padding */
	@media (min-width: 48rem) {
		.strip {
			margin-block: -6px;
		}
	}

	.day {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		padding-top: var(--top);
		border-radius: 4px;
	}

	.day:hover {
		background-color: var(--surface-hover);
	}

	.day.off {
		background-color: color-mix(in srgb, var(--surface-2) 70%, transparent);
	}

	.day.lit {
		background-color: var(--accent-soft);
	}

	.bars {
		display: flex;
		min-height: 0;
		width: 100%;
		flex: 1;
		flex-direction: column;
		align-items: center;
		justify-content: flex-end;
		gap: 2px;
	}

	.bar {
		display: flex;
		flex-direction: column-reverse;
		gap: 1px;
		width: min(22px, 72%);
		min-height: 4px;
		flex-shrink: 1;
		border-radius: 2px;
		overflow: hidden;
	}

	.bar > span {
		min-height: 1px;
		background-color: var(--c);
	}

	/* Expected, not on the statements yet: the group colour hatched (the app's language for what is to come) */
	.bar > span.ahead {
		background-image: repeating-linear-gradient(135deg, transparent 0 2.5px, color-mix(in srgb, var(--surface) 50%, transparent) 2.5px 4px);
	}

	.bar > span.late {
		box-shadow: inset 0 0 0 1.5px var(--amber);
	}

	.plus {
		flex-shrink: 0;
		font-size: 14px;
		font-weight: 700;
		line-height: 10px;
		color: var(--gain);
	}

	/* Projected balance: one step line over the bars, its scale from zero, a tag that follows the day in focus */
	.balance {
		position: absolute;
		inset: calc(var(--top) + 15px) 0 var(--foot) 0;
		pointer-events: none;
	}

	.balance svg {
		display: block;
		width: 100%;
		height: 100%;
		overflow: visible;
	}

	.balance path,
	.balance line {
		fill: none;
		vector-effect: non-scaling-stroke;
	}

	.balance .halo {
		stroke: var(--surface);
		stroke-width: 4;
		stroke-linejoin: round;
	}

	.balance .ink {
		stroke: var(--text);
		stroke-width: 1.5;
		stroke-linejoin: round;
	}

	.balance.short .ink {
		stroke: var(--amber);
	}

	.balance .zero {
		stroke: var(--amber);
		stroke-width: 1;
		stroke-dasharray: 3 3;
	}

	.knob {
		position: absolute;
		width: 7px;
		height: 7px;
		margin: 0 0 -3.5px -3.5px;
		border-radius: 9999px;
		background-color: var(--text);
		box-shadow: 0 0 0 1.5px var(--surface);
		transition:
			left var(--motion-fast) var(--ease-out),
			bottom var(--motion-fast) var(--ease-out);
	}

	.balance.short .knob {
		background-color: var(--amber);
	}

	.tag {
		position: absolute;
		left: clamp(2.4rem, var(--x), calc(100% - 2.4rem));
		margin-bottom: 6px;
		padding: 0 4px;
		border-radius: 3px;
		background-color: var(--surface);
		font-size: 11px;
		line-height: 14px;
		white-space: nowrap;
		color: var(--text-2);
		transform: translateX(-50%);
		pointer-events: none;
	}

	.tag.on-axis {
		left: clamp(4.2rem, var(--x), calc(100% - 4.2rem));
		bottom: 0;
		margin-bottom: 1px;
		line-height: 15px;
		box-shadow: 0 0 0 1px var(--border-subtle);
	}

	.tag i {
		font-style: normal;
		font-weight: 600;
		color: var(--accent);
	}

	.tag b {
		font-weight: 600;
		color: var(--text);
	}

	.tag.low b {
		color: var(--amber);
	}

	@media (prefers-reduced-motion: reduce) {
		.knob {
			transition: none;
		}
	}

	.dot {
		width: 6px;
		height: 6px;
		border-radius: 9999px;
	}

	.num {
		font-size: 10px;
		line-height: 1;
		padding: 4px 0 3px;
		color: var(--text-2);
	}

	@container strip (max-width: 26rem) {
		.num.minor {
			visibility: hidden;
		}
	}

	.day.past .num {
		opacity: 0.45;
	}

	.day.today .num,
	.day.lit .num {
		color: var(--accent);
		font-weight: 600;
		opacity: 1;
	}

	.day.today::before {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		left: -1px;
		width: 2px;
		border-radius: 1px;
		background-color: var(--accent);
	}

	.pay {
		position: absolute;
		bottom: -5px;
		width: 0;
		height: 0;
		border-left: 4px solid transparent;
		border-right: 4px solid transparent;
		border-bottom: 5px solid var(--gain);
	}
</style>
