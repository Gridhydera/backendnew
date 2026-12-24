
/* Excel renderer (ExcelJS): the comparison sheets with live formulas, in the
   layout of the original operating-cost sheets. Every row is driven by the
   Summary sheet, so changing hours or consumption there recalculates. LPG prices
   are written as the effective price; no discount appears anywhere in the file. */
const RXLSX = (function () {
  'use strict';
  async function render(ExcelJS, res) {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Clear Thermal Energy (OPC) Private Limited'; wb.created = new Date();
    wb.calcProperties.fullCalcOnLoad = true;
    const inp = res.inp, F = res.fuel, b = res.base, st = res.settings;
    const RS = '"₹"#,##0.00;[Red]-"₹"#,##0.00', N2 = '#,##0.00', N0 = '#,##0';
    const thin = { style: 'thin', color: { argb: 'FFBFBFBF' } };
    const box = { top: thin, left: thin, bottom: thin, right: thin };
    const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
    const font = (o = {}) => Object.assign({ name: 'Calibri', size: 11 }, o);

    // ---------- Summary ----------
    const sm = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
    sm.getColumn(1).width = 2; sm.getColumn(2).width = 44; sm.getColumn(3).width = 26; sm.getColumn(4).width = 60;
    sm.mergeCells('B2:D2'); const t = sm.getCell('B2');
    t.value = `LPG conversion — operating cost comparison for ${inp.company}`; t.font = font({ size: 14, bold: true, color: { argb: 'FF0F5843' } });
    const X = res.prof; const dd = X.items.find(it => it.key === 'dryerdrum');
    const plantName = X.isAsphalt ? `${dd && dd.cap ? dd.cap + ' TPH ' : ''}${dd && dd.make ? dd.make + ' ' : ''}asphalt ${inp.plantType ? String(inp.plantType).toLowerCase() + ' ' : ''}plant`
      : `${X.industryName} — ${X.listBare}`;
    const opTitle = X.isAsphalt ? 'Operational cost of asphalt drum' : `Operational cost of ${X.single ? X.noun : X.none ? 'heating equipment' : 'listed equipment'}`;
    const rows = [
      ['Customer', inp.company, null],
      ['Fuel today', F.title, null],
      ['Plant', plantName, null],
      ['Operating hours per day', +b.hours, 'Input'],
      ['Daily consumption (litres)', +inp.dailyL, 'Input'],
      ['Monthly consumption (litres)', +inp.monthlyL, 'Input'],
      ['Consumption per hour (litres)', { formula: 'C8/C7', result: b.Lph }, 'Daily ÷ hours'],
      ['Operating days per month', { formula: 'C9/C8', result: b.days }, 'Monthly ÷ daily'],
      [`Conversion factor (kg LPG per litre of ${F.word})`, b.factor, 'Input'],
      ['LPG consumption per hour (kg)', { formula: 'C10*C12', result: b.kgph }, 'Litres per hour × factor'],
      ['Liquid-fuel transportation (₹/L incl. GST)', st.transport, 'Input'],
      ['Maintenance loading (% of fuel cost)', st.maintPct / 100, 'Input'],
      [`Pre-heating, ${F.word} (₹ per litre)`, st.preheat[F.code], 'Input'],
      ['Pre-heating, furnace oil (₹ per litre)', st.preheat.FO, 'Input — used in furnace oil tables'],
      [`Customer’s own ${F.word} price (₹/L)`, res.custPrice ?? null, 'Input — optional'],
    ];
    rows.forEach((r, i) => {
      const row = 4 + i;
      sm.getCell(`B${row}`).value = r[0]; sm.getCell(`B${row}`).font = font();
      const c = sm.getCell(`C${row}`); c.value = r[1]; c.font = font({ bold: true }); c.border = box; c.alignment = { horizontal: 'right' };
      if (r[2] === 'Input' || (r[2] || '').startsWith('Input')) c.fill = fill('FFFFF2CC');
      sm.getCell(`D${row}`).value = r[2]; sm.getCell(`D${row}`).font = font({ color: { argb: 'FF808080' }, italic: true });
    });
    sm.getCell('C15').numFmt = '0%'; ['C10', 'C11', 'C13', 'C14', 'C16', 'C17', 'C18'].forEach(a => sm.getCell(a).numFmt = N2);
    ['C8', 'C9'].forEach(a => sm.getCell(a).numFmt = N0);
    sm.getCell('B21').value = 'Results'; sm.getCell('B21').font = font({ bold: true, size: 12, color: { argb: 'FF0F5843' } });
    let resultRow = 22;
    const addResult = (label, formula, result) => { sm.getCell(`B${resultRow}`).value = label; const c = sm.getCell(`C${resultRow}`); c.value = { formula, result }; c.numFmt = RS; c.font = font({ bold: true }); c.border = box; resultRow++; };
    const REF = { hours: 'Summary!$C$7', Lph: 'Summary!$C$10', days: 'Summary!$C$11', kgph: 'Summary!$C$13', transport: 'Summary!$C$14', maint: 'Summary!$C$15', preOwn: 'Summary!$C$16', preFO: 'Summary!$C$17', cust: 'Summary!$C$18' };

    // ---------- comparison sheets ----------
    function sheet(name, title, fuelHeader, T, preRef, priceFromCust) {
      const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 4, ySplit: 4 }] });
      const widths = { A: 2, B: 7, C: 10, D: 12, E: 13, F: 12, G: 12, H: 12, I: 16, J: 13, K: 13, L: 18, M: 13, N: 11, O: 13, P: 12, Q: 16, R: 16, S: 18, T: 20 };
      Object.entries(widths).forEach(([k, w]) => ws.getColumn(k).width = w);
      ws.mergeCells('B2:T2'); const tc = ws.getCell('B2'); tc.value = title; tc.font = font({ bold: true, size: 14 }); tc.alignment = { horizontal: 'center' };
      ws.mergeCells('B3:B4'); ws.mergeCells('C3:C4'); ws.mergeCells('D3:D4'); ws.mergeCells('E3:L3'); ws.mergeCells('M3:Q3'); ws.mergeCells('R3:T3');
      const g = (a, v, argb) => { const c = ws.getCell(a); c.value = v; c.font = font({ bold: true }); c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.fill = fill(argb); c.border = box; };
      g('B3', 'S.No.', 'FFFFFFFF'); g('C3', 'Month', 'FFFFFFFF'); g('D3', 'Price date', 'FFFFFFFF'); g('E3', fuelHeader, 'FFFFFF00'); g('M3', 'LPG', 'FFBDD7EE'); g('R3', 'SAVINGS', 'FF92D050');
      const heads = [`${fuelHeader} cost before GST (₹/L)`, 'Transportation cost incl. GST (₹/L)', `Total ${fuelHeader.toLowerCase()} cost (₹/L)`, 'Consumption per hour (litres)', 'Fuel cost per hour (₹)', 'Maintenance cost @ 1% (₹)', 'Pre-heating cost per hour (₹)', `Total operating cost per hour on ${fuelHeader.toLowerCase()} (₹)`,
        'LPG cost before GST (₹/kg)', 'Transportation cost (₹/kg)', 'Total LPG cost (₹/kg)', 'Consumption per hour (kg)', 'Total operating cost per hour on LPG (₹)',
        'Savings per hour (₹)', 'Savings per day (₹)', 'Savings per month (₹)'];
      const cols = 'EFGHIJKLMNOPQRST'.split('');
      heads.forEach((h, i) => { const c = ws.getCell(`${cols[i]}4`); c.value = h; c.font = font({ bold: true, size: 10 }); c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = box; c.fill = fill(i < 8 ? 'FFFFFFCC' : i < 13 ? 'FFDDEBF7' : 'FFE2EFDA'); });
      ws.getRow(4).height = 62;
      const first = 5;
      T.rows.forEach((r, i) => {
        const n = first + i; const [y, m] = r.month.split('-').map(Number); const [dy, dm, dd] = r.date.split('-').map(Number);
        const set = (col, v, fmt) => { const c = ws.getCell(`${col}${n}`); c.value = v; if (fmt) c.numFmt = fmt; c.border = box; c.font = font(); };
        set('B', i + 1); ws.getCell(`B${n}`).alignment = { horizontal: 'center' };
        set('C', new Date(Date.UTC(y, m - 1, 1)), 'mmm-yy'); ws.getCell(`C${n}`).alignment = { horizontal: 'center' };
        set('D', new Date(Date.UTC(dy, dm - 1, dd)), 'dd-mm-yyyy'); ws.getCell(`D${n}`).alignment = { horizontal: 'center' };
        set('E', priceFromCust ? { formula: REF.cust, result: r.price } : r.price, N2);
        set('F', { formula: REF.transport, result: r.transport }, N2);
        set('G', { formula: `E${n}+F${n}`, result: r.delivered }, N2);
        set('H', { formula: REF.Lph, result: r.Lph }, N2);
        set('I', { formula: `H${n}*G${n}`, result: r.fuelHr }, RS);
        set('J', { formula: `${REF.maint}*I${n}`, result: r.maintHr }, RS);
        set('K', { formula: `H${n}*${preRef}`, result: r.preHr }, RS);
        set('L', { formula: `I${n}+J${n}+K${n}`, result: r.totalHr }, RS);
        set('M', Math.round(r.lpgNet * 100) / 100, N2);
        set('N', 0, N2);
        set('O', { formula: `M${n}+N${n}`, result: r.lpgNet }, N2);
        set('P', { formula: REF.kgph, result: r.kgph }, N2);
        set('Q', { formula: `P${n}*O${n}`, result: r.lpgHr }, RS);
        set('R', { formula: `L${n}-Q${n}`, result: r.saveHr }, RS);
        set('S', { formula: `R${n}*${REF.hours}`, result: r.saveDay }, RS);
        set('T', { formula: `S${n}*${REF.days}`, result: r.saveMonth }, RS);
        ws.getCell(`T${n}`).font = font({ bold: true });
      });
      const last = first + T.rows.length - 1; const tot = last + 1;
      ws.mergeCells(`R${tot}:S${tot}`); const tl = ws.getCell(`R${tot}`); tl.value = 'Total Savings'; tl.font = font({ bold: true }); tl.fill = fill('FF92D050'); tl.alignment = { horizontal: 'right' };
      const tv = ws.getCell(`T${tot}`); tv.value = { formula: `SUM(T${first}:T${last})`, result: T.total }; tv.numFmt = RS; tv.font = font({ bold: true }); tv.fill = fill('FF92D050'); tv.border = box;
      if (T.rows.length > 1) {
        const av = tot + 1; ws.mergeCells(`R${av}:S${av}`); const al = ws.getCell(`R${av}`); al.value = 'Average per month'; al.font = font({ bold: true }); al.alignment = { horizontal: 'right' };
        const avc = ws.getCell(`T${av}`); avc.value = { formula: `AVERAGE(T${first}:T${last})`, result: T.total / T.rows.length }; avc.numFmt = RS; avc.font = font({ bold: true }); avc.border = box;
      }
      ws.pageSetup = { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
      return { name, first, last, tot };
    }
    const q = (n) => `'${n}'`;
    const A = res.tableA;
    const aName = F.code === 'TYRE' ? 'Table A - FO benchmark' : `Table A - ${F.abbr} vs LPG`;
    const aHdr = F.code === 'TYRE' ? 'FO' : F.abbr.toUpperCase();
    const sa = sheet(aName, `${opTitle} — ${inp.company} — ${F.code === 'TYRE' ? 'furnace oil benchmark' : F.title} vs LPG`, aHdr, A, F.code === 'TYRE' ? REF.preFO : REF.preOwn, false);
    addResult(`Table A: total saving, ${A.n} months`, `${q(sa.name)}!T${sa.tot}`, A.total);
    addResult('Table A: average saving per month', `${q(sa.name)}!T${sa.tot}/${A.n}`, A.avg);
    addResult('Table A: annualised saving', `${q(sa.name)}!T${sa.tot}/${A.n}*12`, A.annual);
    if (res.tableFO) {
      const T = res.tableFO; const s2 = sheet('Annex II - FO vs LPG', `${opTitle} — ${inp.company} — furnace oil vs LPG`, 'FO', T, REF.preFO, false);
      addResult(`Annexure II (furnace oil): total saving, ${T.n} months`, `${q(s2.name)}!T${s2.tot}`, T.total);
    }
    if (res.tableB) {
      const T = res.tableB; const s3 = sheet('Table B - Customer price', `${opTitle} — ${inp.company} — ${F.word} at customer price vs LPG`, F.code === 'TYRE' ? 'TYRE OIL' : F.abbr.toUpperCase(), T, REF.preOwn, true);
      addResult(`Table B: saving per month at ₹${res.custPrice}/L (latest month)`, `${q(s3.name)}!T${s3.first}`, T.first.saveMonth);
    }

    // ---------- emissions ----------
    const E = res.emissions; const em = wb.addWorksheet('Emissions', { views: [{ showGridLines: false }] });
    [2, 24, 22, 18, 18, 16, 16].forEach((w, i) => em.getColumn(i + 1).width = w);
    em.getCell('B2').value = `Greenhouse gas emissions — ${F.word} against LPG (monthly)`; em.getCell('B2').font = font({ bold: true, size: 13, color: { argb: 'FF0F5843' } });
    const eh = ['Fuel', 'Monthly consumption', 'CO₂ factor', 'CH₄ factor', 'N₂O factor', 'CO₂ (kg)', 'CH₄ (kg)', 'N₂O (kg)'];
    em.getColumn(8).width = 14; em.getColumn(9).width = 14;
    eh.forEach((h, i) => { const c = em.getRow(4).getCell(i + 2); c.value = h; c.font = font({ bold: true, color: { argb: 'FFFFFFFF' } }); c.fill = fill('FF0F5843'); c.border = box; c.alignment = { horizontal: 'center', wrapText: true }; });
    const er = (r, name, cons, ef, vals) => {
      const row = em.getRow(r); row.getCell(2).value = name; row.getCell(3).value = cons; row.getCell(4).value = ef.co2; row.getCell(5).value = ef.ch4; row.getCell(6).value = ef.n2o;
      row.getCell(7).value = { formula: `C${r}*D${r}`, result: vals.co2 }; row.getCell(8).value = { formula: `C${r}*E${r}`, result: vals.ch4 }; row.getCell(9).value = { formula: `C${r}*F${r}`, result: vals.n2o };
      [2, 3, 4, 5, 6, 7, 8, 9].forEach(k => { row.getCell(k).border = box; row.getCell(k).font = font(); });
      row.getCell(3).numFmt = N0; row.getCell(4).numFmt = '0.0000000'; row.getCell(5).numFmt = '0.00000000'; row.getCell(6).numFmt = '0.000000000'; row.getCell(7).numFmt = N2; row.getCell(8).numFmt = '0.000'; row.getCell(9).numFmt = '0.0000';
    };
    er(5, `${F.Word} (litres)`, { formula: 'Summary!$C$9', result: E.monthlyL }, E.ef, E.fuelE);
    er(6, 'LPG (kg)', { formula: 'Summary!$C$9*Summary!$C$12', result: E.monthlyKg }, E.lpgEf, E.lpgE);
    const r7 = em.getRow(7); r7.getCell(2).value = 'Reduction'; r7.getCell(2).font = font({ bold: true });
    ['G', 'H', 'I'].forEach((c, i) => { const k = ['co2', 'ch4', 'n2o'][i]; const cell = em.getCell(`${c}7`); cell.value = { formula: `${c}5-${c}6`, result: E.red[k] }; cell.font = font({ bold: true }); cell.numFmt = i ? (i === 1 ? '0.000' : '0.0000') : N2; cell.border = box; });
    const r8 = em.getRow(8); r8.getCell(2).value = '% reduction'; r8.getCell(2).font = font({ bold: true });
    ['G', 'H', 'I'].forEach((c, i) => { const k = ['co2', 'ch4', 'n2o'][i]; const cell = em.getCell(`${c}8`); cell.value = { formula: `${c}7/${c}5`, result: E.pct[k] / 100 }; cell.numFmt = '0.00%'; cell.font = font({ bold: true }); cell.border = box; });
    em.getCell('B10').value = 'CO₂ avoided per year (tonnes)'; em.getCell('C10').value = { formula: 'G7*12/1000', result: E.co2YearT }; em.getCell('C10').numFmt = N2;
    em.getCell('B11').value = 'CO₂-equivalent avoided per year (tonnes)'; em.getCell('C11').value = { formula: `(G7+H7*${st.gwpCH4}+I7*${st.gwpN2O})*12/1000`, result: E.co2eYearT }; em.getCell('C11').numFmt = N2;
    em.getCell('B13').value = `Factors: IPCC 2006 stationary combustion via the GHG Protocol cross-sector tools; ${E.ef.label} factors for ${F.word}. GWP-100: CH₄ ${st.gwpCH4}, N₂O ${st.gwpN2O} (IPCC AR5).`;
    em.getCell('B13').font = font({ italic: true, size: 9, color: { argb: 'FF808080' } });

    wb.views = [{ activeTab: 0 }];
    return wb.xlsx.writeBuffer();
  }
  return { render };
})();
if (typeof module !== 'undefined') module.exports = RXLSX;

