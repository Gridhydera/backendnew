import { config } from 'dotenv';
import { resolve } from 'node:path';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service';

config({ path: resolve(__dirname, '../.env') });

const slug = (s: string) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'other';

const stableId = (orgId: string, kind: string, key: string) =>
  createHash('sha256')
    .update(`grid:${orgId}:${kind}:${key}`)
    .digest('hex')
    .slice(0, 32)
    .replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');

const parseMoney = (raw: any): number | null => {
  const s = String(raw ?? '').replace(/[₹,\s]/g, '').trim();
  if (!s || s === '—' || s === '-') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

const parseSkuHsn = (raw: any): { sku: string | null; hsn: string | null } => {
  const s = String(raw || '');
  const parts = s.split('·').map((p) => p.trim());
  let sku: string | null = null;
  let hsn: string | null = null;
  for (const p of parts) {
    if (/^HSN/i.test(p)) {
      const v = p.replace(/^HSN\s*/i, '').trim();
      if (v && v !== '—' && v !== '-') hsn = v;
    } else if (p && !/^no\s+sku$/i.test(p) && p !== '—') {
      sku = p.replace(/^SKU\s*/i, '').trim() || null;
    }
  }
  return { sku, hsn };
};

const DOC_TYPES = [
  { code: 'gst-certificate', name: 'GST certificate', mandatory: true, requiresExpiry: false },
  { code: 'pan-card', name: 'PAN', mandatory: true, requiresExpiry: false },
  { code: 'cancelled-cheque', name: 'Cancelled cheque', mandatory: true, requiresExpiry: false },
  { code: 'msme-certificate', name: 'MSME certificate', mandatory: false, requiresExpiry: false },
  { code: 'peso-test-certificate', name: 'PESO / test certificates', mandatory: false, requiresExpiry: true },
  { code: 'oem-authorisation', name: 'OEM authorisation letter', mandatory: false, requiresExpiry: true },
  { code: 'iso-9001', name: 'ISO 9001', mandatory: false, requiresExpiry: true },
  { code: 'vendor-agreement-nda', name: 'Vendor agreement / NDA', mandatory: false, requiresExpiry: true },
  { code: 'rate-contract-quotation', name: 'Rate contract / quotation', mandatory: false, requiresExpiry: true },
];

async function main() {
  const itemsPath = resolve(__dirname, '../assets/zoho-items-v101.json');
  const rawItems: any[][] = JSON.parse(fs.readFileSync(itemsPath, 'utf8'));
  const client = new PrismaService();
  await client.$connect();

  try {
    const org = await client.organization.findFirst();
    if (!org) throw new Error('No organization found in database.');
    const admin = await client.user.findFirst({ where: { organizationId: org.id, roleCode: 'Admin' } });
    const actorId = admin?.id || 'system';

    const existing = await client.resource.findMany({
      where: {
        organizationId: org.id,
        deletedAt: null,
        kind: { in: ['master:item-categories', 'master:item-subcategories', 'master:units', 'master:document-types', 'items'] },
      },
    });

    const catByName = new Map<string, string>();
    const subByKey = new Map<string, string>();
    const unitByKey = new Map<string, string>();
    const docByCode = new Map<string, string>();
    const itemByName = new Map<string, string>();

    for (const r of existing) {
      const d = (r.data || {}) as Record<string, any>;
      const n = String(d.name || '').trim().toLowerCase();
      if (r.kind === 'master:item-categories' && n) catByName.set(n, r.id);
      if (r.kind === 'master:item-subcategories' && n) subByKey.set(`${d.categoryId || ''}::${n}`, r.id);
      if (r.kind === 'master:units') {
        if (n) unitByKey.set(n, r.id);
        if (r.code) unitByKey.set(String(r.code).toLowerCase(), r.id);
      }
      if (r.kind === 'master:document-types' && r.code) docByCode.set(String(r.code).toLowerCase(), r.id);
      if (r.kind === 'items' && n) itemByName.set(n, r.id);
    }

    let createdCats = 0, createdSubs = 0, createdUnits = 0, createdDocs = 0, createdItems = 0, skippedItems = 0;

    // 1. Seed reference document types
    for (const dt of DOC_TYPES) {
      if (docByCode.has(dt.code)) continue;
      const rid = stableId(org.id, 'master:document-types', dt.code);
      await client.resource.upsert({
        where: { id: rid },
        update: {},
        create: {
          id: rid,
          organizationId: org.id,
          kind: 'master:document-types',
          code: dt.code,
          data: { name: dt.name, mandatory: dt.mandatory, requiresExpiry: dt.requiresExpiry, active: true },
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
      docByCode.set(dt.code, rid);
      createdDocs++;
    }

    // 2. Seed categories, subcategories, units, and 927 Zoho items
    for (const row of rawItems) {
      const name = String(row[0] || '').trim();
      if (!name) continue;
      const { sku, hsn } = parseSkuHsn(row[1]);
      const catName = String(row[2] || 'General').trim();
      const subName = String(row[3] || '').trim();
      const unitName = String(row[4] || 'No.').trim();
      const purchaseRate = parseMoney(row[5]);
      const salesRate = parseMoney(row[6]);

      // Category
      let catId = catByName.get(catName.toLowerCase());
      if (!catId) {
        const code = slug(catName);
        catId = stableId(org.id, 'master:item-categories', code);
        await client.resource.upsert({
          where: { id: catId },
          update: {},
          create: {
            id: catId,
            organizationId: org.id,
            kind: 'master:item-categories',
            code,
            data: { name: catName, active: true },
            createdBy: actorId,
            updatedBy: actorId,
          },
        });
        catByName.set(catName.toLowerCase(), catId);
        createdCats++;
      }

      // Subcategory
      let subId: string | null = null;
      if (subName) {
        const skey = `${catId}::${subName.toLowerCase()}`;
        subId = subByKey.get(skey) || null;
        if (!subId) {
          const code = slug(`${catName}-${subName}`);
          subId = stableId(org.id, 'master:item-subcategories', code);
          await client.resource.upsert({
            where: { id: subId },
            update: {},
            create: {
              id: subId,
              organizationId: org.id,
              kind: 'master:item-subcategories',
              code,
              data: { name: subName, categoryId: catId, active: true },
              createdBy: actorId,
              updatedBy: actorId,
            },
          });
          subByKey.set(skey, subId);
          createdSubs++;
        }
      }

      // Unit
      let unitId = unitByKey.get(unitName.toLowerCase());
      if (!unitId) {
        const code = slug(unitName).toUpperCase().slice(0, 16) || 'NO';
        unitId = stableId(org.id, 'master:units', code);
        await client.resource.upsert({
          where: { id: unitId },
          update: {},
          create: {
            id: unitId,
            organizationId: org.id,
            kind: 'master:units',
            code,
            data: { name: unitName, dimension: 'count', conversionMultiplier: 1, active: true },
            createdBy: actorId,
            updatedBy: actorId,
          },
        });
        unitByKey.set(unitName.toLowerCase(), unitId);
        unitByKey.set(code.toLowerCase(), unitId);
        createdUnits++;
      }

      // Item (idempotent by name)
      if (itemByName.has(name.toLowerCase())) {
        skippedItems++;
        continue;
      }
      const itemId = stableId(org.id, 'items', name.toLowerCase());
      const itemCode = sku ? `${sku}-${itemId.slice(0, 6).toUpperCase()}` : `ZOHO-${itemId.slice(0, 8).toUpperCase()}`;
      await client.resource.upsert({
        where: { id: itemId },
        update: {},
        create: {
          id: itemId,
          organizationId: org.id,
          kind: 'items',
          code: itemCode,
          data: {
            name,
            sku,
            hsn,
            categoryId: catId,
            subcategoryId: subId,
            unitId,
            purchaseRate,
            salesRate,
            source: 'zoho-v101',
            active: true,
          },
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
      itemByName.set(name.toLowerCase(), itemId);
      createdItems++;
    }

    console.log(
      JSON.stringify({
        sourceItems: rawItems.length,
        createdCats,
        createdSubs,
        createdUnits,
        createdDocs,
        createdItems,
        skippedItems,
      }),
    );
  } finally {
    await client.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
