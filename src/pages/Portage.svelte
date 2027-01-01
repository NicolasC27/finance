<script lang="ts">
	import type { Transaction } from '$lib/types';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import { infoPortageState, isInfoPortageConnected, loadPortageDocuments, syncInfoPortage } from '$lib/infoportage.svelte';
	import { documentRows, type DocCell, type DocFact } from '$lib/portageDocs';
	import { getProPurchases, ignorePurchase } from '$lib/monthTasks.svelte';
	import { clearFlags, readFlagsState } from '$lib/readFlags.svelte';
	import { downloadRentalFile } from '$lib/rentalFile.svelte';
	import { flagReport } from '$lib/readFlags';
	import { DOC_LABELS, type DocKind } from '$lib/infoportageDocs';
	import { PORTAL_ORIGIN } from '$lib/infoportageForm';
	import { openDocView } from '$lib/docViewer.svelte';
	import { LOCAL_HEADERS } from '$lib/localApi';
		import { LUCCA_CLAIMS_URL, isLuccaConnected, luccaIsStale, luccaState, openLuccaDraft, openLuccaReceipt, syncLucca } from '$lib/lucca.svelte';
	import { isLuccaReport } from '$lib/lucca';
	import { monthStep } from '$lib/monthKeys.svelte';
	import ModuleOptionsButton from '$lib/components/ModuleOptionsButton.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import { clearModuleActions, setModuleActions } from '$lib/sidePanel.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import PortageHero from '$lib/components/PortageHero.svelte';
	import PortageTaxYear from '$lib/components/PortageTaxYear.svelte';
	import Block from '$lib/components/Block.svelte';
	import TileCanvas from '$lib/components/TileCanvas.svelte';
	import HeadingMark, { HEADING_CATEGORY, headingColor, type HeadingKind } from '$lib/components/HeadingMark.svelte';
	import MerchantMark from '$lib/components/MerchantMark.svelte';
	import type { BlockElement } from '$lib/layoutModel';
	import { isStored, orderedIds, bringBackBlock } from '$lib/layout.svelte';
	import { txKey } from '$lib/categories';
	import { signedAmount } from '$lib/data';
	import { merchantLabel } from '$lib/merchant';
	import { cleanLabel, formatDate, formatDateShort, formatEUR, formatMonth, formatPct, maskAmounts } from '$lib/sensitiveFormat';
	import { getTransactions } from '$lib/store.svelte';
	import { showToast, uiState } from '$lib/ui.svelte';
	import { pageSnapshot } from '$lib/router.svelte';
	import { claimGauge, lastRateChange, lastWithholding, matchDoubt, monthSetAside, netSalary, purchaseDateFromLabel, reserveTotal, shiftPortageMonth, salaryTransfer, YEAR_TOLERANCE, type MatchedLine } from '$lib/portage';
	import { fiscalPhase, RATE_CHANGE_MIN_MONTHS } from '$lib/taxMoment';
	import { bankDate, cycleMonth, cycleMonths, nextTransfer, portageCycle, portageTodos, tally as lineTally, type TodoAction } from '$lib/portageCycle';
	import { todayIso } from '$lib/rangeCalendar';
	import {
		portageState,
		getMatches,
		getTaxAlerts,
		getPortageTaxProvisions,
		getTarget,
		getPortageYearTax,
		setTaxSetting,
		importPortagePdf,
		chooseMatch,
		setSwileCap
	} from '$lib/portage.svelte';

	/**
	 * Portage tab (InfoPortage): the 3 monthly PDFs (activity statement, payslip, expense report) read
	 * automatically. A header with the net salary, the reserve, the next transfer, the to-dos and the
	 * month's cycle; the year's withholding; the months; expense reports matched to card purchases.
	 * Vouchers, gift cards and Wawashi have their own page (Avantages, #278). Settings and how it is
	 * counted sit in the « ⚙ Portage » panel. What enters
	 * the budget is computed in src/lib/portage.ts.
	 */

	const data = $derived(portageState.data);
	const statement = $derived(data.compte);
	const txs = $derived(getTransactions());
	const alerts = $derived(getTaxAlerts());
	const provisions = $derived(getPortageTaxProvisions());
	const targetRate = $derived(getTarget()?.rate);
	const targetSource = $derived(getTarget()?.source);
	const yearTax = $derived(getPortageYearTax());
	/** The last payslip's rate change, when it belongs to the year shown. */
	const rateChange = $derived.by(() => {
		const c = lastRateChange(data.paies);
		return c && yearTax && c.month.startsWith(`${yearTax.year}-`) ? c : null;
	});
	const lastRate = $derived(lastWithholding(data.paies)?.pas.taux ?? 0);
	const yearProvisions = $derived(yearTax ? provisions.filter((p) => p.mois.startsWith(`${yearTax.year}-`)) : []);
	const rateText = $derived(targetRate === undefined ? '' : targetRate.toLocaleString('fr-FR', { maximumFractionDigits: 1 }));
	const matches = $derived(getMatches());
	const isEmpty = $derived(!statement && data.paies.length === 0 && data.notes.length === 0);
	/** Today, moved on at midnight while the page stays open (late transfer, to-dos, default cycle month). */
	let today = $state(todayIso());
	$effect(() => {
		const timer = setInterval(() => {
			const now = todayIso();
			if (now !== today) today = now;
		}, 60_000);
		return () => clearInterval(timer);
	});
	const bank = $derived(bankDate(txs));

	/** Table rows: months of the activity statement and of the payslips. */
	const monthRows = $derived.by(() => {
		const months = [...new Set([...(statement?.mois.map((m) => m.mois) ?? []), ...data.paies.map((p) => p.mois)])].sort().reverse();
		return months.map((m) => {
			const a = statement?.mois.find((x) => x.mois === m);
			const p = data.paies.find((x) => x.mois === m);
			return { mois: m, a, p, vir: p ? salaryTransfer(p, txs, data.paies) : undefined };
		});
	});

	/** The header shows the newest month with a known net salary. */
	const latestRow = $derived(monthRows.find((r) => netSalary(r.a, r.p) !== undefined));
	const reserve = $derived(reserveTotal(statement));
	const next = $derived(nextTransfer(data, txs, today));
	const todos = $derived(portageTodos(data, txs, matches, today));
	const cycleList = $derived(cycleMonths(data, today));
	let cycleSel = $state<string | null>(null);
	const cycleShown = $derived(cycleSel && cycleList.includes(cycleSel) ? cycleSel : cycleMonth(data, today));
	const cycle = $derived(cycleShown ? portageCycle(data, txs, matches, cycleShown, today) : null);

	/**
	 * One alert at a time (#469): the first to-do of the header is the page's alert, and the alert
	 * colour follows it down the page to the place where it is done (the expense report to confirm,
	 * the late transfer). With nothing to do, the alert is the tax: the balance while it is being
	 * collected, else the withholding rate while a change can still land. Everything else is a state.
	 */
	const lead = $derived(todos[0] ?? null);
	const leadNote = $derived(lead?.action?.kind === 'note' ? lead.action.numero : null);
	const leadTransfer = $derived(lead?.kind === 'transfer' ? lead.month : null);
	const taxDue = $derived(!lead && !!yearTax && yearTax.balance > YEAR_TOLERANCE && fiscalPhase(yearTax.year, today) === 'settlement');
	const rateToChange = $derived(!lead && !!yearTax && yearTax.balance > YEAR_TOLERANCE && fiscalPhase(yearTax.year, today) === 'rate' && yearTax.projectedMonths >= RATE_CHANGE_MIN_MONTHS);

	/** Target rate typed in: empty = automatic rate. */
	function onRateChange(el: HTMLInputElement) {
		if (!el.value.trim()) return setTaxSetting({ taux: null });
		const n = Number(el.value.replace(/[\s%]/g, '').replace(',', '.'));
		if (!Number.isFinite(n) || n < 0 || n > 45) {
			el.value = rateText;
			showToast('Taux entre 0 et 45 %');
			return;
		}
		setTaxSetting({ taux: Math.round(n * 10) / 10 });
	}

	// ---------- Import ----------
	let fileInput = $state<HTMLInputElement | null>(null);
	let importing = $state(false);

	/** The page hands its import action and its settings to the « ⚙ Portage » panel while it is shown. */
	$effect(() => {
		setModuleActions('portage', { render: portageActions });
		return () => clearModuleActions('portage');
	});
	let dragActive = $state(false);
	let summaries = $state<string[]>([]);

	/** « Récupérer »: one pass on the InfoPortage portal, then the import of what it brought. */
	async function fetchPortal() {
		const done = await syncInfoPortage(true);
		if (done.length) summaries = done;
		const st = infoPortageState.status;
		if (st?.error || infoPortageState.error) return;
		showToast(done.length ? `${done.length} document${done.length > 1 ? 's' : ''} InfoPortage importé${done.length > 1 ? 's' : ''}` : 'InfoPortage : rien de nouveau');
	}
	function connectPortal() {
		uiState.moduleOptions = 'portage';
		setTimeout(() => (document.querySelector('[aria-label="Identifiant InfoPortage"]') as HTMLInputElement | null)?.focus(), 350);
	}
	const portalTime = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
	const portalMonthShort = (month: string) => new Date(`${month}-01T12:00:00`).toLocaleDateString('fr-FR', { month: 'short' });
	const portalMonth = (month: string) => formatMonth(month).split(' ')[0]!.toLowerCase();

	async function handleFiles(list: FileList | null | undefined) {
		const files = [...(list ?? [])].filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
		if (!files.length) return;
		importing = true;
		try {
			summaries = await importPortagePdf(files);
			showToast(`${files.length} PDF lu${files.length > 1 ? 's' : ''}`);
		} finally {
			importing = false;
		}
	}

	/** A to-do or a « to do » station of the cycle: open the file picker, or the expense report to confirm. */
	function act(action: TodoAction) {
		if (action.kind === 'import') return fileInput?.click();
		noteSel = action.numero;
		bringBackBlock('portage', 'notes');
		requestAnimationFrame(() => document.getElementById('portage-notes')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
	}

	// ---------- Expense reports ----------
	/** 'de septembre 2026' / 'd'octobre 2026'. */
	const ofMonth = (month: string) => {
		const name = formatMonth(month).toLowerCase();
		return /^[aeiouyéèêâh]/.test(name) ? `d'${name}` : `de ${name}`;
	};
	const txLabel = (tx: Transaction) => merchantLabel(tx.remittance_information) || cleanLabel(tx.remittance_information);
	const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;
	function doubtParts(r: MatchedLine): { short: string; long: string; exchange: boolean } | null {
		const d = matchDoubt(r);
		if (!d || !r.tx) return null;
		const sign = d.gap > 0 ? '+' : '−';
		const pct = `${Math.abs(d.pct).toLocaleString('fr-FR')} %`;
		const amount = Math.abs(d.gap) < 0.005 ? 'même montant' : `${d.exchange ? 'change ' : ''}${sign}${formatEUR(Math.abs(d.gap))} (${pct})`;
		const day = d.days === 0 ? 'même jour' : `${plural(Math.abs(d.days), 'jour')} ${d.days > 0 ? 'après' : 'avant'}`;
		const rivals = d.others ? `${plural(d.others, 'autre achat')} possible${d.others > 1 ? 's' : ''}` : 'seul achat proche';
		const long = [
			`Carte : ${r.tx.remittance_information.join(' ')} · ${formatEUR(-signedAmount(r.tx))}`,
			`Note de frais : ${formatEUR(r.ligne.montant)}${r.ligne.devise ? ` (${r.ligne.devise.montant.toLocaleString('fr-FR')} ${r.ligne.devise.code})` : ''}`,
			Math.abs(d.gap) < 0.005 ? 'Même montant.' : d.exchange ? `La carte a payé ${formatEUR(Math.abs(d.gap))} ${d.gap > 0 ? 'de plus' : 'de moins'} (${pct}) : le change de ta banque (taux et frais), le relevé ne montre pas le montant en ${r.ligne.devise!.code}.` : `Écart de ${formatEUR(Math.abs(d.gap))} (${pct}) entre la carte et la note.`,
			`Achat ${day === 'même jour' ? 'le même jour' : day} que la note.`,
			d.others ? `${plural(d.others, 'autre achat')} de la carte ${d.others > 1 ? 'collent' : 'colle'} aussi : vérifie avec « modifier ».` : 'Aucun autre achat de la carte ne colle.'
		].join('\n');
		return { short: [amount, day, rivals].join(' · '), long, exchange: d.exchange };
	}
	const txSummary = (tx: Transaction) => `${formatDateShort(purchaseDateFromLabel(tx))} · ${txLabel(tx)} · ${formatEUR(-signedAmount(tx))}`;

	/** Manual choice options: retained purchase + candidates. */
	function options(r: MatchedLine): Transaction[] {
		const seen = new Set<string>();
		return [r.tx, ...r.candidats].filter((t): t is Transaction => !!t && !seen.has(txKey(t)) && !!seen.add(txKey(t)));
	}

	function choiceValue(r: MatchedLine): string {
		return data.choix[r.ligne.id] ?? '';
	}

	const STATUSES: Record<string, { label: string; cls: string }> = {
		rapprochee: { label: 'rapprochée', cls: 'chip-muted' },
		probable: { label: 'à confirmer', cls: 'chip-todo' },
		indemnite: { label: 'indemnité', cls: 'chip-muted' },
		aucune: { label: 'pas d’achat CB', cls: 'chip-muted' },
		introuvable: { label: 'achat introuvable', cls: 'chip-todo' }
	};

	/** Line whose manual choice is open. */
	let editing = $state<string | null>(null);
	/** The choice stored for the line is the one in force (a purchase that disappeared falls back to automatic). */
	function manualApplied(r: MatchedLine): boolean {
		const c = choiceValue(r);
		if (!c) return false;
		if (c === 'indemnite' || c === 'aucune') return r.etat === c;
		return !!r.tx && txKey(r.tx) === c;
	}
	const focusOnMount = (node: HTMLElement) => node.focus();
	/** A report's lines in date order (the PDF lists them in its own order). */
	const byDate = (lines: MatchedLine[]) => [...lines].sort((a, b) => a.ligne.date.localeCompare(b.ligne.date) || a.ligne.n - b.ligne.n);

	/** Reports newest first; the rail shows one at a time, by default the oldest with something left to do, else the newest. */
	const notesDesc = $derived([...data.notes].reverse());
	let noteSel = $state<string | null>(null);
	pageSnapshot(
		'portage',
		() => ({ noteSel, cycleSel }),
		(saved) => {
			if (typeof saved?.noteSel === 'string') noteSel = saved.noteSel;
			if (typeof saved?.cycleSel === 'string') cycleSel = saved.cycleSel;
		}
	);
	const monthShort = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit' });
	const noteLabel = (mois: string) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(mois) ? monthShort.format(new Date(`${mois}-15T12:00:00`)) : mois);
	/** Something left on the report: a line to confirm or a purchase not found. */
	const noteTodo = (numero: string) => {
		const t = lineTally(matches.get(numero) ?? []);
		return t.toConfirm + t.missing > 0;
	};
	const defaultNote = $derived([...data.notes].find((n) => noteTodo(n.numero)) ?? notesDesc[0]);
	const currentNote = $derived(notesDesc.find((n) => n.numero === noteSel) ?? defaultNote);
	function stepNote(delta: -1 | 1) {
		const at = notesDesc.findIndex((n) => n.numero === currentNote?.numero);
		const next = notesDesc[at - delta];
		if (next) noteSel = next.numero;
	}
	function onRailKey(e: KeyboardEvent) {
		const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : monthStep(e);
		if (!step) return;
		e.preventDefault();
		stepNote(step);
	}
	/**
	 * The month keys (Réglages › Clavier) move the expense-report months while the pointer is over
	 * their block, the month cycle otherwise.
	 */
	function onMonthKey(e: KeyboardEvent) {
		const step = monthStep(e);
		if (!step) return;
		if (notesDesc.length > 1 && document.querySelector('[data-block="portage:notes"]')?.matches(':hover')) {
			e.preventDefault();
			stepNote(step);
			return;
		}
		const at = cycleShown ? cycleList.indexOf(cycleShown) : -1;
		const month = at >= 0 ? cycleList[at + step] : undefined;
		if (!month) return;
		e.preventDefault();
		cycleSel = month;
	}
	/** Sideways scroll that brings a month of the rail into view: the page itself never moves. */
	const scrollToShow = (rail: HTMLElement, chip: HTMLElement): number => {
		const start = chip.offsetLeft - rail.offsetLeft;
		return Math.min(start, Math.max(rail.scrollLeft, start + chip.offsetWidth - rail.clientWidth));
	};

	/** The month shown stays in view in the rail; when the rail has the keyboard, the focus follows it. */
	$effect(() => {
		const numero = currentNote?.numero;
		if (!numero) return;
		const chip = document.querySelector<HTMLElement>(`.ndf-rail-chip[data-note="${CSS.escape(numero)}"]`);
		if (!chip) return;
		const rail = chip.parentElement;
		if (rail) rail.scrollLeft = scrollToShow(rail, chip);
		if (rail?.contains(document.activeElement)) chip.focus({ preventScroll: true });
	});

	/** Tint of a block's card: a light wash of its colour in the top corner (#270). */
	let luccaTried = false;
	const tintOf = (kind: HeadingKind) => `--tint: ${headingColor(kind)};`;

	$effect(() => {
		if (infoPortageState.documents === null) void loadPortageDocuments();
	});
	const docRows = $derived(documentRows(infoPortageState.documents ?? [], data));
	let allDocs = $state(false);
	const DOC_COLUMNS: readonly DocKind[] = ['paie', 'compte', 'ndf'];
	const factText = (f: DocFact) => (typeof f.value === 'string' ? (/^\d{4}-\d{2}$/.test(f.value) ? formatMonth(f.value) : /^\d{4}-\d{2}-\d{2}$/.test(f.value) ? formatDate(f.value) : f.value) : f.unit === '%' ? `${f.value.toLocaleString('fr-FR')} %` : f.unit === 'j' ? `${f.value.toLocaleString('fr-FR')} j` : f.label === 'Lignes' || /nombre/.test(f.label) ? String(f.value) : formatEUR(f.value));
	async function rentalFile() {
		const r = await downloadRentalFile();
		showToast(`Dossier location : ${r.files} document${r.files > 1 ? 's' : ''} ; ${r.missing} chose${r.missing > 1 ? 's' : ''} à ajouter toi-même (voir LISEZ-MOI)`);
	}

	async function fetchAllDocuments() {
		infoPortageState.error = '';
		const done = await syncInfoPortage(true, 'all');
		const failure = infoPortageState.status?.error || infoPortageState.error;
		showToast(done.length ? `InfoPortage : ${done.length} document${done.length > 1 ? 's' : ''} importé${done.length > 1 ? 's' : ''}` : failure ? `InfoPortage : ${failure}` : infoPortageState.status?.running ? 'InfoPortage : une récupération est déjà en cours, réessaie dans une minute' : 'InfoPortage : tout était déjà là');
	}

	function checkDocument(month: string, cell: DocCell) {
		const title = `${DOC_LABELS[cell.kind][0]!.toUpperCase()}${DOC_LABELS[cell.kind].slice(1)} · ${formatMonth(month)}`;
		void openDocView(
			title,
			async () => {
				const res = await fetch(`/__data/documents?nom=${encodeURIComponent(cell.name)}`, { headers: LOCAL_HEADERS, cache: 'no-store' });
				return res.ok ? res.blob() : null;
			},
			'Document introuvable dans le coffre.',
			{ href: PORTAL_ORIGIN, label: 'Ouvrir InfoPortage ↗' },
			cell.facts.length ? cell.facts.map((f) => ({ label: f.label, text: factText(f) })) : [{ label: 'Lu par l’app', text: 'rien : importe ce PDF (Portage › Importer)' }]
		);
	}
	$effect(() => {
		if (!luccaTried && isLuccaConnected() && luccaIsStale()) {
			luccaTried = true;
			void syncLucca();
		}
	});

	/** Customisable blocks of the page (default order): the header first. */
	const BLOCKS = ['dernier', 'alertes', 'mois', 'notes', 'documents'] as const;

	/** Optional elements of each block, all shown by default. */
	const LATEST_ELEMENTS: BlockElement[] = [
		{ id: 'cycle', label: 'Le cycle du mois' },
		{ id: 'flux', label: 'Où part la facture' }
	];
	const MONTHS_ELEMENTS: BlockElement[] = [
		{ id: 'jours', label: 'Jours' },
		{ id: 'impot', label: 'Impôt' },
		{ id: 'virement', label: 'Virement reçu' }
	];
	const NOTES_ELEMENTS: BlockElement[] = [
		{ id: 'commentaires', label: 'Commentaires des lignes' },
		{ id: 'devises', label: 'Montants en devise' },
		{ id: 'achat', label: 'Achat CB retrouvé' },
		{ id: 'choix', label: 'Choix manuel du rapprochement' },
		{ id: 'unparun', label: 'Un mois à la fois (sinon toutes les notes à la suite)' }
	];
	/** Number of real alerts (not information messages): shown in the block title, even collapsed. */
	const alertCount = $derived(alerts.filter((a) => a.niveau === 'alerte').length);
	/**
	 * Tax tile hidden while an alert is active: a one-line reminder stays on the page (and the « ! »
	 * in the sidebar), so the alert never disappears silently.
	 */
	const alertHidden = $derived(alertCount > 0 && isStored('portage', 'alertes'));
	/** Messages beside the year's estimate (the regularisation reminder), or every alert when the year is not estimated. */
	const otherAlerts = $derived(alerts.filter((a) => !(yearTax && a.annee)));

	/** One month of the table in a tooltip: what the columns leave out. */
	function rowTitle(r: (typeof monthRows)[number]): string {
		const a = r.a;
		const p = r.p;
		const gross = p?.brut ?? a?.brut;
		const setAside = a ? monthSetAside(a) : null;
		const paid = p?.netPaye ?? a?.netApresImpot;
		const refunded = Math.abs(p ? p.rembFrais : (a?.rembFrais ?? 0));
		const meals = p?.titresRestaurant;
		return [
			paid !== undefined ? `Virement ${formatEUR(paid)}${refunded ? `, dont ${formatEUR(refunded)} de frais remboursés` : ''}` : formatMonth(r.mois),
			gross !== undefined ? `Brut ${formatEUR(gross)}` : '',
			a?.fraisGestion !== undefined ? `Frais de gestion ${formatEUR(Math.abs(a.fraisGestion))}` : '',
			setAside && setAside.total ? `Réserve et provision ${formatEUR(setAside.total)}` : '',
			meals && meals.nombre ? `Titres-restaurant ${meals.nombre} × ${formatEUR((meals.partSalariale + meals.partPatronale) / meals.nombre)}` : ''
		]
			.filter(Boolean)
			.join('\n');
	}
	const withheldOf = (r: (typeof monthRows)[number]) => {
		const v = r.p?.pas?.montant ?? r.a?.impot;
		return v === undefined ? undefined : Math.abs(v);
	};
</script>

<svelte:window onkeydown={onMonthKey} />

<section
	class="min-h-[60vh]"
	class:drop-active={dragActive}
	aria-label="Portage salarial"
	ondragover={(e) => {
		if ([...(e.dataTransfer?.types ?? [])].includes('Files')) {
			e.preventDefault();
			dragActive = true;
		}
	}}
	ondragleave={() => (dragActive = false)}
	ondrop={(e) => {
		e.preventDefault();
		dragActive = false;
		void handleFiles(e.dataTransfer?.files);
	}}
>
	<PageHeader title="Portage" class="mb-4">
		{#snippet summary()}
			{#if isInfoPortageConnected()}
				{@const st = infoPortageState.status}
				<p class="meta-xs mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5" role="status" title="Du dernier jour du mois au 5, le serveur regarde toutes les 30 minutes si les documents du mois sont sur le portail InfoPortage, puis l'app les importe comme un dépôt de PDF">
					<span>InfoPortage</span>
					{#if infoPortageState.syncing || st?.running}
						<span>· récupération…</span>
					{:else if st?.error || infoPortageState.error}
						<span style="color: var(--amber);">· {st?.error || infoPortageState.error}</span>
					{:else if st?.checkedAt && st.month}
						<span>· vu {portalTime(st.checkedAt)} · {portalMonth(st.month)} :</span>
						{#if st.missing.length === 0}<span>tout est là</span>{:else}<span>manque {st.missing.map((k) => DOC_LABELS[k]).join(', ')}</span>{/if}
					{:else}
						<span>· pas encore vérifié depuis le démarrage du serveur</span>
					{/if}
				</p>
			{/if}
		{/snippet}
		{#snippet tools()}
			<input
				bind:this={fileInput}
				type="file"
				accept=".pdf,application/pdf"
				multiple
				class="hidden"
				aria-label="Importer les PDF InfoPortage (compte d'activité, fiche de paie, note de frais)"
				onchange={(e) => {
					void handleFiles((e.target as HTMLInputElement).files);
					(e.target as HTMLInputElement).value = '';
				}}
			/>
			{@const st = infoPortageState.status}
			{@const fetching = infoPortageState.syncing || !!st?.running}
			{#if isInfoPortageConnected()}
				<button
					type="button"
					class="btn btn-secondary btn-sm flex items-center gap-1.5"
					disabled={fetching}
					title={st?.month ? `Regarder maintenant sur le portail InfoPortage : ${portalMonth(st.month)}, ${3 - st.missing.length} document${3 - st.missing.length > 1 ? 's' : ''} sur 3 (fiche de paie, compte d'activité, note de frais)` : 'Regarder maintenant sur le portail InfoPortage et importer ce qui est nouveau'}
					onclick={() => void fetchPortal()}
				>
					<svg class:portal-spin={fetching} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
					{fetching ? 'Récupération…' : 'Récupérer'}
					{#if st?.month && !fetching}<span class="num meta-xs">{portalMonthShort(st.month)} {3 - st.missing.length}/3</span>{/if}
				</button>
			{:else}
				<button type="button" class="btn btn-secondary btn-sm" title="Enregistrer ton compte InfoPortage pour récupérer seul la paie, le compte d'activité et la note de frais en début de mois" onclick={connectPortal}>Connecter InfoPortage</button>
			{/if}
			<ModuleOptionsButton module="portage" />
		{/snippet}
	</PageHeader>

	{#if summaries.length}
		<ul class="card mb-3 p-3 text-[12px]" aria-live="polite">
			{#each summaries as r, i (i)}<li class="text-secondary">{r}</li>{/each}
		</ul>
	{/if}

	{#if alertHidden}
		<!-- A stored tax alert never disappears silently: one line here, and the « ! » stays in the sidebar -->
		<p class="meta-xs mb-3 flex flex-wrap items-center gap-2" role="status">
			<span class="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style="background-color: var(--amber);" aria-hidden="true"></span>
			Alerte sur ton prélèvement à la source rangée : la pastille « ! » reste dans la barre latérale.
			<button type="button" class="cursor-pointer underline hover:text-[var(--text)]" onclick={() => bringBackBlock('portage', 'alertes')}>Ressortir</button>
		</p>
	{/if}

	{#if isEmpty}
		<div class="card p-4">
			<EmptyState
				icon="import"
				title="Dépose tes PDF InfoPortage"
				text="Compte d'activité, fiche de paie et note de frais : glisse-les ici chaque mois, tout est lu automatiquement (salaire, frais, tickets resto)."
				ctaLabel="Importer des PDF"
				onCta={() => fileInput?.click()}
			/>
		</div>
	{:else}
		<!-- Customisable blocks: 12 columns on large screens, one column below -->
		<TileCanvas page="portage" defaults={BLOCKS}>
			{#each orderedIds('portage', BLOCKS) as id (id)}
				{#if id === 'dernier'}
					{#if latestRow}
						<Block page="portage" {id} defaults={BLOCKS} title="Le mois en portage" size="XL" elements={LATEST_ELEMENTS} bare>
							{#snippet children(show)}
								<PortageHero {statement} row={latestRow} {reserve} {next} {todos} {cycle} months={cycleList} onMonth={(m) => (cycleSel = m)} onAction={act} {show} />
							{/snippet}
						</Block>
					{/if}
				{:else if id === 'alertes'}
					{#if yearTax || alerts.length}
						<Block page="portage" {id} defaults={BLOCKS} class="block-tint" style={tintOf('impot')} title="Impôt" size="M">
							{#snippet children()}
								{#if yearTax}
									<PortageTaxYear year={yearTax} rate={lastRate} provisions={yearProvisions} target={targetRate} change={rateChange} due={taxDue} act={rateToChange} />
								{:else}
									<a href="/impot" class="label-xs label-marked hover:underline"><HeadingMark kind="impot" />Impôt</a>
								{/if}
								{#if otherAlerts.length}
									<ul class="mt-2 space-y-1 text-[12px]">
										{#each otherAlerts as a, i (i)}
											<!-- Withholding tax: rate change, rate too low, regularisation reminder; the detail in the tooltip -->
											<li class="flex items-baseline gap-2" role={a.niveau === 'alerte' ? 'alert' : 'status'} title={`${maskAmounts(a.titre)}\n${maskAmounts(a.detail)}`}>
												<span class="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style="background-color: {a.niveau !== 'alerte' ? 'var(--gain)' : lead ? 'color-mix(in srgb, var(--text) 45%, transparent)' : 'var(--amber)'};" aria-hidden="true"></span>
												<span>{maskAmounts(a.titre)}</span>
											</li>
										{/each}
									</ul>
								{/if}
							{/snippet}
						</Block>
					{/if}
				{:else if id === 'mois'}
					{#if monthRows.length}
						<Block page="portage" {id} defaults={BLOCKS} class="block-tint" style={tintOf('mois')} title="Mois par mois" size="M" elements={MONTHS_ELEMENTS}>
							{#snippet children(show)}
								{@const showDays = show('jours')}
								{@const showTax = show('impot')}
								{@const showTransfer = show('virement')}
								<h2 class="label-xs label-marked"><HeadingMark kind="mois" />Mois par mois</h2>
								<div class="mt-2 overflow-x-auto">
									<table class="w-full text-[12px] whitespace-nowrap">
										<thead>
											<tr class="text-left text-secondary">
												<th class="colle py-1 pr-2 font-normal">Mois</th>
												{#if showDays}<th class="py-1 pr-2 text-right font-normal">Jours</th>{/if}
												<th class="py-1 pr-2 text-right font-normal">CA HT</th>
												<th class="py-1 pr-2 text-right font-normal" title="Salaire net, sans les frais remboursés">Net</th>
												{#if showTax}<th class="py-1 pr-2 text-right font-normal">Impôt</th>{/if}
												{#if showTransfer}<th class="py-1 text-right font-normal">Virement</th>{/if}
											</tr>
										</thead>
										<tbody class="divide-y divide-[var(--border-subtle)]">
											{#each monthRows as l (l.mois)}
												{@const net = netSalary(l.a, l.p)}
												{@const withheld = withheldOf(l)}
												<tr title={rowTitle(l)}>
													<td class="colle py-1.5 pr-2 font-medium whitespace-nowrap">{formatMonth(l.mois)}</td>
													{#if showDays}<td class="tabular py-1.5 pr-2 text-right">{l.a?.jours ?? '—'}</td>{/if}
													<td class="tabular py-1.5 pr-2 text-right">{l.a?.ca !== undefined ? formatEUR(l.a.ca) : '—'}</td>
													<td class="tabular py-1.5 pr-2 text-right font-medium">{net !== undefined ? formatEUR(net) : '—'}</td>
													{#if showTax}<td class="tabular py-1.5 pr-2 text-right text-secondary" title={l.p?.pas ? `Taux ${formatPct(l.p.pas.taux, 1)}` : undefined}>{withheld !== undefined ? formatEUR(withheld) : '—'}</td>{/if}
													{#if showTransfer}
														<td class="py-1.5 text-right">
															{#if l.vir}
																<span class="chip chip-received px-1.5 py-0 text-[10px]" title="{formatEUR(Number(l.vir.transaction_amount.amount))} reçus le {formatDate(l.vir.booking_date)}">reçu {formatDateShort(l.vir.booking_date, Number(l.vir.booking_date.slice(0, 4)))}</span>
															{:else if l.p}
																<span class="chip {leadTransfer === l.mois ? 'chip-amber' : 'chip-todo'} px-1.5 py-0 text-[10px]" title="{formatEUR(l.p.netPaye)} attendus{l.p.datePaiement ? ` le ${formatDate(l.p.datePaiement)}` : ''}{bank ? `\nRelevé bancaire au ${formatDate(bank)}` : ''}">attendu</span>
															{:else}
																<span class="text-secondary">—</span>
															{/if}
														</td>
													{/if}
												</tr>
											{/each}
										</tbody>
									</table>
								</div>
							{/snippet}
						</Block>
					{/if}
				{:else if id === 'notes'}
					{#if data.notes.length}
						<Block page="portage" {id} defaults={BLOCKS} class="block-tint" style={tintOf('notes')} title="Notes de frais" size="L" elements={NOTES_ELEMENTS}>
							{#snippet children(show)}
								{@const showPurchase = show('achat')}
								{@const showChoice = show('choix')}
								{@const oneByOne = show('unparun') && notesDesc.length > 1}
								<div id="portage-notes" class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
									<h2 class="label-xs label-marked"><HeadingMark kind="notes" />Notes de frais</h2>
									{#if isLuccaConnected()}<button type="button" class="btn btn-ghost btn-sm" title="Brouillon Lucca d’une dépense sans achat carte (télétravail, forfait…) ; pour un achat : clic droit dans Transactions" onclick={() => openLuccaDraft()}>+ Note Lucca</button>{/if}
									{#if isLuccaConnected()}<a class="btn btn-ghost btn-sm" href={LUCCA_CLAIMS_URL} target="_blank" rel="noopener" title="Tes notes de frais dans Lucca : valider, envoyer, suivre">Lucca ↗</a>{/if}
									{#if oneByOne}
										<!-- One month at a time: a rail of months, a dot on those with something left to do, arrows and ← → to move -->
										<nav class="ndf-rail" aria-label="Mois des notes de frais">
											<button type="button" class="ndf-rail-arrow" aria-label="Mois précédent" disabled={currentNote?.numero === notesDesc[notesDesc.length - 1]?.numero} onclick={() => stepNote(-1)}>‹</button>
											<div class="ndf-rail-months" role="tablist" aria-label="Choisir le mois" tabindex="-1" onkeydown={onRailKey}>
												{#each [...notesDesc].reverse() as n (n.numero)}
													{@const todo = noteTodo(n.numero)}
													<button type="button" role="tab" data-note={n.numero} class="ndf-rail-chip {n.numero === currentNote?.numero ? 'is-current' : ''}" aria-selected={n.numero === currentNote?.numero} tabindex={n.numero === currentNote?.numero ? 0 : -1} title="{formatMonth(n.mois)} · {formatEUR(n.total)}{todo ? ' · à traiter' : ''}" onclick={() => (noteSel = n.numero)}>
														{noteLabel(n.mois)}{#if todo}<i class="ndf-rail-dot" class:is-lead={n.numero === leadNote} aria-label="à traiter"></i>{/if}
													</button>
												{/each}
											</div>
											<button type="button" class="ndf-rail-arrow" aria-label="Mois suivant" disabled={currentNote?.numero === notesDesc[0]?.numero} onclick={() => stepNote(1)}>›</button>
										</nav>
									{/if}
								</div>
								{#if luccaState.error}<p class="meta-xs mt-1" style="color: var(--amber);" role="alert">Lucca : {luccaState.error}</p>{/if}
								{@const pro = getProPurchases()}
								{@const claimMonth = todayIso().slice(0, 7)}
								{@const claim = claimGauge(data.notes, pro.map((t) => ({ date: purchaseDateFromLabel(t), amount: -signedAmount(t) })), claimMonth)}
								{#if claim}
									<div class="mt-2" title="Ce que tu as déclaré pour ce mois, face aux achats pro repérés et pas encore déclarés">
										<p class="flex flex-wrap items-baseline gap-x-2 text-[12px]">
											<span class="tabular font-medium">≈ {formatEUR(claim.declared)}</span>
											<span class="meta-xs">note {ofMonth(claimMonth)}, avec le salaire {ofMonth(shiftPortageMonth(claimMonth, 1))}</span>
											<span class="min-w-0 flex-1"></span>
											<span class="meta-xs">{claim.toDeclare > 0 ? `encore ${formatEUR(claim.toDeclare)} à déclarer` : 'tout est déclaré'}</span>
										</p>
										<div class="claim-gauge mt-1" role="img" aria-label="{Math.round(claim.share * 100)} % déclaré"><i style="width: {claim.share * 100}%"></i></div>
									</div>
								{/if}
								{#if pro.length}
									<div id="a-declarer" class="pro-box mt-2 rounded-md border p-2 text-[12px]">
										<p class="meta-xs">À déclarer · {pro.length} achat{pro.length > 1 ? 's' : ''} chez des commerçants que tu déclares d’habitude, dans aucune note</p>
										<ul class="mt-1 divide-y divide-[var(--border-subtle)]">
											{#each pro.slice(0, 6) as t (txKey(t))}
												<li class="flex items-center gap-2 py-1">
													<span class="tabular w-14 flex-none whitespace-nowrap text-secondary">{formatDateShort(purchaseDateFromLabel(t))}</span>
													<span class="min-w-0 flex-1 truncate" title={t.remittance_information.join(' ')}>{merchantLabel(t.remittance_information)}</span>
													<span class="tabular flex-none">{formatEUR(-signedAmount(t))}</span>
													{#if isLuccaConnected()}<button type="button" class="btn btn-secondary btn-sm" onclick={() => openLuccaDraft(t)}>Brouillon</button>{/if}
													<button type="button" class="ndf-tool" title="Achat personnel : ne plus le proposer" onclick={() => ignorePurchase(txKey(t))}>ignorer</button>
												</li>
											{/each}
										</ul>
										{#if pro.length > 6}<p class="meta-xs mt-1">+ {pro.length - 6} autres</p>{/if}
									</div>
								{/if}
								{#each oneByOne ? (currentNote ? [currentNote] : []) : notesDesc as note (note.numero)}
									{@const lines = byDate(matches.get(note.numero) ?? [])}
									{@const tally = lineTally(lines)}
									<div class="mt-2 @container" role={oneByOne ? 'tabpanel' : undefined}>
										<p class="ndf-head" title={isLuccaReport(note) ? `Lucca · ${note.etat ?? ''}` : `N° ${note.numero}${note.etat ? ` · ${note.etat.toLowerCase()}` : ''}\nRemboursée avec le salaire ${ofMonth(shiftPortageMonth(note.mois, 1))}`}>
											<span class="font-medium">{formatMonth(note.mois)}</span>
											<span class="min-w-0 flex-1"></span>
											{#if isLuccaReport(note)}<span class="chip chip-outline px-1.5 py-0 text-[10px]" title="Note déclarée dans Lucca{note.declareeLe ? ` le ${formatDateShort(note.declareeLe)}` : ''}, en attendant le PDF de fin de mois qui la remplacera">{note.etat}</span>{#if /cr[ée]{2}e|created/i.test(note.etat ?? '')}<a class="chip chip-accent px-1.5 py-0 text-[10px]" href={LUCCA_CLAIMS_URL} target="_blank" rel="noopener" title="La note est créée mais pas encore envoyée : ouvre Lucca pour la valider">Valider dans Lucca ↗</a>{/if}{/if}
											{#if tally.toConfirm}<span class="chip chip-muted px-1.5 py-0 text-[10px]">{tally.toConfirm} à confirmer</span>{/if}
											{#if tally.missing}<span class="chip chip-muted px-1.5 py-0 text-[10px]">{tally.missing} introuvable{tally.missing > 1 ? 's' : ''}</span>{/if}
											<span class="tabular font-medium">{formatEUR(note.total)}</span>
										</p>
										<!-- One calm row per expense, in date order: the purchase found (or the state) on the right, the manual choice behind « modifier » -->
										<ul class="divide-y divide-[var(--border-subtle)] text-[12px]">
											{#each lines as r (r.ligne.id)}
												{@const manual = manualApplied(r)}
												{@const open = editing === r.ligne.id}
												<li class="ligne-ndf">
													<span class="ndf-date tabular whitespace-nowrap text-secondary" title={formatDate(r.ligne.date)}>{formatDateShort(r.ligne.date, Number(note.mois.slice(0, 4)))}</span>
													<span class="ndf-nature flex min-w-0 items-center gap-1.5"><MerchantMark label={`${r.tx ? r.tx.remittance_information.join(' ') : ''} ${r.ligne.commentaire ?? ''} ${r.ligne.nature}`} id={HEADING_CATEGORY.notes} size={18} /><span class="min-w-0 truncate" title={r.ligne.commentaire ? `${r.ligne.nature} · ${r.ligne.commentaire}` : r.ligne.nature}>{r.ligne.nature}{#if show('commentaires') && r.ligne.commentaire}{' '}<span class="meta-xs">· {r.ligne.commentaire}</span>{/if}</span>{#if r.ligne.recus?.length && isLuccaConnected()}<button type="button" class="ndf-receipt flex-none" title="Ouvrir le justificatif envoyé à Lucca" aria-label="Justificatif de la ligne {r.ligne.n}" onclick={() => void openLuccaReceipt(r.ligne.recus![0]!, `${r.ligne.nature} · ${formatDateShort(r.ligne.date)} · ${formatEUR(r.ligne.montant)}`, LUCCA_CLAIMS_URL)}>PDF</button>{/if}</span>
													<span class="ndf-montant tabular text-right">{formatEUR(r.ligne.montant)}{#if show('devises') && r.ligne.devise}{' '}<span class="meta-xs">· {r.ligne.devise.montant.toLocaleString('fr-FR')} {r.ligne.devise.code}</span>{/if}</span>
													<span class="ndf-achat">
														{#if r.etat === 'rapprochee' && r.tx}
															<span class="ndf-ok" role="img" aria-label="rapprochée">✓</span>
															{#if showPurchase}<span class="meta-xs min-w-0 truncate" title={r.tx.remittance_information.join(' ')}>{txSummary(r.tx)}</span>{/if}
														{:else if r.etat === 'probable' && r.tx}
															{@const doubt = doubtParts(r)}
															<span class="chip {note.numero === leadNote ? 'chip-amber' : 'chip-todo'} flex-none px-1.5 py-0 text-[10px]" title={doubt?.long}>à confirmer</span>
															{#if showPurchase}<span class="meta-xs min-w-0 truncate" title={doubt?.long ?? r.tx.remittance_information.join(' ')}>{txSummary(r.tx)}</span>{/if}
															{#if doubt}<span class="meta-xs flex-none" title={doubt.long}>{doubt.short}</span>{/if}
															<button type="button" class="btn btn-secondary btn-sm flex-none" onclick={() => chooseMatch(r.ligne.id, txKey(r.tx!))}>Confirmer</button>
														{:else}
															<span class="chip {r.etat === 'introuvable' && note.numero === leadNote ? 'chip-amber' : STATUSES[r.etat]!.cls} flex-none px-1.5 py-0 text-[10px]">{STATUSES[r.etat]!.label}</span>
															{#if showPurchase && r.etat === 'indemnite'}<span class="meta-xs">reste un revenu</span>{/if}
														{/if}
														{#if manual && !open}<span class="meta-xs flex-none">· choix manuel</span>{/if}
														{#if showChoice}
															{#if open}
																<select
																	class="input-surface ndf-select cursor-pointer"
																	use:focusOnMount
																	value={choiceValue(r)}
																	aria-label="Rapprochement de la ligne {r.ligne.n}"
																	onchange={(e) => {
																		const v = (e.target as HTMLSelectElement).value;
																		chooseMatch(r.ligne.id, v === '' ? null : v);
																	}}
																>
																	<option value="">Automatique</option>
																	{#each options(r) as t (txKey(t))}
																		<option value={txKey(t)}>{txSummary(t)}</option>
																	{/each}
																	<option value="indemnite">Indemnité (sans achat)</option>
																	<option value="aucune">Pas d'achat CB</option>
																</select>
																<button type="button" class="ndf-tool is-open" onclick={() => (editing = null)}>fermer</button>
															{:else}
																<button type="button" class="ndf-tool" onclick={() => (editing = r.ligne.id)} aria-label="Modifier le rapprochement de la ligne {r.ligne.n}">modifier</button>
															{/if}
														{/if}
													</span>
												</li>
											{/each}
										</ul>
									</div>
								{/each}
							{/snippet}
						</Block>
					{/if}
				{:else if id === 'documents'}
					{#if docRows.length || isInfoPortageConnected()}
						<Block page="portage" {id} defaults={BLOCKS} class="block-tint" style={tintOf('mois')} title="Documents InfoPortage" size="L">
							{#snippet children()}
								<div class="flex flex-wrap items-baseline justify-between gap-2">
									<h2 class="label-xs label-marked"><HeadingMark kind="notes" />Documents InfoPortage</h2>
									<span class="meta-xs">un clic : le PDF et ce que l’app en a lu, côte à côte</span>
									<button type="button" class="btn btn-ghost btn-sm" title="Les 3 dernières fiches de paie et ton attestation de droits ameli dans un seul fichier, pour un propriétaire" onclick={() => void rentalFile()}>Dossier location</button>
									{#if isInfoPortageConnected()}<button type="button" class="btn btn-ghost btn-sm" disabled={infoPortageState.syncing} title="Télécharge tous les mois que le portail InfoPortage garde, puis les importe" onclick={() => void fetchAllDocuments()}>{infoPortageState.syncing ? 'Récupération… (≈ 1 min)' : 'Tout récupérer'}</button>{/if}
								</div>
								<table class="mt-2 w-full text-[12px]">
									<thead>
										<tr class="meta-xs text-left">
											<th class="py-1 font-normal">Paie de</th>
											{#each DOC_COLUMNS as k (k)}<th class="py-1 font-normal">{DOC_LABELS[k][0]!.toUpperCase()}{DOC_LABELS[k].slice(1)}</th>{/each}
										</tr>
									</thead>
									<tbody class="divide-y divide-[var(--border-subtle)]">
										{#each allDocs ? docRows : docRows.slice(0, 6) as r (r.month)}
											<tr>
												<td class="whitespace-nowrap py-1 pr-2">{formatMonth(r.month)}</td>
												{#each DOC_COLUMNS as k (k)}
													{@const cell = r.cells[k]}
													<td class="py-1 pr-2">
														{#if cell}
															<button type="button" class="doc-cell" title="Vérifier : ouvrir le PDF avec les valeurs lues" onclick={() => checkDocument(r.month, cell)}>
																{#if cell.headline}<span class="tabular">{factText(cell.headline)}</span>{:else}<span class="chip chip-amber px-1.5 py-0 text-[10px]">non lu</span>{/if}
																<span class="doc-pdf">PDF</span>
															</button>
														{:else}
															<span class="meta-xs">—</span>
														{/if}
													</td>
												{/each}
											</tr>
										{/each}
									</tbody>
								</table>
								{#if docRows.length > 6}<button type="button" class="ndf-tool mt-1" onclick={() => (allDocs = !allDocs)}>{allDocs ? 'moins' : `voir tout (${docRows.length} mois)`}</button>{/if}
								{#if readFlagsState.list.length}
									<div class="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
										<span class="chip chip-amber px-1.5 py-0 text-[10px]" title={flagReport(readFlagsState.list)}>{readFlagsState.list.length} valeur{readFlagsState.list.length > 1 ? 's' : ''} signalée{readFlagsState.list.length > 1 ? 's' : ''} fausse{readFlagsState.list.length > 1 ? 's' : ''}</span>
										<button type="button" class="ndf-tool" onclick={() => void navigator.clipboard.writeText(flagReport(readFlagsState.list)).then(() => showToast('Rapport copié : colle-le à Claude pour corriger la lecture'))}>copier le rapport</button>
										<button type="button" class="ndf-tool" onclick={clearFlags}>effacer</button>
									</div>
								{/if}
							{/snippet}
						</Block>
					{/if}
				{/if}
			{/each}
		</TileCanvas>
	{/if}
</section>

<style>

	/* Month column kept in view while the table scrolls sideways */
	.colle {
		position: sticky;
		left: 0;
		z-index: 1;
		background-color: var(--surface);
	}
	.ndf-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.25rem 0.5rem;
		padding-bottom: 0.25rem;
		font-size: 13px;
	}
	/* Expense line: stacked in a narrow tile, one row from 34rem of tile width */
	.ligne-ndf {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		grid-template-areas:
			'nature montant'
			'date date'
			'achat achat';
		align-items: center;
		column-gap: 0.75rem;
		row-gap: 0.2rem;
		padding: 0.3rem 0;
	}
	.ndf-achat {
		grid-area: achat;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
	}
	@container (min-width: 34rem) {
		.ligne-ndf {
			grid-template-columns: 3.75rem minmax(6rem, 1fr) 7.5rem minmax(12rem, 1.6fr);
			grid-template-areas: 'date nature montant achat';
		}
		.ndf-achat {
			flex-wrap: nowrap;
		}
	}
	.ndf-date {
		grid-area: date;
	}
	.pro-box {
		border-color: var(--border);
	}
	/* A transfer received is good news: a quiet chip in the gain colour (#469) */
	.chip-received {
		background-color: color-mix(in srgb, var(--gain) 11%, transparent);
		color: color-mix(in srgb, var(--gain) 86%, var(--text));
	}
	/* Something waiting that is not the page's alert: ink in an outline, no colour */
	.chip-todo {
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 32%, transparent);
		color: var(--text);
	}
	.doc-cell {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		border-radius: 4px;
		padding: 0.1rem 0.3rem;
	}
	.doc-cell:hover {
		background-color: var(--surface-hover, rgba(127, 127, 127, 0.08));
	}
	.doc-pdf {
		border: 1px solid var(--hairline);
		border-radius: 4px;
		padding: 0 0.3rem;
		font-size: 10px;
		line-height: 1.5;
		color: var(--text-secondary);
	}
	.ndf-receipt {
		border: 1px solid var(--hairline);
		border-radius: 4px;
		padding: 0 0.3rem;
		font-size: 10px;
		line-height: 1.5;
		color: var(--text-secondary);
	}
	.ndf-receipt:hover {
		color: var(--accent);
		border-color: var(--accent);
	}
	.ndf-nature {
		grid-area: nature;
	}
	.ndf-montant {
		grid-area: montant;
	}
	.ndf-ok {
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1rem;
		height: 1rem;
		border-radius: 9999px;
		color: var(--gain);
		font-weight: 600;
		font-size: 10px;
		line-height: 1;
	}
	.ndf-select {
		max-width: 16rem;
		min-width: 0;
		padding-top: 1px;
		padding-bottom: 1px;
		font-size: 11px;
	}
	/* « modifier » stays faint until the pointer (or the keyboard) is on the row */
	.ndf-tool {
		flex: none;
		color: var(--text-2);
		font-size: 11px;
		cursor: pointer;
		opacity: 0.45;
		transition: opacity var(--motion-fast) ease;
	}
	.ndf-tool:hover {
		color: var(--accent);
		text-decoration: underline;
	}
	.ligne-ndf:hover .ndf-tool,
	.ligne-ndf:focus-within .ndf-tool,
	.ndf-tool.is-open {
		opacity: 1;
	}
	@media (hover: none) {
		.ndf-tool {
			opacity: 0.7;
		}
	}
	/* Month rail of the expense reports */
	.claim-gauge {
		height: 4px;
		border-radius: 2px;
		background-color: var(--border-subtle);
		overflow: hidden;
	}
	.claim-gauge i {
		display: block;
		height: 100%;
		background-color: var(--accent);
	}
	.ndf-rail {
		display: flex;
		align-items: center;
		gap: 2px;
		min-width: 0;
	}
	.ndf-rail-months {
		display: flex;
		gap: 2px;
		max-width: 28rem;
		overflow-x: auto;
		scrollbar-width: none;
	}
	.ndf-rail-chip {
		position: relative;
		flex: none;
		padding: 2px 8px 2px 8px;
		border-radius: 9999px;
		color: var(--text-2);
		font-size: 11px;
		white-space: nowrap;
		cursor: pointer;
		transition:
			background-color var(--motion-fast) ease,
			color var(--motion-fast) ease;
	}
	.ndf-rail-chip:hover {
		background: var(--surface-2);
		color: var(--text);
	}
	.ndf-rail-chip.is-current {
		background: var(--accent);
		color: var(--surface);
		font-weight: 500;
	}
	.ndf-rail-dot {
		display: inline-block;
		width: 6px;
		height: 6px;
		margin-left: 4px;
		border-radius: 9999px;
		background: currentColor;
		opacity: 0.55;
		vertical-align: 1px;
	}
	.ndf-rail-dot.is-lead {
		background: var(--amber);
		opacity: 1;
	}
	.ndf-rail-arrow {
		flex: none;
		width: 1.4rem;
		height: 1.4rem;
		border-radius: 9999px;
		color: var(--text-2);
		font-size: 15px;
		line-height: 1;
		cursor: pointer;
	}
	.ndf-rail-arrow:hover:not(:disabled) {
		background: var(--surface-2);
		color: var(--text);
	}
	.ndf-rail-arrow:disabled {
		opacity: 0.3;
		cursor: default;
	}
	.portage-rules summary {
		font-size: 13px;
	}
	.drop-active {
		outline: 2px dashed var(--accent);
		outline-offset: 6px;
		border-radius: 12px;
	}
	.portal-spin {
		animation: portal-spin 0.9s linear infinite;
	}
	@keyframes portal-spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.portal-spin {
			animation: none;
		}
	}
</style>

<!-- « ⚙ Portage » panel: the import, the tax provision, the Swile cap and how it is counted -->
{#snippet portageActions()}
	<button type="button" class="btn btn-accent btn-sm" disabled={importing} onclick={() => fileInput?.click()}>
		{importing ? 'Lecture des PDF…' : 'Importer des PDF du mois'}
	</button>
	<p class="meta-xs mt-1.5">Compte d'activité, fiche de paie, note de frais : tu peux aussi les glisser directement sur la page.</p>

	<div class="mt-4 space-y-3 text-[13px]">
		<div class="flex items-start justify-between gap-3">
			<div class="min-w-0">
				<p id="portage-provision">Mettre de côté l'impôt pas prélevé</p>
				<p class="meta-xs mt-0.5">L'écart entre le taux prélevé et le taux visé compte en dépense « Impôts » le jour du salaire. Quand la régularisation sera prélevée, exclus-la du budget.</p>
			</div>
			<Switch checked={data.impot?.provision !== false} labelledby="portage-provision" onchange={(on) => setTaxSetting({ provision: on })} />
		</div>
		{#if data.impot?.provision !== false}
			<label class="flex items-center justify-between gap-3">
				<span class="min-w-0">
					<span class="block">Taux visé</span>
					<span class="meta-xs mt-0.5 block">
						{#if data.impot?.taux !== undefined}choisi à la main{:else if targetSource === 'annee'}moyenne de ton année {yearTax?.year} : sa part d’impôt ÷ tes salaires du portage{:else}taux neutre de ton dernier salaire{/if}
					</span>
				</span>
				<span class="flex shrink-0 items-center gap-1.5">
					<input type="text" inputmode="decimal" class="input-surface tabular w-16 text-right" value={rateText} onchange={(e) => onRateChange(e.currentTarget)} aria-label="Taux d'impôt visé (%)" />
					%
				</span>
			</label>
			{#if data.impot?.taux !== undefined}
				<button type="button" class="btn btn-ghost btn-sm" onclick={() => setTaxSetting({ taux: null })}>{yearTax?.portageRate != null ? 'Revenir au taux de l’année' : 'Revenir au taux neutre'}</button>
			{/if}
			{#if provisions.length}
				<p class="meta-xs tabular">{provisions.map((p) => `${formatMonth(p.mois)} ${formatEUR(p.montant)}`).join(' · ')}</p>
			{/if}
		{/if}
		<details class="portage-rules">
			<summary class="cursor-pointer">Comment c'est compté</summary>
			<ul class="meta-xs mt-2 list-disc space-y-1 pl-4">
				<li>Achats CB d'une note de frais : neutralisés dans leur catégorie ; la part du salaire suivant qui les rembourse n'est pas comptée comme revenu.</li>
				<li>Indemnités de télétravail (et leurs régularisations, ex. « Documentation · Régul TT ») : comptées en revenu, sans achat.</li>
				<li>Titres-restaurant : crédit Swile en revenu et repas en Alimentation, chaque mois, d'après la fiche de paie.</li>
				<li>Chèques culture : crédit en revenu, puis chaque dépense notée ici dans sa catégorie.</li>
				<li>Impôt : si le taux prélevé est trop bas, l'écart avec le taux visé est compté en dépense « Impôts » le jour du salaire (provision).</li>
				<li>Rien de tout ça ne touche tes soldes bancaires : ce sont des écritures du budget, marquées « Portage » dans Transactions.</li>
			</ul>
		</details>
	</div>
{/snippet}
