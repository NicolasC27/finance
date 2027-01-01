import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Copy of the encrypted automatic backup to a cloud drive (#290) through rclone, installed and
 * configured by the user (Google Drive, OneDrive, Dropbox…: the sign-in happens in `rclone config`,
 * never in the app). Only the passphrase-encrypted file is accepted: the latest one plus one per
 * day, the 7 newest days kept. rclone runs without a shell, on a checked target.
 */

const TIMEOUT_MS = 120_000;
export const KEEP_DAYS = 7;
const LATEST = 'budget-sauvegarde.enc.json';
const DAILY = /^budget-sauvegarde-(\d{4}-\d{2}-\d{2})\.enc\.json$/;
export const SETTINGS_NAME = 'backup/cloud.json';
const MAX_BACKUP = 200 * 1024 * 1024;

export interface CloudSettings {
	target?: string;
	lastAt?: string;
	lastError?: string;
}

/** `remote:folder` of rclone (a configured remote, a relative folder without « .. »). */
export function isValidTarget(t: unknown): t is string {
	if (typeof t !== 'string' || t.length > 160) return false;
	const m = /^([A-Za-z0-9_][A-Za-z0-9_ .-]{0,40}):([A-Za-z0-9_ ./-]{0,120})$/.exec(t);
	return !!m && !m[2]!.split('/').some((p) => p === '..' || p === '.') && !m[2]!.startsWith('/');
}

const joinTarget = (target: string, name: string) => (target.endsWith(':') || target.endsWith('/') ? `${target}${name}` : `${target}/${name}`);

/** The file is the app's encrypted backup, nothing readable. */
export function isEncryptedBackup(text: string): boolean {
	try {
		const v = JSON.parse(text) as Record<string, unknown>;
		return v.app === 'budget' && v.enc === 'AES-GCM' && v.kdf === 'PBKDF2-SHA256' && typeof v.data === 'string' && typeof v.iv === 'string' && typeof v.salt === 'string' && Object.keys(v).every((k) => ['app', 'version', 'enc', 'kdf', 'iterations', 'salt', 'iv', 'exportedAt', 'data'].includes(k));
	} catch {
		return false;
	}
}

/** Daily copies to delete: all but the KEEP_DAYS newest. */
export function staleCopies(names: readonly string[]): string[] {
	const daily = names.filter((n) => DAILY.test(n)).sort();
	return daily.slice(0, Math.max(0, daily.length - KEEP_DAYS));
}

export type Run = (args: string[]) => Promise<string>;

export const runRclone: Run = (args) =>
	new Promise((resolve, reject) =>
		execFile('rclone', args, { timeout: TIMEOUT_MS, maxBuffer: MAX_BACKUP + 1024 * 1024 }, (err, stdout, stderr) => {
			if (err) reject(new Error((stderr || err.message).trim().split('\n').pop()?.replace(/^\S+ \S+ (ERROR|NOTICE) ?: ?/, '') || 'rclone a échoué'));
			else resolve(stdout);
		})
	);

/** Whether rclone is there and its configured remotes. */
export async function rcloneRemotes(run: Run = runRclone): Promise<{ installed: boolean; remotes: string[] }> {
	try {
		const out = await run(['listremotes']);
		return { installed: true, remotes: out.split('\n').map((l) => l.trim()).filter((l) => /^[^\s]+:$/.test(l)) };
	} catch (e) {
		return { installed: !/ENOENT|not found/i.test(String((e as Error).message)), remotes: [] };
	}
}

/** Sends the encrypted backup: latest file, the day's copy, then the old copies removed. */
export async function uploadBackup(target: string, content: string, day: string, run: Run = runRclone): Promise<void> {
	if (!isValidTarget(target)) throw new Error('Destination rclone invalide (forme attendue : remote:dossier).');
	if (content.length > MAX_BACKUP || !isEncryptedBackup(content)) throw new Error('Seule la sauvegarde chiffrée peut partir dans le cloud.');
	if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Jour invalide.');
	const file = join(tmpdir(), `budget-cloud-${randomBytes(8).toString('hex')}.enc.json`);
	await writeFile(file, content, { mode: 0o600 });
	try {
		await run(['copyto', file, joinTarget(target, LATEST)]);
		await run(['copyto', file, joinTarget(target, `budget-sauvegarde-${day}.enc.json`)]);
		const listed = await run(['lsf', '--files-only', target.endsWith(':') ? target : `${target}/`]).catch(() => '');
		for (const name of staleCopies(listed.split('\n').map((l) => l.trim()))) await run(['deletefile', joinTarget(target, name)]);
	} finally {
		await rm(file, { force: true });
	}
}

/** The latest encrypted backup read back from the cloud (#295), checked before it is handed over. */
export async function readCloudBackup(target: string, run: Run = runRclone): Promise<string> {
	if (!isValidTarget(target)) throw new Error('Destination rclone invalide.');
	const content = await run(['cat', joinTarget(target, LATEST)]);
	if (!isEncryptedBackup(content)) throw new Error('La copie du cloud n’est pas une sauvegarde chiffrée de l’app.');
	return content;
}
