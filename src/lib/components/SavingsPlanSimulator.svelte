<script lang="ts">
	import { onMount } from 'svelte';
	import HeadingMark, { HEADING_CATEGORY } from '$lib/components/HeadingMark.svelte';
	import { getCategory } from '$lib/categories';
	import { formatEUR as plainEUR } from '$lib/format';
	import { formatDateShort, formatEUR, formatEURCompact as eur0, formatMonth } from '$lib/sensitiveFormat';
	import { addPlanPayment, getPendingPlanPays, getPlanDeductible, getSalaryPerCost, portageState, removePlanPayment, setPlanDeadline, setPlanFund } from '$lib/portage.svelte';
	import { ceilingLeft, eligibleFrom, entryFeeOf, fixedFees, fundOf, MATCH_RATE, MATCH_SOCIAL, MAX_ENTRY_FEE, passFor, paymentWindow, payslipMonthOf, PAYMENTS_PER_YEAR, PLAN_FEES, PLANS, WINDOW, wireWindow, yearWindows, type PlanId, type WindowState, FUND_SHEET_DATE, fundsByRisk, holdText } from '$lib/savingsPlan';
	import { availableFrom, plansImpact, smallestMatch, type PlanImpact, type PlanTaxContext, EXIT_GAIN_LEVIES, EXIT_RATES, exitValue, perecoExit } from '$lib/savingsPlanImpact';
	import { expensesPaidWith, instructionMail, monthRates, monthRoom, PEI_PAY_SHARE, peiOverPay, wawashiToCharge } from '$lib/monthRoom';
	import { getWawashiView } from '$lib/wawashi.svelte';
	import { craMonth } from '$lib/cra.svelte';
	import { workedCount } from '$lib/cra';
	import { getIncomeTaxNow } from '$lib/incomeTax.svelte';
	import { getCurrentBalance } from '$lib/islands.svelte';
	import { getBudgetAverages } from '$lib/projectionBase.svelte';
	import { isRouteEnabled } from '$lib/modules.svelte';
	import { SAVINGS_PLAN_ANCHOR, savingsFolds, toggleSavingsFold, type SavingsFold } from '$lib/simulatorView.svelte';
	import { showToast } from '$lib/ui.svelte';
	import { checkSavingsForm, savingsForm } from '$lib/savingsForm.svelte';
	import BiavDialog from '$lib/components/BiavDialog.svelte';
	import { askSavingsAi, clearSavingsAi, savingsAiReady, savingsAiState } from '$lib/savingsAi.svelte';
	import { scenarioGrid, type PlanAmounts, type SavingsAiScenario } from '$lib/savingsAi';
	import { getSchedule } from '$lib/schedule.svelte';
	import { navigate } from '$lib/router.svelte';
	import { todayIso } from '$lib/rangeCalendar';

	/**
	 * Savings plan simulator of the Simulateur page, « Portage salarial » view (#427): the same
	 * turnover as salary or as a match on the PEI, the PERECO-I or both at once (#432). On top, a
	 * result band dated step by step (gain, pay of the month, wire early the next month, tax balance,
	 * availability), where a setting can be pinned to compare the next one with it (#434), and a
	 * question field for the AI, which picks one of the settings the app has priced (#435). Below:
	 * the setting (one amount and slider per plan with the amounts worth aiming at, its fund, the
	 * instructions to copy), the two paths of that turnover as bars, what the month's turnover
	 * leaves for the pay (#433), and three reference cards that fold behind a « − »: the year's income
	 * tax with and without the payment (#430), each plan alone at the most it still allows, and the
	 * year's windows and ceilings.
	 */

	const today = todayIso();
	const year = Number(today.slice(0, 4));
	const data = $derived(portageState.data);
	const payments = $derived((data.epargne ?? []).filter((p) => p.date.startsWith(`${year}-`)));
	const entry = $derived(data.compte?.dateEntree ?? null);
	const eligibleOn = $derived(entry ? eligibleFrom(entry) : null);
	const eligible = $derived(!eligibleOn || today >= eligibleOn);
	const usualWin = paymentWindow(today);
	const win = $derived(paymentWindow(today, data.epargneLimite));
	const confirmed = $derived(win.to !== usualWin.to || win.open !== usualWin.open);
	const pass = passFor(year);
	const ink = `color-mix(in oklab, ${getCategory(HEADING_CATEGORY.epargne).color} 80%, var(--text))`;
	const PLAN_IDS = Object.keys(PLANS) as PlanId[];
	const AVAILABLE: Record<PlanId, string> = { pei: 'dans 5 ans', pereco: 'à la retraite' };
	const WINDOW_HINT: Record<WindowState, string> = { closed: 'pas de consignes ce mois', early: 'avant tes 3 mois d’ancienneté', past: 'fenêtre passée', open: 'fenêtre ouverte', ahead: 'fenêtre à venir' };
	const NOT_COUNTED = 'Non compté : la performance et les frais annuels des fonds, les prélèvements sociaux sur les gains à la sortie, des droits à la retraite et au chômage un peu plus faibles (moins de salaire brut), et les prélèvements sur les gains du PERECO-I à la sortie (l’impôt sur ton virement déduit est chiffré dans « Impôt : le détail »)';
	/** Step of the sliders and of the amount fields (€). */
	const STEP = 50;

	/** Match picked for each plan, null while it stands at its default (the PEI at the most allowed, the PERECO-I at zero). */
	let picked = $state<Record<PlanId, number | null>>({ pei: null, pereco: null });
	/** Setting pinned to compare the current one with, null when none is. */
	let pinned = $state<Record<PlanId, number> | null>(null);
	let editDeadline = $state(false);
	let showMail = $state(false);
	let showForm = $state(false);
	onMount(() => void checkSavingsForm());
	/** Days worked and vouchers of the month typed here; null: the days of the CRA, no voucher. */
	let typedDays = $state<number | null>(null);
	let vouchers = $state(0);

	/** Day the instructions would be given, the payslip they cut and when the user's own payment is wired. */
	const instructOn = $derived(win.open ? today : win.from);
	const payMonth = $derived(payslipMonthOf(instructOn));
	const wire = $derived(wireWindow(instructOn));

	const rooms = $derived(Object.fromEntries(PLAN_IDS.map((id) => [id, ceilingLeft(id, year, payments)])) as Record<PlanId, ReturnType<typeof ceilingLeft>>);
	const match = $derived(Object.fromEntries(PLAN_IDS.map((id) => [id, Math.min(picked[id] ?? (id === 'pei' ? rooms[id].left : 0), rooms[id].left)])) as Record<PlanId, number>);
	const paidPlans = $derived([...new Set(payments.map((p) => p.plan))]);
	const funds = $derived(Object.fromEntries(PLAN_IDS.map((id) => [id, fundOf(id, data.epargneFonds?.[id])])) as Record<PlanId, ReturnType<typeof fundOf>>);
	const feeRates = $derived(Object.fromEntries(PLAN_IDS.map((id) => [id, entryFeeOf(id, data.epargneFonds?.[id])])) as Record<PlanId, number>);

	/** What the month's turnover leaves once fees, charges, reserve and vouchers are taken, at the shares of the newest statement. */
	const statement = $derived([...(data.compte?.mois ?? [])].filter((m) => (m.ca ?? 0) > 0).sort((a, b) => b.mois.localeCompare(a.mois))[0]);
	const rates = $derived(monthRates(statement));
	const days = $derived(typedDays ?? workedCount(payMonth, craMonth(payMonth)));
	/** Expense claims of the month before, paid back with this pay, and the Wawashi claims its « chèques » line will carry. */
	const claims = $derived(expensesPaidWith(data.notes, payMonth));
	const wawashi = $derived(wawashiToCharge(getWawashiView().claims));
	const room = $derived(rates && data.compte?.tjm ? monthRoom(days, data.compte.tjm, rates, vouchers, { expenses: claims.total, wawashi: wawashi.total }) : null);
	/** Turnover the instructions already noted on that month take. */
	const taken = $derived(getPendingPlanPays().find((p) => p.month === payMonth)?.turnover ?? 0);
	/** Ratios of the newest payslip; the month's salary cost is what the month leaves, else the cost of that payslip's month. */
	const ratio = $derived.by(() => {
		const r = getSalaryPerCost();
		return r ? { ...r, cost: Math.max(0, (room?.available ?? r.cost) - taken) } : null;
	});

	/** Why the tax of the year cannot be weighed, null when it can. */
	const taxMissing = $derived.by(() => {
		if (!isRouteEnabled('/impot')) return 'Active le module Impôt pour voir l’effet sur ton impôt.';
		const view = getIncomeTaxNow();
		if (view.year !== year || !view.hasIncome) return 'Aucun revenu lu pour cette année : importe tes fiches de paie.';
		if (!payMonth.startsWith(`${year}-`)) return `Les prochaines consignes tomberont sur les revenus ${payMonth.slice(0, 4)}, pas encore estimés.`;
		return null;
	});
	const taxContext = $derived.by((): PlanTaxContext | null => {
		if (taxMissing) return null;
		const view = getIncomeTaxNow();
		const cap = view.inputs.retirementCap;
		return { input: view.taxInput, rules: view.rules, balance: view.reg.balance, withheld: view.reg.withheldSoFar + view.reg.withheldToCome, deductionRoom: cap === null ? null : Math.max(0, cap - view.inputs.retirementPayments - getPlanDeductible(year)) };
	});

	/** What these matches do together: the quotes, the salary given up, the tax and the gain. */
	function impactOf(amounts: Record<PlanId, number>) {
		const chosen = PLAN_IDS.filter((id) => amounts[id] > 0);
		return plansImpact(
			chosen.map((id) => ({ plan: id, match: amounts[id] })),
			ratio,
			taxContext,
			{ entryFeeRate: feeRates, fixedFees: fixedFees(chosen, paidPlans) }
		);
	}
	const alone = (id: PlanId, amount: number) => impactOf({ pei: 0, pereco: 0, [id]: amount } as Record<PlanId, number>);

	const now = $derived(impactOf(match));
	/** Bracket assumed the year the PERECO-I payment leaves the plan; null: the one reached today. */
	let exitRate = $state<number | null>(null);
	const exit = $derived(perecoExit(now.tax, exitRate ?? now.tax?.marginalAfter ?? 0));
	/** Years on the plan and yearly return assumed for what the exit leaves (no return by default). */
	let exitYears = $state(5);
	let exitReturn = $state(0);
	const exitLeft = $derived.by(() => {
		const q = now.quotes.pereco;
		if (!exit || !q) return null;
		const keep = 1 - feeRates.pereco / 100;
		return exitValue({ match: q.invested * keep, voluntary: q.voluntary * keep }, exitYears, exitReturn, exit.tax);
	});
	const quote = $derived(now.quote);
	const chosen = $derived(PLAN_IDS.filter((id) => match[id] > 0));
	/** What goes on the AXA form 42d: each plan's voluntary payment on its fund (#480). */
	const formPlans = $derived(chosen.map((id) => ({ plan: id, label: PLANS[id].label, amount: now.quotes[id]!.voluntary, fund: funds[id].id, fundName: funds[id].name })));
	const both = $derived(PLAN_IDS.map((id) => ({ id, room: rooms[id], ...alone(id, rooms[id].left) })));
	const months = $derived(yearWindows(year, today, eligibleOn));

	/** Amounts worth aiming at for one plan, the other one left where it stands. */
	const marks = $derived(
		Object.fromEntries(
			PLAN_IDS.map((id) => {
				const max = rooms[id].left;
				const at = (m: number) => impactOf({ ...match, [id]: m });
				const out: { label: string; value: number; title: string }[] = [];
				const start = at(0);
				if (start.tax) {
					const zero = smallestMatch(max, (m) => (at(m).tax?.balanceAfter ?? 1) <= 0);
					if (zero !== null) out.push({ label: 'solde d’impôt à zéro', value: zero, title: `À partir de cet abondement, il ne reste rien à régler en ${year + 1}` });
					const rate = start.tax.marginalAfter;
					const lower = smallestMatch(max, (m) => (at(m).tax?.marginalAfter ?? rate) < rate);
					if (lower !== null) out.push({ label: `sortie de la tranche à ${rate} %`, value: lower, title: `Au-delà, chaque euro de salaire en moins n’économise plus ${rate} % d’impôt mais ${at(lower).tax?.marginalAfter ?? 0} %` });
				}
				if (ratio) {
					const over = smallestMatch(max, (m) => at(m).overMonth > 0);
					if (over !== null && over > 1) out.push({ label: 'paie du mois à zéro', value: over - 1, title: 'Au-delà, il ne reste plus de chiffre d’affaires pour le salaire — InfoPortage garde un minimum pour les cotisations' });
				}
				return [id, out.sort((a, b) => a.value - b.value)];
			})
		) as Record<PlanId, { label: string; value: number; title: string }[]>
	);

	/** Turnover of the example shown while no match is set (€). */
	const SAMPLE_TURNOVER = 1000;
	/** What the bars show: the current setting, else an example of 1 000 € of turnover on the first plan with room left. */
	const shown = $derived.by(() => {
		if (now.turnover > 0) return { impact: now, sample: null as PlanId | null };
		const id = PLAN_IDS.find((p) => rooms[p].left > 0) ?? 'pei';
		const amount = Math.max(0, (SAMPLE_TURNOVER - fixedFees([id], paidPlans)) / (1 + PLANS[id].levy / 100));
		return { impact: alone(id, amount), sample: id as PlanId | null };
	});
	/** The two paths of the turnover, each as the segments of one bar (shares of the turnover). */
	const paths = $derived.by(() => {
		const i = shown.impact;
		const t = i.turnover;
		if (!(t > 0)) return null;
		const share = (n: number) => `${Math.max(0, (n / t) * 100)}%`;
		const paid = t - i.overMonth;
		const salary =
			i.given && i.netLost !== null
				? [
						{ label: 'Cotisations', amount: paid - i.given.netBeforeTax, tone: 'var(--plan-lost)' },
						{ label: 'Impôt', amount: i.tax?.fromSalary ?? 0, tone: 'var(--plan-tax)' },
						{ label: 'Net pour toi', amount: i.netLost, tone: 'var(--text)' }
					].map((s) => ({ ...s, width: share(s.amount) }))
				: null;
		const invested = [
			{ label: 'Forfait social et frais fixes', amount: i.quote.levy + i.fixedFees, tone: 'var(--plan-lost)' },
			{ label: 'CSG/CRDS', amount: i.quote.social, tone: 'var(--plan-tax)' },
			{ label: 'Droits d’entrée', amount: i.entryFeeOnMatch, tone: 'repeating-linear-gradient(135deg, var(--plan-tax) 0 3px, var(--surface) 3px 6px)' },
			{ label: 'Abondement net', amount: i.quote.invested - i.entryFeeOnMatch, tone: 'var(--accent)' }
		].map((s) => ({ ...s, width: share(s.amount) }));
		return { salary, invested, impact: i, label: shown.sample ? `le ${PLANS[shown.sample].label}` : plansLabel };
	});

	/** The pay of the month the match is taken from, without it and with what an impact takes. */
	const payOf = (impact: PlanImpact) => {
		if (!ratio || impact.payLess === null) return null;
		const usual = ratio.cost * ratio.netBeforeTax - (ratio.cost * ratio.taxable * ratio.pasRate) / 100;
		return { usual, after: Math.max(0, usual - impact.payLess) };
	};
	const pay = $derived(payOf(now));
	/** The current accounts once the wire is made: today's balance, that pay, a month of usual spending, the wire. */
	const cash = $derived.by(() => {
		const balance = getCurrentBalance();
		const averages = getBudgetAverages();
		if (balance === null || !pay || !(averages.months > 0) || !(quote.voluntary > 0)) return null;
		return { balance, expenses: averages.expenses, after: balance + pay.after - averages.expenses - quote.voluntary };
	});
	/** The same payment in two halves, when the year still has a later window and each plan two payments left. */
	const split = $derived.by(() => {
		const later = months.find((m) => m.month > payMonth && m.state === 'ahead');
		if (!later) return { later: null, half: null };
		if (!chosen.length || chosen.some((id) => rooms[id].countLeft < 2)) return { later: later.month, half: null };
		return { later: later.month, half: impactOf({ pei: match.pei / 2, pereco: match.pereco / 2 }).payLess };
	});
	/** The user's own payments on the PEI beyond a quarter of the gross pay read on the year's payslips. */
	const peiOver = $derived.by(() => {
		const gross = data.paies.filter((p) => p.mois.startsWith(`${year}-`)).reduce((sum, p) => sum + Math.abs(p.brut ?? 0), 0);
		const voluntary = payments.filter((p) => p.plan === 'pei').reduce((sum, p) => sum + p.voluntary, 0) + (now.quotes.pei?.voluntary ?? 0);
		return gross > 0 ? { over: peiOverPay(voluntary, gross), gross } : null;
	});

	const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).replace(/^1 /, '1er ');
	const shortMonth = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('fr-FR', { month: 'short', timeZone: 'UTC' }).replace('.', '');
	const briefMonth = (month: string) => {
		const name = shortMonth(month);
		return `${name}${name.length < 4 ? '' : '.'}${month.startsWith(`${year}-`) ? '' : ` ${month.slice(0, 4)}`}`;
	};
	const monthName = (month: string) => `${new Date(`${month}-15T12:00:00Z`).toLocaleDateString('fr-FR', { month: 'long', timeZone: 'UTC' })}${month.startsWith(`${year}-`) ? '' : ` ${month.slice(0, 4)}`}`;
	const dayYear = (iso: string) => (iso.startsWith(`${year}-`) ? day(iso) : `${day(iso)} ${iso.slice(0, 4)}`);
	const daysTo = (iso: string) => Math.round((Date.parse(`${iso}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
	const after = $derived(paymentWindow(new Date(Date.parse(`${(win.to > usualWin.to ? win : usualWin).to}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)));
	const balanceShort = (balance: number) => (Math.round(balance) < 0 ? `${eur0(-balance)} rendus` : eur0(balance));
	const delta = (n: number) => (Math.round(n) === 0 ? '—' : `${n > 0 ? '+' : '−'}${eur0(Math.abs(n))}`);
	const signed = (n: number) => `${n >= 0 ? '+' : '−'}${eur0(Math.abs(n))}`;
	const perEuro = (invested: number, netLost: number | null) => (netLost && netLost > 0 ? `${(invested / netLost).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} €` : '—');
	/** The gain as a share of the net salary given up (%), null when there is none to compare with. */
	const gainRate = (impact: PlanImpact) => (impact.gain !== null && impact.netLost !== null && impact.netLost > 0 ? Math.round((impact.gain / impact.netLost) * 100) : null);
	const rateText = (rate: number | null) => (rate === null ? '' : `${rate >= 0 ? '+' : '−'}${Math.abs(rate)} %`);
	/** « d’octobre », « de novembre ». */
	const ofMonth = (month: string) => `${/^[aeiouyhàâéèêîôû]/i.test(monthName(month)) ? 'd’' : 'de '}${monthName(month)}`;
	const pct = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %`;
	const plansLabel = $derived(chosen.length === 2 ? 'les deux plans' : `le ${PLANS[chosen[0] ?? 'pei'].label}`);
	const sliderMax = (left: number) => Math.ceil(left / STEP) * STEP;
	const mail = $derived(
		instructionMail(
			chosen.map((id) => ({ plan: id, quote: now.quotes[id]!, fund: data.epargneFonds?.[id] ? funds[id].name : null })),
			payMonth,
			wire,
			plainEUR,
			monthName
		)
	);

	/** Everything placed by an impact, entry fees taken off, in all and per plan. */
	const placedOf = (impact: PlanImpact, id?: PlanId) => (id ? (impact.quotes[id]?.placed ?? 0) * (1 - feeRates[id] / 100) : impact.quote.placed - impact.entryFee);
	const pin = $derived(pinned ? impactOf(pinned) : null);
	const pinPay = $derived(pin ? payOf(pin) : null);
	const samePin = $derived(!!pinned && PLAN_IDS.every((id) => Math.round(pinned![id]) === Math.round(match[id])));

	interface Tile {
		key: string;
		when: string;
		value: string;
		sub: string;
		tone?: string;
		warn?: boolean;
		title: string;
	}
	/** The result band: what happens on each date, with the pinned setting (or what would have been) underneath. */
	const tiles = $derived.by((): Tile[] => {
		const out: Tile[] = [];
		const versus = (text: string, fallback: string) => (pin && !samePin ? `épinglé ${text}` : fallback);
		if (now.gain !== null) out.push({ key: 'gain', when: 'Gain', value: `≈ ${signed(now.gain)}`, sub: versus(pin?.gain != null ? `${signed(pin.gain)}${gainRate(pin) !== null ? ` · ${rateText(gainRate(pin))}` : ''}` : '—', `${gainRate(now) !== null ? `${rateText(gainRate(now))} · ` : ''}${eur0(placedOf(now))} placés`), tone: now.gain >= 0 ? 'var(--gain)' : 'var(--amber)', title: `Abondement placé, moins les droits d’entrée, moins le salaire net auquel tu renonces${gainRate(now) !== null && now.netLost !== null ? ` — ${rateText(gainRate(now))} : le gain rapporté aux ${formatEUR(now.netLost)} de salaire net auxquels tu renonces` : ''} — ${NOT_COUNTED}` });
		else out.push({ key: 'gain', when: 'Placé', value: eur0(placedOf(now)), sub: versus(pin ? eur0(placedOf(pin)) : '—', 'gain : importe une fiche de paie'), tone: 'var(--accent)', title: 'Abondement après CSG/CRDS, plus ton virement, moins les droits d’entrée' });
		if (pay && now.given) out.push({ key: 'pay', when: `Fin ${briefMonth(payMonth)} · paie`, value: `≈ ${eur0(pay.after)}`, sub: versus(pinPay ? eur0(pinPay.after) : '—', `au lieu de ${eur0(pay.usual)}`), title: `L’abondement est pris sur le chiffre d’affaires ${ofMonth(payMonth)} : net avant impôt en moins (${formatEUR(now.given.netBeforeTax)}), moins le prélèvement à la source qui n’est plus pris (${formatEUR(now.withheldLess)})` });
		out.push({
			key: 'wire',
			when: `${Number(wire.from.slice(8, 10))}–${Number(wire.to.slice(8, 10))} ${briefMonth(wire.to.slice(0, 7))} · virement`,
			value: eur0(quote.voluntary),
			sub: versus(pin ? eur0(pin.quote.voluntary) : '—', cash ? (cash.after < 0 ? `il manquerait ${eur0(-cash.after)}` : `compte ≈ ${eur0(cash.after)} après`) : 'bulletin 42d signé avant'),
			warn: !(pin && !samePin) && !!cash && cash.after < 0,
			title: `Ton virement à InfoPortage, après avoir renvoyé le bulletin signé (document 42d) : il reste à toi, sur le plan${cash ? ` — Compte après : solde d’aujourd’hui (${formatEUR(cash.balance)}), plus la paie attendue, moins un mois de dépenses habituelles (${formatEUR(cash.expenses)}), moins ce virement` : ''}`
		});
		if (now.tax) {
			const refund = Math.round(now.tax.balanceAfter) < 0;
			out.push({ key: 'tax', when: `${refund ? 'Été' : 'Sept.'} ${year + 1} · ${refund ? 'impôt rendu' : 'impôt à régler'}`, value: `≈ ${eur0(Math.abs(now.tax.balanceAfter))}`, sub: versus(pin?.tax ? balanceShort(pin.tax.balanceAfter) : '—', `au lieu de ${balanceShort(now.tax.balanceBefore)}`), title: `Le solde de ton impôt ${year} avec ce versement, d’après l’estimation de la page Impôt — Le détail est dans la carte « Impôt » plus bas` });
		}
		for (const id of chosen) {
			const from = availableFrom(id, wire.from);
			out.push({ key: `free-${id}`, when: `${from ? `Vers ${briefMonth(from)}` : 'Retraite'} · ${PLANS[id].label}`, value: eur0(placedOf(now, id)), sub: versus(pin ? eur0(placedOf(pin, id)) : '—', 'hors performance des fonds'), tone: 'var(--accent)', title: `Disponible ${from ? `vers ${formatMonth(from).toLowerCase()}` : 'à la retraite'} sur le ${PLANS[id].label} : abondement placé et ton virement, moins les droits d’entrée — ${PLANS[id].lock} ; la date exacte figure sur ton relevé AXA` });
		}
		return out;
	});
	/** What moving away from the pinned setting costs and brings. */
	const versusPin = $derived(pin && !samePin && now.gain !== null && pin.gain !== null && pay && pinPay ? `${signed(now.gain - pin.gain)} de gain pour ${signed(pay.after - pinPay.after)} de paie en ${monthName(payMonth)}` : null);
	const noted = $derived(payments.filter((p) => payslipMonthOf(p.date) === payMonth));

	let aiQuestion = $state('');
	/** Question behind « Optimiser avec l'IA »: what the AI would do in the user's place. */
	const AI_OPTIMISE = 'Que ferais-tu à ma place pour optimiser ? Donne le réglage qui rapporte le plus tout en me laissant de quoi vivre ce mois-ci et sans mettre mon compte en difficulté.';
	const whole = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} €`;

	/** One setting priced for the AI, in whole euros. */
	function aiScenario(amounts: PlanAmounts): SavingsAiScenario {
		const impact = impactOf(amounts);
		const paid = payOf(impact);
		const balance = getCurrentBalance();
		const averages = getBudgetAverages();
		return {
			pei: Math.round(amounts.pei),
			pereco: Math.round(amounts.pereco),
			virement: impact.quote.voluntary,
			place: placedOf(impact),
			gain: impact.gain,
			paie: paid?.after ?? null,
			paieSans: paid?.usual ?? null,
			soldeImpot: impact.tax?.balanceAfter ?? null,
			compteApres: balance !== null && paid && averages.months > 0 ? balance + paid.after - averages.expenses - impact.quote.voluntary : null,
			resteMois: room ? room.available - taken - impact.turnover : null,
			trop: impact.overMonth > 0
		};
	}
	/** What the app states as known, in short sentences for the AI. */
	function aiFacts(): string[] {
		const out: string[] = [];
		const balance = getCurrentBalance();
		const averages = getBudgetAverages();
		const tax = alone('pei', 0).tax;
		out.push(win.open ? `Consignes d’abondement à donner avant le ${dayYear(win.to)}.` : `Prochaine fenêtre de consignes : du ${dayYear(win.from)} au ${dayYear(win.to)}.`);
		out.push(`L’abondement est pris sur la paie ${ofMonth(payMonth)} ; son virement se fait du ${Number(wire.from.slice(8, 10))} au ${dayYear(wire.to)}.`);
		if (balance !== null) out.push(`Solde de ses comptes courants aujourd’hui : ${whole(balance)}.`);
		if (averages.months > 0) out.push(`En moyenne sur ${averages.months} mois : ${whole(averages.expenses)} de dépenses et ${whole(averages.income)} de revenus par mois.`);
		if (room) out.push(`Chiffre d’affaires attendu en ${monthName(payMonth)} : ${whole(room.turnover)} (${days} jours) ; après frais, réserve, chèques${room.wawashi > 0 ? `, demandes Wawashi (${whole(room.wawashi + room.wawashiFee)})` : ''} et notes de frais ${ofMonth(claims.month)} (${claims.count > 0 ? whole(room.expenses) : 'aucune lue'}), ${whole(room.available - taken)} restent pour la paie et l’abondement. C’est une estimation d’après son dernier compte d’activité ; son employeur garde un minimum pour les cotisations.`);
		if (taken > 0) out.push(`Des consignes sont déjà notées sur ${monthName(payMonth)} : ${whole(taken)} de chiffre d’affaires déjà pris.`);
		if (tax) out.push(`Solde d’impôt ${year + 1} estimé sans nouveau versement : ${Math.round(tax.balanceBefore) < 0 ? `${whole(-tax.balanceBefore)} remboursés` : `${whole(tax.balanceBefore)} à payer`} ; tranche d’imposition la plus haute : ${tax.marginalBefore} %.`);
		out.push(`Droits d’entrée comptés : ${pct(feeRates.pei)} sur le PEI (${funds.pei.name}), ${pct(feeRates.pereco)} sur le PERECO-I (${funds.pereco.name}).`);
		out.push(`Fonds choisis : ${PLAN_IDS.map((id) => `${PLANS[id].label} sur ${funds[id].name} (${funds[id].risk ? `risque ${funds[id].risk}/7, à garder ${holdText(funds[id].holdMonths ?? 0)}` : 'gestion selon l’âge, calée sur la retraite'})`).join(' ; ')}. Changer de fonds plus tard est gratuit.`);
		out.push('Le PEI est bloqué 5 ans ; le PERECO-I jusqu’à la retraite, sauf achat de la résidence principale.');
		if (exit && exitLeft) out.push(`Pour un achat de résidence principale dans ${exitYears} ans, à ${pct(exitReturn)} de rendement par an, le PERECO-I laisserait ${whole(exitLeft.net)} nets (valeur ${whole(exitLeft.value)}, impôt sur le virement déduit ${whole(exit.tax)}, prélèvements sur les gains ${whole(exitLeft.levies)}).`);
		out.push(exit ? `Sur le PERECO-I, son virement de ${whole(exit.deducted)} est déduit du revenu imposable (${whole(exit.saved)} d’impôt en moins) ; à la sortie en capital (retraite ou achat de la résidence principale) il serait imposé au barème, soit ${whole(exit.tax)} à la tranche de ${exit.rate} %. L’abondement, lui, sort sans impôt sur le revenu.` : 'Sur le PERECO-I, son virement est déduit du revenu imposable, et sera imposé au barème à la sortie (retraite ou achat de la résidence principale) ; l’abondement sort sans impôt sur le revenu.');
		if (!split.later) out.push(`C’est la dernière fenêtre de ${year} : le plafond non utilisé cette année est perdu.`);
		out.push('Non compté dans le gain : la performance et les frais annuels des fonds, les prélèvements sociaux à la sortie, des droits à la retraite et au chômage un peu plus faibles.');
		return out;
	}
	function askAi(question: string, keep = true) {
		const text = question.trim();
		if (!text || savingsAiState.asking) return;
		aiQuestion = keep ? text : '';
		const limits = { pei: rooms.pei.left, pereco: rooms.pereco.left };
		void askSavingsAi({
			question: text,
			aujourdhui: today,
			plafonds: limits,
			actuel: { ...match },
			faits: aiFacts(),
			echeances: getSchedule(45).filter((i) => i.amount !== undefined).slice(0, 30).map((i) => ({ date: i.date, libelle: i.label, montant: i.amount!, sens: i.kind === 'income' ? ('entree' as const) : ('sortie' as const) })),
			scenarios: scenarioGrid(limits, { pei: marks.pei.map((m) => m.value), pereco: marks.pereco.map((m) => m.value) }, { ...match }).map(aiScenario)
		});
	}
	const aiSame = $derived(!!savingsAiState.answer && PLAN_IDS.every((id) => Math.round(savingsAiState.answer!.reglage[id]) === Math.round(match[id])));
	function applyAi() {
		const proposed = savingsAiState.answer?.reglage;
		if (!proposed) return;
		if (!pinned && quote.match > 0) pinned = { ...match };
		picked = { pei: Math.min(proposed.pei, rooms.pei.left), pereco: Math.min(proposed.pereco, rooms.pereco.left) };
	}

	function set(id: PlanId, amount: number) {
		const left = rooms[id].left;
		const near = marks[id].find((m) => Math.abs(m.value - amount) <= STEP / 2);
		picked = { ...picked, [id]: amount >= Math.floor(left) ? left : Math.max(0, near && amount !== 0 ? near.value : amount) };
	}
	function note() {
		if (!chosen.length) return;
		for (const id of chosen) addPlanPayment({ date: instructOn, plan: id, voluntary: now.quotes[id]!.voluntary, match: now.quotes[id]!.match });
		showToast('Consignes notées : la paie attendue et l’estimation d’impôt en tiennent compte');
		picked = { pei: 0, pereco: 0 };
		pinned = null;
		showMail = false;
	}
	function saveDeadline(value: string) {
		setPlanDeadline(value || null);
		editDeadline = false;
	}
	async function copyMail() {
		try {
			await navigator.clipboard.writeText(mail);
			showToast('Consignes copiées : colle-les dans ta réponse à InfoPortage', 'Noter', note);
		} catch {
			showMail = true;
			showToast('Copie refusée par le navigateur : sélectionne le texte');
		}
	}
</script>

{#if showForm}
	<BiavDialog plans={formPlans} {entry} onClose={() => (showForm = false)} />
{/if}

{#snippet fold(id: SavingsFold, label: string, title: string)}
	<div class="flex items-center justify-between gap-2">
		<h2 class="label-xs" {title}>{label}</h2>
		<button type="button" class="plan-more" aria-expanded={savingsFolds[id]} aria-label="{savingsFolds[id] ? 'Masquer' : 'Afficher'} {label}" title={savingsFolds[id] ? 'Replier' : 'Déplier'} onclick={() => toggleSavingsFold(id)}>{savingsFolds[id] ? '−' : '+'}</button>
	</div>
{/snippet}

<div class="plan-view">
<div class="plan-grid">
	<section class="card plan-band" aria-label="Résultat" aria-live="polite" data-savings-band>
		{#if quote.match > 0}
			<div class="plan-band-head">
				<h2 class="label-xs" title="Ce que ce réglage change, date par date — Les montants précédés de ≈ sont estimés d’après ta dernière fiche de paie et la page Impôt">Avec {eur0(quote.match)} d’abondement sur {plansLabel}</h2>
				<span class="plan-band-pin">
					{#if pinned && !samePin}
						{#if versusPin}<b class="tabular font-medium" title="L’écart avec le réglage épinglé">{versusPin}</b>{/if}
						<button type="button" class="plan-link" title="Remettre les curseurs sur le réglage épinglé" onclick={() => (picked = { ...pinned! })}>revenir à l’épinglé</button>
					{:else if pinned}
						<span class="text-secondary">réglage épinglé : bouge un curseur pour comparer</span>
					{/if}
					<button type="button" class="btn btn-secondary btn-sm" aria-pressed={!!pinned} title={pinned ? 'Ne plus comparer avec le réglage épinglé' : 'Garde ce réglage en mémoire : chaque chiffre affichera ensuite l’écart avec lui'} onclick={() => (pinned = pinned ? null : { ...match })}>{pinned ? 'Désépingler' : 'Épingler'}</button>
				</span>
			</div>
			<ol class="plan-tiles tabular">
				{#each tiles as t (t.key)}
					<li title={t.title}>
						<span class="plan-tile-when">{t.when}</span>
						<span class="plan-figure" style={t.tone ? `color: ${t.tone};` : ''}>{t.value}</span>
						<span class="plan-note" style={t.warn ? 'color: var(--amber);' : ''}>{t.sub}</span>
					</li>
				{/each}
			</ol>
		{:else if noted.length}
			<p>Consignes notées pour {monthName(payMonth)} : <b class="tabular font-medium">{eur0(noted.reduce((s, p) => s + p.match, 0))}</b> d’abondement, <b class="tabular font-medium">{eur0(noted.reduce((s, p) => s + p.voluntary, 0))}</b> à virer du {Number(wireWindow(noted[0]!.date).from.slice(8, 10))} au {dayYear(wireWindow(noted[0]!.date).to)}. <span class="text-secondary">Règle un montant pour simuler un autre versement.</span></p>
		{:else}
			<p class="text-secondary">Règle un montant sur un plan pour voir ce qu’il change : ta paie, ton virement, ton impôt et ce qui est placé.</p>
		{/if}
	</section>

	<section class="card plan-ai" aria-label="Demander à l’IA" data-savings-ai>
		{#if savingsAiReady()}
			<form class="plan-ai-form" onsubmit={(e) => (e.preventDefault(), askAi(aiQuestion))}>
				<h2 class="label-xs" title="« Optimiser avec l’IA » propose un réglage en un clic ; le champ sert à poser ta propre question — L’IA reçoit les réglages que l’app a déjà chiffrés, ce que le mois permet, ton solde, tes dépenses habituelles et ce qui est prévu sur ton compte — jamais tes opérations une par une. Elle choisit un réglage et dit pourquoi ; les chiffres affichés restent ceux de l’app">Demander à l’IA</h2>
				<button type="button" class="btn btn-primary btn-sm" disabled={savingsAiState.asking} title="En un clic : ce que l’IA ferait à ta place, le plus de gain en te laissant de quoi vivre ce mois-ci et sans mettre ton compte en difficulté" onclick={() => askAi(AI_OPTIMISE, false)} data-savings-ai-optimise>{savingsAiState.asking ? 'L’IA réfléchit…' : 'Optimiser avec l’IA'}</button>
				<input type="text" class="input-surface min-w-0 flex-1" maxlength="400" placeholder="ou pose ta question : « je veux garder 2 000 € de paie »…" bind:value={aiQuestion} aria-label="Question pour l’IA" />
				<button type="submit" class="btn btn-secondary btn-sm" disabled={savingsAiState.asking || !aiQuestion.trim()}>Demander</button>
			</form>
		{:else}
			<p class="plan-ai-form"><span class="label-xs">Demander à l’IA</span> <span class="text-secondary">Le relais IA n’est pas branché sur ce navigateur.</span> <button type="button" class="plan-link" onclick={() => navigate('/ia')}>Ouvrir Analyse IA</button></p>
		{/if}
		{#if savingsAiState.error}<p class="plan-note mt-2" style="color: var(--amber);" role="alert">{savingsAiState.error}</p>{/if}
		{#if savingsAiState.answer}
			{@const a = savingsAiState.answer}
			<div class="plan-ai-answer" aria-live="polite">
				<p class="font-medium">{a.resume}</p>
				{#if a.raisons.length}
					<ul class="plan-ai-list">{#each a.raisons as r, i (i)}<li>{r}</li>{/each}</ul>
				{/if}
				{#if a.attention.length}
					<ul class="plan-ai-list plan-ai-warn" title="À vérifier avant de donner tes consignes">{#each a.attention as r, i (i)}<li>{r}</li>{/each}</ul>
				{/if}
				<div class="plan-ai-apply">
					<span class="tabular">Réglage proposé : <b class="font-medium">PEI {eur0(a.reglage.pei)}</b> · <b class="font-medium">PERECO-I {eur0(a.reglage.pereco)}</b></span>
					<button type="button" class="btn btn-primary btn-sm" disabled={aiSame} title={aiSame ? 'Les curseurs sont déjà sur ce réglage' : 'Met les curseurs sur ce réglage ; l’ancien est épinglé pour comparer'} onclick={applyAi}>{aiSame ? 'Appliqué' : 'Appliquer'}</button>
					<button type="button" class="plan-link" onclick={() => (clearSavingsAi(), (aiQuestion = ''))}>effacer</button>
					<span class="plan-note">L’IA choisit le réglage ; les chiffres de la page restent ceux de l’app.</span>
				</div>
			</div>
		{/if}
	</section>

	<section id={SAVINGS_PLAN_ANCHOR} class="card plan-card" aria-label="Plan d’épargne" data-savings-plan>
		<h2 class="label-xs label-marked" title="PEI et PERECO-I chez AXA (décision InfoPortage du 12 janvier 2026) — Tu donnes tes consignes, l’abondement de {MATCH_RATE} fois ton virement est pris sur le chiffre d’affaires du mois, sans charges ni impôt sauf {MATCH_SOCIAL.toLocaleString('fr-FR')} % de CSG/CRDS, puis tu vires ta part au début du mois suivant"><HeadingMark kind="epargne" />Plan d’épargne</h2>

		<p class="mt-2" title="Les consignes se donnent entre le {WINDOW.from} et le {WINDOW.to} du mois, jamais en janvier ni en décembre — {PAYMENTS_PER_YEAR} fois par an et par plan au plus — Si InfoPortage t’a confirmé un autre dernier jour, saisis-le avec « autre date »">
			{#if !eligible && eligibleOn}
				Ouvert à partir du {day(eligibleOn)} (3 mois d’ancienneté)
			{:else if editDeadline}
				<span class="inline-flex flex-wrap items-center gap-2">Dernier jour confirmé <input type="date" class="input-surface !px-1.5 !py-0.5" value={data.epargneLimite ?? win.to} aria-label="Date limite confirmée par InfoPortage" onchange={(e) => saveDeadline((e.target as HTMLInputElement).value)} /> <button type="button" class="plan-link" onclick={() => saveDeadline('')}>revenir au {WINDOW.to} du mois</button></span>
			{:else if win.open}
				<span style="color: {ink};" class="font-medium">Consignes d’abondement à donner avant le {day(win.to)}</span>
				<span class="plan-note">· {daysTo(win.to) > 0 ? `dans ${daysTo(win.to)} jour${daysTo(win.to) > 1 ? 's' : ''}` : 'aujourd’hui'}{confirmed ? ' · date confirmée' : ''} · <button type="button" class="plan-link" onclick={() => (editDeadline = true)}>autre date</button></span>
			{:else}
				Prochaine fenêtre : du {dayYear(win.from)} au {dayYear(win.to)}
				<span class="plan-note">· <button type="button" class="plan-link" onclick={() => (editDeadline = true)}>autre date</button></span>
			{/if}
		</p>

		{#each PLAN_IDS as id (id)}
			{@const left = rooms[id]}
			<div class="plan-slider" data-plan={id}>
				<div class="flex items-center justify-between gap-3">
					<label class="font-medium" for="plan-amount-{id}" title={PLANS[id].lock}>{PLANS[id].label}</label>
					{#if left.left > 0}
						<span class="plan-amount tabular" style="color: {match[id] > 0 ? ink : 'var(--text-2)'};"><input id="plan-amount-{id}" type="number" class="input-surface" min="0" max={Math.round(left.left)} step={STEP} value={Math.round(match[id])} aria-label="Abondement {PLANS[id].label} (€)" onchange={(e) => set(id, Number((e.target as HTMLInputElement).value) || 0)} /> €</span>
					{/if}
				</div>
				{#if left.left > 0}
					<div class="plan-track">
						<input type="range" class="plan-range w-full cursor-pointer" min="0" max={sliderMax(left.left)} step={STEP} value={match[id]} oninput={(e) => set(id, Number((e.target as HTMLInputElement).value))} aria-label="Abondement {PLANS[id].label}" aria-valuetext={eur0(match[id])} />
						{#each marks[id] as m (m.label)}<span class="plan-tick" style="left: calc(8px + (100% - 16px) * {m.value / sliderMax(left.left)});" aria-hidden="true"></span>{/each}
					</div>
					<div class="plan-marks">
						<button type="button" class="plan-mark" aria-pressed={match[id] === left.left} title="Plafond {year} : {formatEUR(left.ceiling)}, soit {PLANS[id].ceilingShare} % du plafond de la Sécurité sociale{pass.exact ? '' : ` (celui de ${pass.year}, ${year} pas encore connu)`}{left.used > 0 ? ` — déjà utilisé : ${formatEUR(left.used)}` : ''}{left.count > 0 ? ` — ${left.count} fois sur ${PAYMENTS_PER_YEAR}` : ''}" onclick={() => set(id, left.left)}>maximum · {eur0(left.left)}</button>
						{#each marks[id] as m (m.label)}
							<button type="button" class="plan-mark" aria-pressed={Math.round(match[id]) === Math.round(m.value)} title={m.title} onclick={() => (picked = { ...picked, [id]: m.value })}>{m.label} · {eur0(m.value)}</button>
						{/each}
					</div>
					<label class="plan-fund" title="Droits d’entrée AXA du fonds, pris sur ce qui est placé (décision InfoPortage, article 1.7) — Sans choix sur le bulletin, le {PLANS[id].label} va sur « {fundOf(id).name} »">
						<span class="text-secondary">Fonds</span>
						<select class="input-surface min-w-0 flex-1 !py-0.5" value={funds[id].id} aria-label="Fonds {PLANS[id].label}" onchange={(e) => setPlanFund(id, (e.target as HTMLSelectElement).value)}>
							{#each fundsByRisk(id) as f (f.id)}
								<option value={f.id}>{f.risk ? `${f.risk}/7 · ` : ''}{f.name.replace('Gestion par ', '')} · {f.entryFee === null ? `${pct(MAX_ENTRY_FEE)} (taux max)` : pct(f.entryFee)}</option>
							{/each}
						</select>
					</label>
					{#if funds[id].risk}
						{@const f = funds[id]}
						<p class="plan-note plan-fund-note" title="{f.category} — Niveau de risque, durée conseillée et frais courants de la fiche AXA du {new Date(`${FUND_SHEET_DATE}T12:00:00Z`).toLocaleDateString('fr-FR', { timeZone: 'UTC' })} : à revoir sur capeasi.com. Changer de fonds plus tard est gratuit en ligne (arbitrage)" data-savings-fund={id}>
							Risque {f.risk}/7 · à garder {holdText(f.holdMonths ?? 0)}{f.yearlyFee != null ? ` · ${pct(f.yearlyFee)} de frais par an` : ''}
						</p>
					{:else}
						<p class="plan-note plan-fund-note" style="color: var(--amber);" title="Sans choix sur le bulletin, le PERECO-I part sur cette gestion : elle répartit tes versements selon ton âge, pour une retraite à 62 ans par défaut. Pour un achat de résidence principale avant, un fonds prudent évite de dépendre de la bourse le jour de la sortie — Sur le bulletin, coche « Gestion Libre » et écris le montant en face du fonds" data-savings-fund={id}>
							Calée sur ta retraite, pas sur un achat avant.
							<button type="button" class="plan-link" onclick={() => setPlanFund(id, 'monetaire')}>passer au Capital Monétaire (1/7)</button>
						</p>
					{/if}
				{:else}
					<p class="plan-note">{left.countLeft === 0 ? `Les ${PAYMENTS_PER_YEAR} versements de ${year} sont faits.` : `Plafond ${year} atteint.`}</p>
				{/if}
			</div>
		{/each}

		{#if !ratio}<p class="plan-note mt-3">Importe une fiche de paie et le compte d’activité du même mois pour chiffrer le salaire auquel tu renonces.</p>{/if}
		{#if now.overMonth > 0}<p class="plan-note mt-3" style="color: var(--amber);" title="L’abondement est pris sur le chiffre d’affaires du mois, si le compte d’activité le permet : il doit en rester pour les cotisations minimales">{eur0(now.overMonth)} de trop pour ce mois : les chiffres ne comptent que ce que {monthName(payMonth)} peut donner</p>{/if}
		{#if peiOver && peiOver.over > 0}<p class="plan-note mt-3" style="color: var(--amber);" title="Ton virement sur le PEI ne peut pas dépasser {PEI_PAY_SHARE} % de ta rémunération brute de l’année (bulletin AXA) — Brut lu sur tes fiches de {year} : {formatEUR(peiOver.gross)} ; les mois à venir le relèveront">Virement PEI au-dessus de {PEI_PAY_SHARE} % du brut lu en {year} : {eur0(peiOver.over)} de trop pour l’instant</p>{/if}

		<div class="plan-foot plan-actions">
			{#if showMail && chosen.length}
				<div class="plan-pop" role="dialog" aria-label="Consignes d’abondement" data-savings-mail>
					<textarea class="input-surface plan-mail w-full" readonly rows="9" aria-label="Texte des consignes">{mail}</textarea>
					<div class="mt-2 flex items-center justify-between gap-3">
						<span class="plan-note">À reporter aussi sur le bulletin 42d : ton virement, par plan et par fonds.</span>
						<button type="button" class="plan-link" onclick={() => (showMail = false)}>fermer</button>
					</div>
				</div>
			{/if}
			<button type="button" class="btn btn-primary btn-sm" disabled={!chosen.length} title="Copie le mail des consignes d’abondement, avec ces montants, à coller dans ta réponse à InfoPortage" onclick={() => void copyMail()}>Copier les consignes</button>
			<button type="button" class="plan-link" disabled={!chosen.length} aria-expanded={showMail} title="Voir le texte avant de le copier" onclick={() => (showMail = !showMail)}>aperçu</button>
			{#if savingsForm.available}
				<button type="button" class="btn btn-secondary btn-sm" disabled={!chosen.length} title="Remplit et signe le bulletin AXA 42d avec ton virement par plan et par fonds, puis l’envoie à InfoPortage si tu le demandes" onclick={() => (showForm = true)}>Bulletin AXA</button>
			{/if}
			<span class="flex-1"></span>
			<button type="button" class="btn btn-secondary btn-sm" disabled={!chosen.length} title="Garde la trace de ces consignes : le plafond restant, la paie attendue, l’estimation d’impôt et le rappel du virement en tiennent compte" onclick={note}>Noter ces consignes</button>
		</div>

		{#if payments.length}
			<ul class="mt-4 divide-y divide-[var(--border-subtle)]" data-savings-noted>
				{#each payments as p (p.id)}
					<li class="flex items-center gap-3 py-1.5" title="Consignes du {day(p.date)} : abondement pris sur la paie de {monthName(payslipMonthOf(p.date))}, ta part à virer du {Number(wireWindow(p.date).from.slice(8, 10))} au {dayYear(wireWindow(p.date).to)}">
						<span class="tabular w-16 shrink-0 text-secondary">{formatDateShort(p.date)}</span>
						<span class="min-w-0 flex-1 truncate">{PLANS[p.plan].label} noté <span class="text-secondary">· à virer {eur0(p.voluntary)}</span></span>
						<span class="tabular" title="Abondement">{eur0(p.match)}</span>
						<button type="button" class="plan-x" aria-label="Retirer ces consignes" title="Retirer ces consignes" onclick={() => removePlanPayment(p.id)}>×</button>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<section class="card plan-card" aria-label="Salaire ou plan" data-savings-paths>
		<h2 class="label-xs" title="Le même chiffre d’affaires, s’il part en salaire ou sur le plan{shown.sample ? ' — Un exemple tant qu’aucun abondement n’est réglé' : ''}">{paths ? `${shown.sample ? 'Exemple : ' : ''}${eur0(paths.impact.turnover)} de chiffre d’affaires, salaire ou plan` : 'Salaire ou plan'}</h2>
		{#if paths}
			{@const i = paths.impact}
			<div class="plan-paths">
				{#if paths.salary && i.netLost !== null}
					<div class="plan-path">
						<div class="flex items-baseline justify-between gap-3">
							<span class="font-medium">En salaire</span>
							<span class="tabular"><span class="plan-figure">≈ {eur0(i.netLost)}</span> <span class="text-secondary">net après impôt</span></span>
						</div>
						<div class="plan-bar" role="img" aria-label="En salaire : {paths.salary.map((s) => `${s.label} ${eur0(s.amount)}`).join(', ')}">
							{#each paths.salary as s (s.label)}<span style="width: {s.width}; background: {s.tone};" title="{s.label} : {formatEUR(s.amount)}"></span>{/each}
						</div>
						<ul class="plan-legend tabular">
							{#each paths.salary as s (s.label)}<li><i style="background: {s.tone};"></i>{s.label} <b>{eur0(s.amount)}</b></li>{/each}
						</ul>
					</div>
				{/if}
				<div class="plan-path">
					<div class="flex items-baseline justify-between gap-3">
						<span class="font-medium">Sur {paths.label}</span>
						<span class="tabular"><span class="plan-figure" style="color: var(--accent);">{eur0(i.quote.invested - i.entryFeeOnMatch)}</span> <span class="text-secondary">d’abondement net</span></span>
					</div>
					<div class="plan-bar" role="img" aria-label="Sur le plan : {paths.invested.map((s) => `${s.label} ${eur0(s.amount)}`).join(', ')}">
						{#each paths.invested as s (s.label)}<span style="width: {s.width}; background: {s.tone};" title="{s.label} : {formatEUR(s.amount)}"></span>{/each}
					</div>
					<ul class="plan-legend tabular">
						{#each paths.invested as s (s.label)}<li title={s.label === 'Forfait social et frais fixes' ? `Forfait social ${formatEUR(i.quote.levy)} ; frais de dossier InfoPortage (${PLAN_FEES.file} € par plan) et de tenue de compte AXA, l’année d’un versement : ${formatEUR(i.fixedFees)}` : s.label === 'Droits d’entrée' ? `Sur l’abondement, au taux du fonds de chaque plan ; ceux de ton propre virement, ${formatEUR(i.entryFee - i.entryFeeOnMatch)}, sont aussi retirés du gain` : s.label === 'Abondement net' ? `Ce que l’abondement place vraiment ; avec ton virement, ${formatEUR(placedOf(i))} sont placés` : undefined}><i style="background: {s.tone};"></i>{s.label} <b>{eur0(s.amount)}</b></li>{/each}
					</ul>
				</div>
			</div>
			<p class="mt-3 tabular text-secondary" title="Placé = abondement net + ton virement − ses droits d’entrée : c’est ce total que le bandeau du haut appelle « placés »">Avec ton virement de {eur0(i.quote.voluntary)}{i.entryFee - i.entryFeeOnMatch >= 1 ? ` (droits d’entrée ${eur0(i.entryFee - i.entryFeeOnMatch)})` : ''} : <b class="font-medium" style="color: var(--text);">{eur0(placedOf(i))} placés</b></p>
			{#if i.margin !== null}
				<p class="plan-end text-secondary" title="Ce que les fonds peuvent perdre, sur l’abondement et sur ton virement, avant que la même somme en salaire fasse mieux — {NOT_COUNTED}">Marge : les fonds peuvent perdre <b class="tabular font-medium" style="color: var(--text);">{i.margin.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} %</b> avant que le salaire fasse mieux</p>
			{:else if i.gain === null}
				<p class="plan-end text-secondary">Importe une fiche de paie pour comparer avec le salaire.</p>
			{/if}
		{:else}
			<p class="mt-4 text-secondary">Règle un abondement pour voir où part le chiffre d’affaires.</p>
		{/if}
	</section>

	<section class="card plan-card" aria-label="Ce que le mois permet" data-savings-room>
		<h2 class="label-xs" title="Le chiffre d’affaires du mois, ce qu’InfoPortage en retire avant le salaire (aux taux de ton dernier compte d’activité, puis tes vraies notes de frais du mois d’avant et tes demandes Wawashi), et ce qu’il reste pour ta paie une fois l’abondement pris">Ce que {monthName(payMonth)} permet</h2>
		{#if room && rates}
			{@const rest = room.available - taken - now.turnover}
			<table class="plan-table plan-room tabular mt-3 w-full">
				<tbody>
					<tr title="Jours travaillés du mois (ceux de ton CRA, modifiables ici) au tarif journalier de ton compte d’activité">
						<th scope="row">Chiffre d’affaires <input type="number" class="input-surface plan-input" min="0" max="31" step="0.5" value={days} aria-label="Jours travaillés" onchange={(e) => (typedDays = Number((e.target as HTMLInputElement).value) || 0)} /> j × {eur0(room.dailyRate)}</th>
						<td>{eur0(room.turnover)}</td>
					</tr>
					<tr title="Frais de gestion {pct(rates.fees * 100)}, charges d’activité {pct(rates.charges * 100)}, réserve financière {pct(rates.reserve * 100)} : les parts de ton compte {ofMonth(rates.month)}">
						<th scope="row">Frais de gestion, charges, réserve</th>
						<td>−{eur0(room.fees + room.charges + room.reserve)}</td>
					</tr>
					<tr title="Chèques culture ou cadeau demandés ce mois-ci : ils sont pris sur le même chiffre d’affaires">
						<th scope="row">Chèques du mois <input type="number" class="input-surface plan-input plan-input-wide" min="0" step="10" value={vouchers || ''} placeholder="0" aria-label="Chèques du mois (€)" onchange={(e) => (vouchers = Math.max(0, Number((e.target as HTMLInputElement).value) || 0))} /> €</th>
						<td>{vouchers > 0 ? `−${eur0(vouchers)}` : '—'}</td>
					</tr>
					{#if wawashi.count > 0}
						<tr title="Tes demandes Wawashi validées ou en attente, pas encore parties dans un virement : InfoPortage les prend sur la ligne « chèques » du mois, avec 5 % de frais ({eur0(room.wawashiFee)})">
							<th scope="row">Wawashi · {wawashi.count} demande{wawashi.count > 1 ? 's' : ''} + 5 %</th>
							<td>−{eur0(room.wawashi + room.wawashiFee)}</td>
						</tr>
					{/if}
					<tr title={claims.count > 0 ? `Tes notes de frais ${ofMonth(claims.month)} te sont remboursées avec la paie ${ofMonth(payMonth)}, sur le même chiffre d’affaires : elles te reviennent en entier, sans cotisations, mais laissent moins de place pour la paie et l’abondement` : `Aucune note de frais lue pour ${monthName(claims.month)} : si tu en as, synchronise Lucca ou importe-la, elle sera retirée ici`}>
						<th scope="row">Notes de frais {ofMonth(claims.month)}{#if claims.count > 1} · {claims.count} notes{/if}</th>
						<td>{claims.count > 0 ? `−${eur0(room.expenses)}` : 'aucune lue'}</td>
					</tr>
					{#if taken > 0}
						<tr title="Les consignes déjà notées sur ce mois"><th scope="row">Abondement déjà noté</th><td>−{eur0(taken)}</td></tr>
					{/if}
					<tr title="L’abondement de ce réglage, son forfait social et ses frais fixes">
						<th scope="row">Abondement et frais</th>
						<td>{now.turnover > 0 ? `−${eur0(now.turnover)}` : '—'}</td>
					</tr>
					<tr class="font-medium" title="Ce qu’il reste de chiffre d’affaires pour faire ta paie (brut et charges patronales) — InfoPortage garde un minimum pour les cotisations">
						<th scope="row">Reste pour ta paie</th>
						<td style="color: {rest < 0 ? 'var(--amber)' : 'var(--text)'};">{rest < 0 ? `il manque ${eur0(-rest)}` : eur0(rest)}</td>
					</tr>
				</tbody>
			</table>
			{#if split.half !== null && split.later}
				<p class="plan-end text-secondary" title="Deux fois par an et par plan : la même somme en deux fois pèse moitié moins sur chaque paie, pour le même impôt et le même gain sur l’année">En deux fois (maintenant et en {monthName(split.later)}) : <b class="tabular font-medium" style="color: var(--text);">−{eur0(split.half)}</b> par paie au lieu de −{eur0(now.payLess ?? 0)}</p>
			{:else if !split.later}
				<p class="plan-end text-secondary" title="Les plafonds valent par année civile : ce qui n’est pas utilisé en {year} est perdu, et {year + 1} repart avec des plafonds neufs">Dernière fenêtre de {year} : le plafond non utilisé ne se reporte pas sur {year + 1}.</p>
			{/if}
		{:else}
			<p class="mt-4 text-secondary">Importe un compte d’activité (tarif journalier et frais du mois) pour voir ce que le mois laisse à ta paie.</p>
		{/if}
	</section>

	<div class="plan-refs">
		<section class="card plan-card plan-ref" class:is-folded={!savingsFolds.tax} aria-label="Impôt" data-savings-tax>
			{@render fold('tax', `Impôt ${year} : le détail`, `L’impôt sur tes revenus ${year} et ce qu’il reste à régler en ${year + 1}, d’après l’estimation de la page Impôt, sans et avec ce réglage — Montants estimés`)}
			{#if savingsFolds.tax}
				{#if now.tax}
					{@const t = now.tax}
					<table class="plan-table tabular mt-3 w-full">
						<thead>
							<tr><th scope="col" title="Montants estimés">≈</th><th scope="col">Sans</th><th scope="col">Avec</th><th scope="col">Écart</th></tr>
						</thead>
						<tbody>
							<tr title="L’impôt de l’année baisse parce que ton salaire imposable baisse de {formatEUR(now.given?.taxable ?? 0)}{t.deducted > 0 ? ` et que ton virement de ${formatEUR(t.deducted)} est déduit du revenu` : ''}">
								<th scope="row">Impôt {year}</th><td>{eur0(t.before)}</td><td>{eur0(t.after)}</td><td style="color: var(--accent);">{delta(t.after - t.before)}</td>
							</tr>
							<tr title="Moins de salaire ce mois-là, donc moins de prélèvement à la source sur ta paie ({ratio?.pasRate.toLocaleString('fr-FR')} % d’après ta fiche de {ratio ? formatMonth(ratio.month) : ''})">
								<th scope="row">Prélevé à la source</th><td>{eur0(t.withheldBefore)}</td><td>{eur0(t.withheldAfter)}</td><td>{delta(t.withheldAfter - t.withheldBefore)}</td>
							</tr>
							<tr class="font-medium" title="Impôt moins ce qui a été prélevé : réglé en septembre {year + 1} s’il reste à payer, remboursé à l’été sinon">
								<th scope="row">Solde {year + 1}</th><td>{balanceShort(t.balanceBefore)}</td><td>{balanceShort(t.balanceAfter)}</td><td style="color: {t.balanceAfter <= t.balanceBefore ? 'var(--gain)' : 'var(--amber)'};">{delta(t.balanceAfter - t.balanceBefore)}</td>
							</tr>
						</tbody>
					</table>
					<p class="plan-note mt-3" title="Sur un PER, ta part se déduit du revenu imposable (case 6NS), dans la limite de ton plafond épargne retraite ; elle sera imposée à la sortie — Tu peux y renoncer sur le bulletin, le choix est définitif pour ce versement">
						{#if t.deducted > 0}
							dont {eur0(t.fromDeduction)} par ton virement PERECO-I de {eur0(t.deducted)} déduit du revenu, imposé à la sortie
						{:else if match.pereco > 0}
							Ton plafond épargne retraite est atteint : ton virement PERECO-I n’est pas déduit.
						{:else}
							Sur le PEI, ton virement n’est pas déductible ; sur le PERECO-I, il l’est.
						{/if}
					</p>
					{#if exit}
						<table class="plan-table plan-exit tabular mt-3 w-full" data-savings-exit>
							<thead>
								<tr><th scope="col" colspan="2" title="Sortie en capital : à la retraite, ou avant pour acheter ta résidence principale. Les deux sont imposées de la même façon">À la sortie du PERECO-I · retraite ou résidence principale</th></tr>
							</thead>
							<tbody>
								<tr title="L’abondement et son placement sortent sans impôt sur le revenu ; seuls ses gains supportent les prélèvements sociaux">
									<th scope="row">Abondement placé ({eur0(now.quotes.pereco?.invested ?? 0)})</th><td>0 € d’impôt</td>
								</tr>
								<tr title="Ton virement a été déduit du revenu imposable à l’entrée : à la sortie il s’ajoute à ton revenu de l’année et paie l’impôt à ta tranche du moment. Choisis la tranche que tu vises cette année-là (aujourd’hui : {t.marginalAfter} %)">
									<th scope="row">
										Ton virement déduit ({eur0(exit.deducted)}), tranche à
										<select class="input-surface plan-exit-rate" value={exit.rate} aria-label="Tranche d’imposition à la sortie" onchange={(e) => (exitRate = Number((e.target as HTMLSelectElement).value))}>
											{#each EXIT_RATES as rate (rate)}<option value={rate}>{rate} %</option>{/each}
										</select>
									</th>
									<td>{exit.tax > 0 ? `−${eur0(exit.tax)}` : '0 €'}</td>
								</tr>
								<tr title="L’impôt que la déduction t’enlève sur tes revenus {year}">
									<th scope="row">Déduction d’aujourd’hui</th><td>+{eur0(exit.saved)}</td>
								</tr>
								<tr class="font-medium" title="Ce que la déduction te laisse au bout du compte : nul si ta tranche est la même à la sortie, positif si elle est plus basse. Entre-temps, l’impôt économisé reste chez toi">
									<th scope="row">Reste de la déduction</th><td style="color: {exit.net >= 0 ? 'var(--gain)' : 'var(--amber)'};">{Math.abs(exit.net) < 2 ? '0 € · un report d’impôt' : signed(exit.net)}</td>
								</tr>
							{#if exitLeft}
									<tr title="Ce que le plan contient au départ (abondement et virement, droits d’entrée retirés), placé le nombre d’années et au rendement annuel que tu tapes ici. Le rendement est une hypothèse : 0 % par défaut, les fonds peuvent aussi baisser">
										<th scope="row">
											Sur le plan après
											<input type="number" class="input-surface plan-input" min="0" max="45" step="1" value={exitYears} aria-label="Années sur le plan" onchange={(e) => (exitYears = Math.max(0, Number((e.target as HTMLInputElement).value) || 0))} />
											ans à
											<input type="number" class="input-surface plan-input" min="-10" max="15" step="0.5" value={exitReturn} aria-label="Rendement annuel (%)" onchange={(e) => (exitReturn = Number((e.target as HTMLInputElement).value) || 0)} />
											% par an
										</th>
										<td>{eur0(exitLeft.value)}</td>
									</tr>
									{#if exitLeft.levies > 0}
										<tr title="Sur les gains seulement ({eur0(exitLeft.gains)}) : prélèvements sociaux de {pct(EXIT_GAIN_LEVIES.match)} pour la part abondement, flat tax de {pct(EXIT_GAIN_LEVIES.voluntary)} pour la part de ton virement">
											<th scope="row">Prélèvements sur les gains</th><td>−{eur0(exitLeft.levies)}</td>
										</tr>
									{/if}
									<tr class="font-medium" title="Ce qui te reste pour l’achat : la valeur du plan, moins l’impôt sur ton virement déduit ({eur0(exit.tax)}){exitLeft.levies > 0 ? `, moins les prélèvements sur les gains (${eur0(exitLeft.levies)})` : ''}" data-savings-exit-net>
										<th scope="row">Net pour l’achat</th><td>{eur0(exitLeft.net)}</td>
									</tr>
								{/if}
							</tbody>
						</table>
						<p class="plan-note mt-2" title="Sur les gains : prélèvements sociaux pour la part abondement, flat tax pour ton virement. Ils ne comptent que si tu tapes un rendement — Renoncer à la déduction se coche sur le bulletin de versement, pour ce versement seulement">Sans déduction (case du bulletin) : rien d’économisé aujourd’hui, rien d’imposé à la sortie sur ton virement.</p>
					{/if}
				{:else}
					<p class="mt-3 text-secondary">{!ratio ? 'Importe une fiche de paie et le compte d’activité du même mois pour chiffrer l’effet sur ton impôt.' : !(quote.match > 0) ? 'Règle un abondement pour voir l’effet sur ton impôt.' : taxMissing}</p>
				{/if}
			{/if}
		</section>

		<section class="card plan-card plan-ref" class:is-folded={!savingsFolds.compare} aria-label="Chaque plan seul" data-savings-compare>
			{@render fold('compare', 'Chaque plan seul, au maximum', `Chaque plan seul, au maximum qu’il permet encore en ${year} — Clique « régler » pour mettre les curseurs ainsi — Montants estimés`)}
			{#if savingsFolds.compare}
				<table class="plan-table tabular mt-3 w-full">
					<thead>
						<tr>
							<th scope="col" title="Montants estimés">≈</th>
							{#each both as b (b.id)}
								<th scope="col">{PLANS[b.id].label} <button type="button" class="plan-link" title="Mettre le {PLANS[b.id].label} au maximum et l’autre plan à zéro" onclick={() => (picked = { pei: 0, pereco: 0, [b.id]: b.room.left })}>régler</button></th>
							{/each}
						</tr>
					</thead>
					<tbody>
						<tr title="Ce qu’il reste du plafond {year} de chaque plan">
							<th scope="row">Abondement possible</th>
							{#each both as b (b.id)}<td>{eur0(b.room.left)}</td>{/each}
						</tr>
						<tr title="Un tiers de l’abondement, viré de ton compte">
							<th scope="row">Ton virement</th>
							{#each both as b (b.id)}<td>{eur0(b.quote.voluntary)}</td>{/each}
						</tr>
						<tr title="Abondement après CSG/CRDS, plus ton virement, moins les droits d’entrée">
							<th scope="row">Placé</th>
							{#each both as b (b.id)}<td>{eur0(placedOf(b))}</td>{/each}
						</tr>
						{#if ratio}
							<tr title="Abondement placé, moins les droits d’entrée, moins le salaire net auquel tu renonces ({both.map((b) => `${PLANS[b.id].label} : ${b.netLost === null ? '—' : eur0(b.netLost)}`).join(', ')}) — Pour 1 € de net en moins, l’abondement place {both.map((b) => `${perEuro(b.quote.invested - b.entryFeeOnMatch, b.netLost)} sur le ${PLANS[b.id].label}`).join(' et ')}">
								<th scope="row">Gain</th>
								{#each both as b (b.id)}<td class="font-medium" style="color: {(b.gain ?? 0) >= 0 ? 'var(--gain)' : 'var(--amber)'};">{b.gain === null || b.room.left === 0 ? '—' : signed(b.gain)}{#if b.room.left > 0 && gainRate(b) !== null}<span class="plan-note font-normal"> · {rateText(gainRate(b))}</span>{/if}</td>{/each}
							</tr>
							{#if taxContext}
								<tr title="Ce que le versement enlève au solde d’impôt à régler en {year + 1} : l’impôt en moins, moins le prélèvement à la source qui n’est plus pris">
									<th scope="row">Solde d’impôt {year + 1}</th>
									{#each both as b (b.id)}<td>{b.tax ? delta(b.tax.balanceAfter - b.tax.balanceBefore) : '—'}</td>{/each}
								</tr>
							{/if}
						{/if}
						<tr>
							<th scope="row">Disponible</th>
							{#each both as b (b.id)}<td title={PLANS[b.id].lock}>{AVAILABLE[b.id]}</td>{/each}
						</tr>
					</tbody>
				</table>
			{/if}
		</section>

		<section class="card plan-card plan-ref" class:is-folded={!savingsFolds.year} aria-label="Année {year}" data-savings-year>
			{@render fold('year', `Fenêtres et plafonds ${year}`, `Les consignes d’abondement se donnent entre le ${WINDOW.from} et le ${WINDOW.to} du mois, jamais en janvier ni en décembre ; ta part se vire au début du mois suivant`)}
			{#if savingsFolds.year}
				<ol class="plan-months mt-3">
					{#each months as m (m.month)}
						{@const paid = payments.filter((p) => p.date.startsWith(m.month))}
						<li class="plan-month is-{m.state}" class:is-now={m.month === today.slice(0, 7)} title="{formatMonth(m.month)} : {WINDOW_HINT[m.state]}{m.state === 'closed' ? '' : `, du ${day(m.from)} au ${day(m.to)}`}{paid.length ? ` — consignes notées` : ''}">
							<span class="plan-month-name">{shortMonth(m.month)}</span>
							<span class="plan-month-track"><span class="plan-month-window"></span></span>
							{#if paid.length}<span class="plan-month-paid" aria-hidden="true"></span>{/if}
						</li>
					{/each}
				</ol>
				<div class="plan-ceilings mt-4">
					{#each both as b (b.id)}
						<div title="Abondement déjà utilisé sur le plafond {year} du {PLANS[b.id].label} ({formatEUR(b.room.ceiling)}, soit {PLANS[b.id].ceilingShare} % du plafond de la Sécurité sociale) — {b.room.count} fois sur {PAYMENTS_PER_YEAR} possibles">
							<div class="flex items-baseline justify-between gap-3">
								<span class="whitespace-nowrap font-medium">{PLANS[b.id].label}</span>
								<span class="tabular text-right text-secondary">{eur0(b.room.used)} sur {eur0(b.room.ceiling)} · {b.room.count}/{PAYMENTS_PER_YEAR}</span>
							</div>
							<div class="plan-gauge"><span style="width: {b.room.ceiling > 0 ? Math.min(100, (b.room.used / b.room.ceiling) * 100) : 0}%;"></span></div>
						</div>
					{/each}
				</div>
				<table class="plan-table tabular mt-3 w-full">
					<tbody>
						<tr title="Dernier jour pour donner tes consignes d’abondement à InfoPortage — Le {WINDOW.to} du mois d’après la décision, ou la date qu’InfoPortage t’a confirmée">
							<th scope="row">{win.open && eligible ? 'Consignes avant le' : 'Prochaines consignes'}</th><td>{win.open && eligible ? day(win.to) : `${dayYear(win.from)} – ${dayYear(win.to)}`}</td>
						</tr>
						<tr title="Ta part se vire au début du mois qui suit les consignes, après avoir renvoyé le bulletin signé (document 42d)">
							<th scope="row">Ton virement</th><td>du {Number(wire.from.slice(8, 10))} au {dayYear(wire.to)}</td>
						</tr>
						<tr title="Pas de consignes en janvier ni en décembre">
							<th scope="row">Fenêtre suivante</th><td>{dayYear(after.from)}</td>
						</tr>
					</tbody>
				</table>
			{/if}
		</section>
	</div>
</div>
</div>

<style>
	/* Sizes follow the rest of the app (12 px text, 11 px notes, 16 px card padding). The layout
	   answers to the width of the view itself, not of the window: the app-wide zoom narrows the
	   view without the window knowing. */
	.plan-view {
		container-type: inline-size;
	}
	.plan-grid {
		--plan-lost: color-mix(in oklab, var(--text-2) 45%, var(--surface));
		--plan-tax: color-mix(in oklab, var(--amber) 75%, var(--surface));
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-items: stretch;
		gap: 12px;
		font-size: 12px;
		line-height: 1.45;
	}
	.plan-refs {
		display: contents;
	}
	@container (min-width: 860px) {
		.plan-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.plan-band,
		.plan-ai {
			grid-column: 1 / -1;
		}
	}
	@container (min-width: 1320px) {
		.plan-grid {
			grid-template-columns: minmax(0, 10fr) minmax(0, 11fr) minmax(0, 9fr);
		}
	}
	.plan-band {
		padding: 14px 16px;
	}
	.plan-ai {
		min-width: 0;
		padding: 10px 16px;
	}
	.plan-ai-form {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.plan-ai-form input {
		min-width: 12rem;
	}
	.plan-ai-answer {
		margin-top: 10px;
		padding-top: 10px;
		border-top: 1px solid var(--border-subtle);
	}
	.plan-ai-list {
		margin-top: 4px;
		padding-left: 16px;
		list-style: disc;
		color: var(--text-2);
	}
	.plan-ai-warn {
		color: var(--amber);
	}
	.plan-ai-apply {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 12px;
		margin-top: 8px;
	}
	.plan-band-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 6px 16px;
	}
	.plan-band-pin {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: 6px 12px;
	}
	.plan-tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
		gap: 12px 16px;
		margin-top: 10px;
	}
	.plan-tiles li {
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: 1px;
		padding-left: 10px;
		border-left: 2px solid var(--border);
	}
	.plan-tiles li:first-child {
		border-left-color: var(--accent);
	}
	.plan-tile-when,
	.plan-note {
		font-size: 11px;
		color: var(--text-2);
	}
	.plan-tile-when {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.plan-tile-when::first-letter {
		text-transform: uppercase;
	}
	.plan-card {
		display: flex;
		min-width: 0;
		flex-direction: column;
		padding: 16px;
	}
	.plan-card.is-folded {
		align-self: start;
		padding: 10px 16px;
	}
	.plan-exit thead th {
		text-align: left;
	}
	.plan-exit-rate {
		min-height: 22px;
		padding: 0 20px 0 6px;
	}
	.plan-fund-note {
		margin-top: 2px;
	}
	.plan-end {
		margin-top: auto;
		padding-top: 12px;
	}
	.plan-more {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		border: 1px solid var(--border);
		border-radius: 6px;
		font-size: 14px;
		line-height: 1;
		color: var(--text-2);
		cursor: pointer;
	}
	.plan-more:hover {
		color: var(--text);
		background-color: var(--surface-2);
	}
	.plan-foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		margin-top: auto;
		padding-top: 14px;
	}
	.plan-actions {
		position: relative;
	}
	.plan-pop {
		position: absolute;
		right: 0;
		bottom: calc(100% + 4px);
		left: 0;
		z-index: 20;
		padding: 12px;
		border: 1px solid var(--border);
		border-radius: 10px;
		background-color: var(--surface);
		box-shadow: 0 10px 30px rgb(0 0 0 / 0.16);
	}
	.plan-figure {
		font-size: 18px;
		font-weight: 600;
		line-height: 1.25;
		letter-spacing: -0.01em;
		white-space: nowrap;
	}
	.plan-path .plan-figure {
		font-size: 16px;
	}
	.plan-slider {
		margin-top: 12px;
	}
	.plan-amount {
		display: inline-flex;
		align-items: baseline;
		gap: 4px;
		font-size: 16px;
		font-weight: 600;
	}
	.plan-amount input {
		width: 5.4rem;
		padding: 1px 8px;
		font: inherit;
		color: inherit;
		text-align: right;
	}
	.plan-track {
		position: relative;
		padding-bottom: 6px;
	}
	.plan-range {
		display: block;
		accent-color: var(--accent);
	}
	.plan-tick {
		position: absolute;
		bottom: 0;
		width: 2px;
		height: 7px;
		margin-left: -1px;
		border-radius: 1px;
		background-color: var(--text-2);
		pointer-events: none;
	}
	.plan-marks {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 6px;
		margin-top: 4px;
	}
	.plan-mark {
		min-height: 24px;
		padding: 1px 8px;
		border: 1px solid var(--border);
		border-radius: 999px;
		font-size: 11px;
		color: var(--text-2);
		cursor: pointer;
	}
	.plan-mark:hover {
		color: var(--text);
		background-color: var(--surface-2);
	}
	.plan-mark[aria-pressed='true'] {
		border-color: var(--accent);
		font-weight: 500;
		color: var(--text);
		background-color: color-mix(in oklab, var(--accent) 10%, var(--surface));
	}
	.plan-fund {
		display: flex;
		min-width: 0;
		align-items: center;
		gap: 8px;
		margin-top: 8px;
	}
	.plan-link {
		color: var(--text-2);
		text-decoration: underline;
		text-underline-offset: 2px;
		cursor: pointer;
	}
	.plan-link:hover:not(:disabled) {
		color: var(--text);
	}
	.plan-link:disabled {
		cursor: default;
		opacity: 0.5;
	}
	.plan-x {
		min-width: 24px;
		min-height: 24px;
		color: var(--text-2);
		cursor: pointer;
	}
	.plan-x:hover {
		color: var(--amber);
	}
	.plan-mail {
		font-size: 12px;
		line-height: 1.5;
		resize: vertical;
	}
	.plan-input {
		width: 3.2rem;
		margin: 0 4px;
		padding: 1px 6px;
		text-align: right;
	}
	.plan-input-wide {
		width: 4.4rem;
	}
	.plan-paths {
		display: flex;
		flex-direction: column;
		gap: 16px;
		margin-top: 12px;
	}
	.plan-bar {
		display: flex;
		gap: 2px;
		height: 22px;
		margin-top: 6px;
		overflow: hidden;
		border-radius: 6px;
	}
	.plan-bar span {
		min-width: 2px;
		transition: width 0.15s ease;
	}
	.plan-legend {
		display: flex;
		flex-wrap: wrap;
		gap: 3px 14px;
		margin-top: 6px;
		font-size: 11px;
		color: var(--text-2);
	}
	.plan-legend li {
		display: flex;
		align-items: center;
		gap: 5px;
		white-space: nowrap;
	}
	.plan-legend i {
		width: 8px;
		height: 8px;
		border-radius: 3px;
	}
	.plan-legend b {
		font-weight: 500;
		color: var(--text);
	}
	.plan-table th {
		font-weight: 400;
	}
	.plan-table thead th {
		padding: 0 0 5px 12px;
		color: var(--text-2);
		text-align: right;
		white-space: nowrap;
	}
	.plan-table thead th:first-child {
		padding-left: 0;
		text-align: left;
	}
	.plan-table tbody th,
	.plan-table td {
		padding: 6px 0 6px 12px;
		border-top: 1px solid var(--border-subtle);
	}
	.plan-table td {
		text-align: right;
		white-space: nowrap;
	}
	.plan-table tbody th {
		padding-left: 0;
		color: var(--text-2);
		text-align: left;
	}
	.plan-table tr.font-medium th {
		font-weight: 500;
		color: var(--text);
	}
	.plan-room tr:first-child th,
	.plan-room tr:first-child td {
		border-top: 0;
	}
	.plan-months {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(34px, 1fr));
		gap: 4px;
	}
	.plan-month {
		position: relative;
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: 4px;
		padding: 5px 2px;
		overflow: hidden;
		border: 1px solid var(--border-subtle);
		border-radius: 7px;
		font-size: 11px;
		text-align: center;
		white-space: nowrap;
	}
	.plan-month-track {
		position: relative;
		height: 5px;
		margin: 0 3px;
		border-radius: 3px;
		background-color: var(--surface-2);
	}
	.plan-month-window {
		position: absolute;
		inset: 0 35% 0 13%;
		border-radius: 3px;
		background-color: color-mix(in oklab, var(--accent) 45%, var(--surface));
	}
	.plan-month.is-closed .plan-month-window {
		display: none;
	}
	.plan-month.is-closed,
	.plan-month.is-early,
	.plan-month.is-past {
		color: var(--text-2);
	}
	.plan-month.is-early .plan-month-window,
	.plan-month.is-past .plan-month-window {
		background-color: color-mix(in oklab, var(--text-2) 30%, var(--surface));
	}
	.plan-month.is-open {
		border-color: var(--accent);
		font-weight: 600;
	}
	.plan-month.is-open .plan-month-window {
		background-color: var(--accent);
	}
	.plan-month.is-now:not(.is-open) {
		border-color: var(--border);
	}
	.plan-month-paid {
		position: absolute;
		top: 3px;
		right: 3px;
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background-color: var(--accent);
	}
	.plan-ceilings {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 10px;
	}
	.plan-gauge {
		height: 6px;
		margin-top: 5px;
		overflow: hidden;
		border-radius: 3px;
		background-color: var(--surface-2);
	}
	.plan-gauge span {
		display: block;
		height: 100%;
		border-radius: 3px;
		background-color: var(--accent);
	}
	@container (max-width: 520px) {
		.plan-card,
		.plan-band {
			padding: 12px;
		}
		.plan-table tbody th,
		.plan-table td,
		.plan-table thead th {
			padding-left: 8px;
		}
		.plan-table tbody th,
		.plan-table thead th:first-child {
			padding-left: 0;
			white-space: normal;
		}
		.plan-tiles {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
</style>
