import { relayConfig } from './quickEntry.svelte';
import { readSavingsAiAnswer, type SavingsAiAnswer, type SavingsAiRequest } from './savingsAi';

/**
 * « Demander à l'IA » in the savings plan simulator (#435), in the browser: one question at a time
 * to the local relay, which runs Claude on the user's subscription. The answer is checked again
 * here before it is shown; nothing is applied until the user clicks.
 */

const TIMEOUT_MS = 100_000;
const BUSY_RETRIES = 3;
const BUSY_WAIT_MS = 2500;

export const savingsAiState = $state({
	asking: false,
	error: '',
	/** Question the answer shown replies to. */
	asked: '',
	answer: null as SavingsAiAnswer | null
});

let controller: AbortController | null = null;

/** True when the relay address and token are set (Analyse IA page). */
export const savingsAiReady = (): boolean => relayConfig() !== null;

export function clearSavingsAi(): void {
	controller?.abort();
	controller = null;
	Object.assign(savingsAiState, { asking: false, error: '', asked: '', answer: null });
}

/** Sends the question with the settings the app has priced; the answer lands in `savingsAiState`. */
export async function askSavingsAi(request: SavingsAiRequest): Promise<void> {
	const r = relayConfig();
	if (!r) {
		savingsAiState.error = 'Relais IA non configuré : ouvre la page Analyse IA pour le brancher.';
		return;
	}
	controller?.abort();
	const mine = new AbortController();
	controller = mine;
	Object.assign(savingsAiState, { asking: true, error: '', asked: request.question, answer: null });
	try {
		const signal = AbortSignal.any([mine.signal, AbortSignal.timeout(TIMEOUT_MS)]);
		const post = () => fetch(`${r.url}/epargne`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ia-token': r.token }, body: JSON.stringify(request), signal });
		let res = await post();
		for (let i = 0; res.status === 409 && i < BUSY_RETRIES && controller === mine; i++) {
			await new Promise((ok) => setTimeout(ok, BUSY_WAIT_MS));
			if (controller !== mine) return;
			res = await post();
		}
		const body = (await res.json().catch(() => ({}))) as { error?: string };
		if (controller !== mine) return;
		if (!res.ok) {
			savingsAiState.error = res.status === 409 ? 'L’IA est occupée par une autre demande : réessaie dans un instant.' : res.status === 401 ? 'Jeton du relais IA refusé : vérifie-le sur la page Analyse IA.' : body.error ? `L’IA n’a pas pu répondre : ${body.error}` : 'L’IA n’a pas pu répondre.';
			return;
		}
		const answer = readSavingsAiAnswer(JSON.stringify(body), request.plafonds, request.scenarios);
		if (!answer) {
			savingsAiState.error = 'Réponse de l’IA illisible.';
			return;
		}
		savingsAiState.answer = answer;
	} catch {
		if (controller === mine && !mine.signal.aborted) savingsAiState.error = 'Relais IA injoignable ou trop lent.';
	} finally {
		if (controller === mine) {
			savingsAiState.asking = false;
			controller = null;
		}
	}
}
