/**
 * The AI's part of the savings plan simulator (#435), shared by the relay (request check, prompt)
 * and the app (table of settings, answer check). The app prices a table of settings with its own
 * rules and sends it with a few facts and the debits to come; the AI only picks a setting and says
 * why. Every figure it may quote is in what it was sent, and the setting it returns is priced again
 * by the app before anything is shown.
 */

export interface PlanAmounts {
	pei: number;
	pereco: number;
}

/** One setting priced by the app (whole euros; null where the app could not tell). */
export interface SavingsAiScenario {
	pei: number;
	pereco: number;
	/** The user's own payment, wired early the next month. */
	virement: number;
	/** Everything placed, entry fees taken off. */
	place: number;
	gain: number | null;
	/** Pay of the month with the setting, and without it. */
	paie: number | null;
	paieSans: number | null;
	/** Tax balance of the year with the setting: > 0 to pay, < 0 refunded. */
	soldeImpot: number | null;
	/** Current accounts once the wire is made. */
	compteApres: number | null;
	/** Turnover left for the pay. */
	resteMois: number | null;
	/** The month cannot give that much. */
	trop: boolean;
}

export interface SavingsAiDeadline {
	date: string;
	libelle: string;
	montant: number;
	sens: 'sortie' | 'entree';
}

export interface SavingsAiRequest {
	question: string;
	aujourdhui: string;
	plafonds: PlanAmounts;
	actuel: PlanAmounts;
	/** Short sentences the app states as known. */
	faits: string[];
	echeances: SavingsAiDeadline[];
	scenarios: SavingsAiScenario[];
}

export interface SavingsAiAnswer {
	reglage: PlanAmounts;
	resume: string;
	raisons: string[];
	attention: string[];
}

export const SAVINGS_AI_STEP = 50;
const MAX_QUESTION = 400;
const MAX_FACTS = 40;
const MAX_DEADLINES = 30;
export const MAX_SCENARIOS = 30;
const MAX_TEXT = 260;

const clean = (s: string, max: number) => s.replace(/[\u0000-\u001f\u007f"«»]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const euro = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 10_000_000 ? Math.round(v) : null);
const amounts = (v: unknown): PlanAmounts | null => {
	const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
	const pei = euro(o.pei);
	const pereco = euro(o.pereco);
	return pei === null || pereco === null || pei < 0 || pereco < 0 ? null : { pei, pereco };
};

/**
 * The settings worth pricing for the AI: on each plan nothing, the most, the current amount and
 * the amounts the app marks (tax balance at zero, bracket left, pay at zero), plus quarters of the
 * PERECO-I ceiling; every pair of them, without doubles, MAX_SCENARIOS at most.
 */
export function scenarioGrid(limits: PlanAmounts, marks: { pei: readonly number[]; pereco: readonly number[] }, current: PlanAmounts): PlanAmounts[] {
	const unique = (values: number[], max: number, keep: number) => [...new Set(values.map((v) => Math.max(0, Math.min(max, Math.round(v)))))].slice(0, keep);
	const pei = unique([0, limits.pei, current.pei, ...marks.pei], limits.pei, 4);
	const quarter = (k: number) => Math.round((limits.pereco * k) / 4 / SAVINGS_AI_STEP) * SAVINGS_AI_STEP;
	const pereco = unique([0, limits.pereco, current.pereco, ...marks.pereco, quarter(1), quarter(2), quarter(3)], limits.pereco, 7);
	return pei.flatMap((a) => pereco.map((b) => ({ pei: a, pereco: b }))).slice(0, MAX_SCENARIOS);
}

/** The request, checked and cleaned; a sentence when it is refused. */
export function parseSavingsAiRequest(raw: string): SavingsAiRequest | string {
	let b: unknown;
	try {
		b = JSON.parse(raw);
	} catch {
		return 'JSON invalide.';
	}
	const o = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
	if (typeof o.question !== 'string' || !o.question.trim() || o.question.length > MAX_QUESTION) return 'Question manquante ou trop longue.';
	if (typeof o.aujourdhui !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.aujourdhui)) return 'Date du jour invalide.';
	const plafonds = amounts(o.plafonds);
	const actuel = amounts(o.actuel);
	if (!plafonds || !actuel) return 'Plafonds ou réglage manquants.';
	const faits = Array.isArray(o.faits) ? o.faits.filter((f): f is string => typeof f === 'string').slice(0, MAX_FACTS).map((f) => clean(f, MAX_TEXT)).filter(Boolean) : [];
	const echeances = Array.isArray(o.echeances)
		? o.echeances.slice(0, MAX_DEADLINES).flatMap((e): SavingsAiDeadline[] => {
				const x = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
				const montant = euro(x.montant);
				return typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date) && typeof x.libelle === 'string' && montant !== null ? [{ date: x.date, libelle: clean(x.libelle, 60), montant, sens: x.sens === 'entree' ? 'entree' : 'sortie' }] : [];
			})
		: [];
	const scenarios = Array.isArray(o.scenarios)
		? o.scenarios.slice(0, MAX_SCENARIOS).flatMap((s): SavingsAiScenario[] => {
				const x = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
				const pair = amounts(x);
				const virement = euro(x.virement);
				const place = euro(x.place);
				if (!pair || virement === null || place === null || pair.pei > plafonds.pei || pair.pereco > plafonds.pereco) return [];
				return [{ ...pair, virement, place, gain: euro(x.gain), paie: euro(x.paie), paieSans: euro(x.paieSans), soldeImpot: euro(x.soldeImpot), compteApres: euro(x.compteApres), resteMois: euro(x.resteMois), trop: x.trop === true }];
			})
		: [];
	if (!scenarios.length) return 'Aucun réglage chiffré.';
	return { question: clean(o.question, MAX_QUESTION), aujourdhui: o.aujourdhui, plafonds, actuel, faits, echeances, scenarios };
}

const cell = (n: number | null) => (n === null ? '?' : String(n));

export function savingsAiPrompt(r: SavingsAiRequest): string {
	const table = r.scenarios
		.map((s) => `pei=${s.pei} pereco=${s.pereco} | virement ${s.virement} | placé ${s.place} | gain ${cell(s.gain)} | paie ${cell(s.paie)} au lieu de ${cell(s.paieSans)} | solde d'impôt ${cell(s.soldeImpot)} | compte après virement ${cell(s.compteApres)} | reste pour la paie ${cell(s.resteMois)}${s.trop ? ' | TROP pour le mois' : ''}`)
		.join('\n');
	const deadlines = r.echeances.map((e) => `- ${e.date} ${e.sens} ${e.montant} € ${e.libelle}`).join('\n') || '- aucune connue';
	return `Tu conseilles l'utilisateur d'une app de budget personnel sur son plan d'épargne salariale (PEI et PERECO-I, en portage salarial). L'abondement qu'il demande est pris sur son chiffre d'affaires du mois, donc sur sa paie ; il vire en plus un tiers de l'abondement de sa poche.

Sa question : « ${r.question} »
Aujourd'hui : ${r.aujourdhui}.

Ce que l'app sait :
${r.faits.map((f) => `- ${f}`).join('\n') || '- rien de plus'}

Ce qui est prévu sur son compte dans les semaines à venir :
${deadlines}

Réglages déjà chiffrés par l'app (euros ; pei et pereco = abondement demandé sur chaque plan ; un solde d'impôt négatif est un remboursement) :
${table}

Réglage actuel : pei=${r.actuel.pei} pereco=${r.actuel.pereco}. Plafonds : pei ≤ ${r.plafonds.pei}, pereco ≤ ${r.plafonds.pereco}.

Choisis le réglage qui répond le mieux à sa question.
- Prends de préférence une ligne du tableau (ses chiffres sont exacts) ; sinon des montants multiples de ${SAVINGS_AI_STEP} dans les plafonds.
- Ne cite que des montants écrits ci-dessus : n'en calcule aucun autre.
- Une ligne « TROP pour le mois » n'est pas faisable ; un compte après virement négatif non plus.
- Regarde ce qui est prévu sur son compte avant le virement, et la paie réduite du mois.
- Si la question ne demande pas un réglage, réponds-y dans "resume" et garde le réglage actuel.
- Tutoie-le, phrases courtes, sans jargon : écris « le PEI » et « le PERECO-I », jamais « pei= » ni « pereco= », et les montants comme « 3 845 € ».

Réponds UNIQUEMENT par un objet JSON compact sur une ligne : {"reglage":{"pei":0,"pereco":0},"resume":"…","raisons":["…"],"attention":["…"]}
"resume" : une phrase, 200 caractères au plus. "raisons" : 2 à 4, chacune avec un chiffre du tableau. "attention" : 0 à 3 points à vérifier avant de donner les consignes.`;
}

/**
 * The AI's answer, checked: a setting of the table (`known`) is kept to the euro, any other amount
 * is brought back within the ceilings on the step; short texts; null when unreadable.
 */
export function readSavingsAiAnswer(text: string, limits: PlanAmounts, known: readonly PlanAmounts[] = []): SavingsAiAnswer | null {
	const m = /\{[\s\S]*\}/.exec(text);
	if (!m) return null;
	let o: Record<string, unknown>;
	try {
		o = JSON.parse(m[0]) as Record<string, unknown>;
	} catch {
		return null;
	}
	const picked = amounts(o.reglage);
	if (!picked || typeof o.resume !== 'string' || !o.resume.trim()) return null;
	const fit = (value: number, max: number) => (value >= Math.floor(max) ? max : Math.round(value / SAVINGS_AI_STEP) * SAVINGS_AI_STEP);
	const row = known.find((k) => Math.round(k.pei) === picked.pei && Math.round(k.pereco) === picked.pereco);
	const exact = (value: number, max: number) => (value >= Math.floor(max) ? max : value);
	const lines = (v: unknown, keep: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => clean(x, MAX_TEXT)).filter(Boolean).slice(0, keep) : []);
	return { reglage: row ? { pei: exact(picked.pei, limits.pei), pereco: exact(picked.pereco, limits.pereco) } : { pei: fit(picked.pei, limits.pei), pereco: fit(picked.pereco, limits.pereco) }, resume: clean(o.resume, MAX_TEXT), raisons: lines(o.raisons, 4), attention: lines(o.attention, 3) };
}
