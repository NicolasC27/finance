import { strToU8, zipSync } from 'fflate';

/**
 * Small .xlsx writer (#290, #304): sheets of rows (text, numbers, days, euros, formulas with their
 * cached result), named styles, merges, conditional formats, dropdowns, defined names and native
 * bar / line charts. Opens in Excel, LibreOffice and Google Sheets without the app.
 */

export type StyleName =
	| 'plain'
	| 'header'
	| 'day'
	| 'eur'
	| 'title'
	| 'note'
	| 'section'
	| 'kpiLabel'
	| 'kpiEur'
	| 'kpiPct'
	| 'kpiNoteEur'
	| 'kpiNotePct'
	| 'kpiNoteOf'
	| 'kpiNoteText'
	| 'pct'
	| 'month'
	| 'monthHeader'
	| 'inputEur'
	| 'inputPct'
	| 'inputMonth'
	| 'inputNum'
	| 'eurBold'
	| 'pctBold'
	| 'bold'
	| 'eur0'
	| 'dayBold';

/** A cell with a style, a formula (`f`, English names, comma separators) and its cached result `v`. */
export interface RichCell {
	s?: StyleName;
	f?: string;
	/** Legacy array formula (Ctrl+Maj+Entrée), understood by every spreadsheet. */
	array?: boolean;
	v?: string | number | null;
	day?: string;
	eur?: number;
}

export type Cell = string | number | null | undefined | RichCell;

export type DxfName = 'bad' | 'good' | 'badFill' | 'goodFill';

export type CfRule =
	| { type: 'cellIs'; operator: 'greaterThan' | 'lessThan' | 'greaterThanOrEqual' | 'lessThanOrEqual'; formula: string; dxf: DxfName }
	| { type: 'expression'; formula: string; dxf: DxfName }
	| { type: 'dataBar'; color: string; min?: number; max?: number }
	| { type: 'colorScale'; colors: [string, string] };

export interface ChartSeries {
	name: string;
	ref: string;
	cache: number[];
	color: string;
}

export interface Chart {
	kind: 'bar' | 'line';
	title: string;
	/** Zero-based anchor cells (top-left, bottom-right). */
	from: { col: number; row: number };
	to: { col: number; row: number };
	categories: { ref: string; cache: number[]; format: string };
	series: ChartSeries[];
	valueFormat?: string;
}

export interface Sheet {
	name: string;
	rows: Cell[][];
	widths?: number[];
	/** Row 1 is a bold header, frozen, with an autofilter (default true). */
	header?: boolean;
	freeze?: { rows?: number; cols?: number };
	/** Autofilter range when it is not the whole sheet (a total row below it). */
	filterRef?: string;
	merges?: string[];
	conditional?: { sqref: string; rules: CfRule[] }[];
	validations?: { sqref: string; list: string }[];
	charts?: Chart[];
	tabColor?: string;
	hidden?: boolean;
	hiddenCols?: number[];
	/** One-based row number → height in points. */
	heights?: Record<number, number>;
	grid?: boolean;
}

export interface WorkbookOptions {
	/** Workbook-level names usable in formulas (`ref` like 'Opérations'!$D$2:$D$9000). */
	names?: { name: string; ref: string }[];
	/** Recalculate every formula when the file opens (the cached values stay as a fallback). */
	recalc?: boolean;
}

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

export const colName = (i: number): string => {
	let n = i + 1;
	let s = '';
	while (n > 0) {
		const r = (n - 1) % 26;
		s = String.fromCharCode(65 + r) + s;
		n = Math.floor((n - 1) / 26);
	}
	return s;
};

/** Zero-based column and row of an A1 reference. */
export function parseRef(ref: string): { col: number; row: number } {
	const m = /^([A-Z]+)(\d+)$/.exec(ref);
	if (!m) throw new Error(`bad cell reference ${ref}`);
	let col = 0;
	for (const ch of m[1]) col = col * 26 + ch.charCodeAt(0) - 64;
	return { col: col - 1, row: Number(m[2]) - 1 };
}

/** Excel day number of an ISO day (1900 system). */
export function excelDay(iso: string): number | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
	if (!m) return null;
	const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
	return Number.isFinite(t) ? Math.round(t / 86_400_000) + 25_569 : null;
}

const FORMATS: Record<number, string> = {
	164: 'dd/mm/yyyy',
	165: '#,##0.00\\ "€";\\-#,##0.00\\ "€"',
	166: '#,##0\\ "€";\\-#,##0\\ "€"',
	167: '0.0%',
	168: '[$-40C]mmmm\\ yyyy',
	169: '[$-40C]mmm\\ yy',
	170: '"moy. "#,##0\\ "€";"moy. "\\-#,##0\\ "€"',
	171: '"moy. "0.0%',
	172: '"sur "#,##0\\ "€"'
};

const FONTS = [
	'<font><sz val="11"/><name val="Calibri"/></font>',
	'<font><b/><sz val="11"/><name val="Calibri"/></font>',
	'<font><b/><sz val="18"/><color rgb="FF1F3A5F"/><name val="Calibri"/></font>',
	'<font><i/><sz val="9"/><color rgb="FF7F8C8D"/><name val="Calibri"/></font>',
	'<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>',
	'<font><sz val="9"/><color rgb="FF5D6D7E"/><name val="Calibri"/></font>',
	'<font><b/><sz val="16"/><color rgb="FF1F3A5F"/><name val="Calibri"/></font>'
];

const FILLS = [
	'<fill><patternFill patternType="none"/></fill>',
	'<fill><patternFill patternType="gray125"/></fill>',
	'<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/><bgColor indexed="64"/></patternFill></fill>',
	'<fill><patternFill patternType="solid"><fgColor rgb="FF1F3A5F"/><bgColor indexed="64"/></patternFill></fill>',
	'<fill><patternFill patternType="solid"><fgColor rgb="FFE8EDF3"/><bgColor indexed="64"/></patternFill></fill>',
	'<fill><patternFill patternType="solid"><fgColor rgb="FFF5F7FA"/><bgColor indexed="64"/></patternFill></fill>'
];

const BORDERS = [
	'<border><left/><right/><top/><bottom/><diagonal/></border>',
	'<border><left/><right/><top/><bottom style="thin"><color rgb="FFB0BEC5"/></bottom><diagonal/></border>',
	'<border><left style="thin"><color rgb="FFE0B84C"/></left><right style="thin"><color rgb="FFE0B84C"/></right><top style="thin"><color rgb="FFE0B84C"/></top><bottom style="thin"><color rgb="FFE0B84C"/></bottom><diagonal/></border>',
	'<border><left/><right/><top style="thin"><color rgb="FF5D6D7E"/></top><bottom/><diagonal/></border>'
];

interface Xf {
	fmt?: number;
	font?: number;
	fill?: number;
	border?: number;
	align?: string;
}

/** Order fixed: the ids 0–3 (plain, header, day, euros) are part of the file format tests. */
const STYLES: [StyleName, Xf][] = [
	['plain', {}],
	['header', { font: 1, fill: 4, border: 1, align: '<alignment vertical="center" wrapText="1"/>' }],
	['day', { fmt: 164 }],
	['eur', { fmt: 165 }],
	['title', { font: 2 }],
	['note', { font: 3, align: '<alignment wrapText="1" vertical="top"/>' }],
	['section', { font: 4, fill: 3, align: '<alignment vertical="center"/>' }],
	['kpiLabel', { font: 5, fill: 5, align: '<alignment horizontal="left"/>' }],
	['kpiEur', { fmt: 166, font: 6, fill: 5, align: '<alignment horizontal="left"/>' }],
	['kpiPct', { fmt: 167, font: 6, fill: 5, align: '<alignment horizontal="left"/>' }],
	['kpiNoteEur', { fmt: 170, font: 5, fill: 5, align: '<alignment horizontal="left"/>' }],
	['kpiNotePct', { fmt: 171, font: 5, fill: 5, align: '<alignment horizontal="left"/>' }],
	['kpiNoteOf', { fmt: 172, font: 5, fill: 5, align: '<alignment horizontal="left"/>' }],
	['kpiNoteText', { font: 5, fill: 5, align: '<alignment horizontal="left"/>' }],
	['pct', { fmt: 167 }],
	['month', { fmt: 168 }],
	['monthHeader', { fmt: 169, font: 1, fill: 4, border: 1, align: '<alignment horizontal="center"/>' }],
	['inputEur', { fmt: 165, fill: 2, border: 2 }],
	['inputPct', { fmt: 167, fill: 2, border: 2 }],
	['inputMonth', { fmt: 168, font: 1, fill: 2, border: 2, align: '<alignment horizontal="center"/>' }],
	['inputNum', { fill: 2, border: 2 }],
	['eurBold', { fmt: 165, font: 1, border: 3 }],
	['pctBold', { fmt: 167, font: 1, border: 3 }],
	['bold', { font: 1, border: 3 }],
	['eur0', { fmt: 166 }],
	['dayBold', { fmt: 164, font: 1 }]
];
const STYLE_ID = new Map(STYLES.map(([n], i) => [n, i]));

const DXFS: Record<DxfName, number> = { bad: 0, good: 1, badFill: 2, goodFill: 3 };
const DXF_XML = [
	'<dxf><font><color rgb="FFC0392B"/></font></dxf>',
	'<dxf><font><color rgb="FF1E8449"/></font></dxf>',
	'<dxf><font><b/><color rgb="FF922B21"/></font><fill><patternFill><bgColor rgb="FFFADBD8"/></patternFill></fill></dxf>',
	'<dxf><font><color rgb="FF145A32"/></font><fill><patternFill><bgColor rgb="FFD5F5E3"/></patternFill></fill></dxf>'
];

function stylesXml(): string {
	const fmts = Object.entries(FORMATS).map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`).join('');
	const xfs = STYLES.map(([, x]) => {
		const attrs = `numFmtId="${x.fmt ?? 0}" fontId="${x.font ?? 0}" fillId="${x.fill ?? 0}" borderId="${x.border ?? 0}" xfId="0"${x.fmt ? ' applyNumberFormat="1"' : ''}${x.font ? ' applyFont="1"' : ''}${x.fill ? ' applyFill="1"' : ''}${x.border ? ' applyBorder="1"' : ''}${x.align ? ' applyAlignment="1"' : ''}`;
		return x.align ? `<xf ${attrs}>${x.align}</xf>` : `<xf ${attrs}/>`;
	}).join('');
	return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="${Object.keys(FORMATS).length}">${fmts}</numFmts><fonts count="${FONTS.length}">${FONTS.join('')}</fonts><fills count="${FILLS.length}">${FILLS.join('')}</fills><borders count="${BORDERS.length}">${BORDERS.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${STYLES.length}">${xfs}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="${DXF_XML.length}">${DXF_XML.join('')}</dxfs><tableStyles count="0"/></styleSheet>`;
}

const styleAttr = (name: StyleName | undefined): string => {
	const id = name ? STYLE_ID.get(name) : 0;
	return id ? ` s="${id}"` : '';
};

const num = (n: number) => String(Math.round(n * 1e9) / 1e9);

function cellXml(ref: string, c: Cell, header: boolean): string {
	if (c === null || c === undefined || c === '') return '';
	if (typeof c === 'string') return `<c r="${ref}" t="inlineStr"${header ? styleAttr('header') : ''}><is><t xml:space="preserve">${esc(c)}</t></is></c>`;
	if (typeof c === 'number') return Number.isFinite(c) ? `<c r="${ref}"><v>${num(c)}</v></c>` : '';
	const style = c.s ?? (c.day !== undefined ? 'day' : c.eur !== undefined ? 'eur' : undefined);
	const s = styleAttr(style);
	if (c.f !== undefined) {
		const f = c.array ? `<f t="array" ref="${ref}">${esc(c.f)}</f>` : `<f>${esc(c.f)}</f>`;
		const v = c.v;
		if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${s}>${f}<v>${num(v)}</v></c>`;
		if (typeof v === 'string') return `<c r="${ref}"${s} t="str">${f}<v>${esc(v)}</v></c>`;
		return `<c r="${ref}"${s}>${f}</c>`;
	}
	if (c.day !== undefined) {
		const n = excelDay(c.day);
		return n === null ? '' : `<c r="${ref}"${s}><v>${n}</v></c>`;
	}
	if (c.eur !== undefined) return Number.isFinite(c.eur) ? `<c r="${ref}"${s}><v>${Math.round(c.eur * 100) / 100}</v></c>` : '';
	if (typeof c.v === 'number') return Number.isFinite(c.v) ? `<c r="${ref}"${s}><v>${num(c.v)}</v></c>` : '';
	if (typeof c.v === 'string' && c.v !== '') return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${esc(c.v)}</t></is></c>`;
	return s ? `<c r="${ref}"${s}/>` : '';
}

function cfXml(sheet: Sheet, priority: { n: number }): string {
	return (sheet.conditional ?? [])
		.map(({ sqref, rules }) => {
			const xml = rules
				.map((r) => {
					const p = priority.n++;
					if (r.type === 'cellIs') return `<cfRule type="cellIs" dxfId="${DXFS[r.dxf]}" priority="${p}" operator="${r.operator}"><formula>${esc(r.formula)}</formula></cfRule>`;
					if (r.type === 'expression') return `<cfRule type="expression" dxfId="${DXFS[r.dxf]}" priority="${p}"><formula>${esc(r.formula)}</formula></cfRule>`;
					if (r.type === 'dataBar') {
						const lo = r.min === undefined ? '<cfvo type="min"/>' : `<cfvo type="num" val="${r.min}"/>`;
						const hi = r.max === undefined ? '<cfvo type="max"/>' : `<cfvo type="num" val="${r.max}"/>`;
						return `<cfRule type="dataBar" priority="${p}"><dataBar>${lo}${hi}<color rgb="FF${r.color}"/></dataBar></cfRule>`;
					}
					return `<cfRule type="colorScale" priority="${p}"><colorScale><cfvo type="min"/><cfvo type="max"/><color rgb="FF${r.colors[0]}"/><color rgb="FF${r.colors[1]}"/></colorScale></cfRule>`;
				})
				.join('');
			return `<conditionalFormatting sqref="${sqref}">${xml}</conditionalFormatting>`;
		})
		.join('');
}

function sheetXml(s: Sheet, selected: boolean): string {
	const header = s.header !== false;
	const width = Math.max(1, ...s.rows.map((r) => r.length));
	const hidden = new Set(s.hiddenCols ?? []);
	const colCount = Math.max(width, (s.widths?.length ?? 0), ...(s.hiddenCols ?? []).map((c) => c + 1));
	const cols = Array.from({ length: colCount }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${s.widths?.[i] ?? 14}" customWidth="1"${hidden.has(i) ? ' hidden="1"' : ''}/>`).join('');
	const rows = s.rows
		.map((r, ri) => {
			const ht = s.heights?.[ri + 1];
			const cells = r.map((c, ci) => cellXml(`${colName(ci)}${ri + 1}`, c, header && ri === 0)).join('');
			return `<row r="${ri + 1}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells}</row>`;
		})
		.join('');
	const freeze = s.freeze ?? (header ? { rows: 1 } : {});
	const fr = freeze.rows ?? 0;
	const fc = freeze.cols ?? 0;
	const pane = fr || fc ? `<pane${fc ? ` xSplit="${fc}"` : ''}${fr ? ` ySplit="${fr}"` : ''} topLeftCell="${colName(fc)}${fr + 1}" activePane="${fr && fc ? 'bottomRight' : fr ? 'bottomLeft' : 'topRight'}" state="frozen"/>` : '';
	const view = `<sheetViews><sheetView${s.grid === false ? ' showGridLines="0"' : ''}${selected ? ' tabSelected="1"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews>`;
	const last = `${colName(width - 1)}${Math.max(1, s.rows.length)}`;
	const filter = s.filterRef ? `<autoFilter ref="${s.filterRef}"/>` : header && s.rows.length > 1 ? `<autoFilter ref="A1:${last}"/>` : '';
	const merges = s.merges?.length ? `<mergeCells count="${s.merges.length}">${s.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
	const cf = cfXml(s, { n: 1 });
	const dv = s.validations?.length ? `<dataValidations count="${s.validations.length}">${s.validations.map((v) => `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="${v.sqref}"><formula1>${esc(v.list)}</formula1></dataValidation>`).join('')}</dataValidations>` : '';
	const sheetPr = s.tabColor ? `<sheetPr><tabColor rgb="FF${s.tabColor}"/></sheetPr>` : '';
	const drawing = s.charts?.length ? '<drawing r:id="rId1"/>' : '';
	return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${sheetPr}${view}<sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${rows}</sheetData>${filter}${merges}${cf}${dv}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>${drawing}</worksheet>`;
}

const cache = (values: readonly number[], format: string) =>
	`<c:numCache><c:formatCode>${esc(format)}</c:formatCode><c:ptCount val="${values.length}"/>${values.map((v, i) => (Number.isFinite(v) ? `<c:pt idx="${i}"><c:v>${num(v)}</c:v></c:pt>` : '')).join('')}</c:numCache>`;

function chartXml(c: Chart): string {
	const valueFormat = c.valueFormat ?? '#,##0\\ "€"';
	const series = c.series
		.map((s, i) => {
			const head = `<c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${esc(s.name)}</c:v></c:tx>`;
			const data = `<c:cat><c:numRef><c:f>${esc(c.categories.ref)}</c:f>${cache(c.categories.cache, c.categories.format)}</c:numRef></c:cat><c:val><c:numRef><c:f>${esc(s.ref)}</c:f>${cache(s.cache, 'General')}</c:numRef></c:val>`;
			return c.kind === 'bar'
				? `<c:ser>${head}<c:spPr><a:solidFill><a:srgbClr val="${s.color}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/>${data}</c:ser>`
				: `<c:ser>${head}<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${s.color}"/></a:solidFill><a:round/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="5"/><c:spPr><a:solidFill><a:srgbClr val="${s.color}"/></a:solidFill></c:spPr></c:marker>${data}<c:smooth val="0"/></c:ser>`;
		})
		.join('');
	const axes = '<c:axId val="50010"/><c:axId val="50020"/>';
	const plot = c.kind === 'bar' ? `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="60"/><c:overlap val="-10"/>${axes}</c:barChart>` : `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${axes}</c:lineChart>`;
	const grey = '<c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="D5DBDB"/></a:solidFill></a:ln></c:spPr>';
	const small = '<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"><a:solidFill><a:srgbClr val="5D6D7E"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="fr-FR"/></a:p></c:txPr>';
	const catAx = `<c:catAx><c:axId val="50010"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="${esc(c.categories.format)}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/>${grey}${small}<c:crossAx val="50020"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`;
	const valAx = `<c:valAx><c:axId val="50020"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines>${grey}</c:majorGridlines><c:numFmt formatCode="${esc(valueFormat)}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${small}<c:crossAx val="50010"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
	const title = `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200" b="1"/></a:pPr><a:r><a:rPr lang="fr-FR" sz="1200" b="1"><a:solidFill><a:srgbClr val="1F3A5F"/></a:solidFill></a:rPr><a:t>${esc(c.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
	return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:roundedCorners val="0"/><c:chart>${title}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${plot}${catAx}${valAx}</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/>${small}</c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr></c:chartSpace>`;
}

function drawingXml(charts: readonly Chart[]): string {
	const anchors = charts
		.map(
			(c, i) =>
				`<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${c.from.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${c.from.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${c.to.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${c.to.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Graphique ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`
		)
		.join('');
	return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${anchors}</xdr:wsDr>`;
}

const sheetName = (n: string, used: Set<string>) => {
	let base = n.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Feuille';
	let name = base;
	for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 28)} ${i}`;
	used.add(name.toLowerCase());
	return name;
};

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (items: string[]) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join('')}</Relationships>`;

export function buildXlsx(sheets: readonly Sheet[], options: WorkbookOptions = {}): Uint8Array {
	const used = new Set<string>();
	const names = sheets.map((s) => sheetName(s.name, used));
	const active = Math.max(0, sheets.findIndex((s) => !s.hidden));
	const overrides: string[] = [];
	const files: Record<string, Uint8Array> = {};
	let chartNo = 0;
	let drawingNo = 0;
	sheets.forEach((s, i) => {
		overrides.push(`<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
		files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s, i === active));
		if (!s.charts?.length) return;
		const d = ++drawingNo;
		files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = strToU8(rels([`<Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing${d}.xml"/>`]));
		files[`xl/drawings/drawing${d}.xml`] = strToU8(drawingXml(s.charts));
		overrides.push(`<Override PartName="/xl/drawings/drawing${d}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
		const chartRels: string[] = [];
		s.charts.forEach((c, k) => {
			const n = ++chartNo;
			files[`xl/charts/chart${n}.xml`] = strToU8(chartXml(c));
			overrides.push(`<Override PartName="/xl/charts/chart${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`);
			chartRels.push(`<Relationship Id="rId${k + 1}" Type="${REL}/chart" Target="../charts/chart${n}.xml"/>`);
		});
		files[`xl/drawings/_rels/drawing${d}.xml.rels`] = strToU8(rels(chartRels));
	});
	const defined = options.names?.length ? `<definedNames>${options.names.map((n) => `<definedName name="${esc(n.name)}">${esc(n.ref)}</definedName>`).join('')}</definedNames>` : '';
	const calc = options.recalc ? '<calcPr calcId="191029" fullCalcOnLoad="1"/>' : '';
	const sheetList = names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}"${sheets[i].hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('');
	files['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${overrides.join('')}</Types>`);
	files['_rels/.rels'] = strToU8(rels([`<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/>`]));
	files['xl/workbook.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><bookViews><workbookView activeTab="${active}"/></bookViews><sheets>${sheetList}</sheets>${defined}${calc}</workbook>`);
	files['xl/_rels/workbook.xml.rels'] = strToU8(rels([...sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`), `<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/>`]));
	files['xl/styles.xml'] = strToU8(stylesXml());
	return zipSync(files, { level: 6 });
}

/** Text Excel would run as a formula (= + - @, tab, CR) kept as text with a leading apostrophe; plain numbers untouched. */
export const csvSafe = (s: string): string => (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s) ? `'${s}` : s);

/** CSV for Excel in French: « ; » separator, decimal comma, UTF-8 with BOM. Formulas are not kept (a CSV cannot hold them): their cached result is. */
export function buildCsv(rows: readonly Cell[][]): string {
	const text = (c: Cell): string => {
		if (c === null || c === undefined) return '';
		if (typeof c === 'number') return String(c).replace('.', ',');
		if (typeof c === 'object') {
			if (c.day !== undefined) return c.day.split('-').reverse().join('/');
			if (c.eur !== undefined) return c.eur.toFixed(2).replace('.', ',');
			return c.v === null || c.v === undefined ? '' : text(c.v);
		}
		const safe = csvSafe(c);
		return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
	};
	return '﻿' + rows.map((r) => r.map(text).join(';')).join('\r\n') + '\r\n';
}
