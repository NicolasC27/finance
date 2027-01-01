/**
 * Minimal Markdown → HTML for AI answers (pure module, testable with tsx).
 * EVERYTHING is escaped first: only the tags produced here come out (headings,
 * lists, tables, bold, italic, code, http(s) links). Code blocks, tables with a
 * header row and separator, and one-level bullet or numbered lists with
 * indented continuation lines are supported. No raw HTML, no images, no
 * attributes taken from the text. With `lead`, the first sentence of an answer
 * that opens on a paragraph is wrapped in `<span class="lead">`.
 */

function esc(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(s: string): string {
	let out = esc(s);
	out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
	out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
	out = out.replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
	out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, text: string, href: string) => safeLink(text, href));
	return out;
}

const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function cells(line: string): string[] {
	return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

/** Number (with €, %, signs): right-aligned cell. */
const NUMERIC = /^[−+-]?\s?[\d\s.,]+\s?(€|%|k€)?$/;

const LEAD_MIN = 12;
const LEAD_MAX = 220;

/**
 * Where the first sentence of a line of Markdown ends (the index after its full stop), the whole
 * line when it holds a single short sentence, or -1 when no cut is safe: too long, or every stop
 * falls inside bold, italic, code or a link.
 */
export function leadEnd(line: string): number {
	const stops = /[.!?…](?=\s|$)/g;
	for (let m = stops.exec(line); m; m = stops.exec(line)) {
		const cut = m.index + 1;
		if (cut < LEAD_MIN) continue;
		if (cut > LEAD_MAX) return -1;
		const head = line.slice(0, cut);
		const count = (mark: string) => head.split(mark).length - 1;
		if (count('**') % 2 || count('*') % 2 || count('`') % 2 || head.lastIndexOf('[') > head.lastIndexOf(')')) continue;
		return cut;
	}
	return line.length >= LEAD_MIN && line.length <= LEAD_MAX ? line.length : -1;
}

export function mdToHtml(md: string, opts: { lead?: boolean } = {}): string {
	const lines = md.replace(/\r\n?/g, '\n').split('\n');
	const out: string[] = [];
	let i = 0;
	let para: string[] = [];
	const flush = () => {
		if (para.length) {
			const cut = opts.lead && out.length === 0 ? leadEnd(para[0]!) : -1;
			const first = cut < 0 ? inline(para[0]!) : `<span class="lead">${inline(para[0]!.slice(0, cut))}</span>${inline(para[0]!.slice(cut))}`;
			out.push(`<p>${[first, ...para.slice(1).map(inline)].join('<br>')}</p>`);
		}
		para = [];
	};
	while (i < lines.length) {
		const line = lines[i]!;
		if (/^```/.test(line.trim())) {
			flush();
			const buf: string[] = [];
			i++;
			while (i < lines.length && !/^```/.test(lines[i]!.trim())) buf.push(lines[i++]!);
			i++;
			out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`);
			continue;
		}
		if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!)) {
			flush();
			const head = cells(line);
			i += 2;
			const rows: string[][] = [];
			while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim() !== '') rows.push(cells(lines[i++]!));
			const td = (c: string, tag: 'td' | 'th') => `<${tag}${NUMERIC.test(c) && c !== '' ? ' class="num"' : ''}>${inline(c)}</${tag}>`;
			out.push(
				`<div class="md-table"><table><thead><tr>${head.map((c) => td(c, 'th')).join('')}</tr></thead><tbody>${rows
					.map((r) => `<tr>${r.map((c) => td(c, 'td')).join('')}</tr>`)
					.join('')}</tbody></table></div>`
			);
			continue;
		}
		const h = /^(#{1,4})\s+(.*)$/.exec(line);
		if (h) {
			flush();
			const level = Math.min(h[1]!.length + 2, 6);
			out.push(`<h${level}>${inline(h[2]!)}</h${level}>`);
			i++;
			continue;
		}
		if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
			flush();
			const ordered = /^\s*\d+[.)]\s+/.test(line);
			const items: string[] = [];
			while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i]!)) {
				let item = lines[i]!.replace(/^\s*([-*•]|\d+[.)])\s+/, '');
				i++;
				while (i < lines.length && /^\s{2,}\S/.test(lines[i]!) && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]!)) item += ' ' + lines[i++]!.trim();
				items.push(`<li>${inline(item)}</li>`);
			}
			out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
			continue;
		}
		if (/^\s*(---|\*\*\*)\s*$/.test(line)) {
			flush();
			out.push('<hr>');
			i++;
			continue;
		}
		if (line.trim() === '') flush();
		else para.push(line);
		i++;
	}
	flush();
	return out.join('');
}

/** Official sites whose links keep their full address; others keep only the site (#300). */
const TRUSTED_HOSTS = /(^|\.)(impots\.gouv\.fr|service-public\.fr|ameli\.fr|urssaf\.fr|insee\.fr|banque-france\.fr|economie\.gouv\.fr|legifrance\.gouv\.fr|francetravail\.fr)$/;

/**
 * A link written by the AI, whose words may come from third-party text (bank labels, documents):
 * the destination host is always shown next to it, and outside official sites nothing rides in the
 * address (no credentials, path, query string or fragment), so a link cannot carry figures away.
 */
function safeLink(text: string, href: string): string {
	let url: URL;
	try {
		url = new URL(href.replace(/&amp;/g, '&'));
	} catch {
		return text;
	}
	if (!TRUSTED_HOSTS.test(url.hostname)) {
		url.username = '';
		url.password = '';
		url.pathname = '/';
		url.search = '';
		url.hash = '';
	}
	const host = url.hostname.replace(/^www\./, '');
	return `<a href="${url.href.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">${text}</a> <span class="link-host">(${host})</span>`;
}
