import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service';

async function main() {
  const emails = process.argv.slice(2).map((e) => e.trim().toLowerCase()).filter(Boolean);
  const targets = emails.length ? emails : ['test@clearenergy.ai', 'testone@clearenergy.ai'];

  const prisma = new PrismaService();
  await prisma.$connect();

  try {
    const org = await prisma.organization.findFirst({ orderBy: { createdAt: 'asc' } });
    if (!org) throw new Error('No organization found in database');

    const office = await prisma.resource.findFirst({
      where: { organizationId: org.id, kind: 'offices', deletedAt: null, active: true },
      orderBy: { createdAt: 'asc' },
    });

    for (const email of targets) {
      let user = await prisma.user.findFirst({
        where: { organizationId: org.id, email },
      });

      const defaultName = email === 'test@clearenergy.ai'
        ? 'Grid Administrator'
        : email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

      if (!user) {
        user = await prisma.user.create({
          data: {
            id: randomUUID(),
            organizationId: org.id,
            email,
            fullName: defaultName,
            roleCode: 'Admin',
            passwordHash: `ZOHO_SSO_ONLY_${randomUUID()}`,
            active: true,
          },
        });
        console.log(`Created Admin user: ${email} (${user.id})`);
      }

      if (user.employeeId) {
        console.log(`Already linked: ${email} -> employeeId ${user.employeeId}`);
        continue;
      }

      // Check if an Employee with matching workEmail already exists
      const existingEmps = await prisma.resource.findMany({
        where: { organizationId: org.id, kind: 'employees', deletedAt: null },
      });
      let emp = existingEmps.find((r: any) => String((r.data as any)?.workEmail || '').toLowerCase() === email);

      if (!emp) {
        const empId = randomUUID();
        emp = await prisma.resource.create({
          data: {
            id: empId,
            organizationId: org.id,
            kind: 'employees',
            active: true,
            createdBy: user.id,
            updatedBy: user.id,
            data: {
              fullName: user.fullName || defaultName,
              workEmail: email,
              roleCode: user.roleCode || 'Admin',
              officeId: office?.id || null,
              userId: user.id,
              active: true,
            },
          },
        });
        console.log(`Created Employee: ${emp.id} for ${email}`);
      }

      await prisma.user.update({
        where: { id: user.id },
        data: { employeeId: emp.id },
      });
      console.log(`Linked ${email} -> employeeId ${emp.id}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
