import { test } from 'node:test';
import assert from 'node:assert/strict';
import { biavArgs, cleanField, missingFields, nirHint, parseBiavOutput, validAdherent, validNir } from '../src/lib/biav';

test('coordinates: values that do not fit the form are refused', () => {
	assert.equal(cleanField('cp', '75011'), '75011');
	assert.equal(cleanField('cp', '7501'), null);
	assert.equal(cleanField('tel', '+33 6 12 34 56 78'), '0612345678');
	assert.equal(cleanField('tel', '06 12'), null);
	assert.equal(cleanField('email', 'a@b.fr'), 'a@b.fr');
	assert.equal(cleanField('email', 'ab.fr'), null);
	assert.equal(cleanField('naissance', '1990-02-01'), '1990-02-01');
	assert.equal(cleanField('adresse', '  1   rue  Test '), '1 rue Test');
	assert.equal(cleanField('ville', 'Ville ☃'), null);
	assert.equal(cleanField('ville', ''), '');
	assert.equal(cleanField('adresse', '1 rue de l’Œuvre'), "1 rue de l'OEuvre");
});

test('stored coordinates: unknown keys and bad values are dropped', () => {
	assert.deepEqual(validAdherent({ civilite: 'M', cp: '123', ville: 'Lyon', nir: '1' }), { civilite: 'M', ville: 'Lyon' });
	assert.equal(validAdherent(null), undefined);
	assert.equal(validAdherent({}), undefined);
});

test('missing fields follow the form order', () => {
	assert.deepEqual(missingFields({ naissance: '1990-01-01', lieu: 'X', adresse: 'Y', cp: '75000', ville: 'Z', pays: 'France', email: 'a@b.fr', tel: '0600000000' }), ['Fait à']);
	assert.equal(missingFields(undefined).length, 8);
	assert.ok(!missingFields(undefined).includes('Pays'));
});

test('tool arguments: plans with an amount, their fund, the dates in French order', () => {
	const r = biavArgs({ amounts: { pei: 0, pereco: 1000.5 }, funds: { pei: 'monetaire', pereco: 'tempere-solidaire' }, adherent: { civilite: 'Mme', naissance: '1990-02-01', cp: '75000', faitA: 'Paris' }, today: '2026-11-24', entry: '2026-08-03' });
	assert.ok('args' in r);
	assert.deepEqual(r.args, ['--pereco=1000.50', '--fonds-pereco=tempere-solidaire', '--date=24/11/2026', '--entree=03/08/2026', '--civilite=Mme', '--naissance=01/02/1990', '--cp=75000', '--fait-a=Paris']);
});

test('tool arguments: nothing to report, unknown fund, horizon grid on the PEI', () => {
	assert.ok('error' in biavArgs({ amounts: { pei: 0, pereco: 0 }, funds: { pei: 'monetaire', pereco: 'monetaire' }, adherent: undefined, today: '2026-11-24' }));
	assert.ok('error' in biavArgs({ amounts: { pei: 10, pereco: 0 }, funds: { pei: 'inconnu', pereco: 'monetaire' }, adherent: undefined, today: '2026-11-24' }));
	assert.ok('error' in biavArgs({ amounts: { pei: 10, pereco: 0 }, funds: { pei: 'horizon-equilibre', pereco: 'monetaire' }, adherent: undefined, today: '2026-11-24' }));
});

test('tool output: pdf, mail and the fields left by hand', () => {
	const out = ['PDF : /tmp/x.pdf', 'Signature : ajoutée', 'À écrire à la main : n° de sécurité sociale, fait à', '', 'À : rh@example.org', 'Objet : Bulletin', '', 'Bonjour,', 'Texte.'].join('\n');
	assert.deepEqual(parseBiavOutput(out), { pdf: '/tmp/x.pdf', to: 'rh@example.org', subject: 'Bulletin', body: 'Bonjour,\nTexte.', byHand: ['n° de sécurité sociale', 'fait à'] });
	assert.equal(parseBiavOutput(out.replace('ajoutée', 'absente, à signer à la main')), null);
});

test('social security number: key checked, Corsica handled, spaces allowed', () => {
	const body = '1900275123456';
	const key = String(97 - Number(BigInt(body) % 97n)).padStart(2, '0');
	assert.equal(validNir(`1 90 02 75 123 456 ${key}`), body + key);
	assert.equal(validNir(body + (key === '01' ? '02' : '01')), null);
	const corsica = '190022A123456';
	const ck = String(97 - Number(BigInt(corsica.replace('2A', '19')) % 97n)).padStart(2, '0');
	assert.equal(validNir(corsica + ck), corsica + ck);
	assert.equal(validNir('123'), null);
	assert.equal(validNir('1 90 02 75 123 456'), body);
	assert.equal(validNir('190027512345'), null);
	assert.equal(nirHint(body + key), `se termine par ${key}`);
});
