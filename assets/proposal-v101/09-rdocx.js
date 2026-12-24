
/* Word renderer (docx). Same blocks, same page breaks as the PDF; contents page
   numbers come from the PDF layout (Carlito and Calibri share metrics). */
const RDOCX = (function () {
  'use strict';
  function render(docx, doc, assets, pages) {
    const { Document, Packer, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell, WidthType, BorderStyle, ShadingType,
      AlignmentType, VerticalAlign, PageOrientation, Header, Footer, PageNumber, TabStopType, LevelFormat, TableLayoutType } = docx;
    const C = doc.C; const hex = (c) => (c || '').replace('#', '');
    const PORT = { w: 11906, h: 16838, m: { top: 1240, bottom: 1120, left: 1080, right: 1080, header: 520, footer: 560 } };
    const LAND = { w: 11906, h: 16838, m: { top: 1000, bottom: 880, left: 720, right: 720, header: 440, footer: 440 } };
    const cwOf = (o) => o === 'landscape' ? 16838 - 1440 : 11906 - 2160;
    const AL = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT };
    const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
    const line = (color = C.rule, size = 4) => ({ style: BorderStyle.SINGLE, size, color: hex(color) });
    const allB = (b) => ({ top: b, bottom: b, left: b, right: b });
    const shade = (fill) => fill ? { type: ShadingType.CLEAR, color: 'auto', fill: hex(fill) } : undefined;

    const tr = (r, base = {}) => new TextRun(Object.assign({ font: 'Calibri' }, base, {
      text: r.text, bold: r.b ?? base.bold, italics: r.i ?? base.italics, color: hex(r.color || base.color), size: r.size ? r.size * 2 : base.size,
      superScript: r.sup || undefined, underline: r.u ? {} : undefined }));
    const runs = (rs, base) => rs.map(r => tr(r, base));
    const para = (children, o = {}) => new Paragraph(Object.assign({ children, spacing: { after: 160, line: 300 } }, o));

    let orient = 'portrait';
    let pendingBreak = false;
    const sections = [];
    let cur = null;
    const newSection = (o, isCover) => { cur = { orientation: o, children: [], cover: !!isCover }; sections.push(cur); };
    const brk = () => { const x = pendingBreak; pendingBreak = false; return x; };
    const addPara = (p) => cur.children.push(p);
    const addTable = (t) => { if (pendingBreak) { pendingBreak = false; cur.children.push(new Paragraph({ pageBreakBefore: true, spacing: { after: 0, line: 240 }, children: [new TextRun({ text: '', size: 2 })] })); } cur.children.push(t); };

    const absW = (ws) => { const s = ws.reduce((a, b) => a + b, 0); const W = cwOf(orient); const out = ws.map(w => Math.floor(w / s * W)); return out; };
    const cellParas = (c, size, align, head) => {
      const base = { size: size * 2, bold: head || c.b, italics: c.i, color: head || c.dark ? C.white : (c.color || C.ink) };
      const kids = c.runs ? runs(c.runs, base) : [tr({ text: c.text ?? '' }, base)];
      return [new Paragraph({ children: kids, alignment: AL[c.align || align || 'left'], spacing: { after: 0, line: 252 } })];
    };

    function stdTable(bk) {
      const size = bk.size || 9; const widths = absW(bk.widths); const rows = [];
      const mkRow = (cells, kind, ri) => {
        const out = []; let col = 0;
        for (let i = 0; i < cells.length; i++) {
          let c = cells[i]; if (c === null || c === undefined) c = { text: '' }; if (typeof c !== 'object') c = { text: String(c) };
          const span = c.colSpan || 1; const w = widths.slice(col, col + span).reduce((a, b) => a + b, 0);
          const colAlign = kind === 'head' ? 'center' : (bk.alignCols ? bk.alignCols[col] : (bk.align === 'center' ? 'center' : 'left'));
          let fill = null; if (kind === 'head' || c.dark) fill = C.green; else if (kind === 'foot') fill = bk.kind === 'boq' && col > 0 ? '#EEF2F0' : C.zebra; else if (ri % 2 === 1) fill = C.zebra;
          const cc = Object.assign({}, c); if (bk.kind === 'kv' && col === 0 && kind === 'body') { cc.b = true; cc.color = C.green; }
          out.push(new TableCell({ children: cellParas(cc, size, c.align || colAlign, kind === 'head'), width: { size: w, type: WidthType.DXA }, columnSpan: span > 1 ? span : undefined,
            shading: shade(fill), verticalAlign: VerticalAlign.CENTER, margins: { top: bk.kind === 'kv' ? 80 : 60, bottom: bk.kind === 'kv' ? 80 : 60, left: 100, right: 100 } }));
          col += span; i += span - 1;
        }
        return new TableRow({ children: out, tableHeader: kind === 'head', cantSplit: true });
      };
      (bk.head || []).forEach(r => rows.push(mkRow(r, 'head', 0)));
      bk.body.forEach((r, ri) => rows.push(mkRow(r, 'body', ri)));
      (bk.foot || []).forEach(r => rows.push(mkRow(r, 'foot', 0)));
      return new Table({ rows, width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED,
        borders: { top: line(), bottom: line(), left: line(), right: line(), insideHorizontal: line(), insideVertical: line() } });
    }
    const GAPS = new Set();
    const gap = (after = 120) => { const g = new Paragraph({ spacing: { after, line: 240 }, children: [new TextRun({ text: '', size: 4 })] }); GAPS.add(g); return g; };

    function box(childParas, fill, leftColor, leftSize, pad = [240, 200]) {
      const W = cwOf(orient);
      return new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: [W], layout: TableLayoutType.FIXED,
        borders: { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE },
        rows: [new TableRow({ cantSplit: true, children: [new TableCell({ children: childParas, width: { size: W, type: WidthType.DXA }, shading: shade(fill),
          borders: { top: NONE, bottom: NONE, right: NONE, left: { style: BorderStyle.SINGLE, size: leftSize, color: hex(leftColor) } },
          margins: { top: pad[1], bottom: pad[1], left: pad[0], right: pad[0] } })] })] });
    }

    function cards(bk) {
      const n = bk.items.length; const W = cwOf(orient); const w = Math.floor(W / n);
      const cells = bk.items.map(it => new TableCell({ width: { size: w, type: WidthType.DXA }, margins: { top: 230, bottom: 210, left: 100, right: 100 }, verticalAlign: VerticalAlign.TOP, children: [
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [tr({ text: it.big }, { bold: true, size: n === 4 ? 38 : 36, color: it.color || C.green })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 20 }, children: [tr({ text: it.label.toUpperCase() }, { size: 13, color: C.grey, characterSpacing: 20 })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [tr({ text: it.sub || '' }, { size: 15, color: C.grey })] })] }));
      return new Table({ width: { size: w * n, type: WidthType.DXA }, columnWidths: Array(n).fill(w), layout: TableLayoutType.FIXED, rows: [new TableRow({ children: cells, cantSplit: true })],
        borders: { top: line(), bottom: line(), left: line(), right: line(), insideHorizontal: line(), insideVertical: line() } });
    }

    function annex(bk) {
      const T = bk.table; const widths = absW([20, 30, 42, 44, 36, 38, 50, 38, 40, 54, 42, 34, 40, 54, 46, 52, 64]);
      const hs = 13, fs = 14;
      const H = (t, fill, col, span = 1, rowSpan) => new TableCell({ children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0, line: 228 }, children: [tr({ text: t }, { bold: true, size: hs, color: C.white })] })],
        shading: shade(fill), verticalAlign: VerticalAlign.CENTER, columnSpan: span > 1 ? span : undefined, rowSpan, width: { size: widths.slice(col, col + span).reduce((a, b) => a + b, 0), type: WidthType.DXA }, margins: { top: 40, bottom: 40, left: 50, right: 50 } });
      const r1 = new TableRow({ tableHeader: true, children: [H('S.No.', C.annexDark, 0, 1, 2), H('Month', C.annexDark, 1, 1, 2), H('Price date', C.annexDark, 2, 1, 2), H(bk.fuelLabel, C.annexDark, 3, 7), H('LPG', C.annexGreen, 10, 4), H('SAVING WITH LPG', C.red, 14, 3)] });
      const labels = [[bk.priceLabel, C.annexDark], ['Transport incl. GST (₹/L)', C.annexDark], ['Delivered cost (₹/L)', C.annexDark], [`Fuel cost per hour @ ${bk.Lph} L (₹)`, C.annexDark], ['Maint. @ 1% (₹/hr)', C.annexDark], ['Pre-heating (₹/hr)', C.annexDark], ['Total operating cost per hour (₹)', C.annexDark],
        ['LPG price before GST (₹/kg)', C.annexGreen], ['Transport (₹/kg)', C.annexGreen], ['Delivered price (₹/kg)', C.annexGreen], [`Fuel cost per hour @ ${bk.kgph} kg (₹)`, C.annexGreen],
        ['Per hour (₹)', C.red], [`Per day @ ${bk.hours} hrs (₹)`, C.red], [`Per month @ ${bk.days} days (₹)`, C.red]];
      const r2 = new TableRow({ tableHeader: true, children: labels.map((l, i) => H(l[0], l[1], i + 3)) });
      const n = (x) => PE.inr(x); const money = (x) => (x < 0 ? '-₹' + PE.inr(-x) : '₹' + PE.inr(x));
      const D = (t, i, z, o = {}) => new TableCell({ width: { size: widths[i], type: WidthType.DXA }, shading: shade(z), margins: { top: 30, bottom: 25, left: 50, right: 50 }, verticalAlign: VerticalAlign.CENTER,
        children: [new Paragraph({ alignment: o.align || AlignmentType.RIGHT, spacing: { after: 0, line: 228 }, children: [tr({ text: t }, { size: fs, bold: o.b, color: o.color || C.ink })] })] });
      const rows = [r1, r2];
      T.rows.forEach((r, k) => {
        const z = k % 2 === 1 ? C.zebra : null; const neg = r.saveHr < 0;
        const vals = [String(k + 1), r.label, r.dateLabel, n(r.price), n(r.transport), n(r.delivered), n(r.fuelHr), n(r.maintHr), n(r.preHr), money(r.totalHr), n(r.lpgNet), n(0), n(r.lpgNet), money(r.lpgHr), money(r.saveHr), money(r.saveDay), money(r.saveMonth)];
        rows.push(new TableRow({ cantSplit: true, children: vals.map((v, i) => D(v, i, z, { align: i < 3 ? AlignmentType.CENTER : AlignmentType.RIGHT, b: i === 9 || i === 13 || i === 16, color: i >= 14 ? (neg ? C.red : (i === 16 ? C.green : C.ink)) : C.ink })) }));
      });
      const spanW = widths.slice(0, 16).reduce((a, b) => a + b, 0);
      const totRow = (label, val, fill, color) => new TableRow({ cantSplit: true, children: [
        new TableCell({ columnSpan: 16, width: { size: spanW, type: WidthType.DXA }, shading: shade(fill), margins: { top: 40, bottom: 40, left: 60, right: 60 }, children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { after: 0 }, children: [tr({ text: label }, { bold: true, size: 16, color })] })] }),
        new TableCell({ width: { size: widths[16], type: WidthType.DXA }, shading: shade(fill), margins: { top: 40, bottom: 40, left: 50, right: 50 }, children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { after: 0 }, children: [tr({ text: (val < 0 ? '-₹' : '₹') + PE.inr(Math.abs(val)) }, { bold: true, size: 16, color })] })] })] });
      rows.push(totRow(bk.totalLabel, T.total, C.green, C.white));
      if (bk.avg) rows.push(totRow('Average per month', T.avg, C.tint, C.ink));
      return new Table({ rows, width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED,
        borders: { top: line(C.rule, 3), bottom: line(C.rule, 3), left: line(C.rule, 3), right: line(C.rule, 3), insideHorizontal: line(C.rule, 3), insideVertical: line(C.rule, 3) } });
    }

    const img = (name, wPt, hPt) => { const a = assets[name]; return new ImageRun({ data: a.bytes, type: a.type, transformation: { width: Math.round(wPt * 4 / 3), height: Math.round(hPt * 4 / 3) } }); };
    const fitWH = (a, maxW, maxH) => { const r = Math.min(maxW / a.w, maxH / a.h); return [a.w * r, a.h * r]; };
    const spaced = (t, color) => tr({ text: t }, { bold: true, size: 15, color, characterSpacing: 64 });

    function cover(bk) {
      const ce = assets['ce-logo.png'];
      addPara(new Paragraph({ spacing: { before: 400, after: 1160 }, children: [img('ce-logo.png', 124, 124 * ce.h / ce.w)] }));
      addPara(new Paragraph({ spacing: { after: 200 }, children: [spaced('PROPOSAL', C.red)] }));
      addPara(new Paragraph({ spacing: { after: 280 }, children: [tr({ text: bk.title1 }, { bold: true, size: 46, color: C.green })] }));
      addPara(new Paragraph({ spacing: { after: 320 }, border: { bottom: { style: BorderStyle.SINGLE, size: 10, color: hex(C.red), space: 14 } }, children: [tr({ text: bk.title2 }, { bold: true, size: 46, color: C.ink })] }));
      addPara(new Paragraph({ spacing: { before: 120, after: 880 }, children: [tr({ text: bk.tagline }, { italics: true, size: 20, color: C.grey })] }));
      addPara(new Paragraph({ spacing: { after: 240 }, children: [spaced('PRESENTED TO', C.grey)] }));
      if (bk.logo) { const [w, h] = fitWH(bk.logo, 150, 52); addPara(new Paragraph({ spacing: { after: 160 }, children: [new ImageRun({ data: bk.logo.bytes, type: bk.logo.type, transformation: { width: Math.round(w * 4 / 3), height: Math.round(h * 4 / 3) } })] })); }
      addPara(new Paragraph({ spacing: { after: 60 }, children: [tr({ text: bk.company }, { bold: true, size: 26, color: C.ink })] }));
      if (bk.address) addPara(new Paragraph({ spacing: { after: 40 }, children: [tr({ text: bk.address }, { size: 17, color: C.grey })] }));
      if (bk.attention) addPara(new Paragraph({ spacing: { after: 0 }, children: [tr({ text: 'Kind attention: ' + bk.attention }, { size: 17, color: C.grey })] }));
      addPara(new Paragraph({ spacing: { before: bk.logo ? 680 : 880, after: 360 }, children: [spaced('PRESENTED BY', C.grey)] }));
      const hp = assets['hpcl-logo.png'];
      const W = cwOf('portrait'); const ws = [1400, 1250, 900, W - 3550];
      const tc = (children, w, o = {}) => new TableCell(Object.assign({ children, width: { size: w, type: WidthType.DXA }, borders: { top: NONE, bottom: NONE, left: NONE, right: NONE } }, o));
      cur.children.push(new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: ws, layout: TableLayoutType.FIXED, borders: { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE }, rows: [new TableRow({ children: [
        tc([new Paragraph({ children: [img('ce-logo.png', 66, 66 * ce.h / ce.w)] })], ws[0]),
        tc([new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, after: 0 }, children: [tr({ text: 'in association' }, { size: 14, color: C.grey })] }), new Paragraph({ alignment: AlignmentType.CENTER, children: [tr({ text: 'with' }, { size: 14, color: C.grey })] })], ws[1]),
        tc([new Paragraph({ children: [img('hpcl-logo.png', 34, 34 * hp.h / hp.w)] })], ws[2]),
        tc([new Paragraph({ spacing: { before: 280, after: 60 }, children: [tr({ text: 'Clear Thermal Energy (OPC) Private Limited' }, { bold: true, size: 19, color: C.green })] }),
          new Paragraph({ spacing: { after: 20 }, children: [tr({ text: 'Thermal Energy as a Service · Hyderabad, Telangana' }, { size: 16, color: C.grey })] }),
          new Paragraph({ children: [tr({ text: 'in association with Hindustan Petroleum Corporation Limited' }, { size: 16, color: C.grey })] })], ws[3]),
      ] })] }));
      const refRuns = []; if (bk.ref) refRuns.push(tr({ text: 'Reference: ' + bk.ref + '   ·   ' }, { size: 15, color: C.grey }));
      refRuns.push(tr({ text: bk.date.day }, { size: 15, color: C.grey }), tr({ text: bk.date.suffix, sup: true }, { size: 15, color: C.grey }), tr({ text: ' ' + bk.date.rest + '   ·   Commercially confidential' }, { size: 15, color: C.grey }));
      addPara(new Paragraph({ spacing: { before: 440 }, border: { top: { style: BorderStyle.SINGLE, size: 4, color: hex(C.rule), space: 8 } }, children: refRuns }));
    }

    newSection('portrait', true);
    for (const bk of doc.blocks) {
      switch (bk.t) {
        case 'pageBreak': {
          while (cur.children.length && GAPS.has(cur.children[cur.children.length - 1])) cur.children.pop();
          const first = sections.length === 1 && cur.cover;
          if (first || bk.orientation !== orient) { orient = bk.orientation; newSection(orient); }
          else pendingBreak = true;
          break;
        }
        case 'cover': cover(bk); break;
        case 'contentsTitle': case 'h1': {
          const isAnnex = bk.t === 'h1' && /^Annexure/.test(bk.num);
          const rr = bk.t === 'contentsTitle' ? [{ text: bk.text, color: C.green }] : isAnnex ? [{ text: bk.num + ' — ' + bk.text, color: C.green }] : [{ text: bk.num + '.  ', color: C.red }, { text: bk.text, color: C.green }];
          addPara(new Paragraph({ pageBreakBefore: brk() || undefined, keepNext: true, spacing: { before: cur.children.length ? 200 : 0, after: 240 }, border: { bottom: { style: BorderStyle.SINGLE, size: 7, color: hex(C.green), space: 5 } }, children: runs(rr, { bold: true, size: 27 }) }));
          break;
        }
        case 'h2': case 'h3': addPara(new Paragraph({ pageBreakBefore: brk() || undefined, keepNext: true, spacing: { before: 160, after: 120 }, children: [tr({ text: bk.text }, { bold: true, size: 21, color: C.green })] })); break;
        case 'p': addPara(new Paragraph({ pageBreakBefore: brk() || undefined, spacing: { after: 160, line: 312 }, children: runs(bk.runs, { size: (bk.size || 10.5) * 2, color: bk.color || C.ink }) })); break;
        case 'toc': {
          const W = cwOf('portrait'); const ws = [620, W - 1240, 620];
          const rows = bk.entries.map(e => new TableRow({ children: [
            new TableCell({ width: { size: ws[0], type: WidthType.DXA }, margins: { top: 150, bottom: 90 }, children: [new Paragraph({ children: [tr({ text: e.num }, { bold: true, color: C.red, size: 20 })] })] }),
            new TableCell({ width: { size: ws[1], type: WidthType.DXA }, margins: { top: 150, bottom: 90 }, children: [new Paragraph({ children: [tr({ text: e.text }, { bold: e.bold, size: 20, color: C.ink })] })] }),
            new TableCell({ width: { size: ws[2], type: WidthType.DXA }, margins: { top: 150, bottom: 90 }, children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [tr({ text: String(pages[e.id] || '') }, { bold: true, size: 20, color: C.grey })] })] })] }));
          cur.children.push(new Table({ rows, width: { size: W, type: WidthType.DXA }, columnWidths: ws, layout: TableLayoutType.FIXED,
            borders: { top: NONE, left: NONE, right: NONE, insideVertical: NONE, bottom: line('#E4E8E6', 3), insideHorizontal: line('#E4E8E6', 3) } }));
          break;
        }
        case 'cards': addTable(cards(bk)); cur.children.push(gap(200)); break;
        case 'infoCards': {
          const W = cwOf(orient); const w = Math.floor(W / 3);
          addTable(new Table({ width: { size: w * 3, type: WidthType.DXA }, columnWidths: [w, w, w], layout: TableLayoutType.FIXED,
            borders: { top: line(C.green, 18), bottom: line(), left: line(), right: line(), insideHorizontal: line(), insideVertical: line() },
            rows: [new TableRow({ cantSplit: true, children: bk.items.map(it => new TableCell({ width: { size: w, type: WidthType.DXA }, shading: shade(C.zebra), margins: { top: 200, bottom: 220, left: 200, right: 200 },
              children: [new Paragraph({ spacing: { after: 100 }, children: [tr({ text: it.title }, { bold: true, color: C.green, size: 20 })] }), new Paragraph({ spacing: { after: 0, line: 276 }, children: [tr({ text: it.text }, { size: 17, color: C.ink })] })] })) })] }));
          cur.children.push(gap(200)); break;
        }
        case 'table': addTable(stdTable(bk)); cur.children.push(gap(bk.kind === 'boq' ? 60 : 160)); break;
        case 'callout': {
          const kids = []; if (bk.title) kids.push(new Paragraph({ spacing: { after: 100 }, children: runs(bk.title, { size: 22 }) }));
          kids.push(new Paragraph({ spacing: { after: 0, line: 300 }, children: runs(bk.runs, { size: bk.title ? 20 : 21, color: C.ink }) }));
          addTable(box(kids, C.tint, C.green, 32)); cur.children.push(gap(180)); break;
        }
        case 'darkCallout': addTable(box([new Paragraph({ spacing: { after: 0 }, children: runs(bk.runs, { size: 22, color: C.white }) })], C.green, C.red, 40, [280, 170])); cur.children.push(gap(200)); break;
        case 'noteBox': addTable(box([new Paragraph({ spacing: { after: 0, line: 290 }, children: runs(bk.runs, { size: 18, color: C.ink }) })], '#FBF4EA', '#B7791F', 32)); cur.children.push(gap(120)); break;
        case 'clause': {
          const kids = [new Paragraph({ spacing: { after: 120 }, children: [tr({ text: bk.title.toUpperCase() }, { bold: true, size: 15, color: C.green, characterSpacing: 16 })] })];
          bk.paras.forEach((t, i) => kids.push(new Paragraph({ spacing: { before: i ? 120 : 0, after: 0, line: 290 }, children: [tr({ text: t }, { italics: true, size: 18, color: '#333C45' })] })));
          addTable(box(kids, C.zebra, C.green, 28)); cur.children.push(gap(180)); break;
        }
        case 'caption': addPara(new Paragraph({ pageBreakBefore: brk() || undefined, spacing: { before: 60, after: 200, line: 276 }, children: [tr({ text: bk.text }, { italics: true, size: 16, color: C.grey })] })); break;
        case 'bullets': bk.items.forEach(t => addPara(new Paragraph({ numbering: { reference: 'sq', level: 0 }, spacing: { after: 40, line: 300 }, children: [tr({ text: t }, { size: 21, color: C.ink })] }))); cur.children.push(gap(100)); break;
        case 'steps': bk.items.forEach((t, i) => addPara(new Paragraph({ spacing: { after: 60, line: 300 }, indent: { left: 300, hanging: 300 }, tabStops: [{ type: TabStopType.LEFT, position: 300 }],
          children: [tr({ text: String(i + 1) }, { bold: true, color: C.red, size: 21 }), tr({ text: '\t' + t }, { size: 21, color: C.ink })] }))); break;
        case 'signature':
          addPara(new Paragraph({ keepNext: true, spacing: { before: 360, after: 1500 }, border: { top: { style: BorderStyle.SINGLE, size: 4, color: hex(C.rule), space: 14 } }, children: [tr({ text: 'For Clear Thermal Energy (OPC) Private Limited' }, { bold: true, color: C.green, size: 21 })] }));
          addPara(new Paragraph({ keepNext: true, spacing: { after: 40 }, children: [tr({ text: 'Authorised Signatory' }, { bold: true, size: 21 })] }));
          addPara(new Paragraph({ children: [tr({ text: 'Clear Thermal Energy (OPC) Private Limited · Hyderabad, Telangana' }, { size: 17, color: C.grey })] }));
          break;
        case 'annex': addTable(annex(bk)); break;
        case 'site': {
          const a = assets[bk.img]; const w = 440; const h = Math.min(w * bk.h / bk.w, 300);
          addPara(new Paragraph({ pageBreakBefore: brk() || undefined, keepNext: true, spacing: { before: 120, after: 120 }, children: [tr({ text: bk.name }, { bold: true, color: C.green, size: 21 }), tr({ text: '   ·   ' }, { color: C.light, size: 18 }), tr({ text: bk.note }, { color: C.grey, size: 18 })] }));
          addPara(new Paragraph({ spacing: { after: 240 }, children: [img(bk.img, w, h)] }));
          break;
        }
        default: break;
      }
    }

    const mkHeader = (o) => new Header({ children: [new Paragraph({ tabStops: [{ type: TabStopType.RIGHT, position: cwOf(o) }], border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: hex(C.rule), space: 6 } },
      children: [tr({ text: doc.headerText }, { size: 14, color: C.grey }), tr({ text: '\tClear Energy' }, { size: 14, bold: true, color: C.green })] })] });
    const mkFooter = (o) => new Footer({ children: [new Paragraph({ style: 'CEFoot', tabStops: [{ type: TabStopType.RIGHT, position: cwOf(o) }], border: { top: { style: BorderStyle.SINGLE, size: 4, color: hex(C.rule), space: 6 } },
      children: [tr({ text: 'Commercially confidential · Clear Thermal Energy (OPC) Private Limited' }, { size: 14, color: C.grey }), tr({ text: '\tPage ' }, { size: 14, color: C.grey }),
        new TextRun({ children: [PageNumber.CURRENT], bold: true, size: 14, color: hex(C.ink), font: 'Calibri' }), tr({ text: ' of ' }, { size: 14, color: C.grey }), new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 14, color: hex(C.grey), font: 'Calibri' })] })] });
    const coverFooter = new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [tr({ text: 'Clear Thermal Energy (OPC) Private Limited · Hyderabad, Telangana · in association with HPCL' }, { size: 14, color: C.grey })] })] });

    const d = new Document({
      creator: 'Clear Thermal Energy (OPC) Private Limited', title: doc.headerText, description: 'LPG conversion proposal',
      styles: { default: { document: { run: { font: 'Calibri', size: 21, color: hex(C.ink) } } }, paragraphStyles: [{ id: 'CEFoot', name: 'CE Footer', basedOn: 'Normal', run: { font: 'Calibri', size: 14, color: hex(C.grey) }, paragraph: { spacing: { after: 0 } } }] },
      numbering: { config: [{ reference: 'sq', levels: [{ level: 0, format: LevelFormat.BULLET, text: '▪', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 260 } }, run: { color: hex(C.green), font: 'Calibri' } } }] }] },
      sections: sections.map(s => {
        const P = s.orientation === 'landscape' ? LAND : PORT;
        return { properties: { page: { size: { width: P.w, height: P.h, orientation: s.orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT }, margin: P.m } },
          headers: { default: s.cover ? new Header({ children: [new Paragraph({ children: [] })] }) : mkHeader(s.orientation) },
          footers: { default: s.cover ? coverFooter : mkFooter(s.orientation) },
          children: s.children.length ? s.children : [new Paragraph({ children: [] })] };
      }),
    });
    return Packer.toBlob ? Packer.toBlob(d) : Packer.toBuffer(d);
  }
  return { render };
})();
if (typeof module !== 'undefined') module.exports = RDOCX;

