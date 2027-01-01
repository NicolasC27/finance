import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeHtml, isLoginPage, parseLoginForm, portalLinks, tagAttributes } from '../src/lib/infoportageForm';

/** InfoPortage portal pages (#244): the login form read from the page, the login page detected, the links sorted. */

const LOGIN_PAGE = `<html><head><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1"><title>Connexion</title></head><body>
<form method="post" class="contentform4login" action="../../common/forms/forms.service.php?id=6aea0cc590b3d" data-form-id="6aea0cc590b3d" id="FormLogin"><input type="hidden" name="form_name" value="FormLogin">
<table><tr id="tr_login"><td><input size="25" type="text" name="login"
	id="id_login" class="inputreq inputbig" value=""
 autocapitalize="none"  tabindex="1" /></td></tr><tr id="tr_password"><td><input size="25" class="inputreq inputbig" id="id_password" type="password" name="password"  tabindex="2" />
<button type='button' id='btn_toggle_password' onclick="togglePasswordVisibilityWithIcon('id_password', this); return false;">x</button>
<a href="#" onclick="openMochaModal('popup_pwd/?lang=fr_FR','',425,400,true);" class='loginForgotPwd'>Mot de passe oublié ?</a></td></tr>
<tr id="tr_sublogin"><td><input type="submit" class="btn btn-dark mt-3" name="sublogin" id="id_sublogin" value="Se connecter"  tabindex="3" ></td></tr>
<tr id="tr_lang"><td><input id="id_lang" type="hidden" name="lang" value="fr_FR"></td></tr></table></form></body></html>`;

test('login form: action resolved against the page, hidden fields, login, password and submit names', () => {
	assert.deepEqual(parseLoginForm(LOGIN_PAGE, 'https://infoportage.vsportage.com/common/login/'), {
		action: 'https://infoportage.vsportage.com/common/forms/forms.service.php?id=6aea0cc590b3d',
		hidden: { form_name: 'FormLogin', lang: 'fr_FR' },
		loginField: 'login',
		passwordField: 'password',
		submit: { name: 'sublogin', value: 'Se connecter' }
	});
	assert.equal(parseLoginForm('<form action="/x"><input name="q"></form>', 'https://infoportage.vsportage.com/'), null, 'no password field: not a login form');
	assert.deepEqual(tagAttributes(`<input type=hidden name='a' value="x &amp; y">`), { type: 'hidden', name: 'a', value: 'x & y' });
});

test('login page: by address or by its password form', () => {
	assert.equal(isLoginPage(LOGIN_PAGE, 'https://infoportage.vsportage.com/o_hr/myinfos/'), true);
	assert.equal(isLoginPage('<p>Bonjour</p>', 'https://infoportage.vsportage.com/common/login/'), true);
	assert.equal(isLoginPage('<h1>Mes infos</h1>', 'https://infoportage.vsportage.com/o_hr/myinfos/'), false);
});

test('links: same site only, sorted into worth following, document and logout', () => {
	const html = `<a href="../mypayslips/">Mes bulletins de paie</a><a href="/o_hr/doc.php?id=4&amp;dl=1">Télécharger</a>
		<a href="/common/logout/">Déconnexion</a><a href="https://example.com/paie">ailleurs</a><a href="#top">haut</a><a href="/o_hr/agenda/">Agenda</a><a href="../mypayslips/#x">doublon</a>`;
	const links = portalLinks(html, 'https://infoportage.vsportage.com/o_hr/myinfos/');
	assert.deepEqual(
		links.map((l) => [l.url, l.relevant, l.document, l.logout]),
		[
			['https://infoportage.vsportage.com/o_hr/mypayslips/', true, false, false],
			['https://infoportage.vsportage.com/o_hr/doc.php?id=4&dl=1', true, true, false],
			['https://infoportage.vsportage.com/common/logout/', false, false, true],
			['https://infoportage.vsportage.com/o_hr/agenda/', true, false, false]
		]
	);
});

test('pages decoded in the charset they name, else UTF-8 or Latin-1 by their bytes', () => {
	const bytes = new Uint8Array([...new TextEncoder().encode('<meta charset="iso-8859-1"><p>'), 0xe9, ...new TextEncoder().encode('</p>')]);
	assert.equal(decodeHtml(bytes), '<meta charset="iso-8859-1"><p>é</p>');
	assert.equal(decodeHtml(new TextEncoder().encode('<p>é</p>'), 'text/html; charset=utf-8'), '<p>é</p>');
	assert.equal(decodeHtml(new Uint8Array([0x3c, 0x70, 0x3e, 0xe9]), 'text/html'), '<p>é', 'undeclared Latin-1');
	assert.equal(decodeHtml(new TextEncoder().encode('<p>é'), 'text/html'), '<p>é', 'undeclared UTF-8');
});
