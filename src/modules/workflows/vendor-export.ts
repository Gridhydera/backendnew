import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { Graph } from '../../common/graph';
import { Data } from '../../common/types';
import { canSee } from './access';
import { storedFile } from './files';

export const VENDOR_EXPORT_COLUMNS = [
  'Item / service',
  'Category',
  'Vendor',
  'City',
  'Contact name & no.',
  'Email ID',
  'Lead time',
  'Payment terms',
  'Item price (₹/unit)',
  'Quotation',
  'Note about the product',
  'Valid till',
  'Status',
  'Last PO',
  'GSTIN',
];

function fmtPrice(v: number): string {
  return `₹${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function vendorExportRows(g: Graph): Data[] {
  const vendors = g.list('vendors').filter((v) => canSee(g, v));
  const vendorById = new Map(vendors.map((v) => [v.id, v]));
  const itemsById = new Map(g.list('items').map((i) => [i.id, i]));
  const catsById = new Map(g.list('master:vendor-categories').map((c) => [c.id, c]));

  const quotes = g
    .list('quotes')
    .filter((q) => !q.superseded && canSee(g, q) && vendorById.has(q.parentId || q.vendorId));

  // Group quotes by itemId to compute L1 and differences
  const byItem = new Map<string, Data[]>();
  for (const q of quotes) {
    const k = String(q.itemId || q.itemName || q.id);
    if (!byItem.has(k)) byItem.set(k, []);
    byItem.get(k)!.push(q);
  }

  const rows: Data[] = [];
  const vendorsWithQuotes = new Set<string>();

  for (const [, itemQuotes] of byItem.entries()) {
    const sorted = [...itemQuotes].sort((a, b) => (Number(a.unitPrice) || Infinity) - (Number(b.unitPrice) || Infinity));
    const eligible = sorted.filter((q) => {
      const v = vendorById.get(q.parentId || q.vendorId);
      const st = String(q.status || v?.status || 'Active').toLowerCase();
      return st !== 'blacklisted' && Number(q.unitPrice) > 0;
    });
    const l1 = eligible.length ? Number(eligible[0].unitPrice) : null;

    for (let idx = 0; idx < sorted.length; idx++) {
      const q = sorted[idx];
      const v = vendorById.get(q.parentId || q.vendorId)!;
      vendorsWithQuotes.add(v.id);
      const item = q.itemId ? itemsById.get(q.itemId) : null;
      const catId = Array.isArray(v.categoryIds) ? v.categoryIds[0] : null;
      const catName = q.categoryName || v.categoryName || (catId ? catsById.get(catId)?.name : '') || 'General';
      const priceNum = Number(q.unitPrice);
      let priceLabel = Number.isFinite(priceNum) && priceNum > 0 ? fmtPrice(priceNum) : '—';
      if (sorted.length >= 2 && l1 != null && Number.isFinite(priceNum) && priceNum > 0) {
        if (idx === 0 && priceNum === l1) {
          priceLabel = `${fmtPrice(priceNum)} L1`;
        } else {
          const diff = priceNum - l1;
          const pct = (diff / l1) * 100;
          priceLabel = `${fmtPrice(priceNum)} (+${fmtPrice(diff)}, +${pct.toFixed(1)}%)`;
        }
      }
      const contact = [v.contactName, v.phone].filter(Boolean).join(' · ');
      rows.push({
        'Item / service': q.itemName || item?.name || '—',
        Category: catName,
        Vendor: v.name || '—',
        City: v.city || '—',
        'Contact name & no.': contact || '—',
        'Email ID': v.email || '—',
        'Lead time': q.leadTime || (q.leadTimeDays ? `${q.leadTimeDays} days` : v.leadTime || (v.leadTimeDays ? `${v.leadTimeDays} days` : '—')),
        'Payment terms': q.paymentTerms || v.paymentTerms || '—',
        'Item price (₹/unit)': priceLabel,
        Quotation: q.quotationFile || '—',
        'Note about the product': q.productNote || '—',
        'Valid till': q.validLabel || q.validUntil || '—',
        Status: q.status || v.status || 'Active',
        'Last PO': q.lastPoSummary || v.lastPoSummary || '—',
        GSTIN: v.gstin || '—',
      });
    }
  }

  // Include vendor-only rows for vendors with no quotes yet
  for (const v of vendors) {
    if (vendorsWithQuotes.has(v.id)) continue;
    const catId = Array.isArray(v.categoryIds) ? v.categoryIds[0] : null;
    const catName = v.categoryName || (catId ? catsById.get(catId)?.name : '') || 'General';
    const contact = [v.contactName, v.phone].filter(Boolean).join(' · ');
    rows.push({
      'Item / service': '—',
      Category: catName,
      Vendor: v.name || '—',
      City: v.city || '—',
      'Contact name & no.': contact || '—',
      'Email ID': v.email || '—',
      'Lead time': v.leadTime || (v.leadTimeDays ? `${v.leadTimeDays} days` : '—'),
      'Payment terms': v.paymentTerms || '—',
      'Item price (₹/unit)': '—',
      Quotation: '—',
      'Note about the product': '—',
      'Valid till': '—',
      Status: v.status || 'Active',
      'Last PO': v.lastPoSummary || '—',
      GSTIN: v.gstin || '—',
    });
  }

  return rows;
}

export async function exportComparativeExcel(
  g: Graph,
  comparisonRows: Data[],
  quantities: Record<string, number> = {},
  asOfDate = '',
) {
  const itemsById = new Map(g.list('items').map((i) => [i.id, i]));
  const catsById = new Map(g.list('master:item-categories').map((c) => [c.id, c]));
  const unitsById = new Map(g.list('master:units').map((u) => [u.id, u]));
  const vendorsById = new Map(g.list('vendors').map((v) => [v.id, v]));

  // Collect all unique participating vendors in order
  const vendorIds: string[] = [];
  for (const row of comparisonRows) {
    for (const q of row.quotes || []) {
      const vid = q.vendorId || q.parentId;
      if (vid && !vendorIds.includes(vid)) vendorIds.push(vid);
    }
  }
  const vendorNames = vendorIds.map((vid) => vendorsById.get(vid)?.name || 'Vendor');

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Clear Energy Grid CRM';
  wb.created = new Date();

  let totalL1Amount = 0;
  let totalMaxAmount = 0;

  const cs = wb.addWorksheet('Comparative Statement');
  const cols: Partial<ExcelJS.Column>[] = [
    { header: 'S.No', key: 'sno', width: 7 },
    { header: 'Item / Service', key: 'item', width: 40 },
    { header: 'SKU', key: 'sku', width: 16 },
    { header: 'Category', key: 'category', width: 22 },
    { header: 'Unit', key: 'unit', width: 10 },
    { header: 'Qty', key: 'qty', width: 10 },
    ...vendorIds.map((vid, idx) => ({ header: `${vendorNames[idx]} (₹/unit)`, key: `v_${vid}`, width: 24 })),
    { header: 'L1 Vendor', key: 'l1Vendor', width: 28 },
    { header: 'L1 Rate (₹)', key: 'l1Rate', width: 16 },
    { header: 'L1 Amount (₹)', key: 'l1Amount', width: 18 },
    { header: 'Highest Rate (₹)', key: 'maxRate', width: 16 },
    { header: 'Spread (₹)', key: 'spread', width: 14 },
    { header: 'Spread (%)', key: 'spreadPct', width: 12 },
  ];
  cs.columns = cols;
  const hdr = cs.getRow(1);
  hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C3A' } };

  comparisonRows.forEach((row, idx) => {
    const item = itemsById.get(row.itemId);
    const qty = Number(quantities?.[row.itemId]) > 0 ? Number(quantities[row.itemId]) : 1;
    const quotes: Data[] = row.quotes || [];
    const eligible = quotes.filter((q) => q.eligible !== false && Number(q.unitPrice) > 0);
    const l1Quote = eligible[0] || null;
    const maxQuote = eligible.length > 1 ? eligible[eligible.length - 1] : l1Quote;
    const l1Rate = l1Quote ? Number(l1Quote.unitPrice) : null;
    const maxRate = maxQuote ? Number(maxQuote.unitPrice) : null;
    const l1Amount = l1Rate != null ? Number((l1Rate * qty).toFixed(2)) : null;
    const maxAmount = maxRate != null ? Number((maxRate * qty).toFixed(2)) : null;
    const spread = l1Rate != null && maxRate != null ? Number((maxRate - l1Rate).toFixed(2)) : 0;
    const spreadPct = l1Rate ? Number(((spread / l1Rate) * 100).toFixed(1)) : 0;

    if (l1Amount != null) totalL1Amount += l1Amount;
    if (maxAmount != null) totalMaxAmount += maxAmount;

    const record: Record<string, any> = {
      sno: idx + 1,
      item: item?.name || quotes[0]?.itemName || 'Item',
      sku: item?.sku || '—',
      category: (item?.categoryId ? catsById.get(item.categoryId)?.name : '') || quotes[0]?.categoryName || 'General',
      unit: (item?.unitId ? unitsById.get(item.unitId)?.name : '') || 'No.',
      qty,
      l1Vendor: l1Quote ? (vendorsById.get(l1Quote.vendorId || l1Quote.parentId)?.name || '—') : '—',
      l1Rate: l1Rate ?? '—',
      l1Amount: l1Amount ?? '—',
      maxRate: maxRate ?? '—',
      spread,
      spreadPct: `${spreadPct}%`,
    };
    for (const vid of vendorIds) {
      const q = quotes.find((x) => (x.vendorId || x.parentId) === vid);
      record[`v_${vid}`] = q && Number(q.unitPrice) > 0 ? Number(q.unitPrice) : '';
    }
    const addedRow = cs.addRow(record);
    if (l1Quote) {
      const l1Vid = l1Quote.vendorId || l1Quote.parentId;
      const cell = addedRow.getCell(`v_${l1Vid}`);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
      cell.font = { bold: true, color: { argb: 'FF166534' } };
    }
  });

  const totRow = cs.addRow({
    sno: '',
    item: 'TOTAL (L1 BASIS)',
    l1Amount: Number(totalL1Amount.toFixed(2)),
    spread: Number((totalMaxAmount - totalL1Amount).toFixed(2)),
  });
  totRow.font = { bold: true };

  // Summary worksheet first
  const summary = wb.addWorksheet('Summary');
  wb.worksheets.reverse(); // Put Summary first
  summary.columns = [
    { header: 'Comparative Summary', key: 'k', width: 34 },
    { header: 'Value', key: 'v', width: 28 },
  ];
  summary.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  summary.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C3A' } };
  summary.addRows([
    { k: 'Report', v: 'Clear Energy — Vendor Comparative Statement' },
    { k: 'As of Date', v: asOfDate || new Date().toISOString().slice(0, 10) },
    { k: 'Items Compared', v: comparisonRows.length },
    { k: 'Participating Vendors', v: vendorIds.length },
    { k: 'Total L1 Value (₹ before GST)', v: Number(totalL1Amount.toFixed(2)) },
    { k: 'Total Savings vs Highest Quotes (₹)', v: Number((totalMaxAmount - totalL1Amount).toFixed(2)) },
  ]);

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const todayLabel = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: g.timezone || 'Asia/Kolkata' }).format(new Date()).replace(/\s+/g, '-');
  const file = await storedFile(
    g,
    `Grid_Comparative_Statement_${todayLabel}.xlsx`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer,
  );
  return g.create('jobs', {
    type: 'export',
    status: 'completed',
    resultFileId: file.id,
    progress: 100,
    ownerId: g.actor.employeeId || g.actor.id,
  });
}

export async function exportPurchaseOrderPdf(g: Graph, po: Data) {
  const vendor = po.vendorId ? g.list('vendors').find((v) => v.id === po.vendorId) : null;
  const itemsById = new Map(g.list('items').map((i) => [i.id, i]));
  const unitsById = new Map(g.list('master:units').map((u) => [u.id, u]));
  const lines: Data[] = Array.isArray(po.lines) ? po.lines : [];

  const subTotal = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0);
  const gstAmount = Math.round(subTotal * 18) / 100;
  const grandTotal = subTotal + gstAmount;
  const poCode = po.code || `PO-${String(po.id || '').slice(0, 8).toUpperCase()}`;

  const doc = new PDFDocument({ margin: 42, size: 'A4', bufferPages: true });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const pageW = doc.page.width - 84;
  // Branded Header matching poDoc(po)
  doc.rect(0, 0, doc.page.width, 78).fill('#0F4C3A');
  doc.fillColor('#FFFFFF').fontSize(16).font('Helvetica-Bold').text('Clear Thermal Energy (OPC) Pvt Ltd', 42, 20);
  doc.fontSize(9).font('Helvetica').text('LB Nagar, Hyderabad, Telangana · www.clearenergy.ai', 42, 42);
  doc.fontSize(15).font('Helvetica-Bold').text('PURCHASE ORDER', 42, 20, { align: 'right', width: pageW });
  doc.fontSize(9.5).font('Helvetica').text(`${poCode}  ·  ${po.poDate || String(po.createdAt || '').slice(0, 10)}`, 42, 42, { align: 'right', width: pageW });

  doc.y = 96;
  doc.fillColor('#111827');

  // Vendor & Deliver-to two-column meta box
  doc.rect(42, doc.y, pageW, 70).fillAndStroke('#F8FAF9', '#D1E3DC');
  const boxY = doc.y + 10;
  doc.fillColor('#0F4C3A').fontSize(8.5).font('Helvetica-Bold').text('VENDOR', 54, boxY);
  doc.fillColor('#111827').fontSize(10.5).font('Helvetica-Bold').text(vendor?.name || 'Supplier', 54, boxY + 13);
  doc.fontSize(8.5).font('Helvetica').fillColor('#4B5563').text(
    [vendor?.city, vendor?.gstin ? `GSTIN: ${vendor.gstin}` : ''].filter(Boolean).join(' · ') || '—',
    54,
    boxY + 28,
  );
  if (vendor?.contactName || vendor?.phone) {
    doc.text([vendor.contactName, vendor.phone].filter(Boolean).join(' · '), 54, boxY + 41);
  }

  const midX = 42 + pageW / 2 + 10;
  doc.fillColor('#0F4C3A').fontSize(8.5).font('Helvetica-Bold').text('DELIVER TO', midX, boxY);
  doc.fillColor('#111827').fontSize(10).font('Helvetica-Bold').text(po.deliverySite || 'Clear Energy Main Warehouse / Site', midX, boxY + 13);
  doc.fontSize(8.5).font('Helvetica').fillColor('#4B5563').text(`Required by: ${po.expectedDeliveryDate || 'As agreed'}`, midX, boxY + 28);
  doc.text(`Status: ${String(po.status || 'draft').toUpperCase()}`, midX, boxY + 41);

  doc.y = boxY + 76;

  // Itemized Table
  const cols = [42, 70, 300, 355, 425, 495];
  const headers = ['#', 'Item Description', 'Qty', 'Unit', 'Rate (Rs.)', 'Amount (Rs.)'];
  const thY = doc.y;
  doc.rect(42, thY - 3, pageW, 20).fill('#E8F1EE');
  doc.fillColor('#0F4C3A').fontSize(8.5).font('Helvetica-Bold');
  headers.forEach((h, i) => doc.text(h, cols[i], thY + 2, { width: i === 1 ? 225 : 65 }));
  doc.y = thY + 22;

  doc.fillColor('#111827').font('Helvetica').fontSize(9);
  lines.forEach((l, i) => {
    const item = l.itemId ? itemsById.get(l.itemId) : null;
    const unit = item?.unitId ? unitsById.get(item.unitId)?.name : 'No.';
    const qty = Number(l.quantity) || 0;
    const rate = Number(l.unitPrice) || 0;
    const amt = qty * rate;
    const y = doc.y;
    doc.text(String(i + 1), cols[0], y, { width: 25 });
    doc.text(item?.name || l.itemName || 'Item', cols[1], y, { width: 225 });
    doc.text(String(qty), cols[2], y, { width: 50 });
    doc.text(String(unit || 'No.'), cols[3], y, { width: 60 });
    doc.text(rate.toLocaleString('en-IN', { minimumFractionDigits: 2 }), cols[4], y, { width: 65 });
    doc.text(amt.toLocaleString('en-IN', { minimumFractionDigits: 2 }), cols[5], y, { width: 65 });
    doc.y = y + 18;
  });

  doc.moveTo(42, doc.y + 4).lineTo(42 + pageW, doc.y + 4).strokeColor('#D1D5DB').stroke();
  doc.y += 14;
  doc.fontSize(9.5).font('Helvetica').text(`Sub Total: Rs. ${subTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 42, doc.y, { align: 'right', width: pageW });
  doc.text(`GST (18%): Rs. ${gstAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 42, doc.y + 4, { align: 'right', width: pageW });
  doc.fontSize(11).font('Helvetica-Bold').fillColor('#0F4C3A').text(`Grand Total: Rs. ${grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 42, doc.y + 6, { align: 'right', width: pageW });

  doc.fillColor('#111827').font('Helvetica').fontSize(9).moveDown(1.5);
  if (po.paymentTerms) doc.text(`Payment Terms: ${po.paymentTerms}`, 42);
  if (po.notes) doc.text(`Notes: ${po.notes}`, 42);

  doc.moveDown(3);
  doc.font('Helvetica-Bold').text('For Clear Thermal Energy (OPC) Pvt Ltd', 42, doc.y, { align: 'right', width: pageW });
  doc.moveDown(2);
  doc.font('Helvetica').fontSize(8.5).fillColor('#6B7280').text('Authorised Signatory', 42, doc.y, { align: 'right', width: pageW });

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.fontSize(8).fillColor('#6B7280').text(`Clear Energy · ${poCode} · Page ${i + 1} of ${range.count}`, 42, doc.page.height - 28, { align: 'center', width: pageW });
  }

  doc.end();
  const buffer = await done;
  const file = await storedFile(g, `${poCode}.pdf`, 'application/pdf', buffer);
  return g.create('jobs', {
    type: 'export',
    status: 'completed',
    resultFileId: file.id,
    progress: 100,
    ownerId: g.actor.employeeId || g.actor.id,
  });
}
