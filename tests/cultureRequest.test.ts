import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validResalePercent, expectedCreditDate, expiresSoon, monthlyVoucherUse, reminderMail, resalePlan, trackRequest, daysLeftToRequest, inRequestWindow, isCultureAmount, isValidMail, mentionsAmount, parseToolOutput, recipientName, requestStage, requestedMonth, swapAmount } from '../src/lib/cultureRequest.ts';

test('only the four form amounts are accepted', () => {
	for (const ok of [250, 500, 750, 1000]) assert.equal(isCultureAmount(ok), true);
	for (const no of [0, 300, '500', null]) assert.equal(isCultureAmount(no), false);
});

test('the window runs from the 5th to the 15th included', () => {
	assert.deepEqual([4, 5, 15, 16].map(inRequestWindow), [false, true, true, false]);
});

test('the stage follows the window until this month is recorded', () => {
	assert.equal(requestStage('2026-11-04', null), 'hidden');
	assert.equal(requestStage('2026-11-09', null), 'open');
	assert.equal(requestStage('2026-11-16', null), 'hidden');
	assert.equal(requestStage('2026-11-09', { month: '2026-10', amount: 500, sentOn: '2026-10-07', draft: null }), 'open');
	assert.equal(requestStage('2026-11-09', { month: '2026-11', amount: 500, sentOn: '2026-11-07', draft: null }), 'done');
	assert.equal(requestStage('2026-11-20', { month: '2026-11', amount: null, sentOn: null, draft: null }), 'done');
});

test('the vouchers are for the following month, across the new year', () => {
	assert.equal(requestedMonth('2026-11-09'), '2026-12');
	assert.equal(requestedMonth('2026-12-09'), '2027-01');
});

const printed = (signature: string, extra = '') => `PDF : /x/form.pdf\nSignature : ${signature}\n\nÀ : someone@example.org\nObjet : Demande\n\nBonjour,\n\nCi-joint.\n${extra}`;

test('the tool output gives the file and the mail', () => {
	assert.deepEqual(parseToolOutput(printed('ajoutée')), { pdf: '/x/form.pdf', to: 'someone@example.org', subject: 'Demande', body: 'Bonjour,\n\nCi-joint.' });
});

test('the confirmation line of a send stays out of the mail text', () => {
	assert.equal(parseToolOutput(printed('ajoutée', '\nMail envoyé à someone@example.org.\n'))?.body, 'Bonjour,\n\nCi-joint.');
});

test('an unsigned form or a partial output is refused', () => {
	assert.equal(parseToolOutput(printed('absente, à signer à la main')), null);
	assert.equal(parseToolOutput('PDF : /x/form.pdf\n'), null);
});

test('the days left count down to the 15th', () => {
	assert.equal(daysLeftToRequest('2026-11-09'), 6);
	assert.equal(daysLeftToRequest('2026-11-15'), 0);
});

test('a mail needs a one-line subject and a text', () => {
	assert.equal(isValidMail('Demande', 'Bonjour'), true);
	assert.equal(isValidMail('Demande\nBcc: x@example.org', 'Bonjour'), false);
	assert.equal(isValidMail(' ', 'Bonjour'), false);
	assert.equal(isValidMail('Demande', ' '), false);
	assert.equal(isValidMail('Demande', 'x'.repeat(4001)), false);
	assert.equal(isValidMail(1, 'Bonjour'), false);
});

test('the amount is found alone, also with a thousands space', () => {
	assert.equal(mentionsAmount('pour 500 euros', 500), true);
	assert.equal(mentionsAmount('pour 1500 euros', 500), false);
	assert.equal(mentionsAmount('pour 1 000 euros', 1000), true);
	assert.equal(mentionsAmount('pour 1000 euros', 1000), true);
});

test('changing the amount rewrites only its first mention', () => {
	assert.equal(swapAmount('pour 500 euros (500)', 500, 750), 'pour 750 euros (500)');
	assert.equal(swapAmount('pour 1 000 euros', 1000, 250), 'pour 250 euros');
	assert.equal(swapAmount('sans montant', 500, 750), 'sans montant');
});

test('the first name comes from the address', () => {
	assert.equal(recipientName('jane.doe@example.org'), 'Jane');
});

const sent = { month: '2026-11', amount: 500, sentOn: '2026-11-09', draft: null };
const earlier = [{ date: '2026-10-13', montant: 500 }];

test('the credit is expected on its usual day of the requested month', () => {
	assert.equal(expectedCreditDate('2026-11-09', earlier), '2026-12-13');
	assert.equal(expectedCreditDate('2026-11-09', []), '2026-12-20');
	assert.equal(expectedCreditDate('2027-01-09', [{ date: '2026-10-31', montant: 500 }]), '2027-02-28');
});

test('a request goes from waiting to late without a credit', () => {
	assert.deepEqual(trackRequest(sent, earlier, '2026-11-20'), { state: 'waiting', expected: '2026-12-13' });
	assert.deepEqual(trackRequest(sent, earlier, '2026-12-20'), { state: 'waiting', expected: '2026-12-13' });
	assert.deepEqual(trackRequest(sent, earlier, '2026-12-21'), { state: 'late', expected: '2026-12-13' });
});

test('a later credit of the same amount closes the request', () => {
	const credits = [...earlier, { date: '2026-12-12', montant: 500 }];
	assert.deepEqual(trackRequest(sent, credits, '2026-12-14'), { state: 'received', date: '2026-12-12' });
	assert.equal(trackRequest(sent, credits, '2026-12-23'), null);
});

test('another amount or an older credit does not count', () => {
	assert.equal(trackRequest(sent, [{ date: '2026-12-12', montant: 250 }], '2026-12-14')?.state, 'waiting');
	assert.equal(trackRequest(sent, earlier, '2026-11-10')?.state, 'waiting');
});

test('nothing is tracked without a send, or long after', () => {
	assert.equal(trackRequest(null, [], '2026-11-10'), null);
	assert.equal(trackRequest({ ...sent, sentOn: null }, [], '2026-11-10'), null);
	assert.equal(trackRequest(sent, [], '2027-02-01'), null);
});

test('the monthly use needs three complete months after the first', () => {
	const spends = [{ date: '2026-08-20', montant: 999 }, { date: '2026-09-05', montant: 100 }, { date: '2026-10-05', montant: 200 }, { date: '2026-11-05', montant: 300 }, { date: '2026-12-02', montant: 777 }];
	assert.equal(monthlyVoucherUse(spends, '2026-11-20'), null);
	assert.equal(monthlyVoucherUse(spends, '2026-12-20'), 200);
	assert.equal(monthlyVoucherUse([], '2026-12-20'), null);
});

test('an expiry shows from ninety days before it', () => {
	assert.equal(expiresSoon('2027-10-13', '2026-11-09'), false);
	assert.equal(expiresSoon('2026-12-01', '2026-11-09'), true);
	assert.equal(expiresSoon(undefined, '2026-11-09'), false);
});

test('passing vouchers on is compared with the salary they replaced', () => {
	assert.deepEqual(resalePlan(250, 0.52, 0.55), { received: 137.5, gain: 7.5 });
	assert.deepEqual(resalePlan(100, 0.6, 0.55), { received: 55, gain: -5 });
});

test('the reminder greets the recipient and keeps the signature', () => {
	const mail = reminderMail({ to: 'jane.doe@example.org', subject: 'Demande', body: 'Bonjour,\n\nTexte\n\nCordialement,\nJohn SMITH' }, 500, '9 nov.');
	assert.equal(mail.subject, 'Relance - Demande');
	assert.match(mail.body, /^Bonjour Jane,/);
	assert.match(mail.body, /500 euros, envoyée le 9 nov\./);
	assert.match(mail.body, /John SMITH$/);
});

test('the resale price stays a whole percent within its range', () => {
	assert.equal(validResalePercent(62.4, 55), 62);
	assert.equal(validResalePercent(3, 55), 10);
	assert.equal(validResalePercent(140, 55), 100);
	assert.equal(validResalePercent('70', 55), 55);
	assert.equal(validResalePercent(Number.NaN, 55), 55);
});
