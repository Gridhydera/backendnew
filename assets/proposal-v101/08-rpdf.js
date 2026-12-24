
/* PDF renderer (pdfmake). Draws the block list from content.js. */
const RPDF = (function () {
  'use strict';
  const PORT = { w: 595.28, h: 841.89, m: [54, 62, 54, 56] };
  const LAND = { w: 841.89, h: 595.28, m: [36, 50, 36, 44] };

  function runs(rs, base = {}) {
    return rs.map(r => {
      const o = { text: r.text };
      if (r.b) o.bold = true; if (r.i) o.italics = true; if (r.color) o.color = r.color; if (r.size) o.fontSize = r.size;
      if (r.sup) o.sup = true; if (r.u) o.decoration = 'underline';
      return Object.assign({}, base, o);
    });
  }

  function build(doc, assets, C) {
    const content = [];
    let orient = 'portrait';
    let pendingBreak = null;
    const cw = () => orient === 'landscape' ? LAND.w - LAND.m[0] - LAND.m[2] : PORT.w - PORT.m[0] - PORT.m[2];
    const add = (node) => {
      if (pendingBreak) { node = { stack: [node], pageBreak: 'before', pageOrientation: pendingBreak }; pendingBreak = null; }
      content.push(node);
    };
    const absW = (ws, pad = 10, line = 0.6) => { const s = ws.reduce((a, b) => a + b, 0); const W = cw() - line * (ws.length + 1) - pad * ws.length - 0.5; return ws.map(w => w / s * W); };

    const lineLayout = (opts = {}) => ({
      hLineWidth: () => 0.6, vLineWidth: () => 0.6, hLineColor: () => C.rule, vLineColor: () => C.rule,
      paddingLeft: () => opts.pl ?? 5, paddingRight: () => opts.pr ?? 5, paddingTop: () => opts.pt ?? 4, paddingBottom: () => opts.pb ?? 4,
    });

    function mkCell(c, rowKind, colAlign, size, zebraFill) {
      if (c === undefined || c === null) c = { text: '' };
      if (typeof c !== 'object') c = { text: String(c) };
      const o = { text: c.runs ? runs(c.runs) : c.text, fontSize: c.size || size, alignment: c.align || colAlign || 'left' };
      if (c.b) o.bold = true; if (c.i) o.italics = true; if (c.color) o.color = c.color;
      if (c.colSpan) o.colSpan = c.colSpan; if (c.rowSpan) o.rowSpan = c.rowSpan;
      if (rowKind === 'head') { o.fillColor = C.green; o.color = C.white; o.bold = true; o.alignment = c.align || 'center'; }
      else if (c.dark) { o.fillColor = C.green; o.color = C.white; }
      else if (zebraFill) o.fillColor = zebraFill;
      return o;
    }

    function stdTable(bk) {
      const size = bk.size || 9;
      const widths = absW(bk.widths);
      const body = [];
      (bk.head || []).forEach(r => body.push(r.map((c, i) => mkCell(c, 'head', null, size))));
      bk.body.forEach((r, ri) => body.push(r.map((c, i) => {
        let colAlign = bk.alignCols ? bk.alignCols[i] : (bk.align === 'center' ? 'center' : 'left');
        const zebra = ri % 2 === 1 ? C.zebra : null;
        const x = mkCell(c, 'body', colAlign, size, zebra);
        if (bk.kind === 'kv' && i === 0) { x.bold = true; x.color = C.green; }
        return x;
      })));
      (bk.foot || []).forEach(r => body.push(r.map((c, i) => { const x = mkCell(c, 'body', 'left', size, c && c.dark ? null : C.zebra); if (bk.kind === 'boq' && !(c && c.dark) && i > 0) x.fillColor = '#EEF2F0'; return x; })));
      return { table: { headerRows: (bk.head || []).length, widths, body, dontBreakRows: true }, layout: lineLayout({ pt: bk.kind === 'kv' ? 6 : 4, pb: bk.kind === 'kv' ? 6 : 4 }), margin: [0, 2, 0, 8] };
    }

    function boxTable(stack, fill, leftColor, leftW, pad = [12, 10]) {
      return { table: { widths: ['*'], body: [[{ stack, fillColor: fill }]] },
        layout: { hLineWidth: () => 0, vLineWidth: (i) => i === 0 ? leftW : 0, vLineColor: () => leftColor,
          paddingLeft: () => pad[0], paddingRight: () => pad[0], paddingTop: () => pad[1], paddingBottom: () => pad[1] }, margin: [0, 4, 0, 10] };
    }

    function cards(bk) {
      const cells = bk.items.map(it => ({ stack: [
        { text: it.big, fontSize: bk.items.length === 4 ? 19 : 18, bold: true, color: it.color || C.green, alignment: 'center' },
        { text: it.label.toUpperCase(), fontSize: 6.8, characterSpacing: 1, color: C.grey, alignment: 'center', margin: [0, 5, 0, 1] },
        { text: it.sub || '', fontSize: 7.5, color: C.grey, alignment: 'center' },
      ] }));
      return { table: { widths: bk.items.map(() => '*'), body: [cells] }, layout: Object.assign(lineLayout({ pt: 12, pb: 11, pl: 6, pr: 6 }), { vLineWidth: (i, node) => (i === 0 || i === node.table.widths.length) ? 0.6 : 0.6 }), margin: [0, 8, 0, 14] };
    }

    function annex(bk) {
      const T = bk.table; const fs = 7, hs = 6.5;
      const H = (t, fill, o = {}) => Object.assign({ text: t, fillColor: fill, color: C.white, bold: true, fontSize: hs, alignment: 'center' }, o);
      const g1 = [H('S.No.', C.annexDark, { rowSpan: 2, margin: [0, 8, 0, 0] }), H('Month', C.annexDark, { rowSpan: 2, margin: [0, 8, 0, 0] }), H('Price date', C.annexDark, { rowSpan: 2, margin: [0, 8, 0, 0] }),
        H(bk.fuelLabel, C.annexDark, { colSpan: 7 }), {}, {}, {}, {}, {}, {},
        H('LPG', C.annexGreen, { colSpan: 4 }), {}, {}, {},
        H('SAVING WITH LPG', C.red, { colSpan: 3 }), {}, {}];
      const g2 = [{}, {}, {}, H(bk.priceLabel, C.annexDark), H('Transport incl. GST (₹/L)', C.annexDark), H('Delivered cost (₹/L)', C.annexDark), H(`Fuel cost per hour @ ${bk.Lph} L (₹)`, C.annexDark), H('Maint. @ 1% (₹/hr)', C.annexDark), H('Pre-heating (₹/hr)', C.annexDark), H('Total operating cost per hour (₹)', C.annexDark),
        H('LPG price before GST (₹/kg)', C.annexGreen), H('Transport (₹/kg)', C.annexGreen), H('Delivered price (₹/kg)', C.annexGreen), H(`Fuel cost per hour @ ${bk.kgph} kg (₹)`, C.annexGreen),
        H('Per hour (₹)', C.red), H(`Per day @ ${bk.hours} hrs (₹)`, C.red), H(`Per month @ ${bk.days} days (₹)`, C.red)];
      const n = (x) => PE.inr(x); const money = (x) => (x < 0 ? '-₹' + PE.inr(-x) : '₹' + PE.inr(x));
      const body = [g1, g2];
      T.rows.forEach((r, i) => {
        const z = i % 2 === 1 ? C.zebra : null;
        const c = (t, o = {}) => Object.assign({ text: t, fontSize: fs, alignment: 'right', fillColor: z }, o);
        body.push([c(String(i + 1), { alignment: 'center' }), c(r.label, { alignment: 'center' }), c(r.dateLabel, { alignment: 'center' }), c(n(r.price)), c(n(r.transport)), c(n(r.delivered)), c(n(r.fuelHr)), c(n(r.maintHr)), c(n(r.preHr)), c(money(r.totalHr), { bold: true }),
          c(n(r.lpgNet)), c(n(0)), c(n(r.lpgNet)), c(money(r.lpgHr), { bold: true }),
          c(money(r.saveHr), { color: r.saveHr < 0 ? C.red : C.ink }), c(money(r.saveDay), { color: r.saveHr < 0 ? C.red : C.ink }), c(money(r.saveMonth), { bold: true, color: r.saveHr < 0 ? C.red : C.green })]);
      });
      const span = (t, fill, color, o = {}) => [Object.assign({ text: t, colSpan: 16, alignment: 'right', bold: true, fontSize: 8, fillColor: fill, color }, o), ...Array(15).fill({})];
      const tot = span(bk.totalLabel, C.green, C.white); tot.push({ text: (T.total < 0 ? '-₹' : '₹') + PE.inr(Math.abs(T.total)), bold: true, fontSize: 8, alignment: 'right', fillColor: C.green, color: C.white });
      body.push(tot);
      if (bk.avg) { const av = span('Average per month', C.tint, C.ink); av.push({ text: (T.avg < 0 ? '-₹' : '₹') + PE.inr(Math.abs(T.avg)), bold: true, fontSize: 8, alignment: 'right', fillColor: C.tint }); body.push(av); }
      const ws = absW([20, 30, 42, 44, 36, 38, 50, 38, 40, 54, 42, 34, 40, 54, 46, 52, 64], 6, 0.5);
      return { table: { headerRows: 2, widths: ws, body, dontBreakRows: true }, layout: {
        hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => C.rule, vLineColor: () => C.rule,
        paddingLeft: () => 3, paddingRight: () => 3, paddingTop: () => 2, paddingBottom: () => 1.6 }, margin: [0, 0, 0, 6] };
    }

    function cover(bk) {
      const L = (t, o = {}) => Object.assign({ text: t, fontSize: 7.5, bold: true, characterSpacing: 3.2, color: C.grey }, o);
      const st = [];
      st.push({ image: assets['ce-logo.png'].dataUrl, width: 124, margin: [0, 20, 0, 58] });
      st.push(L('PROPOSAL', { color: C.red, margin: [0, 0, 0, 10] }));
      st.push({ text: bk.title1, fontSize: 23, bold: true, color: C.green, margin: [0, 0, 0, 14] });
      st.push({ text: bk.title2, fontSize: 23, bold: true, color: C.ink, margin: [0, 0, 0, 16] });
      st.push({ canvas: [{ type: 'line', x1: 0, y1: 0, x2: cw(), y2: 0, lineWidth: 1.2, lineColor: C.red }], margin: [0, 0, 0, 14] });
      st.push({ text: bk.tagline, italics: true, fontSize: 10, color: C.grey, margin: [0, 0, 0, 44] });
      st.push(L('PRESENTED TO', { margin: [0, 0, 0, 12] }));
      if (bk.logo) st.push({ image: bk.logo.dataUrl, fit: [150, 52], margin: [0, 0, 0, 8] });
      st.push({ text: bk.company, fontSize: 13, bold: true, color: C.ink, margin: [0, 0, 0, 3] });
      if (bk.address) st.push({ text: bk.address, fontSize: 8.5, color: C.grey, margin: [0, 0, 0, 2] });
      if (bk.attention) st.push({ text: 'Kind attention: ' + bk.attention, fontSize: 8.5, color: C.grey });
      st.push(L('PRESENTED BY', { margin: [0, bk.logo ? 34 : 44, 0, 18] }));
      st.push({ columns: [
        { image: assets['ce-logo.png'].dataUrl, width: 66 },
        { text: 'in association\nwith', fontSize: 7, color: C.grey, alignment: 'center', width: 60, margin: [0, 6, 0, 0] },
        { image: assets['hpcl-logo.png'].dataUrl, width: 34 },
        { width: '*', margin: [30, 14, 0, 0], stack: [
          { text: 'Clear Thermal Energy (OPC) Private Limited', bold: true, color: C.green, fontSize: 9.5 },
          { text: 'Thermal Energy as a Service · Hyderabad, Telangana', fontSize: 8, color: C.grey, margin: [0, 3, 0, 1] },
          { text: 'in association with Hindustan Petroleum Corporation Limited', fontSize: 8, color: C.grey }] },
      ], columnGap: 8, margin: [0, 0, 0, 22] });
      st.push({ canvas: [{ type: 'line', x1: 0, y1: 0, x2: cw(), y2: 0, lineWidth: 0.5, lineColor: C.rule }], margin: [0, 0, 0, 8] });
      const ref = [];
      if (bk.ref) ref.push({ text: 'Reference: ' + bk.ref + '   ·   ' });
      ref.push({ text: bk.date.day }, { text: bk.date.suffix, sup: true }, { text: ' ' + bk.date.rest + '   ·   Commercially confidential' });
      st.push({ text: ref, fontSize: 7.5, color: C.grey });
      return { stack: st };
    }

    for (const bk of doc.blocks) {
      switch (bk.t) {
        case 'pageBreak': orient = bk.orientation; pendingBreak = bk.orientation; break;
        case 'cover': add(cover(bk)); break;
        case 'contentsTitle':
        case 'h1': {
          const isAnnex = bk.t === 'h1' && /^Annexure/.test(bk.num);
          const txt = bk.t === 'contentsTitle' ? [{ text: bk.text, color: C.green }] : isAnnex ? [{ text: bk.num + ' — ' + bk.text, color: C.green }] : [{ text: bk.num + '.  ', color: C.red }, { text: bk.text, color: C.green }];
          const cellNode = { text: txt, fontSize: 13.5, bold: true, border: [false, false, false, true] };
          if (bk.id) cellNode.id = bk.id;
          add({ table: { widths: ['*'], body: [[cellNode]] }, layout: { hLineWidth: (i) => i === 1 ? 0.9 : 0, vLineWidth: () => 0, hLineColor: () => C.green, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 5 }, margin: [0, content.length && !pendingBreak ? 8 : 0, 0, 11], headlineLevel: 1 });
          break;
        }
        case 'h2': case 'h3': add({ text: bk.text, bold: true, color: C.green, fontSize: 10.5, margin: [0, 8, 0, 6] }); break;
        case 'p': add({ text: runs(bk.runs), fontSize: bk.size || 10.5, color: bk.color || C.ink, lineHeight: 1.3, margin: [0, 0, 0, 8] }); break;
        case 'toc': add({ table: { widths: [30, '*', 30], body: bk.entries.map(e => [
            { text: e.num, color: C.red, bold: true, fontSize: 10 }, { text: e.text, bold: e.bold, fontSize: 10, color: C.ink }, { text: '', pageReference: e.id, alignment: 'right', fontSize: 10, color: C.grey, bold: true }]) },
          layout: { hLineWidth: (i, node) => (i === 0 ? 0 : 0.4), vLineWidth: () => 0, hLineColor: () => '#E4E8E6', paddingTop: () => 8, paddingBottom: () => 5, paddingLeft: () => 0, paddingRight: () => 0 }, margin: [0, 18, 0, 0] });
          break;
        case 'cards': add(cards(bk)); break;
        case 'infoCards': add({ table: { widths: ['*', '*', '*'], body: [bk.items.map(it => ({ stack: [{ text: it.title, bold: true, color: C.green, fontSize: 10 }, { text: it.text, fontSize: 8.6, color: C.ink, margin: [0, 5, 0, 0], lineHeight: 1.25 }], fillColor: C.zebra }))] },
          layout: { hLineWidth: (i) => i === 0 ? 2.2 : 0.6, hLineColor: (i) => i === 0 ? C.green : C.rule, vLineWidth: () => 0.6, vLineColor: () => C.rule, paddingLeft: () => 10, paddingRight: () => 10, paddingTop: () => 10, paddingBottom: () => 12 }, margin: [0, 6, 0, 12] });
          break;
        case 'table': add(stdTable(bk)); break;
        case 'callout': {
          const s = []; if (bk.title) s.push({ text: runs(bk.title), fontSize: 11, margin: [0, 0, 0, 5] });
          s.push({ text: runs(bk.runs), fontSize: bk.title ? 10.2 : 10.5, lineHeight: 1.3, color: C.ink });
          add(boxTable(s, C.tint, C.green, 4)); break;
        }
        case 'darkCallout': add(boxTable([{ text: runs(bk.runs), color: C.white, fontSize: 11 }], C.green, C.red, 5, [14, 9])); break;
        case 'noteBox': { const nb = boxTable([{ text: runs(bk.runs), fontSize: 8.5, lineHeight: 1.25, color: C.ink }], '#FBF4EA', '#B7791F', 4, [10, 6]); nb.margin = [0, 0, 0, 0]; add(nb); break; }
        case 'clause': add(boxTable([{ text: bk.title.toUpperCase(), bold: true, fontSize: 7.4, characterSpacing: 0.8, color: C.green, margin: [0, 0, 0, 6] },
          ...bk.paras.map((t, i) => ({ text: t, italics: true, fontSize: 9, lineHeight: 1.3, color: '#333C45', margin: [0, i ? 6 : 0, 0, 0] }))], C.zebra, C.green, 3.5)); break;
        case 'caption': add({ text: bk.text, italics: true, fontSize: 7.8, color: C.grey, lineHeight: orient === 'landscape' ? 1.15 : 1.3, margin: [0, 0, 0, orient === 'landscape' ? 6 : 10] }); break;
        case 'bullets': add({ ul: bk.items.map(t => ({ text: t, fontSize: 10.5, lineHeight: 1.28, margin: [0, 0, 0, 2] })), markerColor: C.green, type: 'square', margin: [4, 0, 0, 8] }); break;
        case 'steps': add({ table: { widths: [14, '*'], body: bk.items.map((t, i) => [{ text: String(i + 1), bold: true, color: C.red, fontSize: 10.5 }, { text: t, fontSize: 10.5 }]) }, layout: 'noBorders', margin: [0, 0, 0, 16] }); break;
        case 'signature': add({ stack: [
            { canvas: [{ type: 'line', x1: 0, y1: 0, x2: cw(), y2: 0, lineWidth: 0.5, lineColor: C.rule }], margin: [0, 6, 0, 14] },
            { text: 'For Clear Thermal Energy (OPC) Private Limited', bold: true, color: C.green, fontSize: 10.5 },
            { text: ' ', margin: [0, 0, 0, 78] },
            { text: 'Authorised Signatory', bold: true, fontSize: 10.5 },
            { text: 'Clear Thermal Energy (OPC) Private Limited · Hyderabad, Telangana', fontSize: 8.5, color: C.grey, margin: [0, 2, 0, 0] }], unbreakable: true });
          break;
        case 'annex': add(annex(bk)); break;
        case 'site': {
          const a = assets[bk.img]; const w = 440; const h = w * bk.h / bk.w;
          add({ stack: [{ text: [{ text: bk.name, bold: true, color: C.green, fontSize: 10.5 }, { text: '   ·   ', color: C.light, fontSize: 9 }, { text: bk.note, color: C.grey, fontSize: 9 }], margin: [0, 6, 0, 6] },
            { image: a.dataUrl, width: w, height: Math.min(h, 300) }], margin: [0, 0, 0, 12], unbreakable: true });
          break;
        }
        default: break;
      }
    }

    const pages = {};
    const dd = {
      pageSize: 'A4', pageOrientation: 'portrait', pageMargins: (PORT.m),
      info: { title: doc.headerText, author: 'Clear Thermal Energy (OPC) Private Limited', subject: 'LPG conversion proposal' },
      defaultStyle: { font: 'Carlito', fontSize: 10.5, color: C.ink },
      content,
      header: (cur, count, size) => {
        if (cur === 1) return null;
        const land = size.orientation === 'landscape'; const m = land ? LAND.m[0] : PORT.m[0];
        return { margin: [m, 26, m, 0], stack: [
          { columns: [{ text: doc.headerText, fontSize: 7, color: C.grey }, { text: 'Clear Energy', fontSize: 7, bold: true, color: C.green, alignment: 'right', width: 80 }] },
          { canvas: [{ type: 'line', x1: 0, y1: 6, x2: size.width - 2 * m, y2: 6, lineWidth: 0.5, lineColor: C.rule }] }] };
      },
      footer: (cur, count, size) => {
        const land = size.orientation === 'landscape'; const m = land ? LAND.m[0] : PORT.m[0];
        if (cur === 1) return { text: 'Clear Thermal Energy (OPC) Private Limited · Hyderabad, Telangana · in association with HPCL', fontSize: 7, color: C.grey, alignment: 'center', margin: [m, 16, m, 0] };
        return { margin: [m, 10, m, 0], stack: [
          { canvas: [{ type: 'line', x1: 0, y1: 0, x2: size.width - 2 * m, y2: 0, lineWidth: 0.5, lineColor: C.rule }] },
          { columns: [{ text: 'Commercially confidential · Clear Thermal Energy (OPC) Private Limited', fontSize: 7, color: C.grey },
            { text: [{ text: 'Page ' }, { text: String(cur), bold: true, color: C.ink }, { text: ' of ' + count }], fontSize: 7, color: C.grey, alignment: 'right', width: 90 }], margin: [0, 5, 0, 0] }] };
      },
      pageBreakBefore: (node) => { if (node && node.id && node.startPosition) pages[node.id] = node.startPosition.pageNumber; return false; },
    };
    return { dd, pages };
  }

  function fontsVfs(fontB64) {
    return { vfs: { 'Carlito-Regular.ttf': fontB64.regular, 'Carlito-Bold.ttf': fontB64.bold, 'Carlito-Italic.ttf': fontB64.italic, 'Carlito-BoldItalic.ttf': fontB64.bolditalic },
      fonts: { Carlito: { normal: 'Carlito-Regular.ttf', bold: 'Carlito-Bold.ttf', italics: 'Carlito-Italic.ttf', bolditalics: 'Carlito-BoldItalic.ttf' } } };
  }

  // Render and resolve { blob, pages } — pages maps section ids to page numbers (used for the Word contents page).
  function render(pdfMake, doc, assets, fontB64) {
    const { dd, pages } = build(doc, assets, doc.C);
    const fv = fontsVfs(fontB64);
    return new Promise((resolve, reject) => {
      try {
        const pdf = pdfMake.createPdf(dd, null, fv.fonts, fv.vfs);
        pdf.getBuffer((buf) => resolve({ bytes: buf, pages }));
      } catch (e) { reject(e); }
    });
  }
  return { render, build };
})();
if (typeof module !== 'undefined') module.exports = RPDF;

