import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { biavArgs, nirHint, parseBiavOutput, validNir, type BiavInput, type BiavMail } from '../src/lib/biav.ts';
import { deleteSecret, readSecret, writeSecret } from './trousseau.ts';

/**
 * AXA payment form 42d (#480), SERVER side. Runs the private tool kept next to the app (outside the
 * published code: it holds the form, the signature, the name and the recipient). A preview stays on
 * this machine; a send goes through Proton Mail Bridge, once a day at most, and is refused from a test app.
 * The social security number goes to the tool through its environment, never its command line.
 */

const run = promisify(execFile);
const TIMEOUT_MS = 60_000;

const tool = () => join(process.env.CHEQUE_TOOLS_DIR ?? join(process.cwd(), '..', 'outils'), 'biav.py');
const canSend = () => !process.env.BUDGET_DB_NOM || process.env.BUDGET_DB_NOM === 'principale';

export class SavingsFormError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

/** The social security number (#481): one keyring entry per database, read only here, never sent to the browser. */
const nirEntry = () => ({ secret: 'numero-secu', espace: process.env.BUDGET_DB_NOM ?? 'principale' });

async function storedNir(): Promise<string | null> {
	const v = await readSecret(nirEntry());
	return v && validNir(v) ? v : null;
}

export async function savingsFormStatus() {
	const nir = await storedNir().catch(() => null);
	return { available: existsSync(tool()), canSend: canSend(), nir: nir ? nirHint(nir) : null };
}

/** Saves the number after checking its key; returns the hint the browser may show. */
export async function saveNir(raw: unknown): Promise<string> {
	const nir = typeof raw === 'string' ? validNir(raw) : null;
	if (!nir) throw new SavingsFormError(400, 'Numéro de sécurité sociale invalide : 13 chiffres, ou 15 avec la clé.');
	await writeSecret('Budget FinTech — n° de sécurité sociale (bulletin AXA 42d)', nirEntry(), nir);
	return nirHint(nir);
}

export const forgetNir = (): Promise<void> => deleteSecret(nirEntry());

async function runTool(input: BiavInput, extra: string[]): Promise<string> {
	if (!existsSync(tool())) throw new SavingsFormError(404, 'Outil du bulletin introuvable.');
	const built = biavArgs(input);
	if ('error' in built) throw new SavingsFormError(400, built.error);
	try {
		const nir = await storedNir().catch(() => null);
		const env = { ...process.env, ...(nir ? { BIAV_NIR: nir } : {}) };
		return (await run('python3', ['-I', tool(), ...built.args, ...extra], { timeout: TIMEOUT_MS, env })).stdout;
	} catch (e) {
		const said = String((e as { stderr?: unknown }).stderr ?? '').trim().split('\n').at(-1);
		throw new SavingsFormError(502, said || 'Le bulletin n’a pas pu être préparé.');
	}
}

async function thumbnail(pdf: string, dir: string): Promise<string> {
	try {
		await run('pdftoppm', ['-r', '60', '-png', '-singlefile', '-f', '2', '-l', '2', pdf, join(dir, 'thumb')], { timeout: 10_000 });
		return (await readFile(join(dir, 'thumb.png'))).toString('base64');
	} catch {
		return '';
	}
}

export async function previewSavingsForm(input: BiavInput): Promise<BiavMail & { pdf: string; thumb: string }> {
	const dir = await mkdtemp(join(tmpdir(), 'biav-'));
	try {
		const out = join(dir, 'bulletin.pdf');
		const parsed = parseBiavOutput(await runTool(input, [`--sortie=${out}`]));
		if (!parsed) throw new SavingsFormError(502, 'Bulletin non signé : image de signature introuvable.');
		const { pdf: _path, ...mail } = parsed;
		return { ...mail, pdf: (await readFile(out)).toString('base64'), thumb: await thumbnail(out, dir) };
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

let sentDay: string | null = null;

export async function sendSavingsForm(input: BiavInput, mail: { subject: string; body: string }, now: Date = new Date()): Promise<void> {
	if (!canSend()) throw new SavingsFormError(403, 'Envoi coupé dans l’app de test.');
	const day = now.toDateString();
	if (sentDay === day) throw new SavingsFormError(409, 'Un bulletin est déjà parti aujourd’hui.');
	sentDay = day;
	const dir = await mkdtemp(join(tmpdir(), 'biav-'));
	try {
		const stdout = await runTool(input, [`--sortie=${join(dir, 'bulletin.pdf')}`, `--objet=${mail.subject}`, `--message=${mail.body}`, '--envoyer']);
		if (!stdout.includes('Mail envoyé à ')) throw new SavingsFormError(502, 'Le mail n’est pas parti.');
	} catch (e) {
		sentDay = null;
		throw e;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
