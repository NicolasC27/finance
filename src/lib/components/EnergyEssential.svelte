<script lang="ts">
	import { toCss } from '$lib/zoom';
	import { formatEUR, formatEURCompact } from '$lib/format';
	import { formatDegrees } from '$lib/weather';
	import { baselines, regulTone, type DayCost, type Essentials, type Regul } from '$lib/energyGlance';
	import type { ExpectedDebit } from '$lib/nextDebits';

	/** Measured facts around the shown days (src/lib/essentialExtras.ts), each null or empty when unknown. */
	export interface EssentialExtras {
		reasons: (day: string, energy: 'gas' | 'elec') => string[];
		/** Gas cost a reliable heating signature expects on a day at its temperature `t`; null without one. */
		gasExpected: (day: string) => { euros: number; t: number } | null;
		/** The month's estimate at its end, consumption only (`subs`: its subscriptions), as « Repères » reckons it. */
		monthEnd: { total: number; subs: number; detail: string } | null;
		/** Standby once it has risen: the last week's level and the rise (W). */
		standby: { day: string; watts: number; nights: number; rise: number } | null;
		/** Mean indoor °C of the shown day from the Maison sensors (enough readings only). */
		indoor: number | null;
		lastYear: { now: number; then: number; change: number; energies: ('gas' | 'elec')[] } | null;
	}
	import { addDays } from '$lib/linky';
	import { HIGH_DAY, gasWeatherReason, monthConsumed } from '$lib/essentialExtras';
	import EnergyDayStack, { CHART_PAD, dayShort } from './EnergyDayStack.svelte';
	import EnergyPiggy from './EnergyPiggy.svelte';
	import EnergyNextDebits from './EnergyNextDebits.svelte';

	/**
	 * Énergie at a glance: what the latest read day cost (consumption only) against the week before,
	 * what leaves the account in the next 30 days and how the instalments cover each year, then the
	 * last two weeks in euros per day, one chart per energy (gas first, each with its own scale and
	 * usual level), the day numbers under each; each read gas
	 * bar carries a tick at what the heating signature expected at that day's temperature. Gas is judged against what a reliable heating signature
	 * expects at the day's temperature, else against its week before; a segment turns amber only at
	 * HIGH_DAY times that with a measured cause (for gas at its weather, the gap itself). `ahead`: today and tomorrow's gas as the signature
	 * expects them from the forecast, dashed. A click on a day with a load curve (`hasCurve`) asks for
	 * it (`onDay`), that day (`openDay`) staying lit. A press slid right moves both charts back in time
	 * a day per slot (down to the oldest reading; forecast only at the present), « Aujourd’hui » or
	 * Escape bringing them back. Everything else stays behind « Détails ».
	 */
	let {
		rows,
		summary,
		today,
		meters,
		temps,
		reguls,
		debits = [],
		hasCurve = () => false,
		onDay,
		openDay = null,
		ahead = [],
		aheadNote = '',
		extras = null,
		subscriptions = null,
		daySubs = { gas: null, elec: null },
		onRegulMonth,
		tempStyle = 'band'
	}: {
		rows: DayCost[];
		summary: Essentials;
		today: string;
		meters: { gas: boolean; elec: boolean };
		temps: Record<string, number>;
		reguls: Regul[];
		/** Debits expected in the next 30 days (nextDebits.upcoming). */
		debits?: (ExpectedDebit & { detail?: string; alert?: boolean })[];
		hasCurve?: (day: string) => boolean;
		onDay?: (day: string) => void;
		openDay?: string | null;
		ahead?: { day: string; gas: number; t: number }[];
		/** Why the gas forecast is not shown (tooltip of the gas legend), empty when it is. */
		aheadNote?: string;
		extras?: EssentialExtras | null;
		/** Monthly subscriptions of the energies shown, when all are known. */
		subscriptions?: number | null;
		/** Each energy's subscription per day (€), counted in every amount; the bars stay consumption only. */
		daySubs?: { gas: number | null; elec: number | null };
		/** Sets an energy's settlement month by hand (1–12); null goes back to the derived date. */
		onRegulMonth?: (energy: 'gas' | 'elec', month: number | null) => void;
		/** Where the gas chart draws the outdoor temperature (Réglages Énergie). */
		tempStyle?: 'band' | 'over';
	} = $props();
	const monthLong = (iso: string) => new Intl.DateTimeFormat('fr-FR', { month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
	const MONTHS = Array.from({ length: 12 }, (_, i) => monthLong(`2026-${String(i + 1).padStart(2, '0')}-15`));
	/** Energy whose settlement month picker is open. */
	let picking = $state<'gas' | 'elec' | null>(null);
	/** Focuses the month picker and unrolls it at once where the browser allows. */
	function unroll(el: HTMLSelectElement) {
		el.focus();
		try {
			el.showPicker();
		} catch {
			return;
		}
	}
	const pct = (n: number) => `${n > 0 ? '+' : '−'}${Math.abs(Math.round(n * 100))} %`;

	const SHOWN = 14;
	const dayName = (iso: string) => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
	const tipDay = (iso: string) => (iso === today ? 'Aujourd’hui' : iso === addDays(today, 1) ? 'Demain' : new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`)).replace(/^./, (c) => c.toUpperCase()));
	const when = $derived(summary.day === addDays(today, -1) ? 'Hier' : summary.day === addDays(today, -2) ? 'Avant-hier' : dayName(summary.day));
	const at = $derived(rows.findIndex((r) => r.day === summary.day));
	/** First row with a reading: the charts slide back no further. */
	const firstRead = $derived(Math.max(0, rows.findIndex((r) => (meters.gas && r.gas !== null) || (meters.elec && r.elec !== null))));
	const maxBack = $derived(Math.max(0, rows.length - firstRead - SHOWN));
	/** Days the charts are slid back from the present (press and slide). */
	let back = $state(0);
	const shift = $derived(Math.min(back, maxBack));
	const end = $derived(rows.length - shift);
	const shown = $derived(rows.slice(Math.max(0, end - SHOWN), end));
	const coming = $derived(meters.gas && shift === 0 ? ahead.filter((a) => a.day > (shown.at(-1)?.day ?? '')) : []);
	const days = $derived([...shown.map((r) => r.day), ...coming.map((a) => a.day)]);
	const isAhead = (i: number) => i >= shown.length;
	let cardWidth = $state(0);
	const narrow = $derived(cardWidth > 0 && cardWidth < 560);

	/** Subscription per day of a shown energy, 0 when unknown or not shown. */
	const subOf = (energy: 'gas' | 'elec') => (meters[energy] ? (daySubs[energy] ?? 0) : 0);
	const subDay = $derived(subOf('gas') + subOf('elec'));
	/** Says which shown energy's subscription is unknown, so a total without it never passes for complete. */
	const subGap = $derived(
		(['gas', 'elec'] as const)
			.filter((e) => meters[e] && !daySubs[e])
			.map((e) => (e === 'gas' ? 'gaz' : 'élec.'))
			.join(' et ')
	);
	const subNote = $derived(subDay > 0 ? `abonnement ${formatEUR(subDay)} par jour${subGap ? ` (${subGap} inconnu)` : ''}` : 'abonnement inconnu');
	const gasVals = $derived(meters.gas ? rows.map((r) => r.gas) : rows.map(() => null));
	const elecVals = $derived(meters.elec ? rows.map((r) => r.elec) : rows.map(() => null));
	const gasOwn = $derived(baselines(gasVals));
	const elecOwn = $derived(baselines(elecVals));
	const offset = $derived(end - shown.length);
	/** A day's gas against the signature's expectation (`t`: its temperature), else null. */
	const gasVsWeather = (day: string, v: number | null): { change: number; t: number } | null => {
		const e = v !== null ? (extras?.gasExpected(day) ?? null) : null;
		return e && e.euros > 0 ? { change: v! / e.euros - 1, t: e.t } : null;
	};
	/** Usual level of a segment: the signature's expected gas when reliable, else the 7 days before. */
	const usualOf = (energy: 'gas' | 'elec', k: number): number | null => {
		if (energy === 'gas') {
			const e = extras?.gasExpected(rows[k]!.day) ?? null;
			return e ? e.euros : (gasOwn[k] ?? null);
		}
		return elecOwn[k] ?? null;
	};
	/** Measured causes of a costly segment; gas judged at its weather is its own cause once HIGH_DAY times over it (the cold is already in it). */
	const causes = (day: string, energy: 'gas' | 'elec'): string[] => {
		const e = energy === 'gas' ? (extras?.gasExpected(day) ?? null) : null;
		if (!e) return extras?.reasons(day, energy) ?? [];
		const v = rows.find((r) => r.day === day)?.gas ?? null;
		const why = v !== null ? gasWeatherReason(v, e) : null;
		return why ? [why] : [];
	};
	const isHigh = (energy: 'gas' | 'elec', k: number) => {
		const v = (energy === 'gas' ? gasVals : elecVals)[k] ?? null;
		const own = usualOf(energy, k);
		return v !== null && own !== null && own > 0 && v >= own * HIGH_DAY && causes(rows[k]!.day, energy).length > 0;
	};
	const highs = $derived({
		gas: [...shown.map((_, i) => isHigh('gas', offset + i)), ...coming.map(() => false)],
		elec: [...shown.map((_, i) => isHigh('elec', offset + i)), ...coming.map(() => false)]
	});
	const dayTemps = $derived(days.map((d, i) => (isAhead(i) ? (coming[i - shown.length]?.t ?? null) : (temps[d] ?? null))));
	const temp = $derived(temps[summary.day] ?? null);
	const usualTemp = $derived(at >= 0 ? (baselines(rows.map((r) => temps[r.day]))[at] ?? null) : null);
	const legend = $derived(
		[
			{ id: 'gas' as const, label: 'Gaz', on: meters.gas, value: summary.gas, color: 'var(--gas)', usual: at >= 0 ? usualOf('gas', at) : null, weather: gasVsWeather(summary.day, summary.gas) },
			{ id: 'elec' as const, label: 'Électricité', on: meters.elec, value: summary.elec, color: 'var(--accent)', usual: at >= 0 ? usualOf('elec', at) : null, weather: null }
		].filter((s) => s.on)
	);
	/** Day the charts light: the open or shown day, none once the window has slid past it. */
	const focusDay = $derived.by(() => {
		const d = openDay ?? summary.day;
		return shown.some((r) => r.day === d) ? d : null;
	});
	const focusAt = $derived(focusDay ? rows.findIndex((r) => r.day === focusDay) : -1);
	/** Read days of the slid window and each energy's total over them, shown in the legend while no day is lit. */
	const windowSpan = $derived(shown.length ? `${dayShort(shown[0]!.day)} – ${dayShort(shown.at(-1)!.day)}` : '');
	const windowTotal = (energy: 'gas' | 'elec') => {
		const vals = (energy === 'gas' ? gasVals : elecVals).slice(offset, end).filter((v): v is number => v !== null);
		return vals.length ? vals.reduce((a, b) => a + b, 0) + subOf(energy) * vals.length : null;
	};
	let hovers = $state<{ gas: number | null; elec: number | null }>({ gas: null, elec: null });
	let chartsWidth = $state(0);
	let dragging = $state(false);
	let press: { x: number; from: number; slot: number; moved: boolean } | null = null;
	let swallowClick = false;
	/** Starts a press that may slide the charts back in time. */
	function pressDown(e: PointerEvent) {
		swallowClick = false;
		if (e.button !== 0 || !maxBack || !days.length) return;
		press = { x: e.clientX, from: shift, slot: Math.max(1, (chartsWidth - 2 * CHART_PAD) / days.length), moved: false };
	}
	/** Past 4 px the press slides: one day per slot, right towards older days. */
	function pressMove(e: PointerEvent) {
		if (!press) return;
		if (!(e.buttons & 1)) return pressUp();
		const dx = toCss(e.clientX - press.x);
		if (!press.moved) {
			if (Math.abs(dx) <= 4) return;
			press.moved = true;
			dragging = true;
			hovers = { gas: null, elec: null };
			(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		}
		back = Math.min(maxBack, Math.max(0, press.from + Math.round(dx / press.slot)));
	}
	/** Ends the press; a slide swallows the click that follows it. */
	function pressUp() {
		swallowClick = !!press?.moved;
		press = null;
		dragging = false;
	}
	const consumed = $derived(monthConsumed(rows, meters, summary.day));
	/** Days counted in the month block, and the subscriptions of the energies read this month over them. */
	const monthDays = $derived(consumed ? Number(consumed.to.slice(8, 10)) : 0);
	const monthSub = $derived(consumed ? ((consumed.gas !== null ? subOf('gas') : 0) + (consumed.elec !== null ? subOf('elec') : 0)) * monthDays : 0);
	const consumedTip = $derived.by(() => {
		if (!consumed) return '';
		const [y, m] = consumed.month.split('-').map(Number);
		const length = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
		const end = extras?.monthEnd ? ` ; ≈ ${formatEUR(extras.monthEnd.total + (monthSub / Math.max(monthDays, 1)) * length)} fin de mois` : '';
		return `Dépensé en ${monthLong(consumed.to)} — consommation relevée du 1er au ${monthDays}${consumed.missing ? ` (${consumed.missing} j non relevé${consumed.missing > 1 ? 's' : ''})` : ''} + ${subNote}${subscriptions !== null ? ` (${formatEUR(subscriptions)}/mois)` : ''}, sans régul.${end}`;
	});
	/** Tooltip of the day's outdoor and indoor temperatures beside the gas legend. */
	const airTip = $derived(
		`Températures moyennes du ${dayShort(summary.day)} — ${[
			temp !== null ? `dehors : Réglages › Météo${usualTemp !== null && Math.abs(temp - usualTemp) >= 2 ? `, ${formatDegrees(Math.abs(temp - usualTemp))}C ${temp < usualTemp ? 'plus froid' : 'plus doux'} que les 7 jours d’avant` : ''}` : '',
			extras?.indoor != null ? 'dedans : capteurs Maison (jours d’au moins 12 h relevées)' : ''
		]
			.filter(Boolean)
			.join(' ; ')}`
	);
	/** An amount without its euro sign, in a line under a total that carries it. */
	const bare = (n: number) => formatEUR(n).replace(/\s*€$/, '');
	/** What the instalments of a settlement year cover, said in plain words (« payé 13 % de trop »). */
	/** Share of the year's instalments the estimated cost leaves unused (negative: gone past them). */
	const leftOf = (r: Regul) => (r.planned > 0 ? 1 - r.cost / r.planned : 0);
	/** « reste 12 % » of the instalments, « dépassé de 39 % » once the cost goes past them, « juste » within 2 %. */
	const leftLabel = (r: Regul) => {
		const left = leftOf(r);
		if (Math.abs(left) < 0.02) return 'juste';
		return left >= 0 ? `reste ${Math.round(left * 100)} %` : `dépassé de ${Math.round(-left * 100)} %`;
	};
	const coverTip = (r: Regul) => {
		const left = leftOf(r);
		const why = `${r.instalments} mensualités de ${formatEURCompact(r.planned / r.instalments)} (${formatEURCompact(r.planned)}) pour ≈ ${formatEURCompact(r.cost)} d’énergie estimée sur l’année, soit ≈ ${formatEURCompact(r.cost / r.instalments)} par mensualité`;
		return Math.abs(left) < 0.02
			? `Mensualités justes — ${why}`
			: left > 0
				? `Reste ${Math.round(left * 100)} % de tes mensualités — ${why} ; ce reste revient à la régul.`
				: `Mensualités dépassées de ${Math.round(-left * 100)} % — ${why} ; l’écart est à payer à la régul.`;
	};
</script>

{#snippet gap(value: number | null, usual: number | null)}
	{#if value !== null && usual !== null && usual > 0 && Math.abs(value / usual - 1) >= 0.05}
		{@const change = value / usual - 1}
		<span class="tabular font-medium" style="color: {change < 0 ? 'var(--accent)' : 'var(--text-secondary)'};" title="Moyenne des 7 jours d’avant relevés : {formatEUR(usual)} par jour">
			{`${change > 0 ? '↑' : '↓'} ${Math.abs(Math.round(change * 100))} % vs d’habitude`}
		</span>
	{/if}
{/snippet}

{#snippet weatherGap(w: { change: number; t: number }, usual: number)}
	{#if Math.abs(w.change) >= 0.05}
		<span class="tabular font-medium" style="color: {w.change < 0 ? 'var(--accent)' : 'var(--text-secondary)'};" title="La signature de chauffage attend {formatEUR(usual)} de gaz à {formatDegrees(w.t)}C de moyenne">{pct(w.change)} vs attendu à {Math.round(w.t)} °C</span>
	{/if}
{/snippet}

<svelte:window onkeydown={(e) => e.key === 'Escape' && shift > 0 && !e.defaultPrevented && (back = 0)} />

<section class="card essential p-4 text-[12px]" aria-label="Coût de l’énergie par jour" bind:clientWidth={cardWidth}>
	<div class="flex flex-wrap items-end justify-between gap-x-5 gap-y-3">
		<div class="flex flex-wrap items-start gap-x-6 gap-y-3">
		<div>
			<p class="label-xs">{when}</p>
			<div class="mt-1 flex flex-wrap items-baseline gap-x-3">
				<p class="stat-amount tabular" title="Conso {formatEUR(summary.total)}{subDay > 0 ? ` + ${subNote}` : ` (${subNote})`} — L’écart en % compare la conso seule{summary.usual !== null ? ` (7 jours d’avant : ${formatEUR(summary.usual)} par jour)` : ''}">{formatEUR(summary.total + subDay)}</p>
				{@render gap(summary.total, summary.usual)}
				{#if extras?.lastYear && Math.abs(extras.lastYear.change) >= 0.03}
					{@const y = extras.lastYear}
					<span class="meta-xs tabular" title="7 jours : {formatEUR(y.now)} · un an avant : {formatEUR(y.then)} — Aux prix d’aujourd’hui{y.energies.includes('gas') ? ', gaz ramené à la météo de cette semaine' : legend.some((x) => x.id === 'gas') ? ', sans le gaz : signature pas encore fiable' : ''}">{pct(y.change)} 7 j vs l’an dernier{y.energies.length === 1 && legend.length > 1 ? (y.energies[0] === 'gas' ? ' (gaz)' : ' (élec.)') : ''}</span>
				{/if}
			</div>
			{#if subDay > 0}<p class="meta-xs tabular mt-0.5">dont abo {formatEUR(subDay)}</p>{/if}
		</div>
		{#if consumed}
			{@const n = monthDays}
			<div title={consumedTip}>
				<p class="label-xs">{monthLong(consumed.to)}, du 1er au {n}</p>
				<p class="stat-amount tabular mt-1">{formatEUR(consumed.total + monthSub)}</p>
				<p class="meta-xs tabular mt-0.5">
					{#if meters.gas && meters.elec}gaz {consumed.gas !== null ? bare(consumed.gas + subOf('gas') * n) : '—'} · élec. {consumed.elec !== null ? bare(consumed.elec + subOf('elec') * n) : '—'}{/if}{#if monthSub > 0}{meters.gas && meters.elec ? ' · ' : 'dont '}abo {bare(monthSub)}{/if}
				</p>
			</div>
		{/if}
		</div>
		<div class="flex items-end gap-x-4 gap-y-2 {narrow ? 'w-full flex-wrap' : ''}">
			{#each reguls as r (r.id)}
				{@const t = regulTone(r.amount, r.due, today)}
				{@const tone = t === 'fair' ? 'var(--text-secondary)' : t === 'refund' ? 'var(--accent)' : t === 'alert' ? 'var(--amber)' : 'var(--text)'}
				<div class="flex items-end gap-2" title={coverTip(r)}>
					<EnergyPiggy cover={r.cover} color={tone} width={30} />
					<div>
						<p class="meta-xs whitespace-nowrap">
							Régul. {r.id === 'gas' ? 'gaz' : 'élec.'}
							{#if onRegulMonth}
								{#if !r.due}·{/if}
								<span class="regul-anchor">
									<button type="button" class="regul-month" title={r.due ? 'Changer le mois' : 'Choisir le mois de la régul.'} aria-expanded={picking === r.id} onclick={() => (picking = r.id)}>{r.due ? `en ${monthLong(r.due)}` : 'mois ?'}</button>
									{#if picking === r.id}
										<select
											class="regul-pick"
											aria-label="Mois de la régul. {r.id === 'gas' ? 'gaz' : 'élec.'}"
											value={r.dueSet && r.due ? String(Number(r.due.slice(5, 7))) : ''}
											onchange={(e) => {
												const v = e.currentTarget.value;
												onRegulMonth(r.id, v ? Number(v) : null);
												picking = null;
											}}
											onblur={() => (picking = null)}
											onkeydown={(e) => e.key === 'Escape' && (picking = null)}
											use:unroll
										>
											<option value="">Auto</option>
											{#each MONTHS as m, i (m)}<option value={String(i + 1)}>{m}</option>{/each}
										</select>
									{/if}
								</span>
							{:else if r.due}
								en {monthLong(r.due)}
							{/if}
						</p>
						{#if t === 'fair'}
							<p class="tabular whitespace-nowrap">mensualité juste</p>
						{:else}
							<p class="tabular font-medium whitespace-nowrap" style="color: {tone};">≈ {formatEURCompact(Math.abs(r.amount))} {r.amount < 0 ? 'rendus' : 'à payer'}</p>
						{/if}
						<p class="meta-xs tabular whitespace-nowrap">mensualité {formatEURCompact(r.planned / r.instalments)} · coût {formatEURCompact(r.cost / r.instalments)} · <b class="font-medium" style="color: var(--text);">{leftLabel(r)}</b></p>
					</div>
				</div>
			{/each}
			{#if debits.some((d) => d.kind !== 'settlement')}
				<div class="min-w-0 {narrow ? 'w-full' : 'max-w-56'}"><EnergyNextDebits {debits} /></div>
			{/if}
		</div>
	</div>

	{#snippet tipFor(energy: 'gas' | 'elec', i: number)}
		{@const day = days[i]!}
		{@const color = energy === 'gas' ? 'var(--gas)' : 'var(--accent)'}
		{@const t = dayTemps[i] ?? null}
		{@const e = energy === 'gas' && !isAhead(i) && (gasVals[offset + i] ?? null) !== null ? (extras?.gasExpected(day) ?? null) : null}
		<span class="tip-date">{tipDay(day)}{#if t !== null && energy === 'gas' && !e}<span class="tabular">{` · ${Math.round(t)} °C`}</span>{/if}</span>
		{#if isAhead(i)}
			{@const f = coming[i - shown.length]}
			{#if f && energy === 'gas'}<span class="tip-value"><span class="key" style="background-color: {color};"></span><b class="tabular">≈ {formatEUR(f.gas + subOf('gas'))}</b><span class="tip-note">prévu</span></span>{:else}<span class="tip-note">pas encore relevé</span>{/if}
		{:else}
			{@const v = (energy === 'gas' ? gasVals : elecVals)[offset + i] ?? null}
			{#if v === null}
				<span class="tip-note">pas encore relevé</span>
			{:else}
				{@const w = energy === 'gas' ? gasVsWeather(day, v) : null}
				{@const own = usualOf(energy, offset + i)}
				{@const change = w ? w.change : own ? v / own - 1 : null}
				<span class="tip-value"><span class="key" style="background-color: {color};"></span><b class="tabular">{formatEUR(v + subOf(energy))}</b>{#if change !== null && Math.abs(change) >= 0.1}<span class="tip-note tabular">{pct(change)}{w ? '' : ' vs d’habitude'}</span>{/if}</span>
				{#if subOf(energy) > 0}<span class="tip-note tabular">dont abonnement {formatEUR(subOf(energy))}</span>{/if}
				{#if e}<span class="tip-note tip-expect tabular"><span class="tick-key"></span>attendu ≈ {formatEUR(e.euros + subOf(energy))} à {Math.round(e.t)} °C</span>{/if}
				{#if highs[energy][i]}<span class="tip-why"><span class="tip-dot"></span>{causes(day, energy).join(' · ')}</span>{/if}
			{/if}
		{/if}
	{/snippet}
	{#snippet tipGas(i: number)}{@render tipFor('gas', i)}{/snippet}
	{#snippet tipElec(i: number)}{@render tipFor('elec', i)}{/snippet}
	<div
		class="relative mt-4 space-y-3"
		class:slide={maxBack > 0}
		class:sliding={dragging}
		bind:clientWidth={chartsWidth}
		onpointerdown={pressDown}
		onpointermove={pressMove}
		onpointerup={pressUp}
		onpointercancel={pressUp}
		onclickcapture={(e) => {
			if (!swallowClick) return;
			swallowClick = false;
			e.stopPropagation();
		}}
		role="presentation"
	>
		{#if shift > 0}
			<button type="button" class="btn btn-secondary btn-sm today-btn" title="Revenir aux derniers jours (Échap)" onpointerdown={(e) => e.stopPropagation()} onclick={() => (back = 0)}>Aujourd’hui</button>
		{/if}
		{#each legend as s (s.id)}
			{@const own = s.id === 'gas'}
			<div>
				<p class="flex flex-wrap items-baseline gap-x-2" title={own && aheadNote ? aheadNote : undefined}>
					<span class="flex items-center gap-1.5 text-secondary"><span class="key" style="background-color: {s.color};"></span>{s.label}</span>
					{#if focusDay}
						<b class="amount-md tabular" title={s.value !== null && subOf(s.id) > 0 ? `Conso ${formatEUR(s.value)} + abonnement ${formatEUR(subOf(s.id))}` : undefined}>{s.value !== null ? formatEUR(s.value + subOf(s.id)) : '—'}</b>
						{#if s.weather && s.usual !== null}{@render weatherGap(s.weather, s.usual)}{:else}{@render gap(s.value, s.usual)}{/if}
					{:else}
						{@const total = windowTotal(s.id)}
						<span class="meta-xs tabular">{windowSpan} · {total !== null ? formatEUR(total) : '—'}</span>
					{/if}
					{#if s === legend[0] && focusDay && shift === 0 && (temp !== null || extras?.indoor != null)}
						<span class="meta-xs tabular ml-auto" title={airTip}>{[temp !== null ? `dehors ${Math.round(temp)}°` : '', extras?.indoor != null ? `dedans ${Math.round(extras.indoor)}°` : ''].filter(Boolean).join(' · ')}</span>
					{/if}
					{#if !own && extras?.standby}
						{@const sb = extras.standby}
						<span class="meta-xs tabular ml-auto" title="Veille des {sb.nights} dernières nuits — Plus basse demi-heure entre 0 h et 6 h, comparée au mois d’avant">veille {Math.round(sb.watts)} W ↑ +{Math.round(sb.rise)} W</span>
					{/if}
				</p>
				<EnergyDayStack
					{days}
					gas={own ? [...gasVals.slice(offset, end), ...coming.map(() => null)] : days.map(() => null)}
					elec={own ? days.map(() => null) : [...elecVals.slice(offset, end), ...coming.map(() => null)]}
					gasAhead={own ? [...shown.map(() => null), ...coming.map((a) => a.gas)] : []}
					temps={own ? dayTemps : []}
					{tempStyle}
					expected={own ? [...shown.map((r) => extras?.gasExpected(r.day)?.euros ?? null), ...coming.map(() => null)] : []}
					aheadFrom={shown.length}
					highlight={focusDay}
					highs={{ gas: own ? highs.gas : [], elec: own ? [] : highs.elec }}
					usual={focusAt >= 0 ? usualOf(s.id, focusAt) : null}
					height={80}
					axis
					monthAtStart={shift > 0}
					label="{s.label} : coût par jour"
					pickable={!own && onDay ? (i) => !isAhead(i) && hasCurve(days[i]!) : undefined}
					onPick={(i) => onDay?.(days[i]!)}
					tip={dragging ? undefined : own ? tipGas : tipElec}
					bind:hover={hovers[s.id]}
				/>
			</div>
		{/each}
	</div>

</section>

<style>
	.key {
		display: inline-block;
		flex-shrink: 0;
		width: 8px;
		height: 8px;
		border-radius: 2px;
	}
	.regul-month {
		color: inherit;
		cursor: pointer;
		text-decoration: underline dotted color-mix(in oklab, currentColor 40%, transparent);
		text-underline-offset: 2px;
		transition: text-decoration-color var(--motion-fast, 120ms) ease;
	}
	.regul-month:hover,
	.regul-month:focus-visible {
		text-decoration-color: currentColor;
	}
	.regul-anchor {
		position: relative;
		display: inline-block;
	}
	.regul-pick {
		position: absolute;
		top: calc(100% + 2px);
		left: 0;
		z-index: 20;
		max-width: 8rem;
		padding: 0 2px;
		border: 1px solid var(--hairline);
		border-radius: 6px;
		background-color: var(--surface);
		color: var(--text);
		font-size: 11px;
	}
	.slide {
		cursor: grab;
		touch-action: pan-y;
	}
	.sliding,
	.sliding :global(*) {
		cursor: grabbing !important;
		user-select: none;
	}
	.today-btn {
		position: absolute;
		top: -2px;
		right: 0;
		z-index: 5;
	}
	.tip-date {
		font-size: 10.5px;
		color: var(--text-secondary);
	}
	.tip-value {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		color: var(--text);
	}
	.tip-note {
		font-size: 11px;
		color: var(--text-secondary);
	}
	.tip-expect {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.tick-key {
		width: 10px;
		height: 2px;
		border-radius: 1px;
		background-color: var(--text);
		opacity: 0.7;
	}
	.tip-why {
		display: flex;
		align-items: center;
		gap: 5px;
		font-size: 11px;
		color: var(--text);
	}
	.tip-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background-color: var(--amber);
	}
</style>
