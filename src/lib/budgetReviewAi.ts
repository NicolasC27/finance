/**
 * The AI's part of the « Bilan » (Analyse IA page), shared by the relay (request check, prompt)
 * and the app (answer check). The app computes every figure — averages, points to watch, ten-year
 * paths per split of the savings — and sends them as short sentences; the AI only reads them and
 * says what matters first. A sentence of its answer quoting an amount that was not sent is dropped.
 */

import type { Review, ReviewInput } from './budgetReview';

export interface ReviewAiScenario {
	id: string;
	label: string;
	livret: number;
	actions: number;
	crypto: number;
	/** Net worth in ten years, today's euros: central case and range. */
	central: number;
	bas: number;
	haut: number;
}

export interface ReviewAiRequest {
	aujourdhui: string;
	/** What the app states as known, one fact per sentence. */
	faits: string[];
	/** Points the app raised from its own thresholds. */
	points: string[];
	hypotheses: string[];
	scenarios: ReviewAiScenario[];
}

export interface ReviewAiAnswer {
	resume: string;
	depenses: string[];
	epargne: string[];
	placements: string[];
	attention: string[];
	priorites: string[];
	/** The split the AI finds most consistent with the figures, among those sent; null when it does not choose. */
	scenario: string | null;
}

const MAX_FACTS = 60;
const MAX_POINTS = 20;
const MAX_HYPOTHESES = 10;
const MAX_SCENARIOS = 8;
const MAX_TEXT = 320;
const MAX_LINES = 4;
/** Amounts below this are not checked against the request: small counts and percentages are free. */
const CHECKED_FROM = 100;
/** Years ahead the paths run: those year numbers may be written freely. */
const HORIZON_YEARS = 10;

const clean = (s: string, max: number) => s.replace(/[\u0000-\u001f\u007f"«»]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const euro = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 100_000_000 ? Math.round(v) : null);
const share = (v: unknown): number | null => (typeof v === 'number' && v >= 0 && v <= 100 ? Math.round(v) : null);
const sentences = (v: unknown, keep: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => clean(x, MAX_TEXT)).filter(Boolean).slice(0, keep) : []);

/** An amount the way the request writes it: whole euros, « 3 845 € ». */
export const plainEuros = (n: number): string => `${Math.round(n).toLocaleString('fr-FR')} €`;

/** What the app states as known, one fact per sentence, from the inputs and the reading of the review. */
export function reviewFacts(input: ReviewInput, review: Review, netWorth: number): string[] {
	const e = plainEuros;
	const facts = [
		`Revenus moyens : ${e(input.income)} par mois, sur ${input.months} mois complets.`,
		`Dépenses moyennes : ${e(input.expenses)} par mois.`,
		`Mis de côté : ${e(review.saved)} par mois${review.savedPct === null ? '' : `, soit ${review.savedPct} % des revenus`}.`,
		`Dépenses habituelles, mois exceptionnels écrêtés : ${e(input.usualSpending)} par mois.`,
		`Patrimoine net : ${e(netWorth)}.`,
		`Comptes courants : ${e(input.cash)}. Livrets : ${e(input.savings)}. Crypto : ${e(input.crypto)}. Épargne salariale, bloquée : ${e(input.locked)}.`,
		review.cushionMonths === null ? 'Coussin de sécurité : non calculable.' : `Coussin de sécurité : ${review.cushionMonths} mois de dépenses sur comptes et livrets, pour une cible de ${input.cushion.min} à ${input.cushion.max} mois.`,
		`Taux du livret réglementé : ${input.savingsRate} %. Inflation de long terme retenue : ${input.inflation} %.`
	];
	for (const d of input.debts) if (d.owed > 0) facts.push(`${d.label} : ${e(d.owed)} restant dû${d.rate === null ? ', taux inconnu' : `, taux ${d.rate} %`}, mensualité ${e(d.payment)}.`);
	for (const c of review.top) facts.push(`Catégorie ${c.label} : ${e(c.monthly)} par mois${c.sharePct === null ? '' : ` (${c.sharePct} % des revenus)`}, ${e(c.recent)} sur les 3 derniers mois.`);
	return facts;
}

/** Whole numbers written in a text, thousands separators removed (« 3 845 € » → 3845). */
export function numbersIn(text: string): number[] {
	return (text.match(/\d{1,3}(?:[   ]\d{3})+|\d+/g) ?? []).map((n) => Number(n.replace(/\D/g, ''))).filter((n) => Number.isFinite(n));
}

/** The request, checked and cleaned; a sentence when it is refused. */
export function parseReviewAiRequest(raw: string): ReviewAiRequest | string {
	let b: unknown;
	try {
		b = JSON.parse(raw);
	} catch {
		return 'JSON invalide.';
	}
	const o = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
	if (typeof o.aujourdhui !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.aujourdhui)) return 'Date du jour invalide.';
	const faits = sentences(o.faits, MAX_FACTS);
	if (!faits.length) return 'Aucun chiffre à lire.';
	const scenarios = Array.isArray(o.scenarios)
		? o.scenarios.slice(0, MAX_SCENARIOS).flatMap((s): ReviewAiScenario[] => {
				const x = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
				const [livret, actions, crypto, central, bas, haut] = [share(x.livret), share(x.actions), share(x.crypto), euro(x.central), euro(x.bas), euro(x.haut)];
				if (typeof x.id !== 'string' || !/^[a-z0-9-]{1,24}$/.test(x.id) || typeof x.label !== 'string' || livret === null || actions === null || crypto === null || central === null || bas === null || haut === null) return [];
				return [{ id: x.id, label: clean(x.label, 40), livret, actions, crypto, central, bas, haut }];
			})
		: [];
	return { aujourdhui: o.aujourdhui, faits, points: sentences(o.points, MAX_POINTS), hypotheses: sentences(o.hypotheses, MAX_HYPOTHESES), scenarios };
}

export function reviewAiPrompt(r: ReviewAiRequest): string {
	const list = (lines: string[]) => lines.map((l) => `- ${l}`).join('\n') || '- rien';
	const table = r.scenarios.map((s) => `${s.id} (${s.label}) : ${s.livret} % livret, ${s.actions} % actions, ${s.crypto} % crypto → ${s.central} € dans 10 ans, entre ${s.bas} € et ${s.haut} €`).join('\n') || 'aucun';
	return `Tu lis le bilan financier d'un particulier, calculé par son app de budget à partir de ses relevés. Tu ne vois que les chiffres ci-dessous. Tu n'es pas conseiller financier : tu expliques ce que disent ses chiffres et dans quel ordre regarder les choses.

Aujourd'hui : ${r.aujourdhui}.

Ce que l'app a calculé (euros, moyennes par mois sauf mention contraire) :
${list(r.faits)}

Points que l'app a relevés avec ses propres seuils :
${list(r.points)}

Où irait son patrimoine net dans 10 ans (euros d'aujourd'hui) selon la répartition de son épargne mensuelle :
${table}

Hypothèses de ces courbes (des hypothèses, pas des prévisions) :
${list(r.hypotheses)}

Écris sa lecture :
- "resume" : l'essentiel en une ou deux phrases.
- "depenses" : dépense-t-il trop ? Appuie-toi sur le rapport dépenses / revenus et sur les catégories qui pèsent ou qui dérivent.
- "epargne" : combien il met de côté et ce que ça donne.
- "placements" : ce que les répartitions changent à 10 ans et ce que chacune suppose (durée, risque de baisse, argent disponible ou non). Rappelle l'ordre habituel : coussin de sécurité, puis crédits chers, puis long terme.
- "attention" : ce à quoi il doit faire attention.
- "priorites" : 1 à 3 actions concrètes, dans l'ordre, chacune faisable ce mois-ci.
- "scenario" : l'identifiant de la répartition la plus cohérente avec ses chiffres, ou null si rien ne permet de trancher.

Règles :
- Ne cite que des montants écrits ci-dessus : n'en calcule aucun autre. Les pourcentages écrits ci-dessus sont permis.
- Ne nomme aucun produit, fonds, courtier, plateforme, action ni cryptomonnaie. Reste au niveau « livret », « actions », « crypto ».
- Ne promets aucun rendement : parle de fourchettes et d'hypothèses.
- Tutoie-le, phrases courtes, sans jargon, montants écrits comme « 3 845 € ».

Réponds UNIQUEMENT par un objet JSON compact sur une ligne : {"resume":"…","depenses":["…"],"epargne":["…"],"placements":["…"],"attention":["…"],"priorites":["…"],"scenario":"…"}
Chaque liste : 1 à ${MAX_LINES} phrases de ${MAX_TEXT} caractères au plus.`;
}

/**
 * The AI's answer, checked: short texts, a scenario among those sent, and every sentence quoting an
 * amount the request does not contain is dropped. Null when unreadable or when the summary itself
 * quotes an unknown amount.
 */
export function readReviewAiAnswer(text: string, request: ReviewAiRequest): ReviewAiAnswer | null {
	const m = /\{[\s\S]*\}/.exec(text);
	if (!m) return null;
	let o: Record<string, unknown>;
	try {
		o = JSON.parse(m[0]) as Record<string, unknown>;
	} catch {
		return null;
	}
	if (typeof o.resume !== 'string' || !o.resume.trim()) return null;
	const known = new Set<number>([...request.faits, ...request.points, ...request.hypotheses].flatMap(numbersIn));
	for (const s of request.scenarios) for (const n of [s.central, s.bas, s.haut]) known.add(Math.abs(n));
	const year = Number(request.aujourdhui.slice(0, 4));
	for (let y = year - 1; y <= year + HORIZON_YEARS; y++) known.add(y);
	const sound = (line: string) => numbersIn(line).every((n) => n < CHECKED_FROM || known.has(n));
	const lines = (v: unknown) => sentences(v, MAX_LINES).filter(sound);
	const resume = clean(o.resume, MAX_TEXT);
	if (!sound(resume)) return null;
	return {
		resume,
		depenses: lines(o.depenses),
		epargne: lines(o.epargne),
		placements: lines(o.placements),
		attention: lines(o.attention),
		priorites: lines(o.priorites).slice(0, 3),
		scenario: typeof o.scenario === 'string' && request.scenarios.some((s) => s.id === o.scenario) ? o.scenario : null
	};
}
