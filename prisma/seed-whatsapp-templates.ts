import { config } from 'dotenv';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service';
import { WHATSAPP_RESOURCE_KINDS } from '../src/modules/whatsapp/whatsapp-crypto-config';

config({ path: resolve(__dirname, '../.env') });

const deterministicId = (organizationId: string, kind: string, code: string) =>
  createHash('sha256')
    .update(`grid:${organizationId}:${kind}:${code}`)
    .digest('hex')
    .slice(0, 32)
    .replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');

export interface WhatsappTemplateSeed {
  name: string;
  language: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  status: 'APPROVED' | 'PENDING' | 'REJECTED';
  components: Array<Record<string, any>>;
}

export const WHATSAPP_TEMPLATE_SEEDS: WhatsappTemplateSeed[] = [
  {
    name: 'hello_world',
    language: 'en_US',
    category: 'UTILITY',
    status: 'APPROVED',
    components: [
      { type: 'HEADER', format: 'TEXT', text: 'Hello World' },
      {
        type: 'BODY',
        text: 'Welcome and congratulations! This message demonstrates your ability to send a WhatsApp message notification from the Cloud API.',
      },
      { type: 'FOOTER', text: 'WhatsApp Business Platform sample message' },
    ],
  },
  {
    name: 'proposal_ready_clear_energy',
    language: 'en',
    category: 'UTILITY',
    status: 'APPROVED',
    components: [
      { type: 'HEADER', format: 'TEXT', text: 'Clear Energy Proposal Ready' },
      {
        type: 'BODY',
        text: 'Hello {{1}}, please find your Clear Energy proposal {{2}} attached. Reply here if you would like to schedule a technical walkthrough.',
      },
      { type: 'FOOTER', text: 'Clear Energy · Grid CRM' },
    ],
  },
  {
    name: 'lead_followup_reminder',
    language: 'en',
    category: 'UTILITY',
    status: 'APPROVED',
    components: [
      {
        type: 'BODY',
        text: 'Hi {{1}}, following up regarding {{2}} for {{3}}. Let us know a convenient time to connect.',
      },
      { type: 'FOOTER', text: 'Clear Energy · Sales Team' },
    ],
  },
  {
    name: 'site_visit_scheduled',
    language: 'en',
    category: 'UTILITY',
    status: 'APPROVED',
    components: [
      { type: 'HEADER', format: 'TEXT', text: 'Site Visit Confirmation' },
      {
        type: 'BODY',
        text: 'Hello {{1}}, your Clear Energy site visit is scheduled for {{2}} with {{3}}.',
      },
      { type: 'FOOTER', text: 'Clear Energy Field Operations' },
    ],
  },
  {
    name: 'task_assigned_alert',
    language: 'en',
    category: 'UTILITY',
    status: 'APPROVED',
    components: [
      {
        type: 'BODY',
        text: 'Hi {{1}}, a new Grid task "{{2}}" (due {{3}}) has been assigned to you.',
      },
    ],
  },
  {
    name: 'order_dispatch_update',
    language: 'en',
    category: 'UTILITY',
    status: 'APPROVED',
    components: [
      {
        type: 'BODY',
        text: 'Hello {{1}}, your order {{2}} has been dispatched. Tracking reference: {{3}}.',
      },
      { type: 'FOOTER', text: 'Clear Energy Supply Chain' },
    ],
  },
  {
    name: 'leave_request_status',
    language: 'en',
    category: 'UTILITY',
    status: 'PENDING',
    components: [
      {
        type: 'BODY',
        text: 'Hi {{1}}, your leave request for {{2}} has been updated to: {{3}}.',
      },
    ],
  },
];

export async function seedWhatsappTemplatesForOrg(
  db: PrismaService,
  organizationId: string,
  actorId: string,
) {
  const now = new Date().toISOString();
  let inserted = 0;
  let skipped = 0;

  for (const tpl of WHATSAPP_TEMPLATE_SEEDS) {
    const code = `${tpl.name}:${tpl.language}`;
    const existing = await db.resource.findFirst({
      where: {
        organizationId,
        kind: WHATSAPP_RESOURCE_KINDS.TEMPLATES,
        code,
        deletedAt: null,
      },
    });
    if (existing) {
      skipped++;
      continue;
    }
    await db.resource.create({
      data: {
        id: deterministicId(organizationId, WHATSAPP_RESOURCE_KINDS.TEMPLATES, code),
        organizationId,
        kind: WHATSAPP_RESOURCE_KINDS.TEMPLATES,
        code,
        active: true,
        createdBy: actorId,
        updatedBy: actorId,
        data: {
          name: tpl.name,
          language: tpl.language,
          category: tpl.category,
          status: tpl.status,
          components: tpl.components,
          syncedAt: now,
          seeded: true,
        },
      },
    });
    inserted++;
  }

  return { inserted, skipped };
}

async function main() {
  const db = new PrismaService();
  await db.$connect();
  try {
    const orgs = await db.organization.findMany({ select: { id: true, name: true } });
    if (orgs.length === 0) {
      console.log('No organizations found in database. Nothing to seed.');
      return;
    }
    for (const org of orgs) {
      const admin = await db.user.findFirst({
        where: { organizationId: org.id },
        select: { id: true },
      });
      const actorId = admin?.id || 'system-seed';
      const result = await seedWhatsappTemplatesForOrg(db, org.id, actorId);
      console.log(
        `[WhatsApp Templates Seed] org=${org.name || org.id}: inserted=${result.inserted}, skipped=${result.skipped}`,
      );
    }
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Failed to seed WhatsApp templates:', err);
    process.exit(1);
  });
}
