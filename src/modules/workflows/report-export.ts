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

function fmtVal(v: any): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '—';
    return v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export async function exportFormattedReport(g: Graph, run: Data, format: string) {
  const fmt = String(format || 'pdf').toLowerCase();
  if (!['pdf', 'xlsx', 'csv'].includes(fmt)) {
    throw new BadRequestException('Report export format must be pdf, xlsx or csv');
  }

  const cols: Array<{ key: string; label: string }> = Array.isArray(run.columns) && run.columns.length
    ? run.columns.map((c: any) => ({
        key: String(Array.isArray(c) ? c[0] : c.key || c),
        label: String(Array.isArray(c) ? (c[1] || c[0]) : (c.label || c.key || c)),
      }))
    : [...new Set((run.data || []).flatMap((r: Data) => Object.keys(r)))].map((k) => ({ key: String(k), label: String(k) }));

  const rows: Data[] = Array.isArray(run.data) ? run.data : [];
  const kpis: Data[] = Array.isArray(run.kpis) ? run.kpis : [];
  const reportNo = String(run.reportId || '').padStart(2, '0');
  const title = String(run.title || 'Report');
  const fileBase = `Grid_Report_${reportNo}_${safeSlug(title)}`;

  let buffer: Buffer;
  let mime: string;

  if (fmt === 'csv') {
    const headerLine = cols.map((c) => csvEscape(c.label)).join(',');
    const dataLines = rows.map((r) => cols.map((c) => csvEscape(r[c.key] ?? '')).join(','));
    buffer = Buffer.from('\ufeff' + [headerLine, ...dataLines].join('\r\n'));
    mime = 'text/csv';
  } else if (fmt === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Clear Energy Grid CRM';
    wb.created = new Date();

    // Summary sheet with KPIs
    const summary = wb.addWorksheet('Summary');
    summary.columns = [
      { header: 'Metric', key: 'metric', width: 34 },
      { header: 'Value', key: 'value', width: 28 },
    ];
    summary.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    summary.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C3A' } };
    summary.addRow({ metric: 'Report', value: `Grid Report ${reportNo} — ${title}` });
    summary.addRow({ metric: 'As of Date', value: run.asOfDate || '' });
    summary.addRow({ metric: 'Total Records', value: rows.length });
    for (const k of kpis) {
      summary.addRow({ metric: k.label || k.title || k.key || 'KPI', value: typeof k.value === 'number' ? Number(k.value.toFixed(2)) : (k.value ?? 0) });
    }

    // Main Data sheet with human-readable headers
    const sheetName = title.replace(/[\\/*?:[\]]/g, '').slice(0, 31) || 'Report Data';
    const ws = wb.addWorksheet(sheetName);
    ws.columns = cols.map((c) => ({ header: c.label, key: c.key, width: Math.max(14, Math.min(34, c.label.length + 6)) }));
    const hdr = ws.getRow(1);
    hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C3A' } };
    for (const r of rows) {
      ws.addRow(Object.fromEntries(cols.map((c) => [c.key, r[c.key] ?? ''])));
    }
    buffer = Buffer.from(await wb.xlsx.writeBuffer());
    mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  } else {
    const doc = new PDFDocument({ margin: 36, size: 'A4', layout: 'landscape', bufferPages: true });
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    const pageW = doc.page.width - 72;
    doc.rect(0, 0, doc.page.width, 64).fill('#0F4C3A');
    doc.fillColor('#FFFFFF').fontSize(16).font('Helvetica-Bold').text(`CLEAR ENERGY  ·  Grid Report ${reportNo} — ${title}`, 36, 18);
    doc.fontSize(9).font('Helvetica').text(`As of: ${run.asOfDate || '—'}   |   Total records: ${rows.length}`, 36, 42);

    doc.y = 78;
    if (kpis.length > 0) {
      doc.fillColor('#0F4C3A').fontSize(9).font('Helvetica-Bold').text(
        kpis.slice(0, 6).map((k) => `${k.label || k.title || 'KPI'}: ${fmtVal(k.value)}`).join('   ·   '),
        36,
        doc.y,
        { width: pageW },
      );
      doc.moveDown(0.8);
    }

    const visibleCols = cols.slice(0, 10);
    const colW = pageW / Math.max(visibleCols.length, 1);

    // Table header
    const hdrY = doc.y;
    doc.rect(36, hdrY - 2, pageW, 18).fill('#E8F1EE');
    doc.fillColor('#0F4C3A').fontSize(8).font('Helvetica-Bold');
    visibleCols.forEach((c, idx) => {
      doc.text(c.label, 38 + idx * colW, hdrY + 2, { width: colW - 4, ellipsis: true, lineBreak: false });
    });
    doc.y = hdrY + 20;

    // Table rows
    doc.fillColor('#111827').font('Helvetica').fontSize(7.5);
    for (let i = 0; i < rows.length; i++) {
      if (doc.y > doc.page.height - 56) {
        doc.addPage();
        doc.y = 42;
      }
      const y = doc.y;
      if (i % 2 === 1) doc.rect(36, y - 2, pageW, 15).fill('#F9FAFB');
      doc.fillColor('#111827');
      visibleCols.forEach((c, idx) => {
        doc.text(fmtVal(rows[i][c.key]), 38 + idx * colW, y, { width: colW - 4, ellipsis: true, lineBreak: false });
      });
      doc.y = y + 15;
    }

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.fontSize(7.5).fillColor('#6B7280').text(
        `Clear Energy Grid CRM · Grid Report ${reportNo} — ${title} · Page ${i + 1} of ${range.count}`,
        36,
        doc.page.height - 26,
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
