<script lang="ts">
	import { Tween } from 'svelte/motion';
	import { cubicInOut } from 'svelte/easing';
	import ReviewChart from '$lib/components/ReviewChart.svelte';
	import SplitBar from '$lib/components/SplitBar.svelte';
	import { SPLIT_PRESETS, normalizeSplit, reviewBudget, type SavingsSplit } from '$lib/budgetReview';
	import { askReviewAi, getMonthlySavings, getReturnAssumptions, getReviewInput, idlePath, pathFor, readReview, reviewAiReady, reviewAiState, stopReviewAi } from '$lib/budgetReview.svelte';
	import { plainEuros, reviewFacts, type ReviewAiRequest } from '$lib/budgetReviewAi';
	import { reducedMotion } from '$lib/motion.svelte';
	import { getAutoRealRate } from '$lib/projectionBase.svelte';
	import { todayIso } from '$lib/rangeCalendar';
	import { navigate } from '$lib/router.svelte';
	import { formatDate, formatEURCompact as money, maskAmounts } from '$lib/sensitiveFormat';
	import { persistJson } from '$lib/storage';
	import { txState } from '$lib/store.svelte';
	import { getNetWorth, getWealthLayers } from '$lib/wealth.svelte';

	/**
	 * « Bilan »: the whole picture on one sheet, drawn like a nautical chart, apart from the look of
	 * the rest of the app on purpose. Top: what comes in and goes out each month. The chart: the
	 * last twelve months as land, the ten years ahead as water, the route redrawn live when the
	 * split of the monthly savings is dragged. Below: where 100 € of income go, the points the app
	 * raises from its own thresholds, and the AI's reading of these same figures (local relay).
	 * The app computes every number; the AI only comments, and nothing here changes the data.
	 */

	const SPLIT_KEY = 'budget:review-split';
	const DRAW_MS = 3200;
	const HORIZON = 120;
	const today = todayIso();

	function storedSplit(): SavingsSplit {
		try {
			const kept = JSON.parse(localStorage.getItem(SPLIT_KEY) ?? 'null') as SavingsSplit | null;
			return kept ? normalizeSplit(kept) : SPLIT_PRESETS[1]!.split;
		} catch {
			return SPLIT_PRESETS[1]!.split;
		}
	}
	let split = $state<SavingsSplit>(storedSplit());
	$effect(() => {
		persistJson(SPLIT_KEY, split);
	});

	const input = $derived(getReviewInput());
	const review = $derived(readReview(money));
	const monthly = $derived(getMonthlySavings());
	const path = $derived(pathFor(split));
	const idle = $derived(idlePath());
	const assumptions = $derived(getReturnAssumptions());
	const netWorth = $derived(getNetWorth());
	const past = $derived.by(() => {
		const days = getWealthLayers().slice(-365);
		return days.filter((_, i) => i % 7 === 0 || i === days.length - 1).map((d) => ({ iso: d.iso, total: d.total }));
	});
	const ready = $derived(input.months > 0);
	const preset = $derived(SPLIT_PRESETS.find((p) => p.split.livret === split.livret && p.split.actions === split.actions && p.split.crypto === split.crypto)?.id ?? null);

	const drawn = new Tween(0, { duration: DRAW_MS, easing: cubicInOut });
	function trace() {
		void drawn.set(0, { duration: 0 }).then(() => drawn.set(1, { duration: reducedMotion.current ? 0 : DRAW_MS }));
	}
	let traced = false;
	$effect(() => {
		if (!ready || traced) return;
		traced = true;
		trace();
	});

	/** Where 100 € of income go: the biggest categories, the rest of the spending, what is left. */
	const flow = $derived.by(() => {
		const whole = Math.max(input.income, input.expenses);
		if (!(whole > 0)) return [];
		const named = review.top.reduce((s, c) => s + c.monthly, 0);
		const parts = [...review.top.map((c, i) => ({ label: c.label, amount: c.monthly, tone: `spend-${i % 5}`, drift: review.drifts.find((d) => d.label === c.label)?.changePct ?? null })), { label: 'Autres dépenses', amount: Math.max(0, Math.round(input.expenses - named)), tone: 'spend-rest', drift: null }, { label: 'Mis de côté', amount: Math.max(0, review.saved), tone: 'kept', drift: null }];
		return parts.filter((p) => p.amount > 0).map((p) => ({ ...p, share: (p.amount / whole) * 100, of100: input.income > 0 ? Math.round((p.amount / input.income) * 100) : null }));
	});
	const incomeMark = $derived(input.expenses > input.income && input.expenses > 0 ? (input.income / input.expenses) * 100 : null);

	const pct = (v: number) => String(v).replace('.', ',');
	const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${pct(Math.abs(v))}`;

	function request(): ReviewAiRequest {
		const plain = reviewBudget(input, plainEuros);
		const list = [...SPLIT_PRESETS, ...(preset ? [] : [{ id: 'actuel', label: 'Ta répartition', split }])];
		return {
			aujourdhui: today,
			faits: reviewFacts(input, plain, netWorth),
			points: plain.points.map((p) => `${p.title}. ${p.detail}`),
			hypotheses: [
				`Livret : ${pct(assumptions.livret.real)} % par an après inflation, à ${assumptions.livret.spread} point près.`,
				`Actions : ${assumptions.actions.real} % par an après inflation sur très longue durée, avant frais et impôt, à ${assumptions.actions.spread} points près ; elles peuvent baisser fortement plusieurs années de suite.`,
				`Crypto : aucun gain compté, fourchette de ${assumptions.crypto.spread} points par an ; pas d’historique long.`,
				`Ce qu’il possède déjà garde le rendement de sa répartition actuelle : ${pct(getAutoRealRate())} % par an après inflation.`,
				`Épargne placée chaque mois : ${plainEuros(monthly)}. Les crédits en cours se remboursent au rythme actuel.`,
				'Tous les montants à 10 ans sont en euros d’aujourd’hui.'
			],
			scenarios: list.map((s) => {
				const p = pathFor(s.split);
				return { id: s.id, label: s.label, ...s.split, central: p.central[HORIZON]!, bas: p.low[HORIZON]!, haut: p.high[HORIZON]! };
			})
		};
	}
	const reading = $derived(reviewAiState.answer);
	const suggested = $derived(SPLIT_PRESETS.find((p) => p.id === reading?.scenario) ?? null);
	const chapters = $derived(
		reading
			? [
					{ title: 'Tes dépenses', lines: reading.depenses },
					{ title: 'Ton épargne', lines: reading.epargne },
					{ title: 'Où placer la suite', lines: reading.placements },
					{ title: 'À surveiller', lines: reading.attention }
				].filter((c) => c.lines.length > 0)
			: []
	);
</script>

<div class="sheet-wrap">
	<article class="sheet" data-review>
		{#if !txState.loaded && !txState.loadError}
			<p class="quiet">Lecture de tes relevés…</p>
		{:else if !ready}
			<h1>Bilan</h1>
			<p class="lede">Il faut au moins un mois complet de relevés pour dresser le bilan.</p>
			<button type="button" class="act" onclick={() => navigate('/transactions')}>Importer mes opérations</button>
		{:else}
			<header class="title">
				<div>
					<h1>Bilan</h1>
					<p class="quiet">au {formatDate(today)}, d’après tes {input.months} derniers mois complets</p>
				</div>
				<p class="lede">
					Chaque mois, <em>{money(input.income)}</em> entrent et <em>{money(input.expenses)}</em> sortent.
					{#if review.saved >= 0}
						Il te reste <em class="kept">{money(review.saved)}</em>{#if review.savedPct !== null}, soit {pct(review.savedPct)} % de tes revenus{/if}.
					{:else}
						Il te manque <em class="kept">{money(-review.saved)}</em> chaque mois.
					{/if}
				</p>
			</header>

			<section class="voyage" aria-label="Trajectoire sur dix ans">
				<div class="voyage-head">
					<h2>
						En continuant ainsi, ton patrimoine net passe de {money(path.central[0]!)} à environ <em>{money(path.central[HORIZON]!)}</em> dans dix ans
					</h2>
					<p class="quiet">entre {money(path.low[HORIZON]!)} et {money(path.high[HORIZON]!)} selon les hypothèses, en euros d’aujourd’hui</p>
				</div>
				<ReviewChart {past} {path} {idle} drawn={drawn.current} {today} {money} />
				<ul class="key" aria-label="Légende">
					<li><i class="k-road"></i>les 12 derniers mois</li>
					<li><i class="k-route"></i>trajectoire centrale</li>
					<li><i class="k-shallows"></i>fourchette des hypothèses</li>
					<li><i class="k-idle"></i>si l’épargne reste sur le compte</li>
					<li class="key-act"><button type="button" class="link" onclick={trace}>Retracer</button></li>
				</ul>

				<div class="helm">
					<p class="helm-label">
						{#if monthly > 0}Où vont tes <b>{money(monthly)}</b> d’épargne par mois{:else}Tu ne mets rien de côté en moyenne : la répartition ne change rien pour l’instant{/if}
					</p>
					<SplitBar bind:split />
					<div class="presets" role="group" aria-label="Répartitions types">
						{#each SPLIT_PRESETS as p (p.id)}
							<button type="button" class="preset" aria-pressed={preset === p.id} onclick={() => (split = p.split)}>{p.label}{#if suggested?.id === p.id}<span class="by-ai" title="La répartition que l’IA trouve la plus cohérente avec tes chiffres"> ✦</span>{/if}</button>
						{/each}
					</div>
					<p class="fine">
						Hypothèses par an, après inflation : livret {signed(assumptions.livret.real)} % (± {assumptions.livret.spread}), actions {signed(assumptions.actions.real)} % (± {assumptions.actions.spread}), crypto {signed(assumptions.crypto.real)} % (± {assumptions.crypto.spread}). Ce que tu possèdes déjà garde son rendement actuel ({signed(getAutoRealRate())} %). Ce sont des hypothèses, pas des prévisions.
					</p>
				</div>
			</section>

			<div class="lower">
				<section aria-label="Où va l’argent">
					<h2>Sur 100 € gagnés</h2>
					<div class="flow" style="--drawn: {Math.min(1, drawn.current * 1.6)};">
						{#each flow as part (part.label)}
							<i class={part.tone} style="width: {part.share}%;" title="{part.label} : {money(part.amount)} par mois"></i>
						{/each}
						{#if incomeMark !== null}<b class="income-mark" style="left: {incomeMark}%;" title="Tes revenus s’arrêtent ici"></b>{/if}
					</div>
					<table class="flow-table">
						<tbody>
							{#each flow as part (part.label)}
								<tr class:is-kept={part.tone === 'kept'}>
									<td><i class={part.tone}></i></td>
									<th scope="row">{part.label}{#if part.drift !== null}<span class="drift" title="Sur les 3 derniers mois, par rapport à d’habitude"> +{part.drift} %</span>{/if}</th>
									<td class="num">{part.of100 === null ? '' : `${part.of100} €`}</td>
									<td class="num quiet">{money(part.amount)} / mois</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</section>

				<section aria-label="Points à surveiller">
					<h2>Points à surveiller</h2>
					{#if review.points.length === 0}
						<p class="quiet">Rien à signaler avec les seuils de l’app.</p>
					{:else}
						<ul class="notes">
							{#each review.points as point (point.id)}
								<li class={point.level}>
									<svg viewBox="0 0 16 16" aria-hidden="true">
										{#if point.level === 'alert'}<path d="M8 1.5 15 14H1z" class="solid" />{:else if point.level === 'watch'}<path d="M8 1.5 14.5 8 8 14.5 1.5 8z" />{:else}<path d="m2.5 8.5 3.5 3.5 7.5-8" />{/if}
									</svg>
									<div>
										<p class="note-title">{point.title}</p>
										<p class="note-detail">{point.detail}</p>
									</div>
								</li>
							{/each}
						</ul>
					{/if}
				</section>
			</div>

			<section class="pilot" aria-label="Lecture de l’IA">
				<div class="pilot-head">
					<h2>La lecture de l’IA</h2>
					{#if reviewAiState.asking}
						<button type="button" class="link" onclick={stopReviewAi}>Arrêter</button>
					{:else if reading}
						<p class="quiet">lue le {formatDate(reviewAiState.at)} · <button type="button" class="link" onclick={() => askReviewAi(request())}>Relire avec les chiffres du jour</button></p>
					{/if}
				</div>
				{#if reviewAiState.asking}
					<p class="lede">L’IA lit tes chiffres… 10 à 30 secondes.</p>
				{:else if reviewAiState.error}
					<p class="error">{reviewAiState.error}</p>
					<button type="button" class="act" onclick={() => askReviewAi(request())}>Réessayer</button>
				{:else if reading}
					<p class="lede">{maskAmounts(reading.resume)}</p>
					{#if reading.priorites.length > 0}
						<ol class="steps" aria-label="Par quoi commencer">
							{#each reading.priorites as step (step)}<li>{maskAmounts(step)}</li>{/each}
						</ol>
					{/if}
					<div class="chapters">
						{#each chapters as chapter (chapter.title)}
							<div>
								<h3>{chapter.title}</h3>
								{#each chapter.lines as l (l)}<p>{maskAmounts(l)}</p>{/each}
							</div>
						{/each}
					</div>
					{#if suggested && suggested.id !== preset}
						<button type="button" class="act" onclick={() => (split = suggested.split)}>Voir la répartition « {suggested.label} » sur la carte</button>
					{/if}
				{:else if reviewAiReady()}
					<p class="lede">L’IA reçoit les chiffres de cette page, rien d’autre, et dit par quoi commencer.</p>
					<button type="button" class="act" onclick={() => askReviewAi(request())}>Demander la lecture</button>
				{:else}
					<p class="lede">Le relais IA n’est pas branché.</p>
					<button type="button" class="act" onclick={() => navigate('/ia')}>Brancher le relais</button>
				{/if}
			</section>

			<p class="fine foot">L’app calcule, l’IA commente. Ni l’une ni l’autre n’est un conseiller financier : avant de placer de l’argent, regarde les frais, la fiscalité et ta propre situation.</p>
		{/if}
	</article>
</div>

<style>
	.sheet-wrap {
		container-type: inline-size;
		padding: 8px 6px 28px;
	}
	.sheet {
		--water: #f5f9f9;
		--shallows: #c3e2ee;
		--isobath: #5aa3c2;
		--land: #f1e2a8;
		--ink: #17262b;
		--course: #b3126d;
		max-width: 1180px;
		margin: 0 auto;
		padding: 26px 28px 22px;
		font-size: 13px;
		line-height: 1.5;
		color: var(--ink);
		background-color: var(--water);
		box-shadow:
			0 0 0 1px var(--ink),
			0 0 0 5px var(--water),
			0 0 0 6.5px var(--ink);
	}
	/* Night chart, on the dark themes (those without the `light` class on <html>): deep water, dark
	   land, pale ink, and the same magenta lightened until it reads on the water (6:1) */
	:global(html:not(.light)) .sheet {
		--water: #0b1c2a;
		--shallows: #1b4259;
		--isobath: #6db3d1;
		--land: #52482a;
		--ink: #dfe8ea;
		--course: #f368b7;
	}
	h1 {
		font-family: 'DM Serif Display', Georgia, serif;
		font-size: 46px;
		font-weight: 400;
		line-height: 1;
		letter-spacing: -0.01em;
	}
	h2 {
		font-family: 'DM Serif Display', Georgia, serif;
		font-size: 21px;
		font-weight: 400;
		line-height: 1.2;
		text-wrap: balance;
	}
	h3 {
		margin-bottom: 3px;
		font-size: 13px;
		font-weight: 650;
	}
	em {
		font-family: 'DM Serif Display', Georgia, serif;
		font-style: italic;
		white-space: nowrap;
	}
	.quiet {
		font-size: 12px;
		color: color-mix(in srgb, var(--ink) 68%, transparent);
	}
	.fine {
		max-width: 86ch;
		font-size: 11px;
		line-height: 1.45;
		color: color-mix(in srgb, var(--ink) 66%, transparent);
	}
	.title {
		display: grid;
		gap: 10px 32px;
		align-items: end;
		padding-bottom: 16px;
		border-bottom: 1px solid var(--ink);
	}
	.title .quiet {
		margin-top: 6px;
	}
	.lede {
		max-width: 46ch;
		font-size: 16px;
		line-height: 1.45;
	}
	.lede em {
		font-size: 21px;
	}
	.kept {
		color: var(--course);
	}
	.voyage {
		padding-top: 18px;
	}
	.voyage-head {
		margin-bottom: 4px;
	}
	.voyage-head h2 {
		max-width: 30ch;
		font-size: 25px;
	}
	.voyage-head em {
		color: var(--course);
	}
	.voyage-head .quiet {
		margin-top: 4px;
	}
	.key {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 18px;
		align-items: center;
		margin-top: 2px;
		font-size: 11px;
		color: color-mix(in srgb, var(--ink) 72%, transparent);
	}
	.key li {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.key i {
		display: inline-block;
		width: 22px;
		height: 0;
	}
	.key .k-road {
		border-top: 1.7px solid var(--ink);
	}
	.key .k-route {
		border-top: 2.2px dashed var(--course);
	}
	.key .k-idle {
		border-top: 1.2px dotted color-mix(in srgb, var(--ink) 60%, transparent);
	}
	.key .k-shallows {
		height: 9px;
		background-color: var(--shallows);
	}
	.key-act {
		margin-left: auto;
	}
	.link {
		cursor: pointer;
		text-decoration: underline;
		text-underline-offset: 3px;
		color: inherit;
	}
	.link:hover {
		color: var(--course);
	}
	.helm {
		display: grid;
		gap: 8px;
		margin-top: 16px;
	}
	.helm-label {
		font-size: 14px;
	}
	.presets {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.preset {
		cursor: pointer;
		border: 1px solid color-mix(in srgb, var(--ink) 40%, transparent);
		padding: 2px 10px;
		font-size: 12px;
	}
	.preset:hover {
		border-color: var(--ink);
	}
	.preset[aria-pressed='true'] {
		border-color: var(--ink);
		background-color: var(--ink);
		color: var(--water);
	}
	.by-ai {
		color: var(--course);
	}
	.preset[aria-pressed='true'] .by-ai {
		color: var(--land);
	}
	.lower {
		display: grid;
		gap: 26px 40px;
		margin-top: 26px;
		padding-top: 20px;
		border-top: 1px solid var(--ink);
	}
	.lower h2,
	.pilot h2 {
		margin-bottom: 12px;
	}
	.flow {
		position: relative;
		display: flex;
		height: 26px;
		border: 1px solid var(--ink);
		clip-path: inset(0 calc((1 - var(--drawn)) * 100%) 0 0);
	}
	.flow i + i {
		border-left: 1px solid var(--ink);
	}
	.spend-0 {
		background-image: repeating-linear-gradient(135deg, color-mix(in srgb, var(--ink) 78%, transparent) 0 1.4px, transparent 1.4px 4px);
	}
	.spend-1 {
		background-image: repeating-linear-gradient(45deg, color-mix(in srgb, var(--ink) 60%, transparent) 0 1.2px, transparent 1.2px 5px);
	}
	.spend-2 {
		background-image: repeating-linear-gradient(90deg, color-mix(in srgb, var(--ink) 50%, transparent) 0 1px, transparent 1px 5px);
	}
	.spend-3 {
		background-image: radial-gradient(color-mix(in srgb, var(--ink) 62%, transparent) 0.9px, transparent 1.1px);
		background-size: 5px 5px;
	}
	.spend-4 {
		background-image: repeating-linear-gradient(0deg, color-mix(in srgb, var(--ink) 42%, transparent) 0 1px, transparent 1px 5px);
	}
	.spend-rest {
		background-color: color-mix(in srgb, var(--ink) 7%, transparent);
	}
	.flow .kept,
	.flow-table i.kept {
		background-color: var(--course);
	}
	.income-mark {
		position: absolute;
		top: -5px;
		bottom: -5px;
		width: 0;
		border-left: 2px solid var(--course);
	}
	.flow-table {
		width: 100%;
		margin-top: 10px;
		border-collapse: collapse;
	}
	.flow-table td,
	.flow-table th {
		padding: 4px 0;
		border-bottom: 1px solid color-mix(in srgb, var(--ink) 14%, transparent);
		font-weight: 400;
		text-align: left;
	}
	.flow-table td:first-child {
		width: 22px;
	}
	.flow-table i {
		display: block;
		width: 13px;
		height: 13px;
		border: 1px solid var(--ink);
	}
	.flow-table .num {
		padding-left: 14px;
		text-align: right;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.flow-table .is-kept th,
	.flow-table .is-kept .num:not(.quiet) {
		font-weight: 650;
		color: var(--course);
	}
	.drift {
		font-size: 11px;
		color: var(--course);
	}
	.notes {
		display: grid;
		gap: 12px;
	}
	.notes li {
		display: grid;
		grid-template-columns: 16px minmax(0, 1fr);
		gap: 10px;
	}
	.notes svg {
		width: 15px;
		height: 15px;
		margin-top: 2px;
		fill: none;
		stroke: var(--course);
		stroke-width: 1.6;
		stroke-linejoin: round;
		stroke-linecap: round;
	}
	.notes .good svg {
		stroke: var(--ink);
	}
	.notes .solid {
		fill: var(--course);
	}
	.note-title {
		font-weight: 650;
		text-wrap: balance;
	}
	.note-detail {
		max-width: 62ch;
		color: color-mix(in srgb, var(--ink) 78%, transparent);
	}
	.pilot {
		margin-top: 26px;
		padding-top: 20px;
		border-top: 1px solid var(--ink);
	}
	.pilot-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 4px 16px;
	}
	.pilot .lede {
		max-width: 62ch;
		font-family: 'DM Serif Display', Georgia, serif;
		font-style: italic;
		font-size: 19px;
		line-height: 1.4;
	}
	.steps {
		display: grid;
		gap: 6px;
		max-width: 70ch;
		margin-top: 14px;
		counter-reset: step;
	}
	.steps li {
		display: grid;
		grid-template-columns: 26px minmax(0, 1fr);
		align-items: baseline;
		counter-increment: step;
		font-size: 14px;
	}
	.steps li::before {
		font-family: 'DM Serif Display', Georgia, serif;
		font-style: italic;
		font-size: 19px;
		color: var(--course);
		content: counter(step);
	}
	.chapters {
		display: grid;
		gap: 16px 40px;
		margin-top: 18px;
	}
	.chapters p {
		max-width: 62ch;
		color: color-mix(in srgb, var(--ink) 84%, transparent);
	}
	.chapters p + p {
		margin-top: 4px;
	}
	.act {
		margin-top: 12px;
		cursor: pointer;
		border: 1px solid var(--ink);
		padding: 6px 14px;
		font-size: 13px;
		font-weight: 600;
		background-color: var(--ink);
		color: var(--water);
	}
	.act:hover {
		border-color: var(--course);
		background-color: var(--course);
	}
	.act:focus-visible,
	.preset:focus-visible,
	.link:focus-visible {
		outline: 2px solid var(--course);
		outline-offset: 2px;
	}
	.error {
		color: var(--course);
	}
	.foot {
		margin-top: 22px;
	}
	@container (min-width: 700px) {
		.title {
			grid-template-columns: max-content minmax(0, 1fr);
		}
		.title .lede {
			justify-self: end;
		}
		.lower,
		.chapters {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
	}
</style>
