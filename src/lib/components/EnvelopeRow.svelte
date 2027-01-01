<script lang="ts">
	import type { CategoryId } from '$lib/types';
	import { getCategory } from '$lib/categories';
	import { budgetState, setBudget, setEnvelopeMode } from '$lib/budget.svelte';
	import { carryOf } from '$lib/envelopeCarry.svelte';
	import { MODE_LABELS, type EnvelopeMode } from '$lib/envelopeCarry';
	import { averageBudget, budgetText, dragBudget, magnetize, MAX_BUDGET, parseBudgetInput, replayBudget, rulerMarks, stepBudget, STEP, transferDelta, visibleNotches, type Magnet } from '$lib/envelopeInput';
	import { dropProposed, envelopeLive, transferBudget } from '$lib/envelopeLive.svelte';
	import { cssBox, zoomFactor } from '$lib/zoom';
	import { formatEUR, formatEURCompact, formatPayDay } from '$lib/format';
	import { periodBoundsOf } from '$lib/period.svelte';
	import { isPayPeriodKey } from '$lib/period';
	import { uiState, showToast } from '$lib/ui.svelte';
	import { navigate } from '$lib/router.svelte';
	import Sparkline from './Sparkline.svelte';
	import { contextActions, type MenuInput } from '$lib/contextMenu.svelte';
	import { refundedOf } from '$lib/envelopes';

	/**
	 * One envelope of the Budget table: name, read-only usage bar, spent, the budget as a typed field,
	 * what is left, the trend. The field takes exact amounts or « +50 » / « -20 »; ↑ ↓ step on round
	 * values, Entrée validates and moves to the next envelope, Échap cancels. What is left and the bar
	 * follow the field before it is validated; a validated change gives one toast with « Annuler ».
	 * The bar is also a ruler: grabbed and moved, it scrolls under a fixed needle at 1 px = 1 €, with
	 * notches on the average, the last complete month and this month's spending. A click changes nothing.
	 * Reaching another row during the drag makes it a transfer with that envelope. While the amount
	 * changes, dots replay it on the last complete months. `reserved` (known debits still to come this
	 * month) is hatched on the bar and taken off what is left. A proposed amount waits in the field:
	 * Entrée validates it, Échap refuses it.
	 * A rolling envelope or a pot (#236) adds the carry of the previous months to what the month may
	 * spend. Right click: its operations, the budget field, the carry mode, the budget set to the
	 * month's spending.
	 * The pace of a variable envelope (`paceAt`) is drawn over the whole height of the row, so the rows
	 * of the table that share a scale (budget = full width) join into one line; a row past its budget
	 * is drawn on a longer scale and keeps a short tick of its own instead. Between the spending and
	 * that line, the margin under the pace is tinted `--gain`. On a narrow table the bar has its own
	 * line and every row keeps the tick.
	 */
	let {
		categoryId,
		spent,
		showDetail = true,
		showPercent = true,
		trend = [],
		trendMonths = [],
		showTrend = true,
		paceAt = null,
		paceShare = null,
		paceDay = 0,
		reserved = 0,
		reservedLabels = []
	}: {
		categoryId: CategoryId;
		/** Net amount spent in the selected month (negative when refunds exceed the spending). */
		spent: number;
		showDetail?: boolean;
		showPercent?: boolean;
		/** Spending of the last complete months (oldest first). */
		trend?: number[];
		/** Month keys of `trend`, named in its tooltip. */
		trendMonths?: string[];
		showTrend?: boolean;
		/** Known debits still to come this month (€) and their names. */
		reserved?: number;
		reservedLabels?: string[];
		/** Spending of an even pace at the end of today (€), null for another envelope or a finished month. */
		paceAt?: number | null;
		/** Share of the month gone by the end of today (0–1): keeps the pace on the amount being typed or dragged. */
		paceShare?: number | null;
		/** Day of the month `paceAt` stands for. */
		paceDay?: number;
	} = $props();

	const category = $derived(getCategory(categoryId));
	const storedBudget = $derived(budgetState.budgets[categoryId] ?? 0);

	let field = $state<HTMLInputElement | null>(null);
	/** What is being typed, null while the field is not being edited. */
	let draft = $state<string | null>(null);
	const typed = $derived(draft === null ? null : parseBudgetInput(draft, storedBudget));
	const invalid = $derived(draft !== null && typed === null);

	let grip = $state<HTMLDivElement | null>(null);
	/** Ruler drag under way: where it began, the value it reached, half the ruler's width. */
	let drag = $state<{ from: number; x: number; value: number; moved: boolean; halfWidth: number; magnet: string | null; to: CategoryId | null } | null>(null);
	const proposed = $derived(envelopeLive.proposal?.[categoryId]);
	const incoming = $derived(envelopeLive.change?.to === categoryId ? -envelopeLive.change.delta : 0);

	const refunded = $derived(refundedOf(spent));
	const used = $derived(Math.max(0, spent));
	const budget = $derived(drag?.moved ? drag.value : (typed ?? proposed ?? storedBudget + incoming));
	const carry = $derived(carryOf(categoryId, budgetState.selectedMonth));
	const carrying = $derived(carry.mode !== 'monthly');
	const carried = $derived(carrying ? Math.round((budget * carry.months - carry.spentBefore) * 100) / 100 : 0);
	const available = $derived(Math.round((budget + carried) * 100) / 100);
	const left = $derived(Math.round((available - used - reserved) * 100) / 100);
	const over = $derived(used > 0 && used > available);
	const percentText = $derived(available > 0 ? `${Math.round((used / available) * 100)} %` : used > 0 ? 'hors budget' : '');

	const scale = $derived(Math.max(available, used + reserved));
	const insidePct = $derived(scale > 0 ? (Math.min(used, Math.max(0, available)) / scale) * 100 : 0);
	const beyondPct = $derived(scale > 0 && used > 0 ? 100 * (used / scale) - insidePct : 0);
	/** Spending of an even pace at the end of today, on the budget as it is being set (€). */
	const pace = $derived(paceAt === null || available <= 0 ? null : paceShare === null ? paceAt : Math.round(available * paceShare * 100) / 100);
	const pacePct = $derived(pace !== null && scale > 0 ? (Math.min(pace, scale) / scale) * 100 : null);
	/** The bar is on the scale the rows share: its full width is what the month may spend. */
	const sharedScale = $derived(used + reserved <= available);
	/** What an even pace would have spent by today and this envelope has not, debits to come included (€). */
	const underPace = $derived(pace !== null ? Math.round((pace - used - reserved) * 100) / 100 : 0);
	const underPct = $derived(pacePct !== null && underPace > 0 && scale > 0 ? (underPace / scale) * 100 : 0);
	const budgetPct = $derived(scale > 0 ? (Math.min(budget, scale) / scale) * 100 : 0);
	const usedPct = $derived(scale > 0 ? (used / scale) * 100 : 0);
	const reservedPct = $derived(scale > 0 ? (reserved / scale) * 100 : 0);
	const replay = $derived((drag?.moved || draft !== null) && !carrying ? replayBudget(trend, budget) : null);

	const average = $derived(averageBudget(trend));
	const magnets = $derived(
		[
			{ amount: average ?? 0, label: 'moyenne' },
			{ amount: Math.ceil(trend.at(-1) ?? 0), label: 'mois dernier' },
			{ amount: Math.ceil(used), label: 'dépensé' }
		].filter((m: Magnet) => m.amount > 0)
	);
	const marks = $derived(drag?.moved ? rulerMarks(drag.value, drag.halfWidth) : []);
	const notches = $derived(drag?.moved ? visibleNotches(magnets, drag.value, drag.halfWidth) : []);
	const delta = $derived(drag ? drag.value - drag.from : 0);

	const carryText = $derived(
		!carrying ? '' : carry.mode === 'pot' ? `${formatEURCompact(budget)}/mois${carry.since ? ` dès ${monthShort(carry.since)}` : ''}` : `${formatEURCompact(budget)} ${carried < 0 ? '−' : '+'} ${formatEURCompact(Math.abs(carried))} reportés`
	);
	const carryDetail = $derived(
		!carrying ? '' : carry.mode === 'pot' ? `${formatEUR(Math.round(budget * (carry.months + 1) * 100) / 100)} mis de côté en ${carry.months + 1} mois, ${formatEUR(carry.spentBefore)} déjà pris` : `${carry.months} mois reporté${carry.months > 1 ? 's' : ''}, ${formatEUR(carry.spentBefore)} dépensés sur ${formatEUR(Math.round(budget * carry.months * 100) / 100)}`
	);
	const barTitle = $derived(
		pacePct !== null && pace !== null
			? `${used > pace ? `En avance de ${formatEUR(used - pace)} sur le rythme du mois` : underPace > 0 ? `${formatEUR(underPace)} sous le rythme du mois${reserved > 0 ? ', prélèvements à venir compris' : ''}` : 'Dans le rythme du mois'} — Dépensé ${formatEUR(used)} ; une dépense régulière en serait à ${formatEUR(pace)} au ${paceDay}`
			: `Dépensé ${formatEUR(used)} sur ${formatEUR(available)}`
	);
	const trendTitle = $derived.by(() => {
		const name = (i: number) => (trendMonths[i] ? monthShort(trendMonths[i]) : '');
		const last = trend.length - 1;
		const point = name(last) ? `, le point = ${name(last)} : ${formatEUR(trend[last] ?? 0)}` : '';
		return `Dépenses des ${trend.length} derniers mois complets${point} — ${trend.map((v, i) => `${name(i) ? `${name(i)} ` : ''}${formatEUR(v)}`).join(' · ')}`;
	});

	function announce(before: number, after: number) {
		showToast(`${category.label} : ${formatEUR(before)} → ${formatEUR(after)}`, 'Annuler', () => setBudget(categoryId, before));
	}

	function apply(value: number) {
		const before = storedBudget;
		if (value === before) return;
		setBudget(categoryId, value);
		announce(before, value);
	}

	function commit() {
		if (draft === null) return;
		const value = typed;
		draft = null;
		endChange();
		if (value === null) showToast(`${category.label} : montant non compris, le budget n’a pas changé`);
		else {
			apply(value);
			dropProposed(categoryId);
		}
	}

	/** Tells the table what the field is about to change. */
	function publishDraft() {
		envelopeLive.change = typed !== null && typed !== storedBudget ? { id: categoryId, delta: typed - storedBudget, to: null } : null;
	}

	function endChange() {
		if (envelopeLive.change?.id === categoryId) envelopeLive.change = null;
	}

	function onGripDown(e: PointerEvent) {
		if (e.button !== 0 || !grip) return;
		grip.setPointerCapture(e.pointerId);
		const box = cssBox(grip.getBoundingClientRect());
		drag = { from: storedBudget, x: e.clientX, value: storedBudget, moved: false, halfWidth: (box.right - box.left) / 2, magnet: null, to: null };
	}

	function onGripMove(e: PointerEvent) {
		if (!drag) return;
		const dx = (e.clientX - drag.x) / zoomFactor();
		if (!drag.moved && Math.abs(dx) < 3) return;
		const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-envelope-row]')?.dataset.envelopeRow as CategoryId | undefined;
		const to = under && under !== categoryId ? under : null;
		const raw = dragBudget(drag.from, dx);
		const snapped = to ? { value: drag.from + transferDelta(raw - drag.from, budgetState.budgets[to] ?? 0), magnet: null } : magnetize(raw, magnets);
		drag = { ...drag, moved: true, value: snapped.value, magnet: snapped.magnet?.label ?? null, to };
		envelopeLive.change = { id: categoryId, delta: snapped.value - drag.from, to };
	}

	function onGripUp() {
		if (!drag) return;
		const { moved, value, from, to } = drag;
		drag = null;
		endChange();
		if (!moved) return;
		if (!to) apply(value);
		else if (value !== from) moveBetween(to, value - from);
	}

	function moveBetween(other: CategoryId, change: number) {
		const self = { id: categoryId, label: category.label, before: storedBudget };
		const peer = { id: other, label: getCategory(other).label, before: budgetState.budgets[other] ?? 0 };
		if (change < 0) transferBudget(self, peer, -change);
		else transferBudget(peer, self, change);
	}

	function cancelDrag() {
		drag = null;
		endChange();
	}

	function onWindowKey(e: KeyboardEvent) {
		if (!drag || e.key !== 'Escape') return;
		e.stopPropagation();
		cancelDrag();
	}

	function moveFocus(direction: 1 | -1) {
		const fields = [...document.querySelectorAll<HTMLInputElement>(envelopeLive.proposal ? 'input[data-envelope-budget][data-proposed]' : 'input[data-envelope-budget]')];
		const next = field ? fields[fields.indexOf(field) + direction] : undefined;
		if (next) next.focus();
		else field?.blur();
	}

	function onKeyDown(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			if (draft === null && proposed !== undefined) {
				moveFocus(e.shiftKey ? -1 : 1);
				apply(proposed);
				dropProposed(categoryId);
				return;
			}
			moveFocus(e.shiftKey ? -1 : 1);
			commit();
		} else if (e.key === 'Escape') {
			e.stopPropagation();
			if (draft === null && proposed !== undefined) {
				moveFocus(1);
				dropProposed(categoryId);
				return;
			}
			draft = null;
			endChange();
			field?.blur();
		} else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
			e.preventDefault();
			draft = budgetText(stepBudget(typed ?? proposed ?? storedBudget, e.key === 'ArrowUp' ? 1 : -1, e.shiftKey));
			publishDraft();
		}
	}

	const spentBudget = $derived(Math.ceil(used / STEP) * STEP);

	const MODE_HINTS: Record<EnvelopeMode, string> = {
		monthly: 'remise à zéro chaque mois',
		rolling: 'le reste (ou le dépassement) passe au mois suivant',
		pot: "s'accumule chaque mois, pour les dépenses annuelles"
	};

	function chooseMode(mode: EnvelopeMode) {
		const before = budgetState.envelopeModes[categoryId];
		const since = budgetState.selectedMonth;
		if ((before?.mode ?? 'monthly') === mode) return;
		setEnvelopeMode(categoryId, mode, since);
		showToast(`${category.label} : enveloppe ${MODE_LABELS[mode].toLowerCase()}${mode !== 'monthly' ? ` depuis ${monthShort(since)}` : ''}`, 'Annuler', () => setEnvelopeMode(categoryId, before?.mode ?? 'monthly', before?.since ?? since));
	}

	function menuItems(): MenuInput[] {
		const current = carry.mode;
		return [
			{ label: 'Voir les opérations du mois', onSelect: openTransactions },
			{ label: 'Modifier le budget', onSelect: () => field?.focus() },
			{
				label: 'Report du non-dépensé',
				items: (['monthly', 'rolling', 'pot'] as EnvelopeMode[]).map((mode) => ({
					label: `${MODE_LABELS[mode]} — ${MODE_HINTS[mode]}`,
					hint: mode === current ? '✓' : undefined,
					onSelect: () => chooseMode(mode)
				}))
			},
			spent > 0 && spentBudget !== storedBudget && { label: `Caler le budget sur la dépense (${formatEUR(spentBudget)})`, onSelect: () => apply(spentBudget) }
		];
	}

	function monthShort(key: string): string {
		if (isPayPeriodKey(key)) return formatPayDay(key.slice(0, 10));
		const sameYear = key.slice(0, 4) === budgetState.selectedMonth.slice(0, 4);
		return new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 15).toLocaleDateString('fr-FR', sameYear ? { month: 'short' } : { month: 'short', year: 'numeric' });
	}

	function openTransactions() {
		const m = budgetState.selectedMonth;
		const [from, to] = periodBoundsOf(m);
		uiState.txFilter = { categoryId, ...(m ? { from, to } : {}) };
		navigate('/transactions');
	}
</script>

<svelte:window onkeydown={onWindowKey} />

<div class="env-grid row" class:receiving={incoming !== 0} role="group" aria-label={category.label} data-envelope-row={categoryId} data-reserved={reserved > 0 ? '' : undefined} data-over={over ? '' : undefined} use:contextActions={menuItems}>
	<div class="env-name min-w-0">
		<button type="button" class="press flex max-w-full cursor-pointer items-center gap-2 text-left transition-colors hover:text-[var(--accent)]" title="Voir les opérations {category.label} du mois" onclick={openTransactions}>
			<span class="h-2 w-2 shrink-0 rounded-full" style="background-color: {category.color};"></span>
			<span class="truncate text-[13px] font-medium">{category.label}</span>
		</button>
		{#if showDetail && (carrying || refunded > 0)}
			<p class="meta-xs tabular truncate pl-4" title={carrying ? `Enveloppe ${MODE_LABELS[carry.mode].toLowerCase()} — ${MODE_HINTS[carry.mode]} ; ${carryDetail}` : undefined}>{carrying ? carryText : ''}{carrying && refunded > 0 ? ' · ' : ''}{refunded > 0 ? `remboursé ${formatEUR(refunded)}` : ''}</p>
		{/if}
	</div>

	<div class="env-bar flex min-w-0 items-center gap-2">
		<div
			bind:this={grip}
			class="grip relative flex h-6 min-w-0 flex-1 touch-pan-y items-center"
			role="slider"
			tabindex="-1"
			aria-label="Règle du budget {category.label}"
			aria-valuemin={0}
			aria-valuemax={MAX_BUDGET}
			aria-valuenow={Math.round(budget)}
			title={drag ? undefined : barTitle}
			onpointerdown={onGripDown}
			onpointermove={onGripMove}
			onpointerup={onGripUp}
			onpointercancel={cancelDrag}
		>
		<div class="bar relative w-full">
			<div class="fill absolute inset-y-0 left-0" style="width: {insidePct}%; background-color: {category.color};"></div>
			{#if beyondPct > 0.05}
				<div class="beyond absolute inset-y-0" style="left: {insidePct}%; width: {beyondPct}%;"></div>
			{/if}
			{#if reservedPct > 0.05}
				<div class="reserved absolute inset-y-0" style="left: {usedPct}%; width: {reservedPct}%; --reserved-color: {category.color};"></div>
			{/if}
			{#if underPct > 0.05}
				<div class="under absolute inset-y-0" style="left: {usedPct + reservedPct}%; width: {underPct}%;"></div>
			{/if}
			{#if pacePct !== null}
				<div class="tick absolute top-1/2" class:own={!sharedScale} style="left: {pacePct}%;" aria-hidden="true"></div>
			{/if}
			{#if budget > 0}
				<div class="handle absolute top-1/2" style="left: {budgetPct}%;" aria-hidden="true"></div>
			{/if}
		</div>
		{#if drag?.moved}
			<div class="ruler tabular" aria-hidden="true">
				{#each marks as m (m.amount)}
					<span class="mark" class:major={m.major} style="left: calc(50% + {m.x}px);"></span>
					{#if m.major}<span class="mark-label" style="left: calc(50% + {m.x}px);">{m.amount.toLocaleString('fr-FR')}</span>{/if}
				{/each}
				{#each notches as n (n.label)}
					<span class="notch" style="left: calc(50% + {n.x}px);">{n.label}</span>
				{/each}
				<span class="needle"></span>
				<span class="readout" class:snapped={drag.magnet !== null}>{drag.value.toLocaleString('fr-FR')} € · {drag.magnet ?? `${delta >= 0 ? '+' : '−'}${Math.abs(delta).toLocaleString('fr-FR')}`}{drag.to ? ` ${delta <= 0 ? '→' : '←'} ${getCategory(drag.to).label}` : replay ? ` · tenu ${replay.held}/${replay.months.length}` : ''}</span>
			</div>
		{/if}
		</div>
		{#if replay}
			<span class="pips meta-xs shrink-0" role="img" aria-label="Tenu {replay.held} mois sur {replay.months.length}" title="Ce montant sur les derniers mois complets — tenu {replay.held} mois sur {replay.months.length}">
				{#each replay.months as ok, i (i)}<span class="pip" class:missed={!ok}></span>{/each}
			</span>
		{:else if showPercent}
			<span class="percent tabular meta-xs shrink-0 text-right" style={over ? 'color: var(--amber);' : ''}>{percentText}</span>
		{/if}
	</div>

	{#if pacePct !== null && sharedScale}
		<div class="pace-seg env-bar gap-2" aria-hidden="true">
			<span class="relative min-w-0 flex-1"><span class="pace-line" style="left: {pacePct}%;"></span></span>
			{#if replay}<span class="pips meta-xs shrink-0"></span>{:else if showPercent}<span class="percent meta-xs shrink-0"></span>{/if}
		</div>
	{/if}

	<span class="env-spent tabular text-right text-[13px]">{formatEUR(used)}</span>

	<div class="env-budget">
		<label class="amount flex items-baseline justify-end gap-1" class:invalid class:proposed={proposed !== undefined && draft === null}>
			<input
				bind:this={field}
				data-envelope-budget
				data-proposed={proposed !== undefined ? '' : undefined}
				class="tabular w-full min-w-0 bg-transparent text-right text-[13px] font-medium outline-none"
				inputmode="decimal"
				autocomplete="off"
				aria-label="Budget {category.label}"
				aria-invalid={invalid}
				placeholder="0"
				value={drag?.moved ? budgetText(drag.value) : (draft ?? budgetText(proposed ?? storedBudget + incoming))}
				onfocus={(e) => e.currentTarget.select()}
				oninput={(e) => {
					draft = e.currentTarget.value;
					publishDraft();
				}}
				onblur={commit}
				onkeydown={onKeyDown}
			/>
			<span class="meta-xs" aria-hidden="true">€</span>
		</label>
	</div>

	<span class="env-left tabular text-right text-[13px] font-medium" style={left < 0 ? 'color: var(--amber);' : ''} title={reserved > 0 ? `Une fois retirés les prélèvements à venir — ${formatEUR(reserved)} : ${reservedLabels.join(' · ')}` : carry.mode === 'pot' ? 'Cagnotte disponible' : undefined}>{left < 0 ? '−' : ''}{formatEUR(Math.abs(left))}</span>

	<div class="env-trend flex items-center justify-end gap-2">
		{#if showTrend && trend.length >= 3 && trend.some((v) => v !== 0)}
			<span class="shrink-0" title={trendTitle}>
				<Sparkline values={trend} color={category.color} width={40} height={16} endpoint="ring" />
			</span>
		{/if}
		{#if showTrend && average !== null && average !== storedBudget}
			<button type="button" class="use-average tabular meta-xs cursor-pointer whitespace-nowrap" title="Mettre le budget à la moyenne des {trend.length} derniers mois complets" onclick={() => apply(average)}>{formatEURCompact(average)}</button>
		{/if}
	</div>
</div>

<style>
	.row {
		padding-block: 5px;
		border-top: 1px solid var(--border-subtle);
	}

	.grip {
		cursor: ew-resize;
		user-select: none;
	}

	.bar {
		height: 10px;
		border-radius: 3px;
		background: linear-gradient(var(--border), var(--border)) center / 100% 1px no-repeat;
		transition: background-color 120ms ease-out;
	}

	.grip:hover .bar {
		background-color: var(--surface-hover);
	}

	.fill {
		border-radius: 3px;
	}

	.under {
		border-radius: 0 3px 3px 0;
		background-color: color-mix(in srgb, var(--gain) 24%, transparent);
	}

	.pace-seg {
		display: flex;
		align-self: stretch;
		margin-block: -6px -5px;
		z-index: 1;
		pointer-events: none;
	}

	.pace-line {
		position: absolute;
		inset-block: 0;
		width: 1px;
		transform: translateX(-50%);
		background-color: color-mix(in srgb, var(--text) 62%, transparent);
	}

	.row.receiving {
		background-color: var(--accent-soft);
		box-shadow: inset 2px 0 0 var(--accent);
	}

	.reserved {
		background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--reserved-color) 55%, transparent) 0 3px, color-mix(in srgb, var(--reserved-color) 15%, transparent) 3px 6px);
	}

	.pips {
		display: inline-flex;
		justify-content: flex-end;
		gap: 2px;
		width: 4.5em;
	}

	.pip {
		width: 5px;
		height: 5px;
		border-radius: 9999px;
		background-color: var(--accent);
	}

	.pip.missed {
		background-color: var(--amber);
	}

	.amount.proposed {
		border-style: dashed;
		border-color: var(--accent);
		background-color: var(--accent-soft);
	}

	.handle {
		width: 3px;
		height: 14px;
		border-radius: 2px;
		transform: translate(-50%, -50%);
		background-color: var(--text);
		opacity: 0.4;
		transition: opacity 120ms ease-out;
	}

	.grip:hover .handle {
		opacity: 0.85;
	}

	.ruler {
		position: absolute;
		inset-inline: 0;
		top: 50%;
		z-index: 20;
		height: 46px;
		overflow: hidden;
		transform: translateY(-50%);
		border: 1px solid var(--accent);
		border-radius: 8px;
		background-color: var(--surface);
		box-shadow: 0 4px 14px rgb(0 0 0 / 0.14);
		pointer-events: none;
	}

	.mark {
		position: absolute;
		bottom: 12px;
		width: 1px;
		height: 5px;
		transform: translateX(-50%);
		background-color: var(--text-2);
		opacity: 0.55;
	}

	.mark.major {
		height: 9px;
		opacity: 1;
	}

	.mark-label {
		position: absolute;
		bottom: 1px;
		transform: translateX(-50%);
		font-size: 9px;
		color: var(--text-2);
	}

	.notch {
		position: absolute;
		top: 2px;
		transform: translateX(-50%);
		font-size: 9px;
		white-space: nowrap;
		color: var(--accent);
	}

	.notch::after {
		content: '';
		position: absolute;
		left: 50%;
		top: 12px;
		height: 18px;
		border-left: 1px dashed var(--accent);
	}

	.needle {
		position: absolute;
		left: 50%;
		top: 15px;
		bottom: 11px;
		width: 2px;
		transform: translateX(-50%);
		background-color: var(--accent);
	}

	.readout {
		position: absolute;
		left: 50%;
		top: 1px;
		transform: translateX(-50%);
		font-size: 11px;
		font-weight: 600;
		white-space: nowrap;
	}

	.readout.snapped {
		color: var(--accent);
	}

	.beyond {
		border-radius: 0 3px 3px 0;
		background: repeating-linear-gradient(45deg, var(--accent-2) 0 4px, color-mix(in srgb, var(--accent-2) 22%, transparent) 4px 8px);
	}

	.tick {
		display: none;
		width: 2px;
		height: 12px;
		border-radius: 1px;
		transform: translate(-50%, -50%);
		background-color: var(--text);
		opacity: 0.55;
	}

	.tick.own {
		display: block;
	}

	.percent {
		width: 4.5em;
	}

	.amount {
		padding: 2px 6px;
		border: 1px solid var(--border-subtle);
		border-radius: 6px;
		cursor: text;
		background-color: var(--surface);
		transition: border-color 120ms ease-out;
	}

	.amount:hover {
		border-color: var(--border);
	}

	.amount:focus-within {
		border-color: var(--accent);
		box-shadow: 0 0 0 1px var(--accent);
	}

	.amount.invalid,
	.amount.invalid:focus-within {
		border-color: var(--amber);
		box-shadow: 0 0 0 1px var(--amber);
	}

	.use-average {
		padding: 0 4px;
		border-radius: 4px;
	}

	.use-average:hover {
		color: var(--accent);
		background-color: var(--surface-hover);
	}
</style>
