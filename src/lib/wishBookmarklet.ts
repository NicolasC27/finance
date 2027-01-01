/**
 * Saving a wish without an extension (#405): a bookmark that reads what the page declares and opens
 * the app's Envies page in a small window. The page saves nothing until the user confirms there.
 */

export const CAPTURE_HASH = '#garder=';
export const CAPTURE_WINDOW = 'envies';

const SOURCE = `(function(){
var d=document,m={},j=[],q=function(s){return d.querySelector(s)};
function f(n){if(!n||typeof n!=='object')return null;if(Array.isArray(n)){for(var i=0;i<n.length;i++){var r=f(n[i]);if(r)return r}return null}var t=n['@type'];if(t==='Product'||(Array.isArray(t)&&t.indexOf('Product')>=0))return n;return f(n['@graph'])||f(n.mainEntity)}
d.querySelectorAll('meta[property],meta[name]').forEach(function(t){var k=(t.getAttribute('property')||t.getAttribute('name')||'').toLowerCase();if(/^(og:title|og:image$|og:price:|product:price:)/.test(k)&&!(k in m))m[k]=(t.getAttribute('content')||'').slice(0,800)});
d.querySelectorAll('script[type="application/ld+json"]').forEach(function(s){try{var r=f(JSON.parse(s.textContent||''));if(r&&j.length<1)j.push(JSON.stringify({'@type':'Product',name:r.name,image:Array.isArray(r.image)?r.image[0]:r.image,offers:Array.isArray(r.offers)?r.offers.slice(0,3):r.offers}).slice(0,4000))}catch(e){}});
var p=q('[itemprop=price]'),c=q('[itemprop=priceCurrency]'),h=q('h1');
var o={url:location.href,title:d.title,h1:h?(h.textContent||'').trim().slice(0,300):'',meta:m,jsonLd:j,itemprop:{price:p?p.getAttribute('content')||p.textContent||'':'',priceCurrency:c?c.getAttribute('content')||c.textContent||'':''}};
var u=APP+'/envies${CAPTURE_HASH}'+encodeURIComponent(JSON.stringify(o));
var w=window.open(u,'${CAPTURE_WINDOW}','width=480,height=720');if(!w)location.href=u;
})();void 0`;

/** The bookmark's address, bound to the app that made it. */
export function wishBookmarklet(appOrigin: string): string {
	const code = SOURCE.replace('APP', JSON.stringify(appOrigin)).replace(/\n/g, '');
	return `javascript:${encodeURIComponent(code)}`;
}

/** What the bookmark carried, or null for any other address. */
export function readCaptureHash(hash: string): unknown {
	if (!hash.startsWith(CAPTURE_HASH)) return null;
	try {
		return JSON.parse(decodeURIComponent(hash.slice(CAPTURE_HASH.length)));
	} catch {
		return null;
	}
}
