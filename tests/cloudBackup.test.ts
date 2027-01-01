import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isEncryptedBackup, isValidTarget, rcloneRemotes, staleCopies, uploadBackup } from '../server/cloudBackup';

const ENC = JSON.stringify({ app: 'budget', version: 1, enc: 'AES-GCM', kdf: 'PBKDF2-SHA256', iterations: 310000, salt: 's', iv: 'i', exportedAt: '2026-11-05', data: 'xyz' });

test('targets: a remote and a relative folder only', () => {
	assert.equal(isValidTarget('gdrive:Budget'), true);
	assert.equal(isValidTarget('onedrive:Sauvegardes/Budget 2026'), true);
	assert.equal(isValidTarget('gdrive:'), true);
	assert.equal(isValidTarget('/tmp/x'), false);
	assert.equal(isValidTarget('gdrive:../etc'), false);
	assert.equal(isValidTarget('gdrive:/abs'), false);
	assert.equal(isValidTarget('--config=x:y'), false);
});

test('only the encrypted backup may leave; plain data refused', () => {
	assert.equal(isEncryptedBackup(ENC), true);
	assert.equal(isEncryptedBackup(JSON.stringify({ app: 'budget', data: { 'budget:imported-txs': '[]' } })), false);
	assert.equal(isEncryptedBackup(JSON.stringify({ ...JSON.parse(ENC), plain: 'x' })), false);
	assert.equal(isEncryptedBackup('nope'), false);
});

test('rotation keeps the 7 newest daily copies', () => {
	const names = ['budget-sauvegarde.enc.json', 'autre.txt', ...Array.from({ length: 9 }, (_, i) => `budget-sauvegarde-2026-10-${String(20 + i).padStart(2, '0')}.enc.json`)];
	assert.deepEqual(staleCopies(names), ['budget-sauvegarde-2026-10-20.enc.json', 'budget-sauvegarde-2026-10-21.enc.json']);
});

test('upload: latest, day copy, listing, old copies deleted; refusals before rclone runs', async () => {
	const calls: string[][] = [];
	const run = async (args: string[]) => {
		calls.push(args);
		return args[0] === 'lsf' ? Array.from({ length: 8 }, (_, i) => `budget-sauvegarde-2026-11-0${i + 1}.enc.json`).join('\n') : '';
	};
	await uploadBackup('gdrive:Budget', ENC, '2026-11-08', run);
	assert.deepEqual(calls.map((c) => [c[0], c[c.length - 1]]), [
		['copyto', 'gdrive:Budget/budget-sauvegarde.enc.json'],
		['copyto', 'gdrive:Budget/budget-sauvegarde-2026-11-08.enc.json'],
		['lsf', 'gdrive:Budget/'],
		['deletefile', 'gdrive:Budget/budget-sauvegarde-2026-11-01.enc.json']
	]);
	await assert.rejects(uploadBackup('gdrive:Budget', '{"app":"budget","data":{}}', '2026-11-08', run), /chiffrée/);
	await assert.rejects(uploadBackup('/tmp', ENC, '2026-11-08', run), /Destination/);
	assert.deepEqual(await rcloneRemotes(async () => 'gdrive:\nonedrive:\n'), { installed: true, remotes: ['gdrive:', 'onedrive:'] });
	assert.deepEqual(await rcloneRemotes(async () => { throw new Error('spawn rclone ENOENT'); }), { installed: false, remotes: [] });
});

test('restore check: the cloud copy is read back and must be an encrypted backup', async () => {
	const { readCloudBackup } = await import('../server/cloudBackup');
	const seen: string[][] = [];
	assert.equal(await readCloudBackup('gdrive:Budget', async (a) => (seen.push(a), ENC)), ENC);
	assert.deepEqual(seen, [['cat', 'gdrive:Budget/budget-sauvegarde.enc.json']]);
	await assert.rejects(readCloudBackup('gdrive:Budget', async () => '{"app":"budget","data":{}}'), /chiffrée/);
	await assert.rejects(readCloudBackup('../x', async () => ENC), /invalide/);
});
