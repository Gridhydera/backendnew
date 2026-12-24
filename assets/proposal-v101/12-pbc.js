
/* Shared by the Grid web and mobile Proposal Builder: file building, names, kit suggestions,
   prices and settings, saved proposals. Uses PE (engine), PI (industries), PC (content),
   RPDF / RDOCX / RXLSX (renderers) and GH (host bridge). */
const PBC = (function () {
  'use strict';
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const FUEL_NAME = { FO: 'Furnace Oil', LDO: 'LDO', HSD: 'HSD', TYRE: 'Tyre Oil' };

  // ---------- prices and settings ----------
  function mergeSettings(d) {
    d = Object.assign({}, d || {}); delete d.updatedAt;
    return Object.assign(clone(PE.DEFAULT_SETTINGS), d, { factor: Object.assign({}, PE.DEFAULT_SETTINGS.factor, d.factor || {}), preheat: Object.assign({}, PE.DEFAULT_SETTINGS.preheat, d.preheat || {}) });
  }
  function cleanPrices(rows) {
    if (!Array.isArray(rows)) return null; const seen = new Set(); const out = [];
    rows.forEach(r => { if (!r || !/^\d{4}-\d{2}$/.test(String(r.month || ''))) return; if (seen.has(r.month)) return; seen.add(r.month);
      out.push({ month: r.month, date: /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || '')) ? r.date : r.month + '-01', FO: PE.num(r.FO), LDO: PE.num(r.LDO), HSD: PE.num(r.HSD), LPG: PE.num(r.LPG) }); });
    return out.length ? out : null;
  }
  // Grid's prices win over this device's; this device's win over the built-in ones.
  function loadPrices() {
    const g = GH.store.get('prices', null);
    if (g && cleanPrices(g.rows)) return { rows: cleanPrices(g.rows), source: g.source || 'device', updatedAt: g.updatedAt || null };
    return { rows: PE.DEFAULT_PRICES.map(p => Object.assign({}, p)), source: 'built-in', updatedAt: null };
  }
  function savePrices(rows, source) { const v = { rows, source: source || 'device', updatedAt: new Date().toISOString() }; GH.store.set('prices', v); return v; }
  const loadSettings = () => mergeSettings(GH.store.get('settings', null));
  function saveSettings(st) { GH.store.set('settings', Object.assign({}, st, { updatedAt: new Date().toISOString() })); }

  // ---------- saved proposals (this device, unless Grid supplies the list) ----------
  let hostList = null;
  const listSaved = () => hostList || GH.store.get('proposals', []);
  function setHostList(list) { hostList = Array.isArray(list) ? list.map(p => Object.assign({}, p, { id: String(p.id || p.proposalId || Math.random().toString(36).slice(2)) })) : null; }
  const usingHostList = () => !!hostList;
  function saveProposal(p) {
    const now = new Date().toISOString();
    const rec = Object.assign({}, p, { id: p.id || ('p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), savedAt: now, company: (p.inp && p.inp.company || '').trim() });
    if (!hostList) { const all = GH.store.get('proposals', []).filter(x => x.id !== rec.id); all.unshift(rec); if (!GH.store.set('proposals', all.slice(0, 200))) { GH.store.set('proposals', all.slice(0, 30)); } }
    else { hostList = [rec].concat(hostList.filter(x => x.id !== rec.id)); }
    GH.emit('saved', { proposal: rec, leadId: rec.leadId || null });
    return rec;
  }
  function deleteProposal(id) {
    if (!hostList) GH.store.set('proposals', GH.store.get('proposals', []).filter(x => x.id !== id)); else hostList = hostList.filter(x => x.id !== id);
    GH.emit('deleted', { id });
  }

  // ---------- equipment kit and default cost list ----------
  function kitNumbers(inp, settings) {
    const f = settings.factor[inp.fuel] || 0.6; const h = PE.num(inp.hours), dl = PE.num(inp.dailyL);
    const kgph = h > 0 && dl > 0 ? dl / h * f : 0; const dailyKg = dl > 0 ? dl * f : 0;
    const z = PE.sizing(inp, settings); const sc = z.cylinders, sv = z.vaporisers;
    return { kgph: kgph || z.kgph, sc, sv, cyl: PE.num(inp.cylinders) ?? sc, vap: PE.num(inp.vaporisers) ?? sv, sizing: z };
  }
  function defaultRows(inp, settings) { const k = kitNumbers(inp, settings); return PE.defaultBoq(inp, k.cyl, k.vap, PE.num(inp.installDays) || settings.installDays); }

  // ---------- logo ----------
  function logoFromBlob(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob); const img = new Image();
      img.onload = () => {
        const r = Math.min(1, 640 / img.naturalWidth, 320 / img.naturalHeight);
        const w = Math.max(1, Math.round(img.naturalWidth * r)), h = Math.max(1, Math.round(img.naturalHeight * r));
        const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h); URL.revokeObjectURL(url);
        let dataUrl = c.toDataURL('image/png'), type = 'png';
        if (dataUrl.length > 180000) { dataUrl = c.toDataURL('image/jpeg', 0.9); type = 'jpg'; }
        resolve({ dataUrl, type, w, h });
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not an image the phone or browser can read. Use PNG or JPG.')); };
      img.src = url;
    });
  }
  function logoFromDataUrl(dataUrl) { return fetch(dataUrl).then(r => r.blob()).then(logoFromBlob); }
  const bytesOf = (dataUrl) => { const b = atob(dataUrl.split(',')[1]); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };

  // ---------- files ----------
  const fname = (res, kind) => {
    const sn = (res.inp.shortName || res.inp.company || 'Proposal').trim().replace(/[\\/:*?"<>|]+/g, '-'); const fuel = FUEL_NAME[res.fuel.code];
    if (kind === 'xlsx') return `${sn} - ${fuel} vs LPG Cost Comparison.xlsx`;
    if (kind === 'zip') return `${sn} - ${fuel} to LPG Proposal.zip`;
    return `${sn} - ${fuel} to LPG Proposal.${kind}`;
  };
  const MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', zip: 'application/zip' };
  async function build(inp, logo, prices, settings, kinds, status) {
    const res = PE.compute(inp, prices, settings);
    if (!res.ok) throw new Error(res.errors[0]);
    if (!window.pdfMake || !window.docx || !window.ExcelJS || !window.JSZip) throw new Error('The document tools did not load. Close and reopen the Proposal Builder.');
    const { assets, fonts } = GH.assets();
    (status || (() => {}))('Building the proposal…');
    const lg = logo ? Object.assign({}, logo, { bytes: bytesOf(logo.dataUrl) }) : null;
    const doc = PC.build(res, { customerLogo: lg });
    const out = { res };
    const pdf = await RPDF.render(window.pdfMake, doc, assets, fonts);
    if (kinds.includes('pdf')) out.pdf = new Blob([pdf.bytes], { type: MIME.pdf });
    if (kinds.includes('docx')) { (status || (() => {}))('Writing the Word file…'); const d = await RDOCX.render(window.docx, doc, assets, pdf.pages); out.docx = d.type ? d : new Blob([d], { type: MIME.docx }); }
    if (kinds.includes('xlsx')) { (status || (() => {}))('Writing the Excel sheet…'); out.xlsx = new Blob([await RXLSX.render(window.ExcelJS, res)], { type: MIME.xlsx }); }
    return out;
  }
  async function files(inp, logo, prices, settings, kind, status) {
    const kinds = kind === 'zip' || kind === 'all' ? ['pdf', 'docx', 'xlsx'] : [kind];
    const out = await build(inp, logo, prices, settings, kinds, status);
    const list = kinds.map(k => ({ kind: k, name: fname(out.res, k), blob: out[k] }));
    if (kind === 'zip') { const z = new JSZip(); list.forEach(f => z.file(f.name, f.blob)); const blob = await z.generateAsync({ type: 'blob', mimeType: MIME.zip }); return { res: out.res, files: [{ kind: 'zip', name: fname(out.res, 'zip'), blob }] }; }
    return { res: out.res, files: list };
  }
  // What Grid gets with every file: enough to attach it to the lead and show the headline numbers.
  function summary(res) {
    if (!res || !res.ok) return null; const A = res.tableA;
    return { company: res.inp.company, shortName: res.inp.shortName, ref: res.inp.ref || '', date: res.inp.date, industry: res.prof.indKey, fuel: res.fuel.code, model: res.epc ? 'epc' : 'teaas',
      months: A.n, from: A.start, to: A.end, savingPerMonthAvg: Math.round(A.avg), savingTotal: Math.round(A.total), lpgKgPerMonth: Math.round(res.emissions.monthlyKg), lpgKgPerHour: +res.base.kgph.toFixed(2),
      co2TonnesPerYear: Math.round(res.emissions.co2YearT), projectPrice: Math.round(res.boq.total), paybackMonths: res.payback ? +res.payback.toFixed(1) : null, cylinders: res.cylinders, vaporisers: res.vaporisers };
  }

  return { clone, todayISO, FUEL_NAME, MIME, mergeSettings, cleanPrices, loadPrices, savePrices, loadSettings, saveSettings, listSaved, setHostList, usingHostList, saveProposal, deleteProposal,
    kitNumbers, defaultRows, logoFromBlob, logoFromDataUrl, bytesOf, fname, build, files, summary };
})();
if (typeof module !== 'undefined') module.exports = PBC;

