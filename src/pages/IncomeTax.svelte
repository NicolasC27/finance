<script lang="ts">
	import PageHeader from '$lib/components/PageHeader.svelte';
	import SidePanel from '$lib/components/SidePanel.svelte';
	import { formatDateShort, formatEUR, isPrivate, MASKED_AMOUNT } from '$lib/sensitiveFormat';
	import { boxesText, declarationBoxes } from '$lib/taxBoxes';
	import { showSuccess } from '$lib/ui.svelte';
	import { deductionToLowerBracket, extraBeforeNextBracket, noticeGap, RELIABLE_SHARE, whatIfDeduction, whatIfIncome, type NoticeGap, type ReliabilityGap } from '$lib/incomeTax';
	import { getIncomeTax, setTaxSettings, setYearInputs, taxDetails, taxSettings, toggleTaxDetail, type DetailId, type HomeHelpAdvance, type TaxSettings, type YearInputs } from '$lib/incomeTax.svelte';
	import { navigate } from '$lib/router.svelte';
	import { importFiles } from '$lib/importPanelState.svelte';
	import { todayIso as localToday } from '$lib/rangeCalendar';
	import { cryptoIncomeTax, EXEMPTION_THRESHOLD, PFU_INCOME_TAX } from '$lib/cryptoTax';
	import { getCryptoTaxReport, getKrakenSince } from '$lib/wealth.svelte';
	import { balanceBars, bracketRuler, fiscalTimeline, monthBars, type FiscalStepId } from '$lib/taxVisual';
	import { taxAsideFor } from '$lib/taxAside.svelte';
	import { daysLeftInYear, fiscalPhase, RATE_CHANGE_MIN_MONTHS, yearEndLevers } from '$lib/taxMoment';

	/**
	 * Income tax of the current year: taxable income (payslips read and projected, salary before
	 * them, other income), every step of the calculation, and the withholding against it — the
	 * regularisation of next September and the rate that would avoid it. Settings typed here are
	 * the only thing stored.
	 */

	let ftInput = $state<HTMLInputElement | null>(null);
	const v = $derived(getIncomeTax());
	const crypto = $derived(cryptoIncomeTax(getCryptoTaxReport(), v.year));
	const socialRate = $derived(crypto ? `${((crypto.rate - PFU_INCOME_TAX) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %` : '');
	const y = $derived(v.inputs);
	const boxes = $derived(declarationBoxes({ year: v.year, past: v.past, months: v.months, before: v.before, benefits: v.benefits, portageTaxable: v.portageTaxable, homeHelp: v.homeHelp, retirementPayments: y.retirementPayments + v.planDeductible, crypto, foreignSince: getKrakenSince() }));
	function copyBox(box: string, value: number) {
		void navigator.clipboard.writeText(String(Math.round(value))).then(() => showSuccess(`Case ${box} copiée : ${Math.round(value)}`));
	}
	function copyBoxes() {
		void navigator.clipboard.writeText(boxesText(v.year, boxes)).then(() => showSuccess('Cases copiées : colle-les à côté de ta déclaration en ligne'));
	}
	const s = $derived(taxSettings.v);
	const r = $derived(v.result);
	const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
	const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]}`;
	const pct = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
	const eur0 = (n: number) => (isPrivate() ? `${MASKED_AMOUNT}\u00a0€` : `${Math.round(n).toLocaleString('fr-FR')} €`.replace('-', '−'));
	const parse = (raw: string): number | null => {
		const n = Number(raw.replace(/[\s  €%]/g, '').replace(',', '.'));
		return raw.trim() === '' || !Number.isFinite(n) || n < 0 ? null : n;
	};
	const set = (patch: Partial<Omit<TaxSettings, 'years'>>) => setTaxSettings(patch);
	const setY = (patch: Partial<YearInputs>) => setYearInputs(v.year, patch);
	const bars = $derived(balanceBars(r.afterCredits, v.reg.withheldSoFar, v.reg.withheldToCome));
	const saved = $derived(taxAsideFor(v.year));
	const savedShare = $derived(v.reg.balance > 0 ? Math.min(100, (saved / v.reg.balance) * 100) : 0);
	/** Smallest reach of the « Et si » slider to the right, and how far it goes into the bracket after the next limit (€). */
	const WHAT_IF_MAX = 30_000;
	const WHAT_IF_BEYOND = 30_000;
	const SLIDER_STEPS = 300;
	/** Simulated change, never stored: > 0 extra net taxable income, < 0 a payment into a PER. */
	let extra = $state(0);
	const limit = $derived(v.past ? null : extraBeforeNextBracket(v.taxInput, v.rules));
	const drop = $derived(v.past ? null : deductionToLowerBracket(v.taxInput, v.rules));
	const sliderMax = $derived(Math.ceil(Math.max(WHAT_IF_MAX, limit ? limit.extra + WHAT_IF_BEYOND : 0, v.reserve?.taxable ?? 0) / 1000) * 1000);
	const deductMax = $derived(y.retirementCap !== null ? Math.max(0, Math.round(y.retirementCap - y.retirementPayments - v.planDeductible)) : Math.min(r.netIncome, Math.ceil(Math.max(drop?.amount ?? 0, (r.grossSalaries - r.deduction) / 10) / 100) * 100));
	const sliderPos = $derived(extra >= 0 ? Math.round((extra / sliderMax) * SLIDER_STEPS) : deductMax > 0 ? -Math.round((-extra / deductMax) * SLIDER_STEPS) : 0);
	function slide(pos: number) {
		const share = Math.abs(pos) / SLIDER_STEPS;
		if (pos >= 0) extra = share >= 1 ? sliderMax : Math.round((share * sliderMax) / 100) * 100;
		else extra = -(share >= 1 ? deductMax : Math.round((share * deductMax) / 50) * 50);
	}
	const sliderZero = $derived(deductMax > 0 ? 50 : 0);
	const sliderAt = $derived(deductMax > 0 ? 50 + (sliderPos / SLIDER_STEPS) * 50 : (sliderPos / SLIDER_STEPS) * 100);
	const scenario = $derived(extra > 0 && !v.past ? whatIfIncome(v.taxInput, v.rules, extra, v.reg) : null);
	const payment = $derived(extra < 0 && !v.past ? whatIfDeduction(v.taxInput, v.rules, -extra, v.reg) : null);
	const shown = $derived(scenario?.result ?? payment?.result ?? r);
	const ruler = $derived(bracketRuler(shown.brackets, shown.quotient));
	const baseMarker = $derived(bracketRuler(r.brackets, r.quotient).marker);
	const settlement = (balance: number) => (balance > 0 ? `${eur0(balance)} à payer` : balance < 0 ? `${eur0(-balance)} remboursés` : 'rien à régler');
	const rangeText = (low: number, high: number) => (low >= 0 ? `${eur0(low)} – ${eur0(high)}` : high <= 0 ? `${eur0(-high)} – ${eur0(-low)} remboursés` : `${eur0(-low)} remboursés – ${eur0(high)} à payer`);
	const flatTaxOf = (year: number) => cryptoIncomeTax(getCryptoTaxReport(), year)?.incomeTax ?? 0;
	const ownGap = $derived(v.notice && v.hasIncome ? { estimate: r.afterCredits + flatTaxOf(v.year), ...noticeGap(r.afterCredits + flatTaxOf(v.year), v.notice.incomeTax) } : null);
	const lastGap = $derived(v.lastYear && v.lastYear.estimate !== null ? { estimate: v.lastYear.estimate + flatTaxOf(v.lastYear.year), ...noticeGap(v.lastYear.estimate + flatTaxOf(v.lastYear.year), v.lastYear.incomeTax) } : null);
	const gapTitle = (g: NoticeGap & { estimate: number }, year: number) => `Estimation de l’app pour ${year} : ${formatEUR(g.estimate)}${g.gap === 0 ? ', comme l’avis' : ` — ${eur0(Math.abs(g.gap))} de ${g.gap > 0 ? 'plus' : 'moins'} que l’avis${g.share !== null ? ` (${pct(g.share)})` : ''}`}`;
	const todayIso = localToday();
	const started = $derived(todayIso >= `${v.year + 1}-09-01`);
	let editing = $state(false);
	const isOpen = (id: DetailId) => taxDetails.open.includes(id);
	const toggleDetail = toggleTaxDetail;
	const monthsAsTable = $derived(isOpen('months'));
	const inSeason = $derived(todayIso >= `${v.year + 1}-04-01` && todayIso <= `${v.year + 1}-06-30`);
	const reliability = $derived(v.reliability && v.reliability.read < 100 ? v.reliability : null);
	const approx = $derived(reliability && reliability.read < RELIABLE_SHARE ? '≈ ' : '');
	const firstSlip = $derived(v.months.length ? monthLabel(v.months[0]!.month) : null);
	const gapText = (g: { id: ReliabilityGap; amount: number; months?: number }) =>
		g.id === 'before'
			? `${eur0(g.amount)} ${firstSlip ? `avant ${firstSlip}` : 'de salaires'}, estimés sur tes virements`
			: g.id === 'missing'
				? `${eur0(g.amount)} sur ${g.months} fiche${g.months! > 1 ? 's' : ''} de paie manquante${g.months! > 1 ? 's' : ''}`
				: g.id === 'benefits'
					? `${eur0(g.amount)} de France Travail sans relevé`
					: `${eur0(g.amount)} sur ${g.months} mois à venir`;
	const reliabilityTitle = $derived(reliability ? `Part du revenu imposable lue sur un document ou saisie — Le reste est estimé : ${reliability.gaps.map(gapText).join(' ; ')}` : '');
	const fixLabel = $derived(reliability?.best ? (reliability.best.id === 'before' ? (firstSlip ? `saisir l’avant ${firstSlip}` : 'saisir tes salaires') : reliability.best.id === 'missing' ? 'importer les fiches manquantes' : 'importer France Travail') : '');
	function fixReliability() {
		if (reliability?.best?.id === 'missing') navigate('/portage');
		else editing = true;
	}
	const phase = $derived(fiscalPhase(v.year, todayIso));
	/** The balance is being collected now: the only time what is left to pay takes the alert colour (#469). */
	const due = $derived(phase === 'settlement' && v.reg.balance > 0);
	/** Step of the fiscal year where the balance lands: hovering the figure, its bar segment or that step lights the three together. */
	const balanceStep = $derived<FiscalStepId | null>(v.reg.balance > 0 ? 'settlement' : v.reg.balance < 0 ? 'notice' : null);
	const stepLink = (id: FiscalStepId) => (id === balanceStep ? 'balance' : id === 'income' ? 'withheld' : undefined);
	const monthsLeft = $derived(v.months.filter((m) => m.projected).length);
	const showAvoid = $derived(phase === 'rate' && monthsLeft >= RATE_CHANGE_MIN_MONTHS && v.reg.rateToAvoid !== null && v.reg.balance > 0);
	const perLever = $derived.by(() => {
		if (!drop || deductMax <= 0) return null;
		const amount = Math.min(drop.amount, deductMax);
		return { amount, rate: drop.from, saved: whatIfDeduction(v.taxInput, v.rules, amount, v.reg).saved };
	});
	const levers = $derived(phase === 'yearEnd' ? yearEndLevers({ per: perLever, homeHelp: v.homeHelp, crypto: crypto ? { exempt: crypto.exempt, proceeds: crypto.proceeds, threshold: EXEMPTION_THRESHOLD } : null }) : []);
	const moment = $derived(showAvoid ? 'rate' : levers.length ? 'yearEnd' : phase === 'return' && boxes.length ? 'return' : phase === 'notice' && !v.notice ? 'notice' : null);
	const chart = $derived(v.months.length ? monthBars(v.months, v.before, v.range) : null);
	const INITIALS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
	const monthOf = (n: number) => v.months.find((m) => Number(m.month.slice(5, 7)) === n);
	const monthTitle = (n: number) => {
		const m = monthOf(n);
		if (!m) return undefined;
		return `${MONTHS[n - 1]} ${v.year} · ${formatEUR(m.taxable)} net imposable — ${pct(m.rate)}, ${formatEUR(m.withheld)} prélevés ; ${m.projected ? 'projeté au niveau de la dernière fiche de paie' : m.missing ? 'fiche de paie absente, estimé comme le mois d’avant' : 'lu sur la fiche de paie'}`;
	};
	const beforeTitle = $derived(`${v.months.length ? `Avant ${monthLabel(v.months[0]!.month)}` : `Salaires ${v.year}`} · ${formatEUR(v.before.taxable)} net imposable — ${pct(v.before.rate)}, ${formatEUR(v.before.withheld)} prélevés ; ${v.before.estimated ? `estimé sur ${v.before.months} mois de virements « Salaire »` : 'saisi'}, réparti à plat`);
	const totalTaxable = $derived(v.before.taxable + v.benefits.taxable + v.portageTaxable);
	const totalWithheld = $derived(v.reg.withheldSoFar + v.reg.withheldToCome - (s.couple ? y.partnerWithheld : 0));
	const needsInput = $derived(v.before.estimated && v.before.rate === 0 && v.before.taxable > 0);
	const timeline = $derived(fiscalTimeline(v.year, todayIso, v.reg.instalments));
	const stepText = $derived<Record<FiscalStepId, { name: string; when: string; title: string }>>({
		income: { name: `Revenus ${v.year}`, when: `${eur0(v.reg.withheldSoFar)} prélevés`, title: `Prélèvement à la source de janvier à décembre ${v.year} — Jusqu’au 31 décembre : dernier jour pour un versement déductible (PER)` },
		return: { name: 'Déclaration', when: `avr. – juin ${v.year + 1}`, title: `Déclaration des revenus ${v.year} : ouverte mi-avril ${v.year + 1}, à rendre fin mai ou début juin selon le département` },
		notice: { name: v.reg.balance < 0 ? 'Avis et remboursement' : 'Avis d’impôt', when: v.reg.balance < 0 ? `été ${v.year + 1} · ${eur0(-v.reg.balance)}` : `été ${v.year + 1}`, title: `Avis d’impôt fin juillet ou en août ${v.year + 1}${v.reg.balance < 0 ? ' — Remboursement viré fin juillet' : ''}` },
		settlement: { name: 'Solde', when: `${v.reg.instalments > 1 ? 'sept. – déc.' : 'sept.'} ${v.year + 1} · ${eur0(Math.max(0, v.reg.balance))}`, title: v.reg.instalments > 1 ? `Prélevé en ${v.reg.instalments} fois, vers le 25 de septembre à décembre ${v.year + 1}` : `Prélevé en une fois, vers le 25 septembre ${v.year + 1}` }
	});
	const avoidHint = $derived(v.reg.rateToAvoid !== null && v.months.length ? v.months.find((m) => m.projected)?.rate ?? null : null);
</script>

{#snippet field(label: string, value: number | null, placeholder: string, onset: (n: number | null) => void, title = '')}
	<label class="flex items-center justify-between gap-2" {title}>
		<span class="text-secondary">{label}</span>
		<input type="text" inputmode="decimal" class="input-surface tabular w-28 !px-1.5 !py-0.5 text-right text-xs" {placeholder} value={value === null ? '' : String(value).replace('.', ',')} aria-label={label} onchange={(e) => onset(parse((e.target as HTMLInputElement).value))} />
	</label>
{/snippet}

{#snippet more(id: DetailId, label: string)}
	<button type="button" class="more-btn" aria-expanded={isOpen(id)} aria-label="{isOpen(id) ? 'Masquer' : 'Afficher'} {label}" title="{isOpen(id) ? 'Moins' : 'Plus'} : {label}" onclick={() => toggleDetail(id)}>{isOpen(id) ? '−' : '+'}</button>
{/snippet}

{#snippet gapNote(g: NoticeGap)}
	<span class="meta-xs whitespace-nowrap">{g.gap === 0 ? 'estimé juste' : `estimé ${g.gap > 0 ? '+' : '−'}${eur0(Math.abs(g.gap))}`}</span>
{/snippet}

<PageHeader title="Impôt sur le revenu" freshness={false}>
	{#snippet tools()}
		<div class="page-tax-tools flex overflow-hidden rounded-md border" style="border-color: var(--border);" role="group" aria-label="Année de revenus">
			{#each v.years as yr, i (yr)}
				<button type="button" class="px-2.5 py-1 {i ? 'border-l' : ''} {v.year === yr ? 'font-medium' : 'text-secondary'}" style="border-color: var(--border);{v.year === yr ? ' background-color: var(--surface-2);' : ''}" aria-pressed={v.year === yr} title={yr < v.years[1]! ? `Revenus ${yr} : déclarés en mai ${yr + 1}, régularisés en septembre ${yr + 1}` : `Revenus ${yr} : en cours, régularisés en septembre ${yr + 1}`} onclick={() => set({ year: yr })}>Revenus {yr}</button>
			{/each}
		</div>
		{#if v.compare}
			<div class="page-tax-tools flex overflow-hidden rounded-md border" style="border-color: var(--border);" role="group" aria-label="Barème utilisé">
				<button type="button" class="px-2.5 py-1 {v.compare.used === 'bill' ? 'font-medium' : 'text-secondary'}" style={v.compare.used === 'bill' ? 'background-color: var(--surface-2);' : ''} aria-pressed={v.compare.used === 'bill'} title="Barème du projet, tranches relevées de 2,1 % — S'appliquera si le projet est voté tel quel, fin décembre" onclick={() => set({ scale: 'bill' })}>Projet de loi {v.year + 1} · {eur0(v.compare.bill.netTax)}</button>
				<button type="button" class="border-l px-2.5 py-1 {v.compare.used === 'current' ? 'font-medium' : 'text-secondary'}" style="border-color: var(--border);{v.compare.used === 'current' ? ' background-color: var(--surface-2);' : ''}" aria-pressed={v.compare.used === 'current'} title="Barème en vigueur ({v.compare.current.rules.source}) — S'appliquerait si le projet n'était pas voté à temps" onclick={() => set({ scale: 'current' })}>Loi actuelle · {eur0(v.compare.current.netTax)}</button>
			</div>
		{:else}
			<span class="chip {!v.rules.exact ? 'chip-amber' : 'chip-muted'}" title="Barème utilisé">
				Revenus {v.year} · {v.rules.exact ? v.rules.source : `barème ${v.rules.incomeYear} (année ${v.year} pas encore connue)`}
			</span>
		{/if}
		<button type="button" class="btn btn-secondary btn-sm" title={needsInput ? 'Taux prélevé avant ta première fiche de paie à saisir' : 'Ce que l’app ne lit pas : ancien employeur, PER, frais réels, foyer…'} aria-expanded={editing} data-panel-toggle data-tax-inputs onclick={() => (editing = !editing)}>Saisies{#if needsInput}<i class="input-dot" aria-label="à compléter"></i>{/if}</button>
	{/snippet}
</PageHeader>
{#if v.warning}
	<div class="mb-3 border-l-4 pl-3 text-[13px]" role="alert" style="border-left-color: var(--amber);">
		<p class="font-medium" style="color: var(--amber);">⚠ Barème à mettre à jour</p>
		<p class="meta-xs mt-0.5">{v.warning} Demande à Claude : « mets à jour le barème de l’impôt » (fichier src/lib/incomeTaxRules.ts).</p>
	</div>
{/if}

<p class="meta-xs mb-3" title={`${v.past ? `Revenus ${v.year} : année terminée, ${todayIso >= `${v.year + 1}-06-01` ? 'déclarés' : 'à déclarer'} en mai ${v.year + 1}.` : 'D’après tes fiches de paie et tes virements de salaire, projetés jusqu’en décembre au niveau de la dernière fiche.'}${v.auto ? ' Année choisie automatiquement.' : ''}${v.compare ? ` Barème ${v.year} fixé par la loi de finances pour ${v.year + 1}, votée fin décembre : en attendant, compare le projet (tranches + 2,1 %) et la loi actuelle (tranches de ${v.compare.current.rules.source}).` : ''}`}>
	{v.past ? 'Année terminée' : 'Estimation'} · la déclaration de mai {v.year + 1} fait foi
</p>

{#if moment}
	<section class="moment card mb-3 text-[12px]" data-tax-moment aria-label="À faire maintenant">
		{#if moment === 'rate'}
			<span class="moment-when">Maintenant</span>
			<span>Passe ton taux de prélèvement {avoidHint !== null ? `de ${pct(avoidHint)} ` : ''}à <b class="tabular">{pct(v.reg.rateToAvoid!)}</b> : plus rien à payer en septembre {v.year + 1}</span>
			<a class="btn btn-ghost btn-sm ml-auto" href="https://www.impots.gouv.fr/accueil" target="_blank" rel="noopener" title="Gérer mon prélèvement à la source › Actualiser suite à une hausse de revenus — Le nouveau taux s’applique sous 1 à 2 mois">impots.gouv ↗</a>
		{:else if moment === 'yearEnd'}
			<span class="moment-when">Avant le 31 décembre <span class="meta-xs tabular font-normal">J−{daysLeftInYear(todayIso)}</span></span>
			{#each levers as l (l.id)}
				{#if l.id === 'per'}
					<button type="button" class="moment-lever tabular" title="Le versement sur un PER qui ne laisse plus aucun euro imposé à {l.rate} % — Un clic le simule sur le curseur ; l’argent est bloqué jusqu’à la retraite et imposé à la sortie" onclick={() => (extra = -l.amount)}><b>PER</b> {eur0(l.amount)} → −{eur0(l.saved)} d’impôt</button>
				{:else if l.id === 'homeHelp'}
					<span class="moment-lever tabular" title="Crédit d’impôt de 50 % sur l’emploi à domicile — Plafond de {eur0(v.homeHelp.cap)} de dépenses par an, {eur0(v.homeHelp.cost)} déjà comptés"><b>Emploi à domicile</b> encore {eur0(l.amount)} à 50 %</span>
				{:else}
					<span class="moment-lever tabular" title="Sous {EXEMPTION_THRESHOLD} € de ventes dans l’année, les plus-values crypto sont exonérées — Au-delà, toutes les ventes de l’année deviennent imposables"><b>Crypto</b> encore {eur0(l.amount)} de ventes sans impôt</span>
				{/if}
			{/each}
		{:else if moment === 'return'}
			<span class="moment-when">Déclaration ouverte</span>
			<span>{boxes.length} cases prêtes ci-dessous pour tes revenus {v.year}</span>
			<a class="btn btn-ghost btn-sm ml-auto" href="https://www.impots.gouv.fr/accueil" target="_blank" rel="noopener">impots.gouv ↗</a>
		{:else}
			<span class="moment-when">Avis d’impôt</span>
			<span>attendu fin juillet : importe-le pour voir l’écart avec l’estimation</span>
			<button type="button" class="btn btn-ghost btn-sm ml-auto" onclick={() => navigate('/patrimoine')}>Patrimoine ›</button>
		{/if}
	</section>
{/if}

<section class="tax-verdict card mb-3 p-4 text-[12px]" aria-label="Résultat de l’année">
	<div class="min-w-0">
		{#if started}
			<p class="text-[14px] font-medium">Régularisation {v.year} déjà lancée (septembre {v.year + 1}){v.reg.balance > 0 ? ` : ≈ ${eur0(v.reg.balance)} selon cette estimation` : ''}.</p>
			<p class="meta-xs mt-1">{v.notice ? 'Le montant exact est sur ton avis ci-contre.' : 'Le montant exact est sur ton avis d’impôt : importe-le dans Patrimoine › Impôts pour comparer.'}</p>
		{:else if v.reg.balance > 0}
			<p class="verdict-line" data-link="balance"><span class="stat-amount tabular">{approx}{eur0(v.reg.balance)}</span> à payer en septembre {v.year + 1}</p>
			<p class="meta-xs tabular mt-1" title="{v.reg.instalments === 4 ? `Prélevés en 4 fois, vers le 25, de septembre à décembre ${v.year + 1}` : `Prélevés en une fois, fin septembre ${v.year + 1}`} — Pense à le mettre de côté d’ici là">{v.reg.instalments === 4 ? `4 × ${eur0(v.reg.balance / 4)} · sept. → déc. ${v.year + 1}` : 'en une fois'}</p>
			{#if saved > 0}
				<div class="mt-2" title="Coché chaque mois dans À faire ce mois sur l’Accueil">
					<div class="meta-xs tabular flex justify-between gap-3"><span>{eur0(saved)} de côté sur {eur0(v.reg.balance)}</span><span>{pct(Math.round(savedShare))}</span></div>
					<div class="bar"><i class="bar-paid" style="width: {savedShare}%;"></i></div>
				</div>
			{/if}
		{:else if v.reg.balance < 0}
			<p class="verdict-line" data-link="balance"><span class="stat-amount tabular" style="color: var(--gain);">{approx}{eur0(-v.reg.balance)}</span> remboursés à l’été {v.year + 1}</p>
			<p class="meta-xs tabular mt-1" title={r.credits > 0 ? `60 % du crédit peuvent arriver dès janvier si tu en avais déjà l’an passé${v.reg.balance + r.credits < 0 ? ' — Ton taux actuel prélève aussi un peu plus que l’impôt' : ''}` : 'Ton taux actuel prélève un peu plus que l’impôt estimé'}>{r.credits > 0 ? `dont ${eur0(r.credits)} de crédit emploi à domicile` : 'taux actuel un peu trop haut'}</p>
		{:else}
			<p class="text-[14px] font-medium">Prélèvements et impôt estimé s’équilibrent.</p>
		{/if}
		{#if !started && v.range}<p class="meta-xs tabular mt-1" title="Les {v.range.months} mois sans fiche de paie, au niveau de ta fiche la plus basse ({monthLabel(v.range.lowestMonth)}) puis la plus haute ({monthLabel(v.range.highestMonth)}) de {v.year} — Prélèvement à la source compris">Fourchette {rangeText(v.range.low, v.range.high)}</p>{/if}
		{#if reliability}
			<p class="meta-xs tabular mt-1" data-tax-reliability title={reliabilityTitle}>{reliability.read} % lu{#if reliability.best}&nbsp;· <button type="button" class="cursor-pointer underline" data-panel-toggle onclick={fixReliability}>{fixLabel} → {reliability.best.read} %</button>{/if}</p>
		{/if}
		{#if !started && v.reg.balance <= 0 && saved > 0}<p class="meta-xs mt-1 tabular">{eur0(saved)} de côté : plus nécessaire</p>{/if}
	</div>

	<div class="min-w-0" role="img" aria-label="Impôt estimé {formatEUR(r.afterCredits)}, prélevé {formatEUR(v.reg.withheldSoFar)}, encore à prélever {formatEUR(v.reg.withheldToCome)}">
		<div class="flex items-baseline justify-between gap-3">
			<span>Impôt estimé{v.homeHelp.total > 0 ? ' après crédit' : ''}</span>
			<span class="tabular font-medium">{r.afterCredits < 0 ? '−' : ''}{eur0(Math.abs(r.afterCredits))}</span>
		</div>
		<div class="bar">
			<i class="bar-tax" style="width: {bars.tax}%;"></i>
			{#if bars.shorter === 'tax'}<i class="bar-gap is-refund" data-link="balance" style="left: {bars.gapFrom}%; width: {bars.gapWidth}%;"></i>{/if}
		</div>
		<div class="mt-2.5 flex items-baseline justify-between gap-3" data-link="withheld">
			<span>Déjà prélevé {#if v.reg.withheldToCome > 0}<span class="meta-xs">+ d’ici décembre</span>{/if}</span>
			<span class="tabular whitespace-nowrap"><span class="font-medium">{eur0(v.reg.withheldSoFar)}</span>{#if v.reg.withheldToCome > 0}<span class="text-secondary ml-1">+ {eur0(v.reg.withheldToCome)}</span>{/if}</span>
		</div>
		<div class="bar">
			<i class="bar-paid" data-link="withheld" style="width: {bars.paid}%;"></i>
			<i class="bar-coming" data-link="withheld" style="left: {bars.paid}%; width: {bars.coming}%;"></i>
			{#if bars.shorter === 'withheld'}<i class="bar-gap is-due" class:is-now={due} data-link="balance" style="left: {bars.gapFrom}%; width: {bars.gapWidth}%;" title="Reste à payer · {eur0(v.reg.balance)}"></i>{/if}
		</div>
	</div>

	<dl class="verdict-facts tabular">
		<div><dt>Tranche marginale</dt><dd>{r.marginalRate} %</dd></div>
		<div><dt>Taux moyen</dt><dd>{pct(r.averageRate)}</dd></div>
		{#if crypto && crypto.total > 0}<div title="Jamais prélevée à la source : elle arrive en plus sur l’avis de l’été {v.year + 1}"><dt>Flat tax crypto</dt><dd>+{eur0(crypto.total)}</dd></div>{/if}
		{#if v.lastYear}<div title={lastGap ? gapTitle(lastGap, v.lastYear.year) : undefined}><dt>Avis {v.lastYear.year}</dt><dd>{eur0(v.lastYear.incomeTax)}{#if lastGap} {@render gapNote(lastGap)}{/if}</dd></div>{/if}
		{#if v.notice}<div title={ownGap ? gapTitle(ownGap, v.year) : undefined}><dt>Avis d’impôt {v.year} reçu</dt><dd>{eur0(v.notice.incomeTax)}{#if v.notice.remaining !== undefined} <span class="meta-xs whitespace-nowrap">reste {eur0(v.notice.remaining)}</span>{/if}{#if ownGap} {@render gapNote(ownGap)}{/if}</dd></div>{/if}
	</dl>

	<div class="fiscal" data-tax-timeline role="img" aria-label="Année fiscale {v.year} : {timeline.steps.map((step) => `${stepText[step.id].name}, ${stepText[step.id].when}${step.state === 'done' ? ', fait' : step.state === 'now' ? ', en cours' : step.state === 'next' ? ', prochaine étape' : ''}`).join(' ; ')}">
		<div class="fiscal-track">
			{#each timeline.steps as step (step.id)}
				<i class="fiscal-step is-{step.state}" data-link={stepLink(step.id)} style="left: {step.from}%; width: {Math.max(0.6, step.to - step.from)}%; --gone: {step.state === 'now' && timeline.today !== null && step.to > step.from ? Math.min(100, ((timeline.today - step.from) / (step.to - step.from)) * 100) : 100}%;"></i>
			{/each}
			{#if timeline.today !== null}<b class="fiscal-today" style="left: {timeline.today}%;" title="Aujourd’hui"></b>{/if}
		</div>
		<ol class="fiscal-labels" style="--steps: {timeline.steps.length};">
			{#each timeline.steps as step, i (step.id)}
				<li class="is-{step.state}" class:is-last={i === timeline.steps.length - 1 && i > 0} data-link={stepLink(step.id)} style="--at: {step.from}%;" title={stepText[step.id].title}>
					<span class="fiscal-name">{stepText[step.id].name}{#if step.state === 'next'}<span class="meta-xs">&nbsp;· à venir</span>{/if}</span>
					<span class="meta-xs tabular block">{stepText[step.id].when}</span>
				</li>
			{/each}
		</ol>
	</div>
</section>

<div class="grid grid-cols-[minmax(0,1fr)] items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
	<div class="grid grid-cols-[minmax(0,1fr)] gap-3">
		<section class="card p-4 text-[12px]" aria-label="Revenus imposables">
			<div class="mb-2 flex items-center justify-between gap-2">
				<h2 class="card-title">Revenus imposables {v.year}</h2>
				{#if chart}
					<span class="flex items-center gap-2">
						{#if !monthsAsTable && (chart.before?.estimated || chart.bars.some((b) => b.kind === 'estimated'))}<span class="meta-xs flex items-center gap-1"><i class="key-estimated"></i>estimé</span>{/if}
						{@render more('months', 'le tableau mois par mois')}
					</span>
				{/if}
			</div>
			{#if chart && !monthsAsTable}
				<div class="months" data-tax-months role="img" aria-label="Net imposable par mois en {v.year} : {v.months.map((m) => `${monthLabel(m.month)} ${eur0(m.taxable)}${m.projected || m.missing ? ' estimé' : ''}`).join(', ')}">
					{#if chart.before}
						<div class="month-slot" style="grid-column: 1 / span {chart.before.span};" title={beforeTitle}>
							<i class="month-block {chart.before.estimated ? 'is-estimated' : 'is-read'}" style="height: {chart.before.height}%;"></i>
							<span class="month-mark" style="bottom: {chart.before.height}%;">avant {monthLabel(v.months[0]!.month)} · {eur0(v.before.taxable)}</span>
						</div>
					{/if}
					{#each chart.bars as b (b.month)}
						{#if b.kind !== 'empty'}
							<div class="month-slot" style="grid-column: {b.month};" title={monthTitle(b.month)}>
								<i class="month-bar is-{b.kind}" style="height: {b.height}%;"></i>
								{#if b.mark}<span class="month-mark" style="bottom: {b.height}%;">{b.mark === 'low' ? 'min' : 'max'}</span>{/if}
							</div>
						{/if}
					{/each}
				</div>
				<div class="months-axis meta-xs" aria-hidden="true">
					{#each INITIALS as letter, i (i)}<span>{letter}</span>{/each}
				</div>
				{#if v.benefits.taxable > 0}<p class="meta-xs tabular mt-2" title={[v.benefits.statements.length ? `Lu sur ${v.benefits.statements.length} relevé${v.benefits.statements.length > 1 ? 's' : ''}` : '', v.benefits.estimated ? `Estimé : ${eur0(v.benefits.credits)} de virements sans relevé` : '', y.benefits !== null ? 'Saisi (attestation fiscale France Travail)' : ''].filter(Boolean).join(' · ')}>dont France Travail {eur0(v.benefits.taxable)} · {pct(v.benefits.rate)} prélevés</p>{/if}
			{:else}
			<table class="month-table w-full">
				<thead>
					<tr class="meta-xs text-left"><th class="font-normal">Mois</th><th class="text-right font-normal">Net imposable</th><th class="text-right font-normal">Taux</th><th class="text-right font-normal">Prélevé</th></tr>
				</thead>
				<tbody class="tabular">
					{#if v.before.taxable > 0 || v.months.length === 0}
						<tr class="border-t" style="border-color: var(--border-subtle);" title={v.before.estimated ? `Estimé sur ${v.before.months} mois de virements « Salaire » — ${eur0(v.before.credits)}, ramenés avant prélèvement à la source` : 'Saisi'}>
							<td>{v.months.length ? `Avant ${monthLabel(v.months[0]!.month)}` : `Salaires ${v.year}`} {#if v.before.estimated}<span class="meta-xs">estimé{v.before.rate === 0 && v.before.taxable > 0 ? ', taux à saisir' : ''}</span>{/if}</td>
							<td class="text-right">{formatEUR(v.before.taxable)}</td>
							<td class="text-right">{pct(v.before.rate)}</td>
							<td class="text-right">{formatEUR(v.before.withheld)}</td>
						</tr>
					{/if}
					{#if v.benefits.taxable > 0}
						<tr class="border-t" style="border-color: var(--border-subtle);" title={[v.benefits.statements.length ? `Lu sur ${v.benefits.statements.length} relevé${v.benefits.statements.length > 1 ? 's' : ''} : base du prélèvement à la source` : '', v.benefits.estimated ? `Estimé : ${eur0(v.benefits.credits)} de virements sans relevé sur ${v.benefits.months} mois` : '', y.benefits !== null ? 'Saisi (attestation fiscale France Travail)' : ''].filter(Boolean).join(' · ')}>
							<td>France Travail <span class="meta-xs">{y.benefits !== null ? 'saisi' : [v.benefits.statements.length ? `${v.benefits.statements.length} relevé${v.benefits.statements.length > 1 ? 's' : ''}` : '', v.benefits.estimated ? 'estimé' : ''].filter(Boolean).join(' + ')}</span></td>
							<td class="text-right">{formatEUR(v.benefits.taxable)}</td>
							<td class="text-right">{pct(v.benefits.rate)}</td>
							<td class="text-right">{formatEUR(v.benefits.withheld)}</td>
						</tr>
					{/if}
					{#each v.months as m (m.month)}
						<tr class="border-t {m.projected || m.missing ? 'text-secondary' : ''}" style="border-color: var(--border-subtle);" title={m.projected ? 'Projeté au niveau de la dernière fiche de paie' : m.missing ? 'Fiche de paie absente : estimé comme le mois d’avant' : 'Lu sur la fiche de paie'}>
							<td>{monthLabel(m.month)}{#if m.projected}<span class="meta-xs ml-1">projeté</span>{:else if m.missing}<span class="meta-xs ml-1">fiche manquante</span>{/if}</td>
							<td class="text-right">{formatEUR(m.taxable)}</td>
							<td class="text-right">{pct(m.rate)}</td>
							<td class="text-right">{formatEUR(m.withheld)}</td>
						</tr>
					{/each}
					<tr class="border-t font-medium" style="border-color: var(--border);">
						<td>Total</td>
						<td class="text-right">{formatEUR(totalTaxable)}</td>
						<td></td>
						<td class="text-right">{formatEUR(totalWithheld)}</td>
					</tr>
				</tbody>
			</table>
			{/if}
		</section>

		{#if crypto}
			<section class="card p-4 text-[12px]" aria-label="Plus-values crypto">
				<div class="flex items-center justify-between gap-3">
					<h2 class="card-title" title={`Flat tax, hors barème — ${crypto.disposals} cession${crypto.disposals > 1 ? 's' : ''} Kraken en ${v.year} pour ${formatEUR(crypto.proceeds)}, méthode 150 VH bis (formulaire 2086)\nCompte dans le revenu fiscal de référence`}>Plus-values crypto {v.year}</h2>
					<span class="flex items-center gap-2"><span class="tabular font-medium">{crypto.gain < 0 ? '−' : ''}{eur0(Math.abs(crypto.gain))}</span>{@render more('crypto', 'le détail de la flat tax')}</span>
				</div>
				{#if isOpen('crypto')}
					<dl class="tabular mt-1.5 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1">
						{#if crypto.exempt}
							<dt class="text-secondary">exonérées : ventes de l’année ≤ {EXEMPTION_THRESHOLD} € ({formatEUR(crypto.proceeds)})</dt><dd class="text-right text-secondary">{formatEUR(0)}</dd>
						{:else if crypto.gain <= 0}
							<dt class="text-secondary">moins-value : pas d’impôt, elle ne se reporte pas</dt><dd class="text-right text-secondary">{formatEUR(0)}</dd>
						{:else}
							<dt class="text-secondary">+ impôt forfaitaire 12,8 %</dt><dd class="text-right text-secondary">+{formatEUR(crypto.incomeTax)}</dd>
							<dt class="text-secondary">+ prélèvements sociaux {socialRate}{crypto.toConfirm ? ` (taux ${v.year} à confirmer)` : ''}</dt><dd class="text-right text-secondary">+{formatEUR(crypto.socialLevies)}</dd>
							<dt class="font-medium">Total avec la crypto</dt><dd class="text-right font-medium">{formatEUR(r.afterCredits + crypto.total)}</dd>
						{/if}
					</dl>
					{#if !crypto.exempt && crypto.gain > 0 && r.marginalRate <= 11}<p class="meta-xs mt-2">Ta tranche est à {r.marginalRate} % : l’option pour le barème (case 2OP) pourrait coûter moins que les 12,8 %. Elle s’applique à tous tes revenus de placement de l’année : vérifie sur le simulateur d’impots.gouv.</p>{/if}
					<p class="meta-xs mt-2">Détail par cession dans <button type="button" class="cursor-pointer underline" onclick={() => navigate('/crypto')}>Crypto</button>, mises de côté dans <button type="button" class="cursor-pointer underline" onclick={() => navigate('/patrimoine')}>Patrimoine</button>.</p>
				{:else}
					<p class="tabular mt-1 text-secondary">{crypto.exempt ? `exonérées : ventes de l’année ≤ ${EXEMPTION_THRESHOLD} €` : crypto.gain <= 0 ? 'moins-value : pas d’impôt' : `flat tax +${eur0(crypto.total)}`}</p>
				{/if}
			</section>
		{/if}
	</div>

	<div class="grid grid-cols-[minmax(0,1fr)] gap-3">
		<section class="card p-4 text-[12px]" aria-label="Calcul de l'impôt">
		<div class="mb-2 flex items-center justify-between gap-2">
			<h2 class="card-title">Du revenu à l’impôt</h2>
			{@render more('calc', 'le calcul ligne par ligne')}
		</div>
		{#if !isOpen('calc')}
			<dl class="tabular grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1">
				<dt class="font-medium">Revenu net imposable{r.parts > 1 ? ` · ${r.parts.toLocaleString('fr-FR')} parts` : ''}</dt><dd class="text-right font-medium">{eur0(r.netIncome)}</dd>
			</dl>
		{:else}
		<dl class="tabular grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1">
			<dt>Salaires et allocations imposables</dt><dd class="text-right">{formatEUR(r.grossSalaries)}</dd>
			<dt class="text-secondary">− {y.actualExpenses === null ? 'abattement de 10 %' : 'frais réels'}</dt><dd class="text-right text-secondary">−{formatEUR(r.deduction)}</dd>
			{#if y.otherIncome > 0}<dt class="text-secondary">+ autres revenus</dt><dd class="text-right text-secondary">+{formatEUR(y.otherIncome)}</dd>{/if}
			{#if r.deductible > 0}<dt class="text-secondary" title={y.retirementCap !== null && y.retirementPayments + v.planDeductible > y.retirementCap ? `Versé ${eur0(y.retirementPayments + v.planDeductible)}, déduit dans la limite de ton plafond` : v.planDeductible > 0 ? `Dont ${eur0(v.planDeductible)} de versement noté sur le PERECO-I (Simulateur)` : undefined}>− versements PER</dt><dd class="text-right text-secondary">−{formatEUR(r.deductible)}</dd>{/if}
			<dt class="font-medium">Revenu net imposable</dt><dd class="text-right font-medium">{formatEUR(r.netIncome)}</dd>
			<dt class="text-secondary">÷ {r.parts.toLocaleString('fr-FR')} part{r.parts > 1 ? 's' : ''}</dt><dd class="text-right text-secondary">{formatEUR(r.quotient)} par part</dd>
		</dl>
		{/if}

		<div class="ruler tabular" style="--steps: {ruler.steps.length};" role="img" aria-label="Barème : ton revenu par part est à {formatEUR(r.quotient)}, tranche à {r.marginalRate} %">
			<div class="ruler-track">
				{#each ruler.steps as step (step.from)}
					<div class="ruler-step">
						<i style="width: {step.fill * 100}%; background-color: color-mix(in srgb, var(--accent) {16 + step.rate}%, transparent);"></i>
						<span>{step.rate} %</span>
					</div>
				{/each}
				{#if scenario || payment}<b class="ruler-marker is-base" style="left: {baseMarker}%;"></b>{/if}
				<b class="ruler-marker" style="left: {ruler.marker}%;"></b>
			</div>
			<div class="ruler-row meta-xs">
				{#each ruler.steps as step (step.from)}<span>{eur0(step.from)}</span>{/each}
			</div>
			{#if isOpen('calc')}
				<div class="ruler-row">
					{#each ruler.steps as step (step.from)}<span class="text-center">{step.fill > 0 ? formatEUR(Math.round(step.tax * shown.parts)) : ''}</span>{/each}
				</div>
			{/if}
		</div>
		{#if isOpen('calc') && ruler.next}<p class="meta-xs mt-1" title="Au-delà, chaque euro en plus est imposé à {ruler.next.rate} %, pas ceux d’avant">Encore {eur0(ruler.next.gap)} de revenu net par part avant la tranche à {ruler.next.rate} %.</p>{/if}

		{#if !v.past}
			<div class="what-if">
				<label class="flex items-center gap-2">
					<span class="whitespace-nowrap">Et si</span>
					<span class="what-if-track min-w-0 flex-1" class:is-two-way={deductMax > 0}>
						<input type="range" class="block w-full cursor-pointer" style="--from: {Math.min(sliderZero, sliderAt)}%; --to: {Math.max(sliderZero, sliderAt)}%;" min={deductMax > 0 ? -SLIDER_STEPS : 0} max={SLIDER_STEPS} step="1" value={sliderPos} oninput={(e) => slide(Number((e.target as HTMLInputElement).value))} aria-label="Revenu net imposable en plus, ou versement sur un PER vers la gauche" aria-valuetext={extra < 0 ? `${eur0(-extra)} versés sur un PER` : `${eur0(extra)} de revenu en plus`} />
					</span>
					<span class="what-if-value tabular whitespace-nowrap text-right font-medium">{extra < 0 ? `PER ${eur0(-extra)}` : `+${eur0(extra)}`}</span>
				</label>
				<div class="meta-xs mt-0.5 flex flex-wrap justify-between gap-x-3">
					{#if deductMax > 0}
						{#if drop && drop.amount <= deductMax}
							<button type="button" class="tabular cursor-pointer underline" title="Le versement sur un PER qui ne laisse plus aucun euro imposé à {drop.from} %" onclick={() => (extra = -drop.amount)}>← PER {eur0(drop.amount)} : plus rien à {drop.from} %</button>
						{:else}
							<span title="Vers la gauche : un versement sur un PER, déduit du revenu imposable">← verser sur un PER</span>
						{/if}
					{/if}
					{#if scenario || payment}<button type="button" class="cursor-pointer underline" onclick={() => (extra = 0)}>Zéro</button>{/if}
					{#if v.reserve}<button type="button" class="tabular cursor-pointer underline" data-tax-reserve title="Ta réserve de portage ({formatEUR(v.reserve.cost)}{v.reserve.asOf ? ` au ${formatDateShort(v.reserve.asOf)}` : ''}) versée en salaire — ≈ {eur0(v.reserve.taxable)} de net imposable, aux charges de ta fiche de {monthLabel(v.reserve.month)}" onclick={() => (extra = v.reserve!.taxable)}>réserve : +{eur0(v.reserve.taxable)}</button>{/if}
					{#if limit && limit.extra > 0}
						<button type="button" class="tabular ml-auto cursor-pointer underline" title="Le plus que tu peux gagner sans qu’aucun euro ne soit imposé à {limit.rate} %" onclick={() => (extra = limit.extra)}>avant la tranche à {limit.rate} % : +{eur0(limit.extra)} →</button>
					{:else}
						<span class="ml-auto">gagner plus →</span>
					{/if}
				</div>
				{#if scenario}
					<p class="tabular mt-1"><b>+{eur0(scenario.extraTax)}</b> d’impôt, soit {pct((scenario.extraTax / extra) * 100)}</p>
					<p class="meta-xs tabular" title="Net imposable en plus, après impôt sur le revenu. Rien n’est enregistré.">Il t’en reste {eur0(scenario.kept)}. Résultat : {settlement(v.reg.balance)} devient {settlement(scenario.balance)}, si rien de plus n’est prélevé.</p>
					{#if scenario.balance > 0 && scenario.rateToAvoid !== null}<p class="meta-xs tabular" title="Sur impots.gouv.fr › Gérer mon prélèvement à la source › Actualiser suite à une hausse de revenus. Le nouveau taux s’applique sous 1 à 2 mois.">Pour l’éviter : taux de {pct(scenario.rateToAvoid)} sur les {v.months.filter((m) => m.projected).length} mois restants{avoidHint !== null ? ` (au lieu de ${pct(avoidHint)})` : ''}, ce revenu compris.</p>{/if}
				{:else if payment}
					<p class="tabular mt-1"><b>−{eur0(payment.saved)}</b> d’impôt, soit {pct((payment.saved / -extra) * 100)}</p>
					<p class="meta-xs tabular" title="Versement déduit du revenu imposable{y.retirementCap === null ? ', dans la limite du « Plafond épargne retraite » de ton avis d’impôt' : ''} — À faire avant le 31 décembre {v.year} ; l’argent est bloqué jusqu’à la retraite et imposé à la sortie. Rien n’est enregistré.">Effort réel {eur0(payment.effort)}. Résultat : {settlement(v.reg.balance)} devient {settlement(payment.balance)}.</p>
				{/if}
			</div>
		{/if}

		{#if !isOpen('calc')}
			<dl class="tabular mt-2.5 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1">
				<dt class="font-medium">Impôt estimé {v.year}</dt><dd class="text-right font-medium">{eur0(r.netTax)}</dd>
				{#if v.homeHelp.total > 0}<dt class="text-secondary" title="Crédit emploi à domicile : {eur0(v.homeHelp.total)}{v.homeHelp.advance > 0 ? `, dont ${eur0(v.homeHelp.advance)} déjà touchés en avance immédiate` : ''}">{r.afterCredits >= 0 ? 'après crédit emploi à domicile' : 'remboursé par le crédit emploi à domicile'}</dt><dd class="text-right text-secondary">{eur0(Math.abs(r.afterCredits))}</dd>{/if}
			</dl>
		{:else}
		<dl class="tabular mt-2.5 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1">
			<dt>Impôt selon le barème</dt><dd class="text-right">{formatEUR(r.taxWithParts)}</dd>
			{#if r.capped}<dt class="text-secondary">plafonnement du quotient familial</dt><dd class="text-right text-secondary">{formatEUR(r.grossTax)}</dd>{/if}
			{#if r.decote > 0}<dt class="text-secondary">− décote</dt><dd class="text-right text-secondary">−{formatEUR(r.decote)}</dd>{/if}
			{#if r.reductions > 0}<dt class="text-secondary">− réductions et crédits</dt><dd class="text-right text-secondary">−{formatEUR(r.reductions)}</dd>{/if}
			<dt class="border-t pt-1 font-medium" style="border-color: var(--border);">Impôt estimé {v.year}</dt><dd class="border-t pt-1 text-right font-medium" style="border-color: var(--border);">{formatEUR(r.netTax)}</dd>
			{#if v.homeHelp.total > 0}
				<dt class="text-secondary" title="Remboursé même au-delà de l’impôt — À l’été qui suit ; 60 % dès janvier si tu en avais déjà l’an passé">− crédit emploi à domicile (50 % de {eur0(Math.min(v.homeHelp.cost, v.homeHelp.cap))})</dt><dd class="text-right text-secondary">−{formatEUR(v.homeHelp.total)}</dd>
				{#if v.homeHelp.advance > 0}<dt class="text-secondary" title="Moitié versée par l’URSSAF au paiement — Elle ne revient pas une 2e fois : au-delà du crédit, elle est reprise">+ déjà touché (avance immédiate)</dt><dd class="text-right text-secondary">+{formatEUR(v.homeHelp.advance)}</dd>{/if}
				<dt class="font-medium">{r.afterCredits >= 0 ? 'Après crédit' : 'Remboursé par le crédit'}</dt><dd class="text-right font-medium">{formatEUR(Math.abs(r.afterCredits))}</dd>
			{/if}
		</dl>
		{/if}
		{#if r.netTax === 0 && r.grossTax > 0}<p class="meta-xs mt-2">Sous 61 €, l’impôt n’est pas recouvré.</p>{/if}
		</section>

	</div>

	{#if boxes.length}
		<section class="card col-span-full p-4 text-[12px]" aria-label="Ta déclaration case par case">
			<div class="flex flex-wrap items-center gap-2">
				<h2 class="card-title">Ta déclaration {v.year + 1} case par case</h2>
				{#if !inSeason && !isOpen('boxes')}<span class="meta-xs">{boxes.length} cases prêtes · à remplir en avril {v.year + 1}</span>{/if}
				<span class="min-w-0 flex-1"></span>
				{#if inSeason || isOpen('boxes')}
					<button type="button" class="btn btn-secondary btn-sm" onclick={copyBoxes}>Tout copier</button>
					<a class="btn btn-ghost btn-sm" href="https://www.impots.gouv.fr/accueil" target="_blank" rel="noopener">impots.gouv ↗</a>
				{/if}
				{#if !inSeason}{@render more('boxes', 'les cases de la déclaration')}{/if}
			</div>
			{#if inSeason || isOpen('boxes')}
				<ul class="boxes mt-2" data-tax-boxes>
					{#each boxes as b (b.box)}
						<li>
							{#if b.text}
								<div class="box" title={b.note}>
									<span class="box-code tabular">{b.box}</span>
									<span class="box-label">{b.label}</span>
									<span class="box-value">{b.text}</span>
								</div>
							{:else}
								<button type="button" class="box cursor-pointer" title="{b.note} — Clic : copie {Math.round(b.value)}" onclick={() => copyBox(b.box, b.value)}>
									<span class="box-code tabular">{b.box}</span>
									<span class="box-label">{b.label}</span>
									<span class="box-value tabular">{b.estimated ? '≈ ' : ''}{eur0(b.value)}</span>
								</button>
							{/if}
						</li>
					{/each}
				</ul>
				<p class="meta-xs mt-2" title={v.past ? 'Année terminée : les valeurs sans ≈ viennent de tes fiches de paie et relevés.' : `Année en cours : les montants deviennent sûrs une fois la fiche de paie de décembre ${v.year} importée.`}>≈ estimé · 1AJ et 8HV sont préremplies par les impôts : à vérifier, pas à retaper · un clic copie le montant</p>
			{/if}
		</section>
	{/if}
</div>

<SidePanel open={editing} title="Saisies · revenus {v.year}" onClose={() => (editing = false)} width={380}>
	<div class="text-[12px]">
		<div class="flex items-center justify-between gap-2">
			<p class="meta-xs">Laisse vide ce que l’app lit déjà.</p>
			<button type="button" class="btn btn-secondary btn-sm" title="Relevés France Travail en PDF, ou glisse-les n’importe où dans l’app" onclick={() => ftInput?.click()}>Importer France Travail</button>
			<input bind:this={ftInput} type="file" accept=".pdf,application/pdf" multiple class="hidden" aria-label="Relevés France Travail (PDF)" onchange={(e) => { void importFiles((e.target as HTMLInputElement).files); (e.target as HTMLInputElement).value = ''; }} />
		</div>
		<h3 class="field-group is-first">Revenus</h3>
		<div class="grid grid-cols-1 gap-y-1">
			{@render field('Net imposable avant', y.before, String(v.before.taxable), (n) => setY({ before: n }), 'Cumul net imposable chez l’ancien employeur — Sur ta dernière fiche de paie ; vide = estimé depuis tes virements')}
			{@render field('Taux prélevé avant (%)', y.beforeRate, String(v.before.rate).replace('.', ','), (n) => setY({ beforeRate: n }), 'Taux du prélèvement à la source d’avant — Vide = taux de ta première fiche de l’année')}
			{@render field('Allocations chômage', y.benefits, String(v.benefits.taxable), (n) => setY({ benefits: n }), 'Net imposable de l’attestation France Travail — Espace personnel › Mes attestations ; vide = estimé depuis tes virements')}
			{@render field('Autres revenus imposables', y.otherIncome || null, '0', (n) => setY({ otherIncome: n ?? 0 }), 'Revenus nets imposés au barème — Fonciers, pensions… ; les plus-values crypto sont imposées à part')}
		</div>

		<h3 class="field-group">Déductions</h3>
		<div class="grid grid-cols-1 gap-y-1">
			{@render field('Frais réels', y.actualExpenses, `10 % = ${Math.round(r.deduction)}`, (n) => setY({ actualExpenses: n }), 'Vide = abattement forfaitaire de 10 % — Les notes de frais du portage ne sont déjà pas imposées')}
			{@render field('Versements PER', y.retirementPayments || null, '0', (n) => setY({ retirementPayments: n ?? 0 }), 'Versé sur un PER individuel dans l’année — Déduit du revenu imposable, case 6NS ; un versement noté sur le PERECO-I dans le Simulateur s’y ajoute tout seul, ne le saisis pas ici')}
			{@render field('Plafond épargne retraite', y.retirementCap, 'avis d’impôt', (n) => setY({ retirementCap: n }), 'Le plus que tu peux déduire — Sur ton dernier avis d’impôt, ligne « Plafond épargne retraite » ; vide = non limité ici')}
			{@render field('Réductions et crédits', y.reductions || null, '0', (n) => setY({ reductions: n ?? 0 }), 'Montant de la réduction, pas de la dépense — Dons, garde d’enfant… ; l’emploi à domicile est compté ci-dessous')}
			<div class="flex items-center justify-between gap-2" title="Crédit de 50 % : Ménage & services à domicile — Opérations de l’année, plafond de {eur0(v.homeHelp.cap)} de dépenses (majorations non comptées)">
				<span class="text-secondary whitespace-nowrap">Emploi à domicile</span>
				<span class="tabular text-right">
					{#if v.homeHelp.operations}
						{eur0(v.homeHelp.spent)} <span class="meta-xs">({v.homeHelp.operations} op.)</span>
					{:else}
						<span class="meta-xs" title="Aucune opération en Logement › Ménage">aucune opération</span>
					{/if}
				</span>
			</div>
			{#if v.homeHelp.operations}
				<label class="flex items-center justify-between gap-2" title="Avance immédiate de l’URSSAF — Tu ne paies que la moitié, l’autre est le crédit déjà touché ; Auto : libellés « CESU+ »">
					<span class="text-secondary">Avance immédiate</span>
					<select class="input-surface w-28 cursor-pointer !py-0.5 text-xs" value={y.homeHelpAdvance} onchange={(e) => setY({ homeHelpAdvance: (e.target as HTMLSelectElement).value as HomeHelpAdvance })} aria-label="Avance immédiate">
						<option value="auto">Libellés CESU+</option>
						<option value="all">Toutes</option>
						<option value="none">Aucune</option>
					</select>
				</label>
			{/if}
			{#if v.homeHelp.advancedOperations}
				<div class="flex items-center justify-between gap-2" title="Crédit déjà touché d’avance par l’URSSAF — À déclarer quand même au coût total (case 7DB) : les impôts retirent l’avance">
					<span class="meta-xs">{v.homeHelp.advancedOperations} op. avancée{v.homeHelp.advancedOperations > 1 ? 's' : ''} · coût réel {eur0(v.homeHelp.cost)}</span>
					<span class="meta-xs tabular">{eur0(v.homeHelp.advance)} déjà touchés</span>
				</div>
			{/if}
			{#if y.reductions > 0 && v.homeHelp.total > 0}<p class="meta-xs">Retire l’emploi à domicile des réductions saisies : il est déjà compté.</p>{/if}
		</div>

		<h3 class="field-group">Foyer</h3>
		<div class="grid grid-cols-1 gap-y-1">
			{@render field('Enfants à charge', s.children || null, '0', (n) => set({ children: Math.round(n ?? 0) }), 'Parts du quotient familial')}
			<label class="flex items-center justify-between gap-2">
				<span class="text-secondary">Imposition</span>
				<select class="input-surface w-28 cursor-pointer !py-0.5 text-xs" value={s.couple ? 'couple' : 'seul'} onchange={(e) => set({ couple: (e.target as HTMLSelectElement).value === 'couple' })} aria-label="Imposition">
					<option value="seul">Seul</option>
					<option value="couple">Couple (marié, pacsé)</option>
				</select>
			</label>
			{#if s.couple}
				{@render field('Salaire du conjoint', y.partnerSalary || null, '0', (n) => setY({ partnerSalary: n ?? 0 }), 'Net imposable de l’année du conjoint')}
				{@render field('Prélevé chez le conjoint', y.partnerWithheld || null, '0', (n) => setY({ partnerWithheld: n ?? 0 }), 'Prélèvement à la source sur le salaire du conjoint pour l’année')}
			{/if}
		</div>
	</div>
</SidePanel>

<style>
	.page-tax-tools {
		font-size: 12px;
	}
	/* One bar language for the card (#469): the same track everywhere, solid for what has happened, hatched for what is still to come */
	.tax-verdict {
		--hatch: repeating-linear-gradient(135deg, color-mix(in srgb, var(--accent) 70%, transparent) 0 3px, color-mix(in srgb, var(--accent) 22%, transparent) 3px 6px);
		--hatch-ink: repeating-linear-gradient(135deg, color-mix(in srgb, var(--text) 62%, transparent) 0 3px, color-mix(in srgb, var(--text) 14%, transparent) 3px 6px);
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 14px 28px;
		align-items: center;
	}
	.verdict-line {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px 8px;
		font-size: 14px;
	}
	.bar {
		position: relative;
		height: 8px;
		margin-top: 4px;
		border-radius: 4px;
		background-color: var(--surface-2);
		overflow: hidden;
	}
	.bar i {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 0;
	}
	.bar-tax {
		background-color: var(--text);
	}
	.bar-paid {
		background-color: var(--accent);
	}
	.bar-coming {
		background: var(--hatch);
	}
	.bar-gap.is-refund {
		background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--gain) 75%, transparent) 0 3px, color-mix(in srgb, var(--gain) 22%, transparent) 3px 6px);
	}
	.bar-gap.is-due {
		background: var(--hatch-ink);
	}
	.bar-gap.is-due.is-now {
		background: var(--amber);
	}
	/* Hover that links the three places one amount lives: the figure, its bar segment, its step of the year */
	.bar i,
	.fiscal-step {
		transition: opacity var(--motion-fast) ease;
	}
	.tax-verdict:has([data-link='balance']:hover) :is(.bar i, .fiscal-step):not([data-link='balance']),
	.tax-verdict:has([data-link='withheld']:hover) :is(.bar i, .fiscal-step):not([data-link='withheld']) {
		opacity: 0.22;
	}
	.tax-verdict:has([data-link='balance']:hover) .fiscal-labels li:not([data-link='balance']),
	.tax-verdict:has([data-link='withheld']:hover) .fiscal-labels li:not([data-link='withheld']) {
		opacity: 0.5;
	}
	.fiscal-labels li {
		transition: opacity var(--motion-fast) ease;
	}
	@media (prefers-reduced-motion: reduce) {
		.bar i,
		.fiscal-step,
		.fiscal-labels li {
			transition: none;
		}
	}
	.verdict-facts {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px 16px;
	}
	.verdict-facts dt {
		font-size: 11px;
		color: var(--text-2);
	}
	.verdict-facts dd {
		font-weight: 500;
	}
	.months {
		position: relative;
		display: grid;
		grid-template-columns: repeat(12, minmax(0, 1fr));
		height: 84px;
		padding-top: 16px;
		border-bottom: 1px solid var(--border);
	}
	.month-slot {
		position: relative;
		grid-row: 1;
		display: flex;
		align-items: flex-end;
		justify-content: center;
		min-width: 0;
	}
	.month-bar,
	.month-block {
		display: block;
		border-radius: 4px 4px 0 0;
		background-color: var(--accent);
	}
	.month-bar {
		width: min(24px, 100% - 6px);
	}
	.month-block {
		width: calc(100% - 6px);
	}
	.month-bar.is-estimated,
	.month-block.is-estimated,
	.key-estimated {
		background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--accent) 70%, transparent) 0 3px, color-mix(in srgb, var(--accent) 22%, transparent) 3px 6px);
	}
	.month-slot:hover .month-bar,
	.month-slot:hover .month-block {
		filter: brightness(1.15);
	}
	.month-mark {
		position: absolute;
		left: 50%;
		transform: translateX(-50%);
		padding-bottom: 2px;
		font-size: 10px;
		line-height: 1.2;
		white-space: nowrap;
		color: var(--text-2);
		pointer-events: none;
	}
	.months-axis {
		display: grid;
		grid-template-columns: repeat(12, minmax(0, 1fr));
		margin-top: 3px;
		text-align: center;
	}
	.key-estimated {
		display: inline-block;
		width: 10px;
		height: 8px;
		border-radius: 2px;
	}
	.moment {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 14px;
		padding: 8px 16px;
		border-left: 3px solid var(--accent);
	}
	.moment-when {
		font-weight: 500;
	}
	.moment-lever {
		padding: 2px 8px;
		border: 1px solid var(--border);
		border-radius: 6px;
	}
	button.moment-lever {
		cursor: pointer;
	}
	button.moment-lever:hover {
		background-color: var(--surface-2);
	}
	.more-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 20px;
		height: 20px;
		border: 1px solid var(--border);
		border-radius: 6px;
		font-size: 14px;
		line-height: 1;
		color: var(--text-2);
		cursor: pointer;
	}
	.more-btn:hover {
		color: var(--text);
		background-color: var(--surface-2);
	}
	.boxes {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
		gap: 8px;
	}
	.box {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 2px 8px;
		align-items: center;
		width: 100%;
		padding: 6px 8px;
		border: 1px solid var(--border-subtle);
		border-radius: 6px;
		text-align: left;
	}
	button.box:hover {
		border-color: var(--border);
		background-color: var(--surface-2);
	}
	.box-code {
		grid-row: 1 / span 2;
		min-width: 38px;
		padding: 3px 5px;
		border: 1px solid var(--border);
		border-radius: 3px;
		font-size: 11px;
		font-weight: 600;
		text-align: center;
	}
	.box-label {
		overflow: hidden;
		font-size: 11px;
		color: var(--text-2);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.box-value {
		font-weight: 500;
	}
	.month-table td,
	.month-table th {
		padding-block: 3px;
		white-space: nowrap;
	}
	.month-table td + td,
	.month-table th + th {
		padding-left: 10px;
	}
	.month-table td:first-child {
		width: 100%;
		max-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.ruler {
		margin-top: 10px;
	}
	.ruler-track {
		position: relative;
		display: grid;
		grid-template-columns: repeat(var(--steps), minmax(0, 1fr));
		gap: 1px;
		height: 24px;
	}
	.ruler-step {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		background-color: var(--surface-2);
		overflow: hidden;
		font-size: 11px;
		font-weight: 500;
	}
	.ruler-step:first-child {
		border-radius: 5px 0 0 5px;
	}
	.ruler-step:last-of-type {
		border-radius: 0 5px 5px 0;
	}
	.ruler-step i {
		position: absolute;
		inset: 0 auto 0 0;
	}
	.ruler-step span {
		position: relative;
	}
	.ruler-marker {
		position: absolute;
		top: -3px;
		bottom: -3px;
		width: 2px;
		margin-left: -1px;
		border-radius: 1px;
		background-color: var(--text);
	}
	.ruler-marker.is-base {
		background-color: var(--text-2);
		opacity: 0.55;
	}
	.what-if {
		margin-top: 8px;
		padding-top: 8px;
		border-top: 1px solid var(--border-subtle);
	}
	.what-if-track {
		position: relative;
		display: flex;
		align-items: center;
		height: 16px;
	}
	.what-if-track.is-two-way::before {
		content: '';
		position: absolute;
		left: 50%;
		top: 2px;
		bottom: 2px;
		width: 1px;
		margin-left: -0.5px;
		background-color: var(--text-2);
		pointer-events: none;
	}
	.what-if input {
		appearance: none;
		height: 4px;
		margin: 0;
		border-radius: 2px;
		--rail: color-mix(in srgb, var(--text) 14%, transparent);
		background: linear-gradient(to right, var(--rail) 0 var(--from), var(--accent) var(--from) var(--to), var(--rail) var(--to) 100%);
	}
	.what-if input::-webkit-slider-thumb {
		appearance: none;
		width: 14px;
		height: 14px;
		border: 2px solid var(--surface);
		border-radius: 50%;
		background-color: var(--accent);
		box-shadow: 0 0 0 1px var(--accent);
	}
	.what-if input::-moz-range-thumb {
		width: 10px;
		height: 10px;
		border: 2px solid var(--surface);
		border-radius: 50%;
		background-color: var(--accent);
		box-shadow: 0 0 0 1px var(--accent);
	}
	.what-if input::-moz-range-track {
		background: transparent;
	}
	.what-if-value {
		min-width: 5.5rem;
	}
	.ruler-row {
		display: grid;
		grid-template-columns: repeat(var(--steps), minmax(0, 1fr));
		gap: 1px;
		margin-top: 3px;
	}
	.ruler-row span {
		min-width: 0;
		font-size: 10px;
		white-space: nowrap;
	}
	.field-group {
		margin: 10px 0 4px;
		padding-top: 8px;
		border-top: 1px solid var(--border-subtle);
		font-size: 11px;
		font-weight: 500;
	}
	.field-group.is-first {
		margin-top: 8px;
	}
	.input-dot {
		display: inline-block;
		width: 6px;
		height: 6px;
		margin-left: 6px;
		border-radius: 50%;
		background-color: var(--amber);
		vertical-align: middle;
	}
	.fiscal {
		grid-column: 1 / -1;
		padding-top: 12px;
		border-top: 1px solid var(--border-subtle);
	}
	.fiscal-track {
		position: relative;
		height: 8px;
		border-radius: 4px;
		background-color: var(--surface-2);
	}
	.fiscal-step {
		position: absolute;
		top: 0;
		bottom: 0;
		border-radius: 4px;
		background: var(--hatch);
	}
	.fiscal-step.is-done {
		background: var(--accent);
	}
	.fiscal-step.is-now {
		background:
			linear-gradient(to right, var(--accent) 0 var(--gone), transparent var(--gone) 100%),
			var(--hatch);
	}
	.fiscal-today {
		position: absolute;
		top: -4px;
		bottom: -4px;
		width: 2px;
		margin-left: -1px;
		border-radius: 1px;
		background-color: var(--text);
	}
	.fiscal-labels {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 6px 12px;
		margin-top: 6px;
	}
	.fiscal-labels li.is-done {
		color: var(--text-2);
	}
	.fiscal-labels li.is-now .fiscal-name,
	.fiscal-labels li.is-next .fiscal-name {
		font-weight: 500;
	}
	@media (min-width: 1024px) {
		.fiscal-labels {
			position: relative;
			display: block;
			height: 30px;
		}
		.fiscal-labels li {
			position: absolute;
			top: 0;
			left: var(--at);
			white-space: nowrap;
		}
		.fiscal-labels li.is-last {
			left: auto;
			right: 0;
			text-align: right;
		}
		.tax-verdict {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr) minmax(0, 1fr);
		}
	}
</style>
