import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { Graph } from '../../common/graph';
import { Data } from '../../common/types';
import { csvEscape, storedFile } from './files';

function safeSlug(text: string) {
  return (
    String(text || 'Report')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'Report'
  );
}

function fmtDateLabel(iso?: string) {
  if (!iso) return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date()).replace(/\s+/g, '-');
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  if (!Number.isFinite(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d).replace(/\s+/g, '-');
}

function fmtVal(v: any, type?: string): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '—';
    if (type === 'pct') return `${(v * 100).toFixed(1)}%`;
    if (type === 'inr') return `₹${Math.round(v).toLocaleString('en-IN')}`;
    return v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function statusColors(val: any): { bg: string; fg: string } | null {
  const s = String(val ?? '').trim().toLowerCase();
  if (['won', 'open', 'yes', 'on time', 'present', 'approved', 'high', 'l1'].includes(s)) {
    return s === 'high' || s === 'won' || s === 'approved' || s === 'present' || s === 'on time' || s === 'yes' || s === 'l1'
      ? { bg: 'FFE6F0EA', fg: 'FF1B5E3F' }
      : { bg: 'FFE3EBF4', fg: 'FF2F5D8A' };
  }
  if (['on hold', 'medium', 'late', 'pending'].includes(s)) return { bg: 'FFFBF1DC', fg: 'FF92400E' };
  if (['lost', 'no', 'overdue', 'absent', 'rejected', 'low'].includes(s)) return { bg: 'FFFEE2E2', fg: 'FF991B1B' };
  return null;
}

const KPI_PALETTE = [
  { bg: 'FFE6F0EA', accent: '#1B5E3F', hex: '#E6F0EA' },
  { bg: 'FFFBF1DC', accent: '#C08A1E', hex: '#FBF1DC' },
  { bg: 'FFF8E5DF', accent: '#B5462B', hex: '#F8E5DF' },
  { bg: 'FFE3EBF4', accent: '#2F5D8A', hex: '#E3EBF4' },
  { bg: 'FFEEE8F3', accent: '#6B4C8C', hex: '#EEE8F3' },
  { bg: 'FFE2F0EE', accent: '#0F766E', hex: '#E2F0EE' },
];

const BREAKDOWN_HEADERS = ['FF1B5E3F', 'FFC08A1E', 'FFB5462B', 'FF2F5D8A', 'FF6B4C8C'];
const SERIES_COLORS = ['#2F5D8A', '#1B5E3F', '#C08A1E', '#B5462B', '#6B4C8C'];

export async function exportFormattedReport(g: Graph, run: Data, format: string) {
  const fmt = String(format || 'pdf').toLowerCase();
  if (!['pdf', 'xlsx', 'csv'].includes(fmt)) {
    throw new BadRequestException('Report export format must be pdf, xlsx or csv');
  }

  const cols: Array<{ key: string; label: string; type?: string; width?: number }> =
    Array.isArray(run.columns) && run.columns.length
      ? run.columns.map((c: any) => ({
          key: String(Array.isArray(c) ? c[0] : c.key || c),
          label: String(Array.isArray(c) ? (c[1] || c[0]) : (c.label || c.key || c)),
          type: Array.isArray(c) ? c[2] : c.type,
          width: Array.isArray(c) ? Number(c[3] || 16) : Number(c.width || 16),
        }))
      : [...new Set((run.data || []).flatMap((r: Data) => Object.keys(r)))].map((k) => ({ key: String(k), label: String(k), width: 16 }));

  const rows: Data[] = Array.isArray(run.data) ? run.data : [];
  const kpis: Data[] = Array.isArray(run.kpis) ? run.kpis : [];
  const charts: Data[] = Array.isArray(run.charts) ? run.charts : [];
  const reportNo = String(run.reportId || '').padStart(2, '0');
  const title = String(run.title || 'Report');
  const subtitle = String(run.subtitle || '');
  const periodLabel = String(run.periodLabel || `As on ${fmtDateLabel(run.asOfDate)}`);
  const filterLabel = String(run.filterLabel || 'No filters (everything)');
  const downloadedOn = fmtDateLabel(run.asOfDate);
  const fileBase = `Grid_report_${reportNo}_${safeSlug(title)}`;

  let buffer: Buffer;
  let mime: string;

  if (fmt === 'csv') {
    const headerLine = cols.map((c) => csvEscape(c.label)).join(',');
    const dataLines = rows.map((r) => cols.map((c) => csvEscape(r[c.key] ?? '')).join(','));
    buffer = Buffer.from('\ufeff' + [headerLine, ...dataLines].join('\r\n'));
    mime = 'text/csv';
  } else if (fmt === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Clear Energy · Grid';
    wb.created = new Date();

    // 1. Summary Sheet matching Sample Reports layout
    const summary = wb.addWorksheet('Summary');
    summary.views = [{ showGridLines: true }];
    for (let c = 1; c <= 8; c++) summary.getColumn(c).width = c === 1 ? 28 : 16;

    summary.mergeCells('A1:H1');
    summary.getCell('A1').value = `Report ${reportNo} · ${title}`;
    summary.getCell('A1').font = { bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
    summary.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B5E3F' } };
    summary.getRow(1).height = 28;

    summary.mergeCells('A2:H2');
    summary.getCell('A2').value = subtitle || `Clear Energy · Grid Report ${reportNo}`;
    summary.getCell('A2').font = { size: 10, color: { argb: 'FFFFFFFF' } };
    summary.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B5E3F' } };
    summary.getRow(2).height = 20;

    summary.getCell('A4').value = 'Period';
    summary.getCell('A4').font = { bold: true };
    summary.getCell('B4').value = periodLabel;
    summary.getCell('A5').value = 'Filters';
    summary.getCell('A5').font = { bold: true };
    summary.getCell('B5').value = filterLabel;
    summary.getCell('A6').value = `${rows.length} rows · Clear Energy · Grid · downloaded ${downloadedOn}`;
    summary.getCell('A6').font = { italic: true, color: { argb: 'FF555555' }, size: 9 };

    let rIdx = 8;
    summary.getCell(`A${rIdx}`).value = 'Key numbers';
    summary.getCell(`A${rIdx}`).font = { bold: true, size: 12, color: { argb: 'FF1B5E3F' } };
    rIdx++;

    const kpiList = kpis.length ? kpis : [{ label: 'Total records', value: rows.length, sub: 'matching filters' }];
    kpiList.slice(0, 8).forEach((k, idx) => {
      const pal = KPI_PALETTE[idx % KPI_PALETTE.length];
      const row = summary.getRow(rIdx);
      row.getCell(1).value = k.label || k.title || k.key || 'KPI';
      row.getCell(1).font = { bold: true, size: 10 };
      const valCell = row.getCell(2);
      valCell.value = typeof k.value === 'number' ? Number(k.value) : (k.value ?? 0);
      valCell.font = { bold: true, size: 11 };
      if (k.fmt === 'pct' || k.kind === 'ratio') valCell.numFmt = '0.0%';
      else if (k.fmt === 'inr') valCell.numFmt = '"₹"#,##0';
      else if (typeof k.value === 'number') valCell.numFmt = '#,##0';
      row.getCell(3).value = k.sub || k.hint || '';
      row.getCell(3).font = { italic: true, size: 9, color: { argb: 'FF666666' } };
      for (let c = 1; c <= 3; c++) {
        row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: pal.bg } };
      }
      rIdx++;
    });

    // Breakdown tables
    charts.forEach((ch, idx) => {
      rIdx += 1;
      const hdrFill = BREAKDOWN_HEADERS[idx % BREAKDOWN_HEADERS.length];
      summary.getCell(`A${rIdx}`).value = ch.title || ch.dim || `Breakdown ${idx + 1}`;
      summary.getCell(`A${rIdx}`).font = { bold: true, size: 11, color: { argb: 'FF1F2421' } };
      rIdx++;

      const seriesNames: string[] = Array.isArray(ch.series) && ch.series[0] !== null ? ch.series.map(String) : ['Count'];
      const hdrRow = summary.getRow(rIdx);
      hdrRow.getCell(1).value = ch.dimLabel || ch.dim || 'Category';
      seriesNames.forEach((sName, sIdx) => { hdrRow.getCell(2 + sIdx).value = sName; });
      if (seriesNames.length > 1) hdrRow.getCell(2 + seriesNames.length).value = 'Total';
      else hdrRow.getCell(3).value = 'Share';
      const totalCols = seriesNames.length > 1 ? 2 + seriesNames.length : 3;
      for (let c = 1; c <= totalCols; c++) {
        hdrRow.getCell(c).font = { bold: true, color: { argb: 'FFFFFFFF' } };
        hdrRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hdrFill } };
      }
      rIdx++;

      const cats = Array.isArray(ch.categories) ? ch.categories : [];
      const grandTotal = cats.reduce((sum: number, item: any) => sum + (item.values || []).reduce((a: number, b: number) => a + Number(b || 0), 0), 0);
      const colTotals = new Array(seriesNames.length).fill(0);

      for (const item of cats) {
        const dRow = summary.getRow(rIdx);
        dRow.getCell(1).value = String(item.category ?? '—');
        const vals: number[] = Array.isArray(item.values) ? item.values.map((v: any) => Number(v || 0)) : [0];
        let rowSum = 0;
        vals.forEach((v, vIdx) => {
          dRow.getCell(2 + vIdx).value = v;
          dRow.getCell(2 + vIdx).numFmt = '#,##0';
          colTotals[vIdx] += v;
          rowSum += v;
        });
        if (seriesNames.length > 1) {
          dRow.getCell(2 + seriesNames.length).value = rowSum;
          dRow.getCell(2 + seriesNames.length).numFmt = '#,##0';
        } else {
          dRow.getCell(3).value = grandTotal > 0 ? rowSum / grandTotal : 0;
          dRow.getCell(3).numFmt = '0.0%';
        }
        rIdx++;
      }

      const totRow = summary.getRow(rIdx);
      totRow.getCell(1).value = 'Total';
      colTotals.forEach((t, tIdx) => {
        totRow.getCell(2 + tIdx).value = t;
        totRow.getCell(2 + tIdx).numFmt = '#,##0';
      });
      if (seriesNames.length > 1) {
        totRow.getCell(2 + seriesNames.length).value = grandTotal;
        totRow.getCell(2 + seriesNames.length).numFmt = '#,##0';
      } else {
        totRow.getCell(3).value = grandTotal > 0 ? 1 : 0;
        totRow.getCell(3).numFmt = '0.0%';
      }
      for (let c = 1; c <= totalCols; c++) {
        totRow.getCell(c).font = { bold: true };
        totRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3EFE4' } };
      }
      rIdx++;
    });

    // 2. Data Sheet with frozen header, autoFilter, status pills & number formatting
    const ws = wb.addWorksheet('Data');
    ws.columns = cols.map((c) => ({ header: c.label, key: c.key, width: Math.max(12, Math.min(34, c.width || c.label.length + 5)) }));
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    if (cols.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    const hdr = ws.getRow(1);
    hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B5E3F' } };
    hdr.height = 22;

    for (const r of rows) {
      const added = ws.addRow(Object.fromEntries(cols.map((c) => [c.key, r[c.key] ?? ''])));
      cols.forEach((c, idx) => {
        const cell = added.getCell(idx + 1);
        if (typeof r[c.key] === 'number') {
          if (c.type === 'pct') cell.numFmt = '0.0%';
          else if (c.type === 'inr') cell.numFmt = '"₹"#,##0';
          else cell.numFmt = '#,##0';
        }
        const badge = statusColors(r[c.key]);
        if (badge) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: badge.bg } };
          cell.font = { bold: true, color: { argb: badge.fg } };
        }
      });
    }

    buffer = Buffer.from(await wb.xlsx.writeBuffer());
    mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  } else {
    // Rich Landscape PDF matching Sample Reports visual style
    const doc = new PDFDocument({ margin: 28, size: 'A4', layout: 'landscape', bufferPages: true });
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    const margin = 28;
    const pageW = doc.page.width - margin * 2;

    // Header Banner
    doc.roundedRect(margin, 20, pageW, 66, 8).fill('#1B5E3F');
    doc.roundedRect(margin + 14, 30, 56, 15, 4).fill('#C08A1E');
    doc.fillColor('#FFFFFF').fontSize(8).font('Helvetica-Bold').text(`Report ${reportNo}`, margin + 14, 34, { width: 56, align: 'center' });
    doc.fillColor('#FFFFFF').fontSize(16).font('Helvetica-Bold').text(title, margin + 14, 48, { width: pageW - 190, ellipsis: true, lineBreak: false });
    if (subtitle) {
      doc.fillColor('#DCEEE4').fontSize(8).font('Helvetica').text(subtitle, margin + 14, 67, { width: pageW - 190, ellipsis: true, lineBreak: false });
    }
    doc.fillColor('#FFFFFF').fontSize(9).font('Helvetica-Bold').text('Clear Energy · Grid', margin, 32, { width: pageW - 14, align: 'right' });
    doc.fillColor('#DCEEE4').fontSize(8).font('Helvetica').text(`Downloaded ${downloadedOn}`, margin, 45, { width: pageW - 14, align: 'right' });

    // Period & Filters Bar
    doc.roundedRect(margin, 94, pageW, 20, 4).fill('#F9F6EE');
    doc.fillColor('#6B7280').fontSize(7.5).font('Helvetica-Bold').text('Period: ', margin + 8, 100, { continued: true });
    doc.fillColor('#1F2421').font('Helvetica').text(`${periodLabel}     `, { continued: true });
    doc.fillColor('#6B7280').font('Helvetica-Bold').text('Filters: ', { continued: true });
    doc.fillColor('#1F2421').font('Helvetica').text(`${filterLabel}     `, { continued: true });
    doc.fillColor('#6B7280').font('Helvetica-Bold').text('Rows: ', { continued: true });
    doc.fillColor('#1F2421').font('Helvetica-Bold').text(String(rows.length));

    let curY = 122;

    // KPI Cards Row
    const kpiCards = (kpis.length ? kpis : [{ label: 'ROWS', value: rows.length, sub: 'matching filters' }]).slice(0, 6);
    if (kpiCards.length) {
      const gap = 8;
      const cardW = (pageW - gap * (kpiCards.length - 1)) / kpiCards.length;
      kpiCards.forEach((k, idx) => {
        const pal = KPI_PALETTE[idx % KPI_PALETTE.length];
        const x = margin + idx * (cardW + gap);
        doc.roundedRect(x, curY, cardW, 44, 5).fill(pal.hex);
        doc.rect(x, curY, 3, 44).fill(pal.accent);
        doc.fillColor('#555555').fontSize(6.5).font('Helvetica-Bold').text(String(k.label || k.title || 'KPI').toUpperCase(), x + 8, curY + 6, { width: cardW - 12, ellipsis: true, lineBreak: false });
        doc.fillColor('#111827').fontSize(12).font('Helvetica-Bold').text(fmtVal(k.value, k.fmt || (k.kind === 'ratio' ? 'pct' : undefined)), x + 8, curY + 17, { width: cardW - 12, ellipsis: true, lineBreak: false });
        if (k.sub || k.hint) {
          doc.fillColor('#6B7280').fontSize(6.5).font('Helvetica').text(String(k.sub || k.hint), x + 8, curY + 32, { width: cardW - 12, ellipsis: true, lineBreak: false });
        }
      });
      curY += 54;
    }

    // Breakdown Visual Chart Cards (2 per row, up to 4 charts)
    const chartList = charts.slice(0, 4);
    for (let i = 0; i < chartList.length; i += 2) {
      if (curY + 112 > doc.page.height - 40) {
        doc.addPage();
        curY = 28;
      }
      const pair = chartList.slice(i, i + 2);
      const cGap = 10;
      const cardW = (pageW - cGap) / 2;
      pair.forEach((ch, cIdx) => {
        const x = margin + cIdx * (cardW + cGap);
        const cats = (Array.isArray(ch.categories) ? ch.categories : []).slice(0, 6);
        const maxVal = Math.max(1, ...cats.map((c: any) => (c.values || []).reduce((a: number, b: number) => a + Number(b || 0), 0)));
        doc.roundedRect(x, curY, cardW, 104, 6).lineWidth(0.75).strokeColor('#E5E0D5').fillAndStroke('#FFFFFF', '#E5E0D5');
        doc.fillColor('#1F2421').fontSize(9).font('Helvetica-Bold').text(String(ch.title || ch.dim || 'Breakdown'), x + 10, curY + 8, { width: cardW - 20, ellipsis: true, lineBreak: false });

        let barY = curY + 26;
        const labelW = 90;
        const barMaxW = cardW - labelW - 48;
        cats.forEach((cat: any) => {
          const vals: number[] = Array.isArray(cat.values) ? cat.values.map((v: any) => Number(v || 0)) : [0];
          const tot = vals.reduce((a, b) => a + b, 0);
          doc.fillColor('#374151').fontSize(7).font('Helvetica').text(String(cat.category ?? '—'), x + 10, barY + 1, { width: labelW - 4, ellipsis: true, lineBreak: false });
          let bx = x + 10 + labelW;
          vals.forEach((v, vIdx) => {
            const w = Math.max(0, (v / maxVal) * barMaxW);
            if (w > 0) {
              doc.rect(bx, barY, w, 8).fill(SERIES_COLORS[vIdx % SERIES_COLORS.length]);
              bx += w;
            }
          });
          doc.fillColor('#111827').fontSize(7).font('Helvetica-Bold').text(fmtVal(tot), x + cardW - 36, barY + 1, { width: 28, align: 'right', lineBreak: false });
          barY += 12;
        });
      });
      curY += 112;
    }

    // All Rows Data Table
    if (curY + 46 > doc.page.height - 36) {
      doc.addPage();
      curY = 28;
    }
    doc.fillColor('#1F2421').fontSize(10).font('Helvetica-Bold').text('All rows', margin, curY);
    curY += 14;

    const visibleCols = cols.slice(0, 12);
    const colW = pageW / Math.max(visibleCols.length, 1);

    const drawTableHeader = (y: number) => {
      doc.rect(margin, y, pageW, 18).fill('#1B5E3F');
      doc.fillColor('#FFFFFF').fontSize(7).font('Helvetica-Bold');
      visibleCols.forEach((c, idx) => {
        doc.text(c.label, margin + 3 + idx * colW, y + 5, { width: colW - 6, ellipsis: true, lineBreak: false });
      });
      return y + 18;
    };

    curY = drawTableHeader(curY);
    for (let i = 0; i < rows.length; i++) {
      if (curY + 15 > doc.page.height - 34) {
        doc.addPage();
        curY = drawTableHeader(28);
      }
      if (i % 2 === 1) doc.rect(margin, curY, pageW, 15).fill('#FAF8F3');
      visibleCols.forEach((c, idx) => {
        const raw = rows[i][c.key];
        const badge = statusColors(raw);
        if (badge) {
          doc.roundedRect(margin + 3 + idx * colW, curY + 2, Math.max(18, colW - 8), 11, 3).fill(`#${badge.bg.slice(2)}`);
          doc.fillColor(`#${badge.fg.slice(2)}`).font('Helvetica-Bold').fontSize(6.5);
        } else {
          doc.fillColor('#111827').font('Helvetica').fontSize(6.8);
        }
        doc.text(fmtVal(raw, c.type), margin + 4 + idx * colW, curY + 4, { width: colW - 8, ellipsis: true, lineBreak: false });
      });
      curY += 15;
    }

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.fontSize(7).fillColor('#6B7280').text(
        `Grid · Clear Energy · Report ${reportNo} (${title}) · Page ${i + 1} of ${range.count}`,
        margin,
        doc.page.height - 22,
        { align: 'center', width: pageW },
      );
    }

    doc.end();
    buffer = await done;
    mime = 'application/pdf';
  }

  const file = await storedFile(g, `${fileBase}.${fmt}`, mime, buffer);
  return g.create('jobs', {
    type: 'export',
    status: 'completed',
    resultFileId: file.id,
    progress: 100,
    ownerId: g.actor.employeeId || g.actor.id,
  });
}
