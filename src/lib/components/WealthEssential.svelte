<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import AvailabilityHorizon from '$lib/components/AvailabilityHorizon.svelte';
	import LeadAmount from '$lib/components/LeadAmount.svelte';
	import Sparkline from '$lib/components/Sparkline.svelte';
	import { getAssetTotals } from '$lib/assets.svelte';
	import { neighbourStop, RETIREMENT, unlockScale, unlockStops } from '$lib/availableOn';
	import { amortizedEndMonth } from '$lib/loanCosts.svelte';
	import { getLoanViews } from '$lib/loans.svelte';
	import { natixisState } from '$lib/natixisHoldings.svelte';
	import { getPendingMoney } from '$lib/portage.svelte';
	import { todayIso } from '$lib/rangeCalendar';
	import { formatDate, formatEUR, formatEURCompact, formatMonth, formatPct } from '$lib/sensitiveFormat';
	import { cssViewport, toCss } from '$lib/zoom';
	import { getAccountsView, getCryptoTotal, getEmployeeSavingsTotal, getNetWorth, getNetWorthVar30, getTaxProvision, getWealthLayers } from '$lib/wealth.svelte';

	/**
	 * Patrimoine in one screen: the net worth, then ONE table « Ce que j’ai » with a row per pocket
	 * (accounts, savings, employee savings, crypto, loans, tax to come). Each row says when the money
	 * can be reached; the bars climb like a staircase so the last one stops on the net worth.
	 *
	 * A click on a row opens its sheet beside the table instead of a pop-up: the table folds into a
	 * narrow column (label and amount) that stays the navigation, and the freed width shows the real
	 * block of the detailed view (`detail`), so everything in it can be changed on the spot. Up and
	 * Down walk through the sheets, Escape closes. The head of the sheet names the pocket and says, in
	 * a sentence, when its money can be reached. On a narrow container the sheet goes under the table,
	 * and under 520 px the table itself folds the same way, the availability written under each
	 * label. The whole page of blocks stays behind « Détails » (`onDetail`). The rows keep their
	 * place when a sheet opens or closes: nothing above them changes height.
	 *
	 * Under the net worth, the table has a second total, « Disponible », with a date: today, or any
	 * month up to the last unlock of the employee savings, then retirement. It adds up what can be
	 * reached at that date, at today's values, and quietens the rows that cannot. The date is set by
	 * dragging the staircase drawn under that row (`AvailabilityHorizon`) or with its two arrows,
	 * which stop only where money unlocks. Beside an open sheet the staircase is put away and the row
	 * remains: its total on the first line beside the reset, the arrows under it, so the sheet can
	 * be read at any date; the employee savings row then draws its unlocked share as a rule. A
	 * row under the pointer (or the focus) lights its part of the staircase: the level reachable from
	 * today for accounts, savings and crypto, the unlock marks for the employee savings; a mark
	 * under the pointer lights the employee savings row in return.
	 *
	 * The curve of the net worth carries its two ends: the first day with its value, and the change
	 * since.
	 */
	let { detail, onDetail }: { detail: Snippet<[string]>; onDetail: () => void } = $props();

	type Tone = 'now' | 'soon' | 'locked' | 'debt';
	interface Pocket {
		id: string;
		label: string;
		amount: number;
		when: string;
		tone: Tone;
		/** When the money can be reached, as a sentence for the head of the sheet. */
		about: string;
		note?: string;
	}
	/** What the pane shows: a pocket, or a block without a row of its own (possessions, simulations). */
	interface Sheet {
		id: string;
		label: string;
		about?: string;
		tone?: Tone;
	}

	const r2 = (n: number) => Math.round(n * 100) / 100;
	const netWorth = $derived(getNetWorth());
	const var30 = $derived(getNetWorthVar30());
	const curveDays = $derived(getWealthLayers().slice(-365));
	const curve = $derived(curveDays.map((d) => d.total));
	/** The two ends of the curve: its first day and value, and what changed up to the last one. */
	const curveEnds = $derived.by(() => {
		const first = curveDays[0];
		const last = curveDays[curveDays.length - 1];
		if (!first || !last || first === last) return null;
		const months = Math.round((Date.parse(`${last.iso}T12:00:00Z`) - Date.parse(`${first.iso}T12:00:00Z`)) / 86_400_000 / 30.44);
		const span = months < 2 ? '' : months === 12 ? ' en un an' : months % 12 === 0 ? ` en ${months / 12} ans` : ` en ${months} mois`;
		return { from: first.iso, first: first.total, change: r2(last.total - first.total), span };
	});

	const pockets = $derived.by((): Pocket[] => {
		const out: Pocket[] = [];
		const accounts = getAccountsView();
		const group = (kind: string) => accounts.filter((a) => a.kind === kind);
		const sum = (list: { balance: number }[]) => r2(list.reduce((s, a) => s + a.balance, 0));

		const current = group('courant');
		if (current.length > 0) out.push({ id: 'courant', label: 'Comptes courants', amount: sum(current), when: 'maintenant', tone: 'now', about: 'Disponible tout de suite' });
		const savings = [...group('livret'), ...group('autre')];
		if (savings.length > 0) out.push({ id: 'livret', label: 'Livrets et épargne', amount: sum(savings), when: 'maintenant', tone: 'now', about: 'Disponible tout de suite' });

		const crypto = getCryptoTotal();
		if (crypto > 0) out.push({ id: 'crypto', label: 'Crypto', amount: r2(crypto), when: 'quelques jours', tone: 'soon', about: 'Disponible sous quelques jours, le temps de vendre et de virer', note: 'Le temps de vendre et de virer, au prix du moment' });

		const employee = getEmployeeSavingsTotal();
		const held = natixisState.holdings;
		if (employee > 0) {
			const years = (held?.availability ?? []).filter((s) => s.amount > 0).map((s) => s.label.toLowerCase());
			out.push({
				id: 'epargne',
				label: 'Épargne salariale',
				amount: r2(employee),
				when: years.length === 0 ? 'bloquée' : years.length === 1 ? years[0]! : `${years[0]} → ${years[years.length - 1]}`,
				tone: 'locked',
				about: years.length === 0 ? 'Bloquée, sans date de déblocage connue' : `Bloquée · déblocage${years.length > 1 ? 's' : ''} : ${years.join(', ')}`,
				note: held?.valuedAt ? `Valeur au ${formatDate(held.valuedAt)}, avant frais et prélèvements sociaux` : undefined
			});
		}

		const loans = group('pret').filter((a) => a.balance < 0);
		if (loans.length > 0) {
			const views = getLoanViews();
			const ends = loans.map((a) => amortizedEndMonth(a.id) ?? views.get(a.id)?.endMonth).filter((m): m is string => !!m).sort();
			out.push({
				id: 'credits',
				label: 'Crédits',
				amount: sum(loans),
				when: ends.length > 0 ? `fin ${formatMonth(ends[ends.length - 1]!).toLowerCase()}` : 'à rembourser',
				tone: 'debt',
				about: ends.length > 0 ? `Dernière échéance en ${formatMonth(ends[ends.length - 1]!).toLowerCase()}` : 'À rembourser'
			});
		}

		const tax = getTaxProvision();
		if (tax > 0) out.push({ id: 'impot', label: 'Impôt à venir', amount: -r2(tax), when: 'provision', tone: 'debt', about: 'Provision déjà retirée du patrimoine net', note: 'Déjà retiré du patrimoine net' });
		return out;
	});

	/** Staircase: each bar starts where the previous one stopped, on a scale that holds the highest step. */
	const steps = $derived.by(() => {
		let at = 0;
		const raw = pockets.map((p) => {
			const from = at;
			at = r2(at + p.amount);
			return { id: p.id, from, to: at };
		});
		const top = Math.max(1, ...raw.flatMap((s) => [s.from, s.to]));
		return new Map(raw.map((s) => [s.id, { left: (Math.min(s.from, s.to) / top) * 100, width: (Math.abs(s.to - s.from) / top) * 100 }]));
	});
	const netWidth = $derived.by(() => {
		let at = 0;
		let top = 1;
		for (const p of pockets) {
			at += p.amount;
			top = Math.max(top, at, at - p.amount);
		}
		return (Math.max(0, netWorth) / top) * 100;
	});

	/** Employee savings on the scale of the date cursor: what unlocks, month by month. */
	const scale = $derived(unlockScale(natixisState.holdings?.holdings ?? [], todayIso()));
	/** Position of the cursor « Disponible… »: 0 is today and leaves the table as it is. */
	let at = $state(0);
	const notch = $derived(Math.min(at, scale.notches.length - 1));
	const dated = $derived(notch > 0);
	/** What each pocket gives at the cursor: debts nothing, employee savings only what is unlocked by then. */
	const reach = $derived(new Map(pockets.map((p) => [p.id, p.amount <= 0 ? 0 : p.id === 'epargne' ? Math.min(p.amount, scale.reach[notch] ?? 0) : p.amount])));
	const reachable = $derived(r2([...reach.values()].reduce((s, n) => s + n, 0)));
	/** The same sum at every notch: the staircase the cursor is drawn on. */
	const horizon = $derived.by(() => {
		const savings = pockets.find((p) => p.id === 'epargne')?.amount ?? 0;
		const rest = pockets.reduce((s, p) => s + (p.amount > 0 && p.id !== 'epargne' ? p.amount : 0), 0);
		return scale.reach.map((unlocked) => r2(rest + Math.min(savings, unlocked)));
	});
	/** Row under the pointer or the focus, and whether the pointer rests on an unlock mark: they only switch classes. */
	let hot = $state<string | null>(null);
	let onMark = $state(false);
	const lit = $derived(hot === null ? null : hot === 'epargne' ? 'steps' : (pockets.find((p) => p.id === hot)?.amount ?? 0) > 0 ? 'start' : null);
	const notchLabel = (key: string, index: number) => (index === 0 ? 'aujourd’hui' : key === RETIREMENT ? 'à la retraite' : formatMonth(key).toLowerCase());
	const hasCursor = $derived(scale.notches.length > 1 && pockets.some((p) => p.id === 'epargne'));
	/** The dates the two arrows stop on: today and each unlock. */
	const stops = $derived(unlockStops(scale.marks));
	const before = $derived(neighbourStop(stops, notch, -1));
	const after = $derived(neighbourStop(stops, notch, 1));
	/** What the employee savings give at the date of the cursor, for the head of their sheet; '' on today. */
	const reachNote = $derived.by(() => {
		if (!dated) return '';
		const key = scale.notches[notch]!;
		const total = pockets.find((p) => p.id === 'epargne')?.amount ?? 0;
		return `${formatEUR(reach.get('epargne') ?? 0)} sur ${formatEUR(total)} débloqués ${key === RETIREMENT ? '' : 'en '}${notchLabel(key, notch)}`;
	});
	const stopTitle = (index: number) => {
		const mark = scale.marks.find((m) => m.index === index);
		const date = notchLabel(scale.notches[index]!, index);
		return mark ? `${date} (+${formatEUR(mark.amount)} d’épargne salariale)` : date;
	};

	/** Outside the net worth: what you own that is not money, and what the employer still owes you. */
	const outside = $derived.by((): { label: string; amount: number; note: string; sheet: string | null }[] => {
		const out: { label: string; amount: number; note: string; sheet: string | null }[] = [];
		const things = getAssetTotals();
		if (things.estime > 0) out.push({ label: 'Biens', amount: things.estime, note: 'Voiture, instruments, matériel : valeur estimée, hors patrimoine financier', sheet: 'biens' });
		const pending = getPendingMoney();
		const due = r2((pending.reserve ?? 0) + pending.frais.reduce((s, f) => s + f.montant, 0) + pending.salaires.reduce((s, x) => s + x.montant, 0));
		if (due > 0) out.push({ label: 'À recevoir du portage', amount: due, note: 'Réserve, notes de frais et salaires en attente', sheet: null });
		return out;
	});

	const SIMULATIONS: Sheet[] = [
		{ id: 'projection', label: 'Projection' },
		{ id: 'rendement', label: 'Rendement réel' }
	];
	/** Every sheet, in the order Up and Down walk through them. */
	const sheets = $derived<Sheet[]>([...pockets, ...outside.filter((o) => o.sheet).map((o): Sheet => ({ id: o.sheet!, label: o.label, about: 'Hors patrimoine net' })), ...SIMULATIONS]);

	let selected = $state<string | null>(null);
	const sheet = $derived(sheets.find((s) => s.id === selected) ?? null);
	let wrap = $state<HTMLElement | null>(null);
	let pane = $state<HTMLElement | null>(null);
	/** Room left under the top of the pane, so a long block scrolls inside it and the page stays one screen. */
	let room = $state(560);
	const reduceMotion = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

	function measure() {
		if (!pane) return;
		const body = pane.querySelector('[data-we-pane-body]') ?? pane;
		room = Math.max(320, Math.round(cssViewport().height - toCss(body.getBoundingClientRect().top + window.scrollY) - 20));
	}
	$effect(() => {
		if (!pane || selected === null) return;
		measure();
		void tick().then(() => pane?.scrollIntoView({ block: 'nearest' }));
	});

	const rowOf = (id: string) => wrap?.querySelector<HTMLElement>(`[data-we-row="${id}"]`) ?? null;

	function choose(id: string) {
		selected = selected === id ? null : id;
	}
	function close() {
		const last = selected;
		selected = null;
		if (last) rowOf(last)?.focus();
	}
	function walk(by: number) {
		const ids = sheets.map((s) => s.id);
		const next = ids[(ids.indexOf(selected ?? '') + by + ids.length) % ids.length];
		if (!next) return;
		selected = next;
		void tick().then(() => rowOf(next)?.focus());
	}
	function onKey(e: KeyboardEvent) {
		if (selected === null || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
		const target = e.target instanceof Element ? e.target : null;
		if (!target || (target !== document.body && !wrap?.contains(target))) return;
		if (target.closest('input, textarea, select, [contenteditable]')) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			close();
		} else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (target === document.body || target.closest('[data-we-row], [data-we-pane-head]'))) {
			e.preventDefault();
			walk(e.key === 'ArrowDown' ? 1 : -1);
		}
	}

	const money = (n: number) => `${n < 0 ? '−' : ''}${formatEUR(Math.abs(n))}`;
</script>

<svelte:window onkeydown={onKey} onresize={measure} />

<div class="we-wrap" bind:this={wrap}>
	<div class="we-grid" class:is-split={sheet !== null}>
		<section class="card wealth-essential" aria-label="Patrimoine, l’essentiel" data-wealth-essential>
			<header class="we-head">
				<div>
					<p class="label-xs">Patrimoine net</p>
					<p class="we-total"><LeadAmount value={netWorth} sensitive /></p>
					{#if var30 !== undefined}
						<p class="meta-xs" style="color: {var30 >= 0 ? 'var(--gain)' : 'var(--amber)'};">{formatPct(var30, 1, true)} sur 30 jours</p>
					{/if}
				</div>
				{#if curve.length > 2}
					<div class="we-curve" title={curveEnds ? `Patrimoine net du ${formatDate(curveEnds.from)} à aujourd’hui` : 'Patrimoine net'}>
						<Sparkline values={curve} width={360} height={curveEnds ? 42 : 56} />
						{#if curveEnds}
							<p class="we-curve-ends tabular">
								<span>{formatDate(curveEnds.from)} · {formatEURCompact(curveEnds.first)}</span>
								<span style:color={curveEnds.change > 0 ? 'var(--gain)' : null}>{curveEnds.change >= 0 ? '+' : '−'}{formatEURCompact(Math.abs(curveEnds.change))}{curveEnds.span}</span>
							</p>
						{/if}
					</div>
				{/if}
			</header>

			<table class="we-table tabular" class:is-dated={dated}>
				<thead>
					<tr><th scope="col">Ce que j’ai</th><th scope="col" class="we-wide" aria-hidden="true"></th><th scope="col" class="we-wide">Disponible</th><th scope="col">Montant</th></tr>
				</thead>
				<tbody>
					{#each pockets as p (p.id)}
						{@const step = steps.get(p.id)}
						{@const got = reach.get(p.id) ?? 0}
						{@const part = dated && p.id === 'epargne' && got > 0}
						{@const when = part ? (got >= p.amount ? 'débloquée' : `${formatEUR(got)} débloqués`) : p.when}
						<tr class="we-row" class:is-on={selected === p.id} class:is-out={dated && got === 0} class:is-lit={onMark && p.id === 'epargne'} title={part && got < p.amount ? `${formatEUR(got)} débloqués sur ${formatEUR(p.amount)}. ${p.note ?? ''}` : p.note} onpointerenter={() => (hot = p.id)} onpointerleave={() => (hot = null)} onfocusin={() => (hot = p.id)} onfocusout={() => (hot = null)}>
							<th scope="row">
								<button type="button" class="we-toggle" data-we-row={p.id} aria-expanded={selected === p.id} aria-controls="we-pane" onclick={() => choose(p.id)}>
									<span class="we-caret" aria-hidden="true">›</span>{p.label}
								</button>
								{#if part && got < p.amount}<i class="we-part" style="width: {(got / p.amount) * 100}%;"></i>{/if}
								<span class="we-sub" aria-hidden="true">{when}</span>
							</th>
							<td class="we-track we-wide"><div class="we-rail"><i class="we-bar {p.tone}" style="left: {step?.left ?? 0}%; width: {step?.width ?? 0}%;"></i>{#if part}<i class="we-bar now" style="left: {step?.left ?? 0}%; width: {((step?.width ?? 0) * got) / p.amount}%;"></i>{/if}</div></td>
							<td class="we-when we-wide"><span class="we-chip {part ? 'now' : p.tone}">{when}</span>{#if hasCursor && p.id === 'epargne'}<span class="we-chip we-sizer" aria-hidden="true">{formatEUR(p.amount)} débloqués</span>{/if}</td>
							<td class="we-amount" class:is-debt={p.amount < 0}>{money(p.amount)}</td>
						</tr>
					{/each}
				</tbody>
				<tfoot>
					<tr class="we-net">
						<th scope="row">Patrimoine net</th>
						<td class="we-track we-wide"><div class="we-rail"><i class="we-bar sum" style="left: 0; width: {netWidth}%;"></i></div></td>
						<td class="we-wide"></td>
						<td class="we-amount">{formatEUR(netWorth)}</td>
					</tr>
					{#if hasCursor}
						<tr class="we-reach" data-we-cursor>
							<th scope="row">
								<span class="we-reach-line">
									<span>Disponible</span>
									<span class="we-stepper">
										<span class="we-steps">
											<button type="button" class="we-step" disabled={before === null} title={before === null ? undefined : `Date précédente : ${stopTitle(before)}`} aria-label="Date de déblocage précédente" onclick={() => before !== null && (at = before)}>‹</button>
											<span class="we-reach-date" aria-live="polite">{notchLabel(scale.notches[notch]!, notch)}</span>
											<button type="button" class="we-step" disabled={after === null} title={after === null ? undefined : `Date suivante : ${stopTitle(after)}`} aria-label="Date de déblocage suivante" onclick={() => after !== null && (at = after)}>›</button>
										</span>
										<button type="button" class="we-step we-back" disabled={!dated} title="Revenir à aujourd’hui" aria-label="Revenir à aujourd’hui" onclick={() => (at = 0)}>↺</button>
									</span>
								</span>
							</th>
							<td class="we-wide" colspan="2"></td>
							<td class="we-amount" title="Comptes, livrets, crypto au prix du jour et épargne salariale débloquée à cette date, aux valeurs d’aujourd’hui. Avant frais et prélèvements sociaux, sans retirer les crédits ni l’impôt.{scale.unknown > 0 ? ` Non compté : ${formatEUR(scale.unknown)} d’épargne salariale sans date connue.` : ''}">{formatEUR(reachable)}</td>
						</tr>
						<tr class="we-reach-chart">
							<td colspan="4"><AvailabilityHorizon notches={scale.notches} values={horizon} marks={scale.marks} bind:at {lit} onstep={(over) => (onMark = over)} /></td>
						</tr>
					{/if}
					{#each outside as o (o.label)}
						<tr class="we-outside" class:we-row={!!o.sheet} class:is-on={!!o.sheet && selected === o.sheet} title={o.note}>
							<th scope="row">
								{#if o.sheet}
									<button type="button" class="we-toggle we-quiet" data-we-row={o.sheet} aria-expanded={selected === o.sheet} aria-controls="we-pane" onclick={() => choose(o.sheet!)}>
										<span class="we-caret" aria-hidden="true">›</span>{o.label}
									</button>
								{:else}
									<span class="we-plain">{o.label}</span>
								{/if}
								<span class="we-sub" aria-hidden="true">hors total</span>
							</th>
							<td class="we-wide"></td>
							<td class="we-when we-wide"><span class="meta-xs">hors total</span></td>
							<td class="we-amount text-secondary">{formatEUR(o.amount)}</td>
						</tr>
					{/each}
				</tfoot>
			</table>

			<footer class="we-foot">
				<span class="meta-xs">Simuler :</span>
				{#each SIMULATIONS as sim (sim.id)}
					<button type="button" class="chip chip-outline" class:is-on={selected === sim.id} data-we-row={sim.id} aria-expanded={selected === sim.id} aria-controls="we-pane" onclick={() => choose(sim.id)}>{sim.label}</button>
				{/each}
				<button type="button" class="we-link ml-auto" title="La page complète, bloc par bloc" onclick={onDetail}>Tous les blocs →</button>
			</footer>
		</section>

		{#if sheet}
			<aside id="we-pane" class="we-pane" aria-label="Détail : {sheet.label}" bind:this={pane} style="--we-room: {room}px;" data-wealth-pane={sheet.id} in:fly={{ x: 14, duration: reduceMotion ? 0 : 160 }}>
				<header class="we-pane-head" data-we-pane-head>
					<p class="we-pane-title">
						{#if sheet.tone}<i class="we-bar we-swatch {sheet.tone}" aria-hidden="true"></i>{/if}
						<b>{sheet.label}</b>
						{#if sheet.about}
							{@const about = sheet.id === 'epargne' && reachNote ? reachNote : sheet.about}
							<span title={about}>{about}</span>
						{/if}
					</p>
					<div class="we-pane-tools">
						<button type="button" class="we-key" title="Fiche précédente (↑)" aria-label="Fiche précédente" onclick={() => walk(-1)}>↑</button>
						<button type="button" class="we-key" title="Fiche suivante (↓)" aria-label="Fiche suivante" onclick={() => walk(1)}>↓</button>
						<button type="button" class="we-key" title="Fermer la fiche (Échap)" aria-label="Fermer la fiche" onclick={close}>×</button>
					</div>
				</header>
				{#key sheet.id}
					<div class="we-pane-body" data-we-pane-body in:fade={{ duration: reduceMotion ? 0 : 120 }}>
						{@render detail(sheet.id)}
					</div>
				{/key}
			</aside>
		{/if}
	</div>
</div>

<style>
	.we-wrap {
		container-type: inline-size;
	}
	.we-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
		align-items: start;
	}
	.we-pane {
		display: flex;
		min-width: 0;
		flex-direction: column;
		font-size: 12px;
	}
	.we-pane-head {
		display: flex;
		align-items: center;
		gap: 4px 10px;
		padding: 0 2px 6px;
	}
	.we-pane-tools {
		display: flex;
		gap: 4px;
		margin-left: auto;
	}
	.we-key {
		display: inline-flex;
		width: 22px;
		height: 22px;
		cursor: pointer;
		align-items: center;
		justify-content: center;
		border: 1px solid var(--border);
		border-radius: 5px;
		font-size: 12px;
		line-height: 1;
		color: var(--text-2);
	}
	.we-key:hover {
		background-color: var(--surface-2);
		color: var(--text);
	}
	.we-pane-title {
		display: flex;
		min-width: 0;
		flex: 1;
		align-items: center;
		gap: 8px;
		line-height: 22px;
		white-space: nowrap;
		color: var(--text-2);
	}
	.we-pane-title b {
		font-size: 13px;
		font-weight: 600;
		color: var(--text);
	}
	.we-pane-title span {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.we-bar.we-swatch {
		position: static;
		width: 10px;
		min-width: 10px;
		flex: none;
	}
	@container (min-width: 880px) {
		.we-grid.is-split {
			grid-template-columns: 300px minmax(0, 1fr);
		}
		.is-split .we-wide,
		.is-split .we-curve,
		.is-split .we-reach-chart {
			display: none;
		}
		.is-split .we-part {
			display: block;
		}
		.is-split .we-reach-line {
			width: auto;
			flex-wrap: wrap;
		}
		.is-split .we-stepper {
			display: contents;
		}
		.is-split .we-steps {
			order: 1;
			flex: 1 1 100%;
		}
		.is-split .we-reach-date {
			min-width: 0;
			flex: 1;
		}
		.is-split .we-reach .we-amount {
			vertical-align: top;
		}
		.is-split .we-pane-body {
			max-height: var(--we-room);
			overflow-y: auto;
			overscroll-behavior: contain;
			border-radius: 8px;
		}
		.is-split .we-outside th {
			white-space: normal;
		}
	}
	.wealth-essential {
		padding: 16px;
		font-size: 12px;
	}
	.we-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: 12px 24px;
		margin-bottom: 10px;
	}
	.we-total {
		margin-top: 2px;
		font-family: 'DM Serif Display', Georgia, 'Times New Roman', serif;
		font-size: 28px;
		line-height: 1.15;
	}
	.we-curve {
		min-width: 0;
		flex: 0 1 360px;
	}
	.we-curve-ends {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		font-size: 10px;
		line-height: 14px;
		white-space: nowrap;
		color: var(--text-2);
	}
	.we-table {
		width: 100%;
		border-collapse: collapse;
	}
	.we-row.is-out .we-toggle,
	.we-row.is-out .we-amount {
		font-weight: 400;
		color: var(--text-2);
	}
	.we-row.is-out .we-bar {
		opacity: 0.3;
	}
	.we-row.is-out .we-chip {
		background-color: transparent;
		color: var(--text-2);
	}
	.we-table thead th {
		padding: 0 0 6px;
		text-align: left;
		font-size: 10px;
		font-weight: 500;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--text-2);
	}
	.we-table thead th:last-child,
	.we-amount {
		text-align: right;
	}
	.we-row > *,
	.we-net > *,
	.we-reach > *,
	.we-outside > * {
		border-top: 1px solid var(--border-subtle);
		padding: 5px 0;
		font-size: 14px;
		line-height: 20px;
	}
	.we-row th,
	.we-net th,
	.we-reach th,
	.we-outside th {
		text-align: left;
		font-weight: 400;
		white-space: nowrap;
	}
	.we-toggle,
	.we-plain {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-weight: 500;
	}
	.we-row .we-sub {
		padding-left: 14px;
	}
	.we-sub {
		display: none;
		padding-left: 20px;
		font-size: 11px;
		font-weight: 400;
		line-height: 14px;
		color: var(--text-2);
	}
	.we-part {
		display: none;
		position: absolute;
		bottom: 0;
		left: 0;
		height: 2px;
		background-color: var(--accent);
	}
	.we-reach th {
		padding-left: 20px;
		font-weight: 600;
	}
	.we-reach .we-amount {
		font-weight: 600;
	}
	.we-reach > td:last-child {
		padding-right: 6px;
	}
	.we-reach-line {
		display: flex;
		width: 0;
		align-items: center;
		gap: 2px 10px;
	}
	.we-stepper {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 12px;
		font-weight: 400;
		color: var(--text-2);
	}
	.we-steps {
		display: inline-flex;
		align-items: center;
		border: 1px solid var(--border);
		border-radius: 6px;
	}
	.we-reach-date {
		min-width: 100px;
		text-align: center;
		line-height: 18px;
		color: var(--text);
	}
	.we-step {
		display: inline-flex;
		width: 20px;
		height: 20px;
		cursor: pointer;
		align-items: center;
		justify-content: center;
		border-radius: 5px;
		font-size: 13px;
		line-height: 1;
		color: var(--text-2);
	}
	.we-step:hover:not(:disabled) {
		background-color: var(--surface-2);
		color: var(--accent);
	}
	.we-step:disabled {
		cursor: default;
		opacity: 0.35;
	}
	.we-back:disabled {
		visibility: hidden;
	}
	.we-reach-chart td {
		padding: 0 0 2px;
	}
	.we-chip.we-sizer {
		display: block;
		visibility: hidden;
		height: 0;
		overflow: hidden;
		padding-block: 0;
	}
	.we-row {
		position: relative;
	}
	.we-toggle {
		cursor: pointer;
	}
	.we-toggle::after {
		content: '';
		position: absolute;
		inset: 0;
	}
	.we-toggle.we-quiet {
		font-weight: 400;
		color: var(--text-2);
	}
	.we-row:hover > *,
	.we-row.is-lit > * {
		background-color: var(--surface-hover);
	}
	.we-row.is-on > * {
		background-color: var(--accent-soft);
	}
	.we-row.is-on > th {
		box-shadow: inset 2px 0 0 var(--accent);
	}
	.we-row.is-on .we-caret {
		color: var(--accent);
	}
	.we-row > th {
		padding-left: 6px;
	}
	.we-row > td:last-child {
		padding-right: 6px;
	}
	.we-plain {
		padding-left: 20px;
	}
	.we-caret {
		display: inline-block;
		width: 8px;
		color: var(--text-2);
	}
	.we-track {
		width: 42%;
		padding-inline: 16px !important;
	}
	.we-rail {
		position: relative;
		height: 10px;
	}
	.we-bar {
		position: absolute;
		top: 0;
		height: 10px;
		border-radius: 3px;
		min-width: 2px;
	}
	.we-bar.now {
		background-color: var(--accent);
	}
	.we-bar.soon {
		background-color: color-mix(in srgb, var(--accent) 60%, transparent);
	}
	.we-bar.locked {
		background-image: repeating-linear-gradient(135deg, color-mix(in srgb, var(--accent) 55%, transparent) 0 4px, color-mix(in srgb, var(--accent) 25%, transparent) 4px 8px);
	}
	.we-bar.debt {
		background-image: repeating-linear-gradient(135deg, var(--amber) 0 4px, color-mix(in srgb, var(--amber) 45%, transparent) 4px 8px);
	}
	.we-bar.sum {
		background-color: var(--text);
	}
	.we-when {
		padding-right: 12px !important;
		white-space: nowrap;
	}
	.we-chip {
		display: inline-block;
		border-radius: 9999px;
		padding: 1px 8px;
		font-size: 11px;
		line-height: 16px;
		vertical-align: middle;
		background-color: var(--surface-2);
		color: var(--text-2);
	}
	.we-chip.now {
		background-color: var(--accent-soft);
		color: var(--accent);
	}
	.we-chip.debt {
		color: var(--amber);
	}
	.we-amount {
		padding-left: 10px !important;
		white-space: nowrap;
		font-weight: 500;
	}
	.we-amount.is-debt {
		color: var(--amber);
	}
	.we-net > * {
		border-top-color: var(--hairline);
	}
	.we-net th,
	.we-net .we-amount {
		font-weight: 600;
	}
	.we-net th {
		padding-left: 20px;
	}
	.we-net > td:last-child,
	.we-outside > td:last-child {
		padding-right: 6px;
	}
	.we-outside th {
		color: var(--text-2);
	}
	.we-link {
		cursor: pointer;
		font-size: 11px;
		color: var(--text-2);
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.we-link:hover {
		color: var(--text);
	}
	.we-foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin-top: 10px;
	}
	.we-foot .chip {
		cursor: pointer;
	}
	.we-foot .chip.is-on {
		border-color: var(--accent);
		color: var(--accent);
	}
	@container (max-width: 520px) {
		.we-wide {
			display: none;
		}
		.we-sub {
			display: block;
		}
		.we-reach-line {
			width: auto;
			flex-wrap: wrap;
		}
		.we-stepper {
			display: contents;
		}
		.we-steps {
			order: 1;
			flex: 1 1 100%;
			max-width: 220px;
		}
		.we-reach-date {
			min-width: 0;
			flex: 1;
		}
		.we-reach .we-amount {
			vertical-align: top;
		}
		.we-outside th {
			white-space: normal;
		}
		.we-curve :global(svg) {
			max-width: 100%;
			height: auto;
		}
	}
</style>
