import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { calculate } = require(path.resolve(__dirname, '../dist/src/modules/leads/calculations.js'));
const { syncFollowUp } = require(path.resolve(__dirname, '../dist/src/modules/leads/leads.service.js'));

function makeGraph(records = {}) {
  const store = new Map();
  for (const [kind, rows] of Object.entries(records)) {
    store.set(kind, rows.map((r, i) => ({ id: r.id || `${kind}-${i}`, version: 1, active: true, ...r })));
  }
  const list = (kind) => (store.get(kind) || []).filter((r) => !r.deletedAt);
  return {
    timezone: 'Asia/Kolkata',
    actor: { id: 'actor-1', employeeId: 'emp-1', fullName: 'QA Runner', roleCode: 'Admin' },
    list,
    get(kind, id) {
      const hit = list(kind).find((r) => r.id === id);
      if (!hit) throw new Error(`${kind} not found: ${id}`);
      return hit;
    },
    create(kind, data) {
      const row = { id: `${kind}-${list(kind).length + 1}`, version: 1, active: true, ...data };
      if (!store.has(kind)) store.set(kind, []);
      store.get(kind).push(row);
      return row;
    },
    update(row, patch) {
      Object.assign(row, patch, { version: (row.version || 1) + 1 });
      return row;
    },
  };
}

const baseRecords = {
  'master:lead-types': [
    { id: 'lt-ind', code: 'ind', name: 'Industrial' },
    { id: 'lt-ret', code: 'retail', name: 'Retail Business' },
    { id: 'lt-teaas', code: 'teaas', name: 'SAAS / TEaaS' },
  ],
  'master:equipment-types': [
    { id: 'eq-boiler', code: 'boiler', name: 'Boiler' },
    { id: 'eq-steam', code: 'STEAM-BOILER', name: 'Steam boiler' },
    { id: 'eq-tfh', code: 'THERMIC-FLUID-HEATER', name: 'Thermic fluid heater' },
  ],
  'master:fuels': [
    { id: 'fuel-hsd', code: 'HSD-DIESEL', name: 'HSD / diesel' },
    { id: 'fuel-fo', code: 'FO', name: 'Furnace oil (FO)', scorePoints: 13 },
  ],
  'master:lead-stages': [
    { id: 'st-new', code: 'New', name: 'New', points: 2, followUpDays: 2, closesLead: false },
    { id: 'st-qual', code: 'Qualified', name: 'Qualified', points: 8, followUpDays: 7, closesLead: false },
    { id: 'st-won', code: 'Won', name: 'Won', points: 20, closesLead: true },
  ],
  'master:cylinder-types': [
    { id: 'cyl-19', code: '19KG', name: '19 kg' },
    { id: 'cyl-47', code: '47.5KG', name: '47.5 kg' },
  ],
  'price-bases': [
    {
      id: 'pb-1',
      effectiveFrom: '2026-01-01',
      lpgPricePerKg: 74,
      internalNetOffPerKg: 0,
      liquidTransportPerUnit: 2.5,
      maintenancePercent: 2,
      cylinderPrices: [
        { cylinderTypeId: 'cyl-19', sellingPrice: 1480, marginPerCylinder: 150 },
        { cylinderTypeId: 'cyl-47', sellingPrice: 3650, marginPerCylinder: 320 },
      ],
      fuelPrices: [],
    },
  ],
  'priority-rules': [],
  'follow-up-rules': [{ id: 'fur-1', stageId: 'st-qual', intervalDays: 7 }],
  employees: [{ id: 'emp-1', fullName: 'Sneha Verma', roleCode: 'Manager' }],
  leads: [],
  tasks: [],
};

// 1. L-00057 scenario: TEaaS boiler with NO steam/heat demand must NOT treat existing fuel cost as savings!
{
  const g = makeGraph(baseRecords);
  const res = calculate(g, {
    leadTypeId: 'lt-teaas',
    fuelId: 'fuel-hsd',
    stageId: 'st-qual',
    contactName: 'Amit Sharma',
    designation: 'Plant Manager',
    email: 'amit@example.com',
    currentFuelQuantity: '12000',
    currentFuelPrice: '90',
    steamTariff: '\t3000',
    thermalEquipment: [{ equipmentTypeId: 'eq-boiler', hoursPerDay: 16, workingDaysPerMonth: 26 }],
  });
  assert.equal(res.heatKcalPerHour, 0, 'heatKcalPerHour should be 0 when capacity missing');
  assert.equal(res.currentFuelCost, '1080000.00', 'currentFuelCost should be 12,000 * 90 = 1,080,000');
  assert.equal(res.monthlyBill, null, 'monthlyBill must be null when demand/billing is 0');
  assert.equal(res.monthlySavings, null, 'monthlySavings must be null (NEVER 100% of existing fuel cost)');
  assert.equal(res.annualSavings, null, 'annualSavings must be null when monthlySavings is null');
  assert.equal(res.parts.savings, 0, 'savings score must be 0 when savings unavailable');
  assert.equal(res.parts.fuelFit, 10, 'HSD fuelFit should be 10 per V101 rubric');
  assert.equal(res.parts.contact, 12, 'Plant Manager (5) + name (4) + email (3) = 12');
  assert.equal(res.parts.stage, 8, 'Qualified stage = 8');
  assert.equal(res.score, 30, 'Total score should be 0 + 0 + 10 + 12 + 8 = 30');
  assert.equal(res.priorityBand, 'Low');
  console.log('PASS 1: TEaaS incomplete demand does not fabricate savings (L-00057 rule)');
}

// 2. Complete TEaaS positive savings scenario (independent math check)
// 1 TPH (1000 kg/hr) steam boiler * 12 hr/day * 26 days/mo = 312 tonnes steam/mo
// Tariff ₹2,200/t -> monthlyBill = 312 * 2200 = ₹6,86,400
// Current fuel: 12,000 L HSD @ ₹90 = ₹10,80,000/mo
// Expected savings = 10,80,000 - 6,86,400 = ₹3,93,600/mo; annual = ₹47,23,200/yr
// Heat load = 1,000 * 600 = 6,00,000 kcal/hr (>= 3e5 -> 10 pts); savings >= 3e5 -> 16 pts
{
  const g = makeGraph(baseRecords);
  const res = calculate(g, {
    leadTypeId: 'lt-teaas',
    fuelId: 'fuel-hsd',
    stageId: 'st-qual',
    contactName: 'Amit Sharma',
    designation: 'Plant Head',
    email: 'amit@example.com',
    currentFuelQuantity: '12000',
    currentFuelPrice: '90',
    steamTariff: '2200',
    thermalEquipment: [{ equipmentTypeId: 'eq-steam', steamKgPerHour: '1000', hoursPerDay: 12, workingDaysPerMonth: 26 }],
  });
  assert.equal(res.heatKcalPerHour, 600000);
  assert.equal(res.steamKgPerHour, 1000);
  assert.equal(res.currentFuelCost, '1080000.00');
  assert.equal(res.monthlyBill, '686400.00');
  assert.equal(res.monthlySavings, '393600.00');
  assert.equal(res.annualSavings, '4723200.00');
  assert.equal(res.parts.heatLoad, 10);
  assert.equal(res.parts.savings, 16);
  assert.equal(res.parts.fuelFit, 10);
  assert.equal(res.parts.contact, 15);
  assert.equal(res.parts.stage, 8);
  assert.equal(res.score, 59);
  assert.equal(res.priorityBand, 'Medium');
  console.log('PASS 2: Complete TEaaS positive savings matches independent expected values');
}

// 3. Imported V101 Retail lead format (cylindersPerMonth + cylinderType name)
{
  const g = makeGraph(baseRecords);
  const res = calculate(g, {
    leadTypeId: 'lt-ret',
    cylinderLines: [
      { cylinderType: '47.5 kg', cylindersPerMonth: 30, sellingPrice: 0, offeredDiscount: 0 },
      { cylinderType: '19 kg', cylindersPerMonth: 14, sellingPrice: 0, offeredDiscount: 0 },
    ],
  });
  // Revenue: 30*3650 + 14*1480 = 109500 + 20720 = 130220.00; Margin: 30*320 + 14*150 = 9600 + 2100 = 11700.00
  assert.equal(res.cylinderQuantity, '44');
  assert.equal(res.monthlyRevenue, '130220.00');
  assert.equal(res.monthlyMargin, '11700.00');
  assert.ok(res.score >= 0 && res.score <= 100);
  console.log('PASS 3: Retail calculation handles imported cylindersPerMonth & cylinderType names');
}

// 4. Follow-up sync does not duplicate tasks on reschedule & closes tasks on Won
{
  const g = makeGraph(baseRecords);
  const lead = g.create('leads', { companyName: 'Sync Corp', stageId: 'st-qual', ownerId: 'emp-1', followUpDate: '2026-12-28' });
  syncFollowUp(g, lead);
  assert.equal(g.list('tasks').filter((t) => t.followUpOf === lead.id && t.status !== 'done').length, 1);
  lead.followUpDate = '2027-01-05';
  syncFollowUp(g, lead);
  const openTasks = g.list('tasks').filter((t) => t.followUpOf === lead.id && t.status !== 'done');
  assert.equal(openTasks.length, 1, 'Rescheduling must update existing task without creating duplicates');
  assert.equal(openTasks[0].dueDate, '2027-01-05');
  lead.stageId = 'st-won';
  syncFollowUp(g, lead, true);
  assert.equal(lead.followUpDate, null);
  assert.equal(g.list('tasks').filter((t) => t.followUpOf === lead.id && t.status !== 'done').length, 0);
  console.log('PASS 4: Follow-up synchronization prevents duplicate tasks and closes on Won');
}

console.log('ALL BACKEND REGRESSION ASSERTIONS PASSED');
