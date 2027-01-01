import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { inRequestWindow, parseToolOutput, type CultureFormMail } from '../src/lib/cultureRequest.ts';

/**
 * Culture voucher form (#391), SERVER side. Runs the private tool kept next to the app (outside
 * the published code: it holds the form, the signature, the name and the recipient). A preview
 * stays on this machine; a send goes through Proton Mail Bridge and is refused from a test app.
 */

const run = promisify(execFile);
const TIMEOUT_MS = 60_000;

const tool = () => join(process.env.CHEQUE_TOOLS_DIR ?? join(process.cwd(), '..', 'outils'), 'cheque-culture.sh');
const canSend = () => !process.env.BUDGET_DB_NOM || process.env.BUDGET_DB_NOM === 'principale';

export class CultureFormError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

export const cultureFormStatus = () => ({ available: existsSync(tool()), canSend: canSend() });

async function runTool(amount: number, env: Record<string, string>): Promise<string> {
	if (!existsSync(tool())) throw new CultureFormError(404, 'Outil du formulaire introuvable.');
	try {
		return (await run(tool(), [String(amount)], { env: { ...process.env, ...env }, timeout: TIMEOUT_MS })).stdout;
	} catch (e) {
		const said = String((e as { stderr?: unknown }).stderr ?? '').trim().split('\n').at(-1);
		throw new CultureFormError(502, said || 'Le formulaire n’a pas pu être préparé.');
	}
}

async function thumbnail(pdf: string, dir: string): Promise<string> {
	try {
		await run('pdftoppm', ['-r', '110', '-png', '-singlefile', '-x', '0', '-y', '0', '-W', '909', '-H', '770', pdf, join(dir, 'thumb')], { timeout: 10_000 });
		return (await readFile(join(dir, 'thumb.png'))).toString('base64');
	} catch {
		return '';
	}
}

export async function previewCultureForm(amount: number): Promise<CultureFormMail & { pdf: string; thumb: string }> {
	const dir = await mkdtemp(join(tmpdir(), 'culture-form-'));
	try {
		const out = join(dir, 'form.pdf');
		const parsed = parseToolOutput(await runTool(amount, { OUT: out, ENVOYER: '' }));
		if (!parsed) throw new CultureFormError(502, 'Formulaire non signé : image de signature introuvable.');
		return { to: parsed.to, subject: parsed.subject, body: parsed.body, pdf: (await readFile(out)).toString('base64'), thumb: await thumbnail(out, dir) };
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

let remindedDay: string | null = null;

/** The follow-up mail: no form attached, once a day at most. */
export async function sendCultureReminder(amount: number, mail: { subject: string; body: string }, now: Date = new Date()): Promise<void> {
	if (!canSend()) throw new CultureFormError(403, 'Envoi coupé dans l’app de test.');
	const day = now.toDateString();
	if (remindedDay === day) throw new CultureFormError(409, 'Une relance est déjà partie aujourd’hui.');
	remindedDay = day;
	const dir = await mkdtemp(join(tmpdir(), 'culture-form-'));
	try {
		const stdout = await runTool(amount, { OUT: join(dir, 'form.pdf'), ENVOYER: 'oui', SANS_PJ: 'oui', MAIL_SUBJECT: mail.subject, MAIL_BODY: mail.body });
		if (!stdout.includes('Mail envoyé à ')) throw new CultureFormError(502, 'Le mail n’est pas parti.');
	} catch (e) {
		remindedDay = null;
		throw e;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

let sentMonth: string | null = null;

export async function sendCultureForm(amount: number, mail: { subject: string; body: string }, now: Date = new Date()): Promise<void> {
	if (!canSend()) throw new CultureFormError(403, 'Envoi coupé dans l’app de test.');
	if (!inRequestWindow(now.getDate())) throw new CultureFormError(409, 'La demande se fait entre le 5 et le 15 du mois.');
	const month = `${now.getFullYear()}-${now.getMonth() + 1}`;
	if (sentMonth === month) throw new CultureFormError(409, 'La demande de ce mois est déjà partie.');
	sentMonth = month;
	try {
		const stdout = await runTool(amount, { ENVOYER: 'oui', MAIL_SUBJECT: mail.subject, MAIL_BODY: mail.body });
		if (!stdout.includes('Mail envoyé à ')) throw new CultureFormError(502, 'Le mail n’est pas parti.');
	} catch (e) {
		sentMonth = null;
		throw e;
	}
}
