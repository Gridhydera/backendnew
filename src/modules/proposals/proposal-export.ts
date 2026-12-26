import { BadRequestException } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import JSZip from 'jszip';
import { Graph } from '../../common/graph';
import { Data } from '../../common/types';
import { storedFile, uploadDirectory } from '../workflows/files';
import { sizingSettingsFromMasters } from '../leads/calculations';
import { syncProposalWithLead } from '../leads/leads.service';

const V101_SCRIPTS = [
  '00-embed.js',
  '01-pdfmake.js',
  '02-docx.js',
  '03-exceljs.js',
  '04-jszip.js',
  '05-industries.js',
  '06-engine.js',
  '07-content.js',
  '08-rpdf.js',
  '09-rdocx.js',
  '10-rxlsx.js',
];

const IND_WORDS: Array<[string, RegExp]> = [
  ['asphalt', /asphalt|hot\s*mix|bitumen/i],
  ['galv', /galvan/i],
  ['pharma', /pharma|drug|api/i],
  ['bakery', /bakery|biscuit|bread|cake/i],
  ['dairy', /dairy|milk|cheese/i],
  ['edible', /edible|solvent|refin/i],
  ['food', /food|snack|beverage/i],
  ['textile', /textile|dyeing|fabric|garment|spinning/i],
  ['chem', /chem|dye|paint|resin|polymer/i],
  ['powder', /powder\s*coat|paint\s*shop/i],
  ['forging', /forg|heat\s*treat/i],
  ['foundry', /foundry|cast/i],
  ['steel', /steel|re-?roll/i],
  ['alum', /alum|non-?ferrous|copper|brass/i],
  ['ceramic', /ceramic|tile|sanitary|brick|kiln/i],
  ['glass', /glass/i],
  ['rubber', /rubber|tyre|tire/i],
  ['paper', /paper|corrugat|packag|pulp/i],
  ['distill', /distill|brew|ethanol|alcohol/i],
  ['hotel', /hotel|hospital|laundr/i],
  ['agro', /agro|rice|spice|tea|seed|parboil|mill/i],
  ['plastic', /plastic|pvc|hdpe|ldpe/i],
];

function resolveIndustryKey(name: string): string {
  const s = String(name || '');
  for (const [key, rx] of IND_WORDS) {
    if (rx.test(s)) return key;
  }
  return 'other';
}

function safeSlug(text: string): string {
  return (
    String(text || 'Proposal')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'Proposal'
  );
}

function dims(u: Uint8Array): [number, number] {
  if (u[0] === 0x89 && u[1] === 0x50) {
    return [
      ((u[16] << 24) | (u[17] << 16) | (u[18] << 8) | u[19]) >>> 0,
      ((u[20] << 24) | (u[21] << 16) | (u[22] << 8) | u[23]) >>> 0,
    ];
  }
  let i = 2;
  while (i < u.length) {
    if (u[i] !== 0xff) break;
    const m = u[i + 1];
    if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      return [(u[i + 7] << 8) | u[i + 8], (u[i + 5] << 8) | u[i + 6]];
    }
    i += 2 + ((u[i + 2] << 8) | u[i + 3]);
  }
  return [400, 200];
}

let cachedCtx: vm.Context | null = null;

function resolveAssetsDir(): string {
  const candidates = [
    path.resolve(__dirname, '../../../assets/proposal-v101'),
    path.resolve(__dirname, '../../../../assets/proposal-v101'),
    path.resolve(process.cwd(), 'assets/proposal-v101'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, '00-embed.js'))) return dir;
  }
  throw new Error('Grid V101 proposal renderer assets not found in assets/proposal-v101');
}

function getV101Context(): vm.Context {
  if (cachedCtx) return cachedCtx;
  const dir = resolveAssetsDir();
  const sandbox: Record<string, any> = {
    console,
    Buffer,
    Uint8Array,
    ArrayBuffer,
    DataView,
    Int8Array,
    Uint16Array,
    Int32Array,
    Uint32Array,
    Float32Array,
    Float64Array,
    Blob,
    TextEncoder,
    TextDecoder,
    URL,
    setTimeout,
    clearTimeout,
    Promise,
    Math,
    Date,
    JSON,
    RegExp,
    Error,
    TypeError,
    RangeError,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Symbol,
    Proxy,
    Reflect,
    Object,
    Array,
    Number,
    String,
    Boolean,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
    navigator: { userAgent: 'Mozilla/5.0' },
    __dims: dims,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.document = { createElement: () => ({ getContext: () => null }) };

  const ctx = vm.createContext(sandbox);
  for (const file of V101_SCRIPTS) {
    const code = fs.readFileSync(path.join(dir, file), 'utf8');
    vm.runInContext(code, ctx, { filename: file });
  }
  cachedCtx = ctx;
  return ctx;
}

function resolveFuelCode(code: string, name: string): 'FO' | 'LDO' | 'HSD' | 'TYRE' {
  const s = `${code || ''} ${name || ''}`.toUpperCase();
  if (/TYRE|PYROLYSIS/.test(s)) return 'TYRE';
  if (/\bLDO\b|LIGHT.?DIESEL/.test(s)) return 'LDO';
  if (/\bHSD\b|HIGH.?SPEED.?DIESEL/.test(s)) return 'HSD';
  return 'FO';
}

function buildV101Input(g: Graph, proposal: Data) {
  const fuel = proposal.fuelId
    ? g.list('master:fuels').find((f: Data) => f.id === proposal.fuelId)
    : null;
  const plantType = proposal.plantTypeId
    ? g.list('master:plant-types').find((pt: Data) => pt.id === proposal.plantTypeId)
    : null;
  const fuelCode = resolveFuelCode(String(fuel?.code || proposal.fuel || 'FO'), String(fuel?.name || ''));
  const industryName = plantType?.name || proposal.industry || '';
  const industryKey = resolveIndustryKey(industryName);
  const company = String(proposal.companyName || 'Customer').trim();
  const shortName =
    String(proposal.shortName || '').trim() ||
    company
      .replace(/\b(Private|Pvt\.?|Limited|Ltd\.?|LLP|Inc\.?)\b/gi, '')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .join(' ') ||
    company;

  const inp: Record<string, any> = {
    company,
    shortName,
    attention: String(proposal.attention || '').trim(),
    address: String(proposal.address || '').trim(),
    industry: industryKey,
    industryOther: industryKey === 'other' ? industryName : '',
    fuel: ['FO', 'LDO', 'HSD', 'TYRE'].includes(fuelCode) ? fuelCode : 'FO',
    hours: Number(proposal.operatingHoursPerDay) || 10,
    dailyL: Number(proposal.dailyConsumption) || 0,
    monthlyL: Number(proposal.monthlyConsumption) || 0,
    model: proposal.model === 'epc' ? 'epc' : 'zero',
    discount: proposal.discount != null && proposal.discount !== '' ? Number(proposal.discount) : 12,
    installDays: Number(proposal.installDays) || 21,
    ref: String(proposal.referenceNumber || proposal.code || `CE/${safeSlug(shortName).toUpperCase()}/LPG/${new Date().getFullYear()}-01`),
    date: String(proposal.proposalDate || new Date().toISOString().slice(0, 10)),
    siteNote: String(proposal.siteNote || '').trim(),
  };

  if (proposal.customerFuelPrice != null && proposal.customerFuelPrice !== '') {
    inp.customerPrice = Number(proposal.customerFuelPrice);
  }
  if (proposal.cylinderCountOverride != null && proposal.cylinderCountOverride !== '') {
    inp.cylinders = Number(proposal.cylinderCountOverride);
  }
  if (proposal.vaporiserCountOverride != null && proposal.vaporiserCountOverride !== '') {
    inp.vaporisers = Number(proposal.vaporiserCountOverride);
  }
  if (proposal.area) inp.area = String(proposal.area).trim();
  if (proposal.paymentTerms) inp.payTerms = String(proposal.paymentTerms);
  if (proposal.warranty) inp.warranty = String(proposal.warranty);
  if (proposal.validity) inp.validity = String(proposal.validity);
  if (Array.isArray(proposal.equipment) && proposal.equipment.length > 0) {
    const eqTypes = g.list('master:equipment-types');
    inp.equipment = proposal.equipment.map((e: any) => {
      const matched = e.equipmentTypeId ? eqTypes.find((t: Data) => t.id === e.equipmentTypeId) : null;
      return {
        eq: 'other',
        other: matched?.name || e.otherName || e.name || e.other || 'Process heating equipment',
        qty: Number(e.qty ?? e.specifications?.qty ?? 1),
        cap: e.capacity != null && e.capacity !== '' ? Number(e.capacity) : undefined,
        unit: e.unit || e.specifications?.unit || '',
        make: e.make || '',
      };
    });
  }
  const boqRows = Array.isArray(proposal.boq) && proposal.boq.length > 0
    ? proposal.boq
    : (Array.isArray(proposal.boqLines) && proposal.boqLines.length > 0 ? proposal.boqLines : []);
  if (boqRows.length > 0) {
    inp.boq = boqRows.map((r: any) => ({
      item: String(r.item || ''),
      qty: String(r.qty || '1'),
      amount: r.amount !== '' && r.amount != null ? Number(r.amount) : '',
      gst: Number(String(r.gst ?? 18).replace(/[^0-9.]/g, '')) || 18,
    }));
  }
  return inp;
}

function resolveCustomerLogo(g: Graph, proposal: Data) {
  if (!proposal?.logoFileId) return null;
  try {
    const f = g.get('files', proposal.logoFileId);
    const bytes = fs.readFileSync(path.join(uploadDirectory(), f.storageName));
    const u = new Uint8Array(bytes);
    const isPng = /png/i.test(String(f.mimeType || ''));
    const [w, h] = dims(u);
    return {
      bytes: u,
      type: isPng ? 'png' : 'jpg',
      w,
      h,
      dataUrl: `data:${isPng ? 'image/png' : 'image/jpeg'};base64,${bytes.toString('base64')}`,
    };
  } catch {
    return null;
  }
}

function buildDbPrices(g: Graph, proposal: Data) {
  const allBases = g.list('price-bases').slice().sort((a: Data, b: Data) => String(b.effectiveFrom || '').localeCompare(String(a.effectiveFrom || '')));
  if (!allBases.length) return null;
  const selected = proposal.priceBasisId ? allBases.find((p: Data) => p.id === proposal.priceBasisId) : null;
  const filtered = selected ? allBases.filter((p: Data) => String(p.effectiveFrom || '') <= String(selected.effectiveFrom || '')) : allBases;
  const byMonth = new Map<string, Data>();
  for (const row of filtered) {
    const key = String(row.effectiveFrom || '').slice(0, 7);
    if (key && !byMonth.has(key)) byMonth.set(key, row);
  }
  const fuels = g.list('master:fuels');
  const out = [...byMonth.values()].map((p: Data) => {
    const entry: Data = {
      month: String(p.effectiveFrom || '').slice(0, 7),
      date: String(p.effectiveFrom || ''),
      LPG: Number(p.lpgPricePerKg),
    };
    for (const fp of p.fuelPrices || []) {
      const f = fuels.find((row: Data) => row.id === fp.fuelId);
      if (!f) continue;
      entry[resolveFuelCode(String(f.code || ''), String(f.name || ''))] = Number(fp.benchmarkPrice);
    }
    return entry;
  });
  return out.length ? out : null;
}

async function renderV101Documents(
  inp: Record<string, any>,
  formats: Array<'pdf' | 'docx' | 'xlsx'>,
  options: { prices?: Data[] | null; customerLogo?: Data | null; settings?: Data | null } = {},
): Promise<{ pdf?: Buffer; docx?: Buffer; xlsx?: Buffer }> {
  const ctx = getV101Context();
  (ctx as any).__v101_inp = inp;
  (ctx as any).__v101_formats = formats;
  (ctx as any).__v101_prices = options.prices || null;
  (ctx as any).__v101_logo = options.customerLogo || null;
  (ctx as any).__v101_settings = options.settings || null;

  const result = await vm.runInContext(
    `(async () => {
      const inp = __v101_inp;
      const formats = __v101_formats;
      const settings = __v101_settings ? Object.assign({}, PE.DEFAULT_SETTINGS, __v101_settings, { factor: Object.assign({}, PE.DEFAULT_SETTINGS.factor, __v101_settings.factor || {}), preheat: Object.assign({}, PE.DEFAULT_SETTINGS.preheat, __v101_settings.preheat || {}) }) : PE.DEFAULT_SETTINGS;
      const prices = Array.isArray(__v101_prices) && __v101_prices.length ? __v101_prices : PE.DEFAULT_PRICES;
      const res = PE.compute(inp, prices, settings);
      const doc = PC.build(res, __v101_logo ? { logo: __v101_logo } : {});
      const assets = {};
      Object.entries(window.__GRID_EMBED.img || {}).forEach(([n, b64]) => {
        const u = new Uint8Array(Buffer.from(b64, 'base64'));
        const png = /\\.png$/i.test(n);
        const [w, h] = __dims(u);
        assets[n] = {
          bytes: u,
          type: png ? 'png' : 'jpg',
          w,
          h,
          dataUrl: 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + b64,
        };
      });
      const fonts = Object.assign({}, window.__GRID_EMBED.fonts || {});
      const toBuf = async (x) =>
        Buffer.isBuffer(x)
          ? x
          : x instanceof Uint8Array
            ? Buffer.from(x)
            : x && x.arrayBuffer
              ? Buffer.from(await x.arrayBuffer())
              : Buffer.from(x);

      const out = {};
      let pdfPages = null;
      if (formats.includes('pdf') || formats.includes('docx')) {
        const pdf = await RPDF.render(window.pdfMake, doc, assets, fonts);
        pdfPages = pdf.pages;
        if (formats.includes('pdf')) out.pdf = await toBuf(pdf.blob || pdf.bytes || pdf);
      }
      if (formats.includes('docx')) {
        const docx = await RDOCX.render(window.docx, doc, assets, pdfPages);
        out.docx = await toBuf(docx);
      }
      if (formats.includes('xlsx')) {
        const xlsx = await RXLSX.render(window.ExcelJS, res);
        out.xlsx = await toBuf(xlsx);
      }
      return out;
    })()`,
    ctx,
  );

  return result;
}

export async function exportProposalDocument(g: Graph, proposal: Data, format: string) {
  const fmt = String(format || 'pdf').toLowerCase();
  if (!['pdf', 'docx', 'xlsx', 'zip'].includes(fmt)) {
    throw new BadRequestException('Proposal document format must be pdf, docx, xlsx or zip');
  }
  const inp = buildV101Input(g, proposal);
  const prices = buildDbPrices(g, proposal);
  const selectedBasis = proposal.priceBasisId ? g.list('price-bases').find((p: Data) => p.id === proposal.priceBasisId) : undefined;
  const masterSettings = sizingSettingsFromMasters(g, proposal.proposalDate || undefined, selectedBasis);
  const customerLogo = resolveCustomerLogo(g, proposal);
  const baseName = `Clear_Energy_Proposal_${safeSlug(proposal.companyName || proposal.code || 'Proposal')}`;

  if (fmt === 'zip') {
    const rendered = await renderV101Documents(inp, ['pdf', 'docx', 'xlsx'], { prices, customerLogo, settings: masterSettings });
    const zip = new JSZip();
    if (rendered.pdf) zip.file(`${baseName}.pdf`, rendered.pdf);
    if (rendered.docx) zip.file(`${baseName}.docx`, rendered.docx);
    if (rendered.xlsx) zip.file(`${baseName}.xlsx`, rendered.xlsx);
    const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });
    const file = await storedFile(g, `${baseName}.zip`, 'application/zip', zipBuf);
    if (proposal.leadId) g.update(file, { entityType: 'leads', entityId: proposal.leadId, proposalId: proposal.id }, false);
    syncProposalWithLead(g, proposal as any, { fileId: file.id, format: 'zip', fileName: file.originalName });
    return g.create('jobs', {
      type: 'export',
      status: 'completed',
      resultFileId: file.id,
      progress: 100,
      ownerId: g.actor.employeeId || g.actor.id,
    });
  }

  const rendered = await renderV101Documents(inp, [fmt as 'pdf' | 'docx' | 'xlsx'], { prices, customerLogo, settings: masterSettings });
  const buffer = rendered[fmt as 'pdf' | 'docx' | 'xlsx'];
  if (!buffer) throw new BadRequestException(`Failed to generate ${fmt.toUpperCase()} document`);

  const mime =
    fmt === 'pdf'
      ? 'application/pdf'
      : fmt === 'docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  const file = await storedFile(g, `${baseName}.${fmt}`, mime, buffer);
  if (proposal.leadId) g.update(file, { entityType: 'leads', entityId: proposal.leadId, proposalId: proposal.id }, false);
  syncProposalWithLead(g, proposal as any, { fileId: file.id, format: fmt, fileName: file.originalName });
  return g.create('jobs', {
    type: 'export',
    status: 'completed',
    resultFileId: file.id,
    progress: 100,
    ownerId: g.actor.employeeId || g.actor.id,
  });
}
