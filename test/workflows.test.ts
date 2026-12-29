import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Graph, today, plusDays } from '../src/common/graph';
import { Actor, Data } from '../src/common/types';
import { saveLead, syncFollowUp } from '../src/modules/leads/leads.service';
import { stock, createMovement, inventoryAction } from '../src/modules/inventory/inventory.service';
import { execute } from '../src/modules/workflows/engine';
import { filterRows, validateBody } from '../src/common/input';
import { calculate, effectivePrice } from '../src/modules/leads/calculations';
import { createLeave, leaveAction, distance, visitAction } from '../src/modules/workflows/workflow.service';
import { canSee, checkOperation, redact } from '../src/modules/workflows/access';
import { passwordHash, passwordMatches } from '../src/modules/auth/auth.service';
import { csvEscape } from '../src/modules/workflows/files';
import { fieldSummary } from '../src/modules/workflows/field';
import catalogue from '../docs/Grid-Backend-API-Catalog.json';
const actor: Actor = { id: 'admin-user', organizationId: 'org', employeeId: 'employee-admin', roleCode: 'Admin', fullName: 'Admin' };
function fixture() {
    const g = new Graph([], actor);
    g.create('employees', { id: 'ignored', fullName: 'Employee', ownerId: actor.employeeId });
    const type = g.create('master:lead-types', { code: 'ind', name: 'Industrial' });
    const retail = g.create('master:lead-types', { code: 'retail', name: 'Retail' });
    const source = g.create('master:lead-sources', { code: 'inbound', name: 'Inbound' });
    const stage = g.create('master:lead-stages', { code: 'New', closesLead: false, followUpDays: 2, points: 2 });
    const won = g.create('master:lead-stages', { code: 'Won', closesLead: true, points: 20 });
    const warehouse = g.create('warehouses', { name: 'Main' });
    const warehouse2 = g.create('warehouses', { name: 'Other' });
    const vendor = g.create('vendors', { name: 'Supplier' });
    const item = g.create('items', { name: 'Item', serialTracked: false });
    const cylinder = g.create('master:cylinder-types', { name: '19 kg' });
    const fuel = g.create('master:fuels', { code: 'FO', name: 'FO', lpgConversionFactor: '.6', co2Factor: '3.1', scorePoints: 13 });
    g.create('price-bases', { effectiveFrom: '2020-01-01', lpgPricePerKg: '129.70', internalNetOffPerKg: '12', liquidTransportPerUnit: '2.40', maintenancePercent: 1, fuelPrices: [{ fuelId: fuel.id, benchmarkPrice: '74.80', adderPerUnit: '2' }], cylinderPrices: [{ cylinderTypeId: cylinder.id, sellingPrice: '1690', marginPerCylinder: '165' }] });
    return { g, type, retail, source, stage, won, warehouse, warehouse2, vendor, item, cylinder, fuel };
}
test('password hashing verifies and rejects wrong password', () => {
    const h = passwordHash('a-valid-test-password'); assert.notEqual(h, 'a-valid-test-password'); assert.equal(passwordMatches('a-valid-test-password', h), true); assert.equal(passwordMatches('wrong', h), false);
});
test('case-insensitive duplicate lead rejected; automatic task is created', () => {
    const { g, type, source } = fixture();
    const l = saveLead(g, { companyName: 'Coffee Company', leadTypeId: type.id, sourceId: source.id, email: 'test@example.com' });
    const tasks = g.list('tasks').filter(x => x.followUpOf === l.id); assert.equal(tasks.length, 1); assert.equal(tasks[0].dueDate, l.followUpDate);
    assert.throws(() => saveLead(g, { companyName: 'coffee company', leadTypeId: type.id, sourceId: source.id, email: 'test@example.com' }), /already exists/);
});
test('item request approval creates a linked master item and rejects incomplete review', () => {
    const { g } = fixture();
    const category = g.create('master:item-categories', { name: 'Filters' });
    const subcategory = g.create('master:item-subcategories', { name: 'Gas filters', categoryId: category.id });
    const unit = g.create('master:units', { code: 'No.', name: 'Number' });
    g.create('roles', { code: 'Member', permissions: [{ moduleCode: 'item-requests', actions: ['read', 'write'], scope: 'own' }, { moduleCode: 'items', actions: ['read', 'write'], scope: 'own' }] });
    const member: Actor = { id: 'member-user', organizationId: 'org', employeeId: 'member-employee', roleCode: 'Member', fullName: 'Member' };
    g.actor = member;
    const submit = catalogue.endpoints.find(x => x.path === '/api/v1/item-requests' && x.method === 'POST')!;
    const submitBody = validateBody(submit, { name: 'New Gas Filter', categoryId: category.id, subcategoryId: subcategory.id, unitId: unit.id, purchaseCost: '4150', sellingPrice: '4980', hsnCode: '84213990', origin: 'quote', proposedQuote: { source: 'quotation' } });
    assert.equal(submitBody.origin, 'quote');
    const request = execute(g, submit, {}, submitBody, {});
    assert.equal(request.status, 'pending'); assert.match(request.code, /^NI-\d{4}$/); assert.equal(request.ownerId, member.employeeId); assert.equal(request.itemId, undefined);
    const reject = catalogue.endpoints.find(x => x.path === '/api/v1/item-requests/{id}/reject')!;
    const quoted = g.create('quotes', { itemId: `request:${request.id}`, vendorId: g.list('vendors')[0].id, unitPrice: '4150' });
    const adminGraph = new Graph(g.rows, actor);
    assert.throws(() => execute(adminGraph, reject, { id: request.id }, { version: request.version, reason: '  ' }, {}), /reason is required/);
    const approve = catalogue.endpoints.find(x => x.path === '/api/v1/item-requests/{id}/approve')!;
    const approved = execute(adminGraph, approve, { id: request.id }, { version: request.version, edits: { sellingPrice: '5100' } }, {});
    assert.equal(approved.status, 'approved'); assert.ok(approved.itemId); assert.equal(approved.sellingPrice, '5100');
    const item = adminGraph.get('items', approved.itemId); assert.equal(item.requestId, request.id); assert.equal(item.status, 'active');
    assert.equal(adminGraph.get('quotes', quoted.id).itemId, item.id);
    const detail = catalogue.endpoints.find(x => x.path === '/api/v1/items/{id}/requests')!;
    assert.equal(execute(adminGraph, detail, { id: item.id }, {}, {})[0].id, request.id);
});
test('item requests enforce input, duplicate, requester scope and Admin-only direct create', () => {
    const { g } = fixture();
    const category = g.create('master:item-categories', { name: 'Valves' });
    const wrongCategory = g.create('master:item-categories', { name: 'Pumps' });
    const subcategory = g.create('master:item-subcategories', { name: 'Gate valves', categoryId: category.id });
    const wrongSubcategory = g.create('master:item-subcategories', { name: 'Pumps', categoryId: wrongCategory.id });
    const unit = g.create('master:units', { code: 'No.', name: 'Number' });
    g.create('roles', { code: 'Member', permissions: [{ moduleCode: 'item-requests', actions: ['read', 'write'], scope: 'own' }, { moduleCode: 'items', actions: ['read', 'write'], scope: 'own' }] });
    const member: Actor = { id: 'member-user', organizationId: 'org', employeeId: 'member-employee', roleCode: 'Member', fullName: 'Member' };
    const memberGraph = new Graph(g.rows, member);
    const submit = catalogue.endpoints.find(x => x.path === '/api/v1/item-requests' && x.method === 'POST')!;
    const base = { name: 'New Gate Valve', categoryId: category.id, subcategoryId: subcategory.id, unitId: unit.id, purchaseCost: '1200' };
    assert.throws(() => execute(memberGraph, submit, {}, { ...base, subcategoryId: wrongSubcategory.id }, {}), /under the selected category/);
    assert.throws(() => execute(memberGraph, submit, {}, { ...base, hsnCode: '12345' }, {}), /4, 6 or 8 digits/);
    const request = execute(memberGraph, submit, {}, base, {});
    assert.throws(() => execute(memberGraph, submit, {}, base, {}), /non-rejected item request/);
    const list = catalogue.endpoints.find(x => x.path === '/api/v1/item-requests' && x.method === 'GET')!;
    assert.deepEqual(execute(memberGraph, list, {}, {}, {}).data.map((row: any) => row.id), [request.id]);
    const createItem = catalogue.endpoints.find(x => x.path === '/api/v1/items' && x.method === 'POST')!;
    assert.throws(() => execute(memberGraph, createItem, {}, base, {}), /Admin access required/);
    const adminGraph = new Graph(g.rows, actor);
    const item = execute(adminGraph, createItem, {}, { ...base, name: 'Admin Direct Valve' }, {});
    assert.equal(item.status, 'active'); assert.equal(item.name, 'Admin Direct Valve');
    const reject = catalogue.endpoints.find(x => x.path === '/api/v1/item-requests/{id}/reject')!;
    const rejected = execute(adminGraph, reject, { id: request.id }, { version: request.version, reason: 'Duplicate specification' }, {});
    assert.equal(rejected.status, 'rejected'); assert.equal(rejected.reason, 'Duplicate specification');
});
test('stage closes and owner changes synchronise tasks', () => {
    const { g, type, source, won } = fixture(); const l = saveLead(g, { companyName: 'A', leadTypeId: type.id, sourceId: source.id, phone: '9000000000' });
    g.update(l, { ownerId: 'new-owner' }, false); syncFollowUp(g, l); assert.equal(g.list('tasks')[0].assigneeIds[0], 'new-owner');
    g.update(l, { stageId: won.id }, false); syncFollowUp(g, l, true); assert.equal(l.followUpDate, null); assert.equal(g.list('tasks')[0].status, 'done');
});
test('task completion creates exactly one next follow-up and rejects replay', () => {
    const { g, type, source } = fixture(); const l = saveLead(g, { companyName: 'A', leadTypeId: type.id, sourceId: source.id, phone: '9000000000' });
    const t = g.list('tasks')[0]; const op = catalogue.endpoints.find(x => x.path === '/api/v1/tasks/{id}/complete')!;
    execute(g, op, { id: t.id }, { version: t.version }, {}); assert.equal(g.list('tasks').filter(t => t.followUpOf === l.id && t.status !== 'done').length, 1);
    assert.throws(() => execute(g, op, { id: t.id }, { version: t.version }, {}), /already completed/);
});
test('inventory reservations and transfers preserve availability', () => {
    const { g, warehouse, warehouse2, vendor, item, type, source } = fixture();
    createMovement(g, 'grn', { warehouseId: warehouse.id, vendorId: vendor.id, lines: [{ itemId: item.id, quantity: '10', unitCost: '50' }] });
    assert.equal(stock(g, item.id, warehouse.id).available, '10');
    const lead = saveLead(g, { companyName: 'A', leadTypeId: type.id, sourceId: source.id, phone: '9000000000' });
    const issue = createMovement(g, 'issue', { warehouseId: warehouse.id, leadId: lead.id, lines: [{ itemId: item.id, quantity: '7' }] });
    assert.equal(stock(g, item.id, warehouse.id).available, '3');
    assert.throws(() => createMovement(g, 'xfer', { sourceWarehouseId: warehouse.id, destinationWarehouseId: warehouse2.id, lines: [{ itemId: item.id, quantity: '4' }] }), /Insufficient/);
    inventoryAction(g, issue.id, 'dispatch', { version: issue.version, vehicleNumber: 'TEST01', driverName: 'Driver' });
    assert.equal(stock(g, item.id, warehouse.id).onHand, '3'); assert.equal(stock(g, item.id, warehouse.id).inTransit, '7');
});
test('tracked serial numbers cannot be duplicated across lines', () => {
    const { g, warehouse, vendor } = fixture(); const item = g.create('items', { name: 'Serial item', serialTracked: true });
    assert.throws(() => createMovement(g, 'grn', { warehouseId: warehouse.id, vendorId: vendor.id, lines: [{ itemId: item.id, quantity: 1, unitCost: 10, serialNumbers: ['ABC'] }, { itemId: item.id, quantity: 1, unitCost: 10, serialNumbers: ['ABC'] }] }), /Duplicate/);
});
test('delivery requires evidence, cannot be replayed and returns are capped', () => {
    const { g, warehouse, vendor, item, type, source } = fixture();
    createMovement(g, 'grn', { warehouseId: warehouse.id, vendorId: vendor.id, lines: [{ itemId: item.id, quantity: 5, unitCost: 10 }] });
    const l = saveLead(g, { companyName: 'A', leadTypeId: type.id, sourceId: source.id, phone: '9000000000' });
    const issue = createMovement(g, 'issue', { warehouseId: warehouse.id, leadId: l.id, lines: [{ itemId: item.id, quantity: 3 }] });
    inventoryAction(g, issue.id, 'dispatch', { version: issue.version, vehicleNumber: 'T', driverName: 'D' });
    assert.throws(() => inventoryAction(g, issue.id, 'deliver', { version: issue.version, receiverName: 'R' }), /Photo or signature/);
    inventoryAction(g, issue.id, 'deliver', { version: issue.version, receiverName: 'R', photoFileId: 'file' });
    createMovement(g, 'ret', { warehouseId: warehouse.id, issueId: issue.id, lines: [{ itemId: item.id, quantity: 2 }] });
    assert.throws(() => createMovement(g, 'ret', { warehouseId: warehouse.id, issueId: issue.id, lines: [{ itemId: item.id, quantity: 2 }] }), /exceeds/);
});
test('retail calculation matches source formula and protects margins', () => {
    const { g, retail, cylinder } = fixture(); const l = { leadTypeId: retail.id, cylinderLines: [{ cylinderTypeId: cylinder.id, quantityPerMonth: '100', ourDiscount: '10' }] };
    const c = calculate(g, l); assert.equal(c.monthlyRevenue, '169000.00'); assert.equal(c.monthlyMargin, '15500.00'); assert.equal(c.score, 1);
    g.actor = { ...actor, roleCode: 'Member' }; assert.equal(redact(g, calculate(g, l)).monthlyMargin, undefined);
});
test('effective prices choose only records covering the requested date', () => {
    const rows = [{ id: 'a', effectiveFrom: '2026-01-01', effectiveUntil: '2026-02-01', createdAt: '1' }, { id: 'b', effectiveFrom: '2026-01-15', effectiveUntil: '2026-01-20', createdAt: '2' }];
    assert.equal(effectivePrice(rows, '2026-01-18')?.id, 'b'); assert.equal(effectivePrice(rows, '2026-01-30')?.id, 'a'); assert.equal(effectivePrice(rows, '2026-02-02'), undefined); assert.equal(effectivePrice(rows, '2025-01-01'), undefined);
});
test('industrial estimate matches independently calculated FO costs', () => {
    const { g, type, fuel } = fixture(); const unit = g.create('master:units', { code: 'L', dimension: 'volume', conversionMultiplier: 1 }); fuel.unitId = unit.id;
    const result = calculate(g, { leadTypeId: type.id, fuelId: fuel.id, dailyConsumption: 1000, dailyConsumptionMax: 1000, dailyUnitId: unit.id, monthlyConsumption: 26000, monthlyUnitId: unit.id, workingDaysPerMonth: 26, operatingHoursPerDay: 10 });
    // Independent: ((74.80+2.40)*1.01+2)=79.972; (129.70-12)*.6=70.62.
    assert.equal(result.fuelAllInCostPerUnit, 79.97200000000001); assert.equal(result.lpgEquivalentCostPerUnit, 70.61999999999999);
    assert.equal(result.monthlySavings, '243152.00'); assert.equal(result.annualSavings, '2917824.00'); assert.equal(result.lpgKgPerMonth, 15600);
});
test('industrial range, KL and density conversion use the fuel base unit', () => {
    const { g, type, fuel } = fixture(); const litre = g.create('master:units', { code: 'L', dimension: 'volume', conversionMultiplier: 1 }), kl = g.create('master:units', { code: 'KL', dimension: 'volume', conversionMultiplier: 1000, baseUnitCode: 'L' }), kg = g.create('master:units', { code: 'kg', dimension: 'mass', conversionMultiplier: 1 }); fuel.unitId = litre.id; fuel.density = .8;
    const range = calculate(g, { leadTypeId: type.id, fuelId: fuel.id, dailyConsumption: 1.8, dailyConsumptionMax: 2.2, dailyUnitId: kl.id, workingDaysPerMonth: 26 });
    assert.equal(range.dailyConsumptionBase, 2000); assert.equal(range.monthlyConsumptionBase, 52000);
    const mass = calculate(g, { leadTypeId: type.id, fuelId: fuel.id, dailyConsumption: 1000, dailyConsumptionMax: 1000, dailyUnitId: kg.id, monthlyConsumption: 26000, monthlyUnitId: kg.id, workingDaysPerMonth: 26 });
    assert.equal(mass.dailyConsumptionBase, 1250); assert.equal(mass.monthlyConsumptionBase, 32500); assert.equal(mass.lpgKgPerMonth, 19500);
});
test('industrial estimates reject zero, negative and non-finite supplied values', () => {
    const { g, type, fuel } = fixture(), input = { leadTypeId: type.id, fuelId: fuel.id, dailyConsumption: 100, dailyConsumptionMax: 100 };
    assert.throws(() => calculate(g, { ...input, monthlyConsumption: 0 }), /greater than zero/);
    assert.throws(() => calculate(g, { ...input, dailyConsumption: -1 }), /at least 0/);
    assert.throws(() => calculate(g, { ...input, operatingHoursPerDay: Infinity }), /finite number/);
    assert.throws(() => calculate(g, { ...input, workingDaysPerMonth: 0 }), /at least 1/);
});
test('retail zero is a numeric result and invalid overrides are rejected', () => {
    const { g, retail, cylinder } = fixture();
    const zero = calculate(g, { leadTypeId: retail.id, cylinderLines: [{ cylinderTypeId: cylinder.id, quantityPerMonth: 0, ourPrice: 0 }] });
    assert.equal(zero.monthlyRevenue, '0.00'); assert.equal(zero.monthlyMargin, '0.00');
    assert.throws(() => calculate(g, { leadTypeId: retail.id, cylinderLines: [{ cylinderTypeId: cylinder.id, quantityPerMonth: -1 }] }), /at least 0/);
    assert.throws(() => calculate(g, { leadTypeId: retail.id, cylinderLines: [{ cylinderTypeId: cylinder.id, quantityPerMonth: 1, ourPrice: Infinity }] }), /finite number/);
});
test('TEaaS explicit zero cost and bill produce zero savings', () => {
    const { g } = fixture(), teaas = g.create('master:lead-types', { code: 'teaas', name: 'TEaaS' }), boiler = g.create('master:equipment-types', { code: 'boiler', name: 'Boiler' });
    const result = calculate(g, { leadTypeId: teaas.id, thermalEquipment: [{ equipmentTypeId: boiler.id, steamKgPerHour: 0, hoursPerDay: 0, workingDaysPerMonth: 0 }], currentFuelQuantity: 0, currentFuelPrice: 0 });
    assert.equal(result.monthlyBill, '0.00'); assert.equal(result.monthlySavings, '0.00');
    assert.throws(() => calculate(g, { leadTypeId: teaas.id, thermalEquipment: [{ equipmentTypeId: boiler.id, steamKgPerHour: 1, hoursPerDay: 25, workingDaysPerMonth: 1 }] }), /no more than 24/);
});
test('leave rejection needs reason, appeal is once within seven days', () => {
    const { g } = fixture(); const employee = g.create('employees', { fullName: 'Person' }); const type = g.create('master:leave-types', { code: 'Casual', balanceTracked: false });
    g.actor = { ...actor, employeeId: employee.id }; let d = plusDays(today(g.timezone), 3); if (new Date(`${d}T12:00:00Z`).getUTCDay() === 0) d = plusDays(d, 1);
    const leave = createLeave(g, { leaveTypeId: type.id, fromDate: d, toDate: d, reason: 'Personal' });
    assert.throws(() => leaveAction(g, leave.id, 'reject', { version: leave.version }), /required/);
    leaveAction(g, leave.id, 'reject', { version: leave.version, reason: 'Reason' });
    leaveAction(g, leave.id, 'appeal', { version: leave.version, reason: 'Reconsider' });
    leaveAction(g, leave.id, 'keep-rejection', { version: leave.version, reason: 'Kept' });
    assert.throws(() => leaveAction(g, leave.id, 'appeal', { version: leave.version, reason: 'Again' }), /unavailable/);
});
test('record permissions block unrelated members and redact secrets', () => {
    const { g } = fixture(); const row = g.create('leads', { companyName: 'Private', ownerId: 'other' });
    g.actor = { id: 'member', employeeId: 'employee-member', organizationId: 'org', roleCode: 'Member', fullName: 'Member' };
    assert.equal(canSee(g, row), false);
    assert.deepEqual(redact(g, { name: 'A', passwordHash: 'secret', internalNetOffPerKg: 12, bankDetails: { accountNumber: '123' }, encryptedCredentials: { ciphertext: 'x' } }), { name: 'A' });
});
test('custom role action grants and scopes are enforced and take effect when changed', () => {
    const { g } = fixture(); const role = g.create('roles', { name: 'Auditor', code: 'Auditor', permissions: [{ moduleCode: 'leads', actions: ['read'], scope: 'own' }] });
    g.actor = { id: 'auditor', employeeId: 'employee-auditor', organizationId: 'org', roleCode: 'Auditor', fullName: 'Auditor' };
    const own = g.create('leads', { companyName: 'Own', ownerId: g.actor.employeeId });
    const other = g.create('leads', { companyName: 'Other', ownerId: 'someone-else' });
    other.createdBy = 'someone-else';
    const op = (path: string, method: string, mod = '') => ({ path: '/api/v1' + path, method, fields: '', response: '', access: '', module: mod });
    assert.doesNotThrow(() => checkOperation(g, op('/leads', 'GET')));
    assert.throws(() => checkOperation(g, op('/leads', 'POST')), /Forbidden/);
    assert.equal(canSee(g, own), true); assert.equal(canSee(g, other), false);
    role.permissions = [{ moduleCode: 'leads', actions: ['read', 'export', 'approve'], scope: 'all' }];
    assert.doesNotThrow(() => checkOperation(g, op('/leads/export', 'POST')));
    assert.doesNotThrow(() => g.approval('leads'));
    assert.equal(canSee(g, other), true);
});
test('request validation rejects unknown fields and invalid scalar types', () => {
    const op = catalogue.endpoints.find(o => o.path === '/api/v1/tasks' && o.method === 'POST')!;
    assert.throws(() => validateBody(op, { title: [], assigneeIds: ['x'], priorityId: 'p', dueDate: '2026-12-20' }));
    assert.throws(() => validateBody(op, { title: 'Valid', assigneeIds: ['x'], priorityId: 'p', dueDate: '2026-12-20', createdBy: 'fake' }));
});
test('CSV export neutralises formula injection', () => { assert.equal(csvEscape('=SUM(A1)'), '"\'=SUM(A1)"'); assert.equal(csvEscape('safe'), '"safe"'); });
test('coordinates reject invalid values and measure approximate distances', () => { assert.throws(() => distance(100, 0, 0, 0)); assert.equal(distance(0, 0, 0, 0), 0); assert.ok(distance(0, 0, 0, .001) > 100); });
test('visit check-in validates employee, coordinates, radius and duplicate active visits', () => {
    const { g, type, source } = fixture(), employee = g.create('employees', { fullName: 'Field member' }); g.actor = { ...actor, employeeId: employee.id, roleCode: 'Member' };
    const lead = saveLead(g, { companyName: 'Site customer', leadTypeId: type.id, sourceId: source.id, phone: '9000000000' }); lead.siteLatitude = 17.385; lead.siteLongitude = 78.4867;
    g.create('roles', { name: 'Member', code: 'Member', permissions: [{ moduleCode: 'field', actions: ['read', 'write'], scope: 'own' }, { moduleCode: 'leads', actions: ['read'], scope: 'all' }] });
    g.create('settings', { code: 'field-policy', siteRadiusMetres: 200 });
    assert.throws(() => visitAction(g, undefined, 'check-in', { leadId: lead.id, latitude: 91, longitude: 78.4867 }), /Invalid coordinates/);
    assert.throws(() => visitAction(g, undefined, 'check-in', { leadId: lead.id, latitude: 17.385, longitude: 78.4867, accuracyMetres: -1 }), /nonnegative/);
    assert.throws(() => visitAction(g, undefined, 'check-in', { leadId: lead.id, latitude: 17.39, longitude: 78.4867, outsideRadiusReason: '   ' }), /Reason required/);
    const visit = visitAction(g, undefined, 'check-in', { leadId: lead.id, latitude: 17.385, longitude: 78.4867, accuracyMetres: 8, objective: 'Discuss proposal' });
    assert.equal(visit.employeeId, employee.id); assert.equal(visit.insideRadius, true); assert.equal(visit.accuracyMetres, 8); assert.ok(visit.checkInAt);
    assert.throws(() => visitAction(g, undefined, 'check-in', { leadId: lead.id, latitude: 17.385, longitude: 78.4867 }), /Finish current visit first/);
});
test('visit check-out requires outcome and next step, validates GPS, and cannot be replayed', () => {
    const { g, type, source } = fixture(), employee = g.create('employees', { fullName: 'Field member' }); g.actor = { ...actor, employeeId: employee.id };
    const lead = saveLead(g, { companyName: 'Site customer', leadTypeId: type.id, sourceId: source.id, phone: '9000000000' }); lead.siteLatitude = 17.385; lead.siteLongitude = 78.4867;
    const outcome = g.create('master:visit-outcomes', { name: 'Discussed' });
    const visit = visitAction(g, undefined, 'check-in', { leadId: lead.id, latitude: 17.385, longitude: 78.4867 });
    const updated = visitAction(g, visit.id, 'outcome', { version: visit.version, outcomeId: outcome.id, objectiveResult: 'Opportunity discussed' });
    assert.throws(() => visitAction(g, visit.id, 'check-out', { version: updated.version, latitude: 17.385 }), /next step/);
    const prepared = visitAction(g, visit.id, 'outcome', { version: updated.version, outcomeId: outcome.id, objectiveResult: 'Opportunity discussed', nextStepText: 'Send proposal' });
    assert.throws(() => visitAction(g, visit.id, 'check-out', { version: prepared.version, latitude: 17.385 }), /both checkout coordinates/);
    assert.throws(() => visitAction(g, visit.id, 'check-out', { version: prepared.version, latitude: 91, longitude: 78.4867 }), /Invalid coordinates/);
    const closed = visitAction(g, visit.id, 'check-out', { version: prepared.version, locationUnavailableReason: 'GPS unavailable' });
    assert.equal(closed.status, 'completed'); assert.ok(closed.checkOutAt); assert.equal(closed.checkOutLocation.reason, 'GPS unavailable');
    assert.throws(() => visitAction(g, visit.id, 'check-out', { version: closed.version, locationUnavailableReason: 'Replay' }), /already completed/);
});
test('visit API routes complete check-in, outcome, checkout and detail retrieval', () => {
    const { g, type, source } = fixture();
    const lead = saveLead(g, { companyName: 'API visit site', leadTypeId: type.id, sourceId: source.id, phone: '9000000000' }); lead.siteLatitude = 17.385; lead.siteLongitude = 78.4867;
    const outcome = g.create('master:visit-outcomes', { name: 'Discussed' });
    const endpoint = (path: string, method: string) => catalogue.endpoints.find(row => row.path === '/api/v1' + path && row.method === method)!;
    const visit = execute(g, endpoint('/visits/check-in', 'POST'), {}, { leadId: lead.id, latitude: 17.385, longitude: 78.4867, accuracyMetres: 6, objective: 'Discuss proposal' }, {});
    const recorded = execute(g, endpoint('/visits/{id}/outcome', 'PATCH'), { id: visit.id }, { version: visit.version, outcomeId: outcome.id, objectiveResult: 'Met', nextStepText: 'Send proposal', notes: 'Pricing discussed' }, {});
    const completed = execute(g, endpoint('/visits/{id}/check-out', 'POST'), { id: visit.id }, { version: recorded.version, latitude: 17.385, longitude: 78.4867, accuracyMetres: 5 }, {});
    const detail = execute(g, endpoint('/visits/{id}', 'GET'), { id: visit.id }, {}, {});
    assert.equal(completed.status, 'completed'); assert.equal(detail.leadId, lead.id); assert.equal(detail.outcomeId, outcome.id); assert.equal(detail.notes, 'Pricing discussed'); assert.ok(Date.parse(detail.checkOutAt) >= Date.parse(detail.checkInAt));
});
test('visit date filters use server check-in date and scopes separate own, team and all records', () => {
    const { g } = fixture(), manager = g.create('employees', { fullName: 'Manager' }), own = g.create('employees', { fullName: 'Own' }), other = g.create('employees', { fullName: 'Other' });
    own.reportingManagerId = manager.id;
    const row = g.create('visits', { employeeId: own.id, ownerId: own.id, checkInAt: '2026-12-14T18:00:00.000Z' }); row.createdBy = 'another-user'; row.createdAt = '2026-12-15T02:00:00.000Z';
    const later = g.create('visits', { employeeId: other.id, ownerId: other.id, checkInAt: '2026-12-15T06:00:00.000Z' }); later.createdBy = actor.id;
    const ownLocation = g.create('locations', { employeeId: own.id, ownerId: own.id, timestamp: '2026-12-14T18:00:00.000Z' });
    const otherLocation = g.create('locations', { employeeId: other.id, ownerId: other.id, timestamp: '2026-12-14T18:00:00.000Z' }); otherLocation.createdBy = actor.id;
    assert.deepEqual(filterRows([row, later], { fromDate: '2026-12-14', toDate: '2026-12-14' }).map(x => x.id), [row.id]);
    const indiaMidnight = g.create('visits', { employeeId: own.id, ownerId: own.id, checkInAt: '2026-12-14T20:00:00.000Z' }); indiaMidnight.createdBy = 'another-user';
    assert.deepEqual(filterRows([indiaMidnight], { fromDate: '2026-12-15', toDate: '2026-12-15', timezone: 'Asia/Kolkata' }).map(x => x.id), [indiaMidnight.id]);
    const role = g.create('roles', { name: 'Scoped member', code: 'Scoped member', permissions: [{ moduleCode: 'field', actions: ['read'], scope: 'own' }] });
    g.actor = { ...actor, roleCode: String(role.code), employeeId: String(own.id) }; assert.equal(canSee(g, row), true); assert.equal(canSee(g, later), false); assert.equal(canSee(g, ownLocation), true); assert.equal(canSee(g, otherLocation), false);
    role.permissions = [{ moduleCode: 'field', actions: ['read'], scope: 'team' }]; g.actor = { ...actor, roleCode: String(role.code), employeeId: String(manager.id) }; assert.equal(canSee(g, row), true); assert.equal(canSee(g, later), false); assert.equal(canSee(g, ownLocation), true); assert.equal(canSee(g, otherLocation), false);
    role.permissions = [{ moduleCode: 'field', actions: ['read'], scope: 'all' }]; assert.equal(canSee(g, later), true); assert.equal(canSee(g, otherLocation), true);
});
test('field summaries use field permissions instead of employee-directory permissions', () => {
    const { g } = fixture(), own = g.create('employees', { fullName: 'Own' }), other = g.create('employees', { fullName: 'Other' });
    const role = g.create('roles', { name: 'Field reader', code: 'Field reader', permissions: [{ moduleCode: 'field', actions: ['read'], scope: 'own' }] });
    g.actor = { ...actor, roleCode: String(role.code), employeeId: String(own.id) };
    const report = fieldSummary(g, { date: '2026-12-15' });
    assert.deepEqual(report.map((row) => row.employeeId), [own.id]);
    assert.equal(report[0].attendance.employeeId, own.id);
    assert.ok(other.id);
});
test('field manager filters return only permitted direct reports and manager labels', () => {
    const { g } = fixture(), manager = g.create('employees', { fullName: 'Manager' }), report = g.create('employees', { fullName: 'Report' }), other = g.create('employees', { fullName: 'Other' });
    report.reportingManagerId = manager.id;
    const role = g.create('roles', { name: 'Field manager', code: 'Field manager', permissions: [{ moduleCode: 'field', actions: ['read'], scope: 'team' }] });
    g.actor = { ...actor, roleCode: String(role.code), employeeId: String(manager.id) };
    const rows = fieldSummary(g, { date: '2026-12-15', managerId: manager.id });
    assert.deepEqual(rows.map(row => row.employeeId), [report.id]);
    assert.equal(rows[0].managerId, manager.id);
    assert.equal(rows[0].managerName, 'Manager');
    assert.ok(!rows.some(row => row.employeeId === other.id));
});
test('PATCH lead DTO accepts editable fields and requires optimistic version', () => {
    const op = catalogue.endpoints.find(o => o.path === '/api/v1/leads/{id}' && o.method === 'PATCH')!;
    assert.deepEqual(validateBody(op, { companyName: 'New name', version: 2 }), { companyName: 'New name', version: 2 });
    assert.throws(() => validateBody(op, { companyName: 'New name' }));
});
test('master type schemas reject undefined types and protect unknown fields', () => {
    const op = catalogue.endpoints.find(o => o.path === '/api/v1/masters/{masterType}' && o.method === 'POST')!;
    assert.deepEqual(validateBody(op, { code: 'FO', name: 'Fuel' }, 'lead-sources'), { code: 'FO', name: 'Fuel' });
    assert.throws(() => validateBody(op, { code: 'x', name: 'x' }, 'arbitrary-sql-table'));
});
test('proposal calculations reuse the original HTML engine with database price records', () => {
    const { g, fuel } = fixture();
    const result = require('../src/modules/leads/calculations').calculateProposal(g, { companyName: 'Example', fuelId: fuel.id, dailyConsumption: 2000, monthlyConsumption: 52000, operatingHoursPerDay: 10, workingDaysPerMonth: 26 });
    assert.equal(result.engine, 'Original HTML proposal engine'); assert.equal(result.monthlyLpgKg, 31200); assert.equal(result.pricingStatus, 'incomplete'); assert.equal(result.boq, null); assert.equal(result.paybackMonths, null); assert.ok(result.sizing.cylinders > 0); assert.equal(result.historicalPeriodsAvailable, 1);
});
test('proposal preserves manual price precedence, quote date/unit/tax and EPC payback', () => {
    const { g, fuel, item } = fixture(); const unit = g.create('master:units', { code: 'L', dimension: 'volume', conversionMultiplier: 1 }); item.unitId = unit.id; item.purchaseCost = '40';
    const tax = g.create('master:tax-rates', { code: 'GST5', name: 'GST 5%', percent: 5 }); g.create('settings', { code: 'organisation', currency: 'INR' });
    const quote = g.create('quotes', { itemId: item.id, unitId: unit.id, unitPrice: '50', currencyId: 'INR', validFrom: today(g.timezone), validUntil: today(g.timezone), gstRateId: tax.id, freightAmount: 100, freightIncluded: false });
    const calc = require('../src/modules/leads/calculations').calculateProposal;
    const input = { companyName: 'Example', fuelId: fuel.id, dailyConsumption: 1000, monthlyConsumption: 26000, consumptionUnitId: unit.id, operatingHoursPerDay: 10, workingDaysPerMonth: 26, model: 'epc', boqLines: [{ itemId: item.id, unitId: unit.id, quantity: 2, vendorQuoteId: quote.id }] };
    const result = calc(g, input); assert.equal(result.boq.total, 105); assert.equal(result.boq.rows[0].gst, 5); assert.ok(result.warnings.some((message: string) => message.includes('excludes quote freight')));
    assert.ok(Math.abs(result.paybackMonths - (105 / 243152)) < 1e-12); assert.equal(result.historicalPeriodsAvailable, 1);
    const manual = calc(g, { ...input, boqLines: [{ itemId: item.id, unitId: unit.id, quantity: 2, unitPrice: 0, vendorQuoteId: 'missing-quote' }] }); assert.equal(manual.boq.total, 0); assert.equal(manual.paybackMonths, 0);
    assert.throws(() => calc(g, { ...input, boqLines: [{ itemId: item.id, unitId: unit.id, quantity: 2, vendorQuoteId: quote.id }], cylinderCountOverride: -2 }), /at least 0/);
    assert.throws(() => calc(g, { ...input, boqLines: [{ itemId: item.id, unitId: unit.id, quantity: 2, vendorQuoteId: quote.id }], cylinderCountOverride: 3 }), /even number/);
    const expired = g.create('quotes', { itemId: item.id, unitId: unit.id, unitPrice: '5', currencyId: 'INR', validFrom: '2020-01-01', validUntil: '2020-01-02' });
    assert.throws(() => calc(g, { ...input, boqLines: [{ itemId: item.id, unitId: unit.id, quantity: 1, vendorQuoteId: expired.id }] }), /not valid/);
    assert.throws(() => calc(g, { ...input, boqLines: [{ itemId: item.id, unitId: unit.id, quantity: 1, vendorQuoteId: quote.id }], model: 'epc', cylinderCountOverride: 2.5 }), /whole number/);
});
test('score thresholds and configured numeric bands come from master rules', () => {
    const { g, type, fuel } = fixture();
    g.create('priority-rules', { leadTypeId: type.id, effectiveFrom: '2020-01-01', highThreshold: 90, mediumThreshold: 40, rules: [{ factorCode: 'volume', maximumPoints: 30, conditionType: 'fixed', parameters: { points: 1 } }] });
    const c = calculate(g, { leadTypeId: type.id, fuelId: fuel.id, dailyConsumption: 2000, operatingHoursPerDay: 10, workingDaysPerMonth: 26 });
    assert.equal(c.parts.volume, 1);
});
test('serial uniqueness spans different item types', () => {
    const { g, warehouse, vendor } = fixture();
    const a = g.create('items', { name: 'A', serialTracked: true }), b = g.create('items', { name: 'B', serialTracked: true });
    createMovement(g, 'grn', { warehouseId: warehouse.id, vendorId: vendor.id, lines: [{ itemId: a.id, quantity: 1, unitCost: 10, serialNumbers: ['SERIAL1'] }] });
    assert.throws(() => createMovement(g, 'grn', { warehouseId: warehouse.id, vendorId: vendor.id, lines: [{ itemId: b.id, quantity: 1, unitCost: 10, serialNumbers: ['SERIAL1'] }] }), /already exists/);
});
test('leave appeals respect the configured master policy window and count', () => {
    const { g } = fixture(); const e = g.create('employees', { fullName: 'Person' }), type = g.create('master:leave-types', { code: 'Casual', balanceTracked: false });
    g.actor = { ...actor, employeeId: e.id };
    let d = plusDays(today(g.timezone), 2); if (new Date(`${d}T12:00:00Z`).getUTCDay() === 0) d = plusDays(d, 1); const leave = createLeave(g, { leaveTypeId: type.id, fromDate: d, toDate: d, reason: 'Personal' });
    g.create('leave-policies', { leaveTypeId: type.id, effectiveFrom: '2020-01-01', appealDays: 14, maxAppeals: 2, annualEntitlement: 6 });
    leaveAction(g, leave.id, 'reject', { version: leave.version, reason: 'No' });
    leaveAction(g, leave.id, 'appeal', { version: leave.version, reason: 'First' });
    leaveAction(g, leave.id, 'keep-rejection', { version: leave.version });
    leaveAction(g, leave.id, 'appeal', { version: leave.version, reason: 'Second' });
    assert.equal(leave.appealCount, 2);
});
test('customer and member outputs do not expose proposal net-off fields', () => {
    const { g } = fixture(); g.actor = { ...actor, roleCode: 'Member' };
    assert.deepEqual(redact(g, { rows: [{ lpg: 129.7, discount: 12, lpgNet: 117.7, saveMonth: 1000 }], internalNetOffPerKg: 12 }), { rows: [{ lpg: 129.7, saveMonth: 1000 }] });
});

test('summary KPIs include more than 200 matching records and respect filters', () => {
    const { g, stage } = fixture();
    for (let i = 0; i < 251; i++) {
        const lead = g.create('leads', { companyName: 'Lead ' + i, stageId: stage.id, ownerId: 'selected', followUpDate: '2020-01-01' });
        g.update(lead, { priorityBand: 'High' }, false);
        g.create('tasks', { title: 'Task ' + i, status: 'todo', leadId: 'selected-lead', assigneeIds: ['selected'], dueDate: '2020-01-01' });
    }
    g.create('leads', { companyName: 'Excluded', stageId: stage.id, priorityBand: 'Low', ownerId: 'other' });
    const leads = execute(g, catalogue.endpoints.find(x => x.path === '/api/v1/leads/summary')!, {}, {}, { ownerId: 'selected', priorityBand: 'High' });
    assert.equal(leads.total, 251); assert.equal(leads.highPriority, 251); assert.equal(leads.followUpsDue, 251);
    const tasks = execute(g, catalogue.endpoints.find(x => x.path === '/api/v1/tasks/summary')!, {}, {}, { leadId: 'selected-lead' });
    assert.equal(tasks.total, 251); assert.equal(tasks.open, 251);
    assert.equal(execute(g, catalogue.endpoints.find(x => x.path === '/api/v1/tasks/summary')!, {}, {}, { leadId: 'other' }).total, 0);
});

test('attendance summary returns office-filtered status counts', () => {
    const { g } = fixture();
    const e = g.list('employees')[0]; g.update(e, { officeId: 'office-a' }, false);
    g.create('employees', { fullName: 'Another office', officeId: 'office-b' });
    g.create('reporting-timings', { employeeId: e.id, effectiveFrom: '2020-01-01', workingDays: [0, 1, 2, 3, 4, 5, 6] });
    const summary = execute(g, catalogue.endpoints.find(x => x.path === '/api/v1/attendance/summary')!, {}, {}, { date: '2026-01-05', officeId: 'office-a' });
    assert.equal(summary.total, 1); assert.equal(summary.absent, 1); assert.equal(summary.present, 0);
});

test('regularisation validates timestamps, prevents duplicate requests and updates attendance after approval', () => {
    const { g } = fixture(); const employee = g.list('employees')[0];
    const create = catalogue.endpoints.find(x => x.path === '/api/v1/attendance/regularisations')!;
    const approve = catalogue.endpoints.find(x => x.path === '/api/v1/attendance/regularisations/{id}/approve')!;
    const body = { employeeId: employee.id, date: '2026-01-05', checkInAt: '2026-01-05T04:00:00Z', checkOutAt: '2026-01-05T13:00:00Z', reason: 'Missed clock entry' };
    assert.throws(() => execute(g, create, {}, { ...body, checkOutAt: '2026-01-05T03:00:00Z' }, {}), /must follow/);
    assert.throws(() => execute(g, create, {}, { ...body, date: '2026-02-30' }, {}), /valid date/);
    const record = execute(g, create, {}, body, {});
    assert.throws(() => execute(g, create, {}, body, {}), /pending request/);
    assert.throws(() => execute(g, approve, { id: record.id }, { version: 2 }, {}), /Record changed/);
    execute(g, approve, { id: record.id }, { version: 1 }, {});
    const rows = execute(g, catalogue.endpoints.find(x => x.path === '/api/v1/attendance' && x.method === 'GET')!, {}, {}, { date: body.date });
    assert.equal(rows.find((r: Data) => r.employeeId === employee.id).status, 'present');
    assert.throws(() => execute(g, approve, { id: record.id }, { version: record.version }, {}), /Already decided/);
});

test('members cannot regularise another employee', () => {
    const { g } = fixture(); const employee = g.list('employees')[0];
    employee.ownerId = 'unrelated'; employee.createdBy = 'unrelated';
    g.actor = { ...actor, id: 'outsider', employeeId: 'outsider', roleCode: 'Member' };
    const create = catalogue.endpoints.find(x => x.path === '/api/v1/attendance/regularisations')!;
    assert.throws(() => execute(g, create, {}, { employeeId: employee.id, date: '2026-01-05', checkInAt: '2026-01-05T04:00:00Z', reason: 'Correction' }, {}), /No module permission assigned/);
});

test('purchase-order rating DTO accepts numeric ratings and rejects out-of-range ratings', () => {
    const op = catalogue.endpoints.find(x => x.path === '/api/v1/purchase-orders/{id}/ratings')!;
    assert.equal(validateBody(op, { rating: 4 }).rating, 4);
    assert.throws(() => validateBody(op, { rating: 6 }));
});

test('quote comparison export produces a downloadable CSV with the selected quotes', async () => {
    const { DispatcherService } = await import('../src/common/dispatcher.service');
    const fs = await import('node:fs/promises'); const os = await import('node:os'); const path = await import('node:path');
    const { g, item, vendor } = fixture();
    g.create('quotes', { itemId: item.id, vendorId: vendor.id, unitPrice: '125', validUntil: '2030-01-01' });
    const previous = process.env.UPLOAD_DIRECTORY; const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'grid-export-')); process.env.UPLOAD_DIRECTORY = directory;
    try {
        const dispatcher = new DispatcherService({ authenticate: async () => { } } as any, { run: async (_actor: any, _write: any, fn: any) => fn(g) } as any, {} as any);
        const op = catalogue.endpoints.find(x => x.path === '/api/v1/quote-comparisons/export')!;
        let status = 200;
        const response = await dispatcher.handle(op, { body: { itemIds: [item.id], format: 'csv' }, params: {}, query: {}, actor }, { status: (code: number) => { status = code; } });
        assert.equal(status, 202); assert.equal(response.data.status, 'completed');
        const file = g.get('files', response.data.resultFileId);
        const csv = await fs.readFile(path.join(directory, file.storageName), 'utf8');
        assert.ok(csv.includes(item.id)); assert.ok(csv.includes(vendor.id)); assert.ok(csv.includes('125'));
    } finally { if (previous === undefined) delete process.env.UPLOAD_DIRECTORY; else process.env.UPLOAD_DIRECTORY = previous; await fs.rm(directory, { recursive: true, force: true }); }
});

test('action PATCH requires its declared fields, while record PATCH stays partial', () => {
    const stage = catalogue.endpoints.find(x => x.path === '/api/v1/leads/{id}/stage')!;
    assert.throws(() => validateBody(stage, { version: 1 }));
    const pin = catalogue.endpoints.find(x => x.path === '/api/v1/comments/{id}/pin')!;
    assert.throws(() => validateBody(pin, { version: 1, pinned: 'yes' }));
    assert.equal(validateBody(pin, { version: 1, pinned: true }).pinned, true);
});
test('nested inventory lines reject forged fields and invalid calendar dates', () => {
    const op = catalogue.endpoints.find(x => x.path === '/api/v1/inventory/opening-balances')!;
    assert.throws(() => validateBody(op, { warehouseId: 'warehouse', effectiveDate: '2026-02-30', reason: 'Correction', lines: [{ itemId: 'item', quantity: 1 }] }));
    assert.throws(() => validateBody(op, { warehouseId: 'warehouse', effectiveDate: '2026-12-01', reason: 'Correction', lines: [{ itemId: 'item', quantity: 1, organizationId: 'forged' }] }));
});
test('lead equipment accepts a named Other item and rejects an unnamed unmapped line', () => {
    const op = catalogue.endpoints.find(x => x.path === '/api/v1/leads' && x.method === 'POST')!;
    const valid = validateBody(op, { companyName: 'Lead company', leadTypeId: 'industrial', sourceId: 'inbound', equipment: [{ otherName: 'Custom dryer', capacity: '2' }] });
    assert.equal(valid.equipment[0].equipmentTypeId, undefined); assert.equal(valid.equipment[0].otherName, 'Custom dryer');
    assert.throws(() => validateBody(op, { companyName: 'Lead company', leadTypeId: 'industrial', sourceId: 'inbound', equipment: [{ capacity: '2' }] }), /mapped equipment type or an Other name/);
});
test('audit Date values remain usable in filtering, sorting and redaction', async () => {
    const { filterRows, listResult } = await import('../src/common/input'); const { g } = fixture();
    const rows = [{ id: 'a', createdAt: new Date('2026-12-01T10:00:00Z') }, { id: 'b', createdAt: new Date('2026-12-02T10:00:00Z') }];
    assert.equal(filterRows(rows, { fromDate: '2026-12-02' }).length, 1);
    assert.equal(listResult(rows, {}).data[0].id, 'b'); assert.equal(redact(g, rows)[0].createdAt, '2026-12-01T10:00:00.000Z');
});
test('TEaaS calculation returns steamKgPerHour, monthlyBill, savings and export columns', async () => {
    const { leadExportRows, LEAD_EXPORT_COLUMNS } = await import('../src/modules/workflows/structured-exports');
    const { g } = fixture();
    const teaas = g.create('master:lead-types', { code: 'teaas', name: 'TEaaS' });
    const boiler = g.create('master:equipment-types', { code: 'boiler', name: 'Steam Boiler' });
    const heater = g.create('master:equipment-types', { code: 'thermic-fluid-heater', name: 'Thermic Fluid Heater' });
    const biomass = g.create('master:biomass-types', { code: 'briquettes', name: 'Briquettes' });
    const input = {
        leadTypeId: teaas.id,
        steamTariff: '2500',
        heatTariff: '4.5',
        currentFuelQuantity: '50000',
        currentFuelPrice: '80',
        thermalEquipment: [
            { equipmentTypeId: boiler.id, steamKgPerHour: '1500', hoursPerDay: '10', workingDaysPerMonth: '26' },
            { equipmentTypeId: heater.id, heatKcalPerHour: '300000', hoursPerDay: '10', workingDaysPerMonth: '26' }
        ]
    };
    const result = calculate(g, input);
    assert.equal(result.steamKgPerHour, 1500);
    assert.equal(result.heatKcalPerHour, 1500 * 600 + 300000);
    assert.equal(result.monthlyBill, '1326000.00');
    assert.equal(result.monthlySavings, '2674000.00');
    assert.ok(result.parts.heatLoad > 0);
    const exported = leadExportRows(g, [{ id: 'lead-teaas-1', code: 'LD-T-1', companyName: 'Teaas Plant', leadTypeId: teaas.id, steamTariff: '2500', heatTariff: '4.5', biomassTypeId: biomass.id, tenureYears: '10', calculation: result, score: result.score, priorityBand: result.priorityBand }]);
    for (const col of ['HeatLoadKcalPerHour', 'SteamKgPerHour', 'MonthlyBill', 'SteamTariff', 'HeatTariff', 'BiomassType', 'TenureYears']) {
        assert.ok(LEAD_EXPORT_COLUMNS.includes(col), `Missing export column ${col}`);
    }
    assert.equal(exported[0].SteamKgPerHour, 1500);
    assert.equal(exported[0].HeatLoadKcalPerHour, 1200000);
    assert.equal(exported[0].MonthlyBill, '1326000.00');
    assert.equal(exported[0].BiomassType, 'Briquettes');
    assert.equal(exported[0].TenureYears, '10');
});
test('follow-ups parse overdueOnly booleans, filter by office/employee/date, prevent duplicates and enforce follow-up rules', async () => {
    const { execute } = await import('../src/modules/workflows/engine');
    const { syncFollowUp } = await import('../src/modules/leads/leads.service');
    const { g, type, source, stage } = fixture();
    const op = (path: string, method: string, mod = '') => ({ path: '/api/v1' + path, method, fields: '', response: '', access: '', module: mod });
    const officeA = g.create('offices', { name: 'Office A' });
    const officeB = g.create('offices', { name: 'Office B' });
    const empA = g.create('employees', { fullName: 'Rep A', officeId: officeA.id, roleCode: 'Member' });
    const empB = g.create('employees', { fullName: 'Rep B', officeId: officeB.id, roleCode: 'Member' });
    const leadOver = g.create('leads', { companyName: 'Overdue Co', leadTypeId: type.id, sourceId: source.id, stageId: stage.id, ownerId: empA.id, officeId: officeA.id, followUpDate: '2020-01-01' });
    const leadFuture = g.create('leads', { companyName: 'Future Co', leadTypeId: type.id, sourceId: source.id, stageId: stage.id, ownerId: empB.id, officeId: officeB.id, followUpDate: '2099-01-01' });
    // Duplicate prevention in syncFollowUp
    g.create('tasks', { title: 'Dup 1', leadId: leadOver.id, followUpOf: leadOver.id, ownerId: empA.id, assigneeIds: [empA.id], dueDate: '2020-01-01', status: 'todo' });
    g.create('tasks', { title: 'Dup 2', leadId: leadOver.id, followUpOf: leadOver.id, ownerId: empA.id, assigneeIds: [empA.id], dueDate: '2020-01-01', status: 'todo' });
    syncFollowUp(g, leadOver);
    syncFollowUp(g, leadFuture);
    const openForOver = g.list('tasks').filter(t => t.followUpOf === leadOver.id && t.status !== 'done');
    assert.equal(openForOver.length, 1);
    // overdueOnly=false returns both overdue and future; overdueOnly=true returns only overdue; invalid throws
    const allRes = execute(g, op('/follow-ups', 'GET'), {}, {}, { overdueOnly: 'false' });
    assert.equal(allRes.data.filter((x: any) => [leadOver.id, leadFuture.id].includes(x.leadId)).length, 2);
    const omittedRes = execute(g, op('/follow-ups', 'GET'), {}, {}, {});
    assert.equal(omittedRes.data.filter((x: any) => [leadOver.id, leadFuture.id].includes(x.leadId)).length, 2);
    const overRes = execute(g, op('/follow-ups', 'GET'), {}, {}, { overdueOnly: 'true' });
    assert.ok(overRes.data.some((x: any) => x.leadId === leadOver.id));
    assert.ok(!overRes.data.some((x: any) => x.leadId === leadFuture.id));
    assert.throws(() => execute(g, op('/follow-ups', 'GET'), {}, {}, { overdueOnly: 'maybe' }), /overdueOnly must be true or false/);
    // officeId and employeeId filters
    assert.equal(execute(g, op('/follow-ups', 'GET'), {}, {}, { overdueOnly: 'false', officeId: officeB.id }).data.length, 1);
    assert.equal(execute(g, op('/follow-ups', 'GET'), {}, {}, { overdueOnly: 'false', employeeId: empA.id }).data.length, 1);
    // PUT /follow-up-rules/:stageId validation and Admin-only check
    const rule = execute(g, op('/follow-up-rules/{stageId}', 'PUT'), { stageId: stage.id }, { intervalDays: 5, effectiveFrom: '2026-12-01' }, {});
    assert.equal(rule.intervalDays, 5);
    assert.throws(() => execute(g, op('/follow-up-rules/{stageId}', 'PUT'), { stageId: stage.id }, { intervalDays: -1, effectiveFrom: '2026-12-01' }, {}), /non-negative integer/);
    g.actor = { id: 'member', employeeId: empA.id, organizationId: 'org', roleCode: 'Member', fullName: 'Rep A' };
    assert.throws(() => execute(g, op('/follow-up-rules/{stageId}', 'PUT'), { stageId: stage.id }, { intervalDays: 4, effectiveFrom: '2026-12-01' }, {}), /Admin|Forbidden/);
});
test('M09 fuel density conversion, effective price windows and segment-specific priority rule recalculation', async () => {
    const { execute } = await import('../src/modules/workflows/engine');
    const { effectivePrice } = await import('../src/modules/leads/calculations');
    const { g, type, retail, source, stage, fuel, cylinder } = fixture();
    const op = (path: string, method: string, mod = '') => ({ path: '/api/v1' + path, method, fields: '', response: '', access: '', module: mod });
    const litreUnit = g.create('master:units', { code: 'L', name: 'Litre', dimension: 'volume', baseUnitCode: 'L', conversionMultiplier: 1, active: true });
    const kgUnit = g.create('master:units', { code: 'kg', name: 'Kilogram', dimension: 'mass', baseUnitCode: 'kg', conversionMultiplier: 1, active: true });
    g.update(fuel, { unitId: litreUnit.id, density: 0.8, lpgConversionFactor: 0.6, co2Factor: 3.1 }, false);
    // Effective price windows preserve historical records
    const pJan = g.create('price-bases', { effectiveFrom: '2026-01-01', effectiveUntil: '2026-01-31', priceMonth: 'Jan-2026', lpgPricePerKg: 80, internalNetOffPerKg: 5, liquidTransportPerUnit: 2, maintenancePercent: 0.05, fuelPrices: [{ fuelId: fuel.id, benchmarkPrice: 70, adderPerUnit: 2 }], cylinderPrices: [{ cylinderTypeId: cylinder.id, sellingPrice: 1500, marginPerCylinder: 200 }] });
    const pFeb = g.create('price-bases', { effectiveFrom: '2026-02-01', priceMonth: 'Feb-2026', lpgPricePerKg: 85, internalNetOffPerKg: 5, liquidTransportPerUnit: 2, maintenancePercent: 0.05, fuelPrices: [{ fuelId: fuel.id, benchmarkPrice: 75, adderPerUnit: 2 }], cylinderPrices: [{ cylinderTypeId: cylinder.id, sellingPrice: 1600, marginPerCylinder: 250 }] });
    assert.equal(effectivePrice([pJan, pFeb], '2026-01-15')?.id, pJan.id);
    assert.equal(effectivePrice([pJan, pFeb], '2026-02-15')?.id, pFeb.id);
    // Mass->volume conversion via density (800 kg / 0.8 = 1000 L/day)
    const indRes = calculate(g, { leadTypeId: type.id, fuelId: fuel.id, dailyConsumption: 800, dailyUnitId: kgUnit.id, customerFuelPrice: 70, operatingHoursPerDay: 10, workingDaysPerMonth: 25, asOfDate: '2026-01-15' });
    assert.equal(indRes.fuelUnitCode, 'L');
    assert.equal(Number(indRes.monthlyConsumptionBase), 25000);
    // Separate Retail priority rule and leadTypeId-filtered recalculation
    const retailRule = g.create('priority-rules', { leadTypeId: retail.id, effectiveFrom: '2026-01-01', highThreshold: 75, mediumThreshold: 50, retailMarginZeroPoint: 1000, retailMarginFullPoint: 10000 });
    const retailLead = g.create('leads', { companyName: 'Retail Test', leadTypeId: retail.id, sourceId: source.id, stageId: stage.id, cylinderLines: [{ cylinderTypeId: cylinder.id, quantityPerMonth: 50 }], asOfDate: '2026-02-15' });
    const rCalc = calculate(g, retailLead);
    assert.equal(rCalc.thresholds.high, 75);
    assert.equal(rCalc.thresholds.medium, 50);
    assert.equal(retailRule.id.length > 0, true);
    const rec = execute(g, op('/priority-rules/recalculate', 'POST'), {}, { leadTypeId: retail.id }, {});
    assert.ok(rec.results.every((r: any) => r.id !== undefined));
});
test('M05 today officeId filter, dashboard combined filters, annualSaving changePercent and role isolation', async () => {
    const { execute } = await import('../src/modules/workflows/engine');
    const { g, type, retail, source, stage } = fixture();
    const op = (path: string, method: string, mod = '') => ({ path: '/api/v1' + path, method, fields: '', response: '', access: '', module: mod });
    const office1 = g.create('offices', { name: 'Office 1' });
    const office2 = g.create('offices', { name: 'Office 2' });
    const state1 = g.create('master:states', { code: 'MH', name: 'Maharashtra', active: true });
    const state2 = g.create('master:states', { code: 'KA', name: 'Karnataka', active: true });
    const rep1 = g.create('employees', { fullName: 'Rep 1', officeId: office1.id, stateId: state1.id, roleCode: 'Member' });
    const rep2 = g.create('employees', { fullName: 'Rep 2', officeId: office2.id, stateId: state2.id, roleCode: 'Member' });
    const lead1 = g.create('leads', { companyName: 'M05 Co 1', leadTypeId: type.id, sourceId: source.id, stageId: stage.id, ownerId: rep1.id, officeId: office1.id, stateId: state1.id, createdAt: '2026-01-10T10:00:00Z' });
    g.update(lead1, { calculation: { monthlySavings: '1000' } }, false);
    const lead2 = g.create('leads', { companyName: 'M05 Co 2', leadTypeId: retail.id, sourceId: source.id, stageId: stage.id, ownerId: rep2.id, officeId: office2.id, stateId: state2.id, createdAt: '2026-12-10T10:00:00Z' });
    g.update(lead2, { calculation: { monthlySavings: '2000' } }, false);
    // /today respects officeId filter
    const t1 = execute(g, op('/today', 'GET'), {}, {}, { officeId: office1.id });
    assert.ok(t1.employees.every((e: any) => e.officeId === office1.id));
    assert.ok(t1.leadRows.some((l: any) => l.id === lead1.id));
    assert.ok(!t1.leadRows.some((l: any) => l.id === lead2.id));
    // /dashboard combined filters
    const dFiltered = execute(g, op('/dashboard', 'GET'), {}, {}, { range: '12', officeId: office2.id, ownerId: rep2.id, stateId: state2.id, leadTypeId: retail.id });
    assert.equal(dFiltered.openLeadCount, 1);
    assert.equal(dFiltered.sales.annualSaving.value, 24000);
    assert.equal(dFiltered.sales.annualSaving.changePercent, null);
    // Role isolation: Member only sees own lead
    g.create('roles', { name: 'Member', code: 'Member', permissions: [{ moduleCode: 'dashboard', actions: ['read'], scope: 'own' }, { moduleCode: 'leads', actions: ['read'], scope: 'own' }] });
    g.actor = { id: 'u1', employeeId: rep1.id, organizationId: 'org', roleCode: 'Member', fullName: 'Rep 1' };
    const dMember = execute(g, op('/dashboard', 'GET'), {}, {}, { range: '12' });
    assert.equal(dMember.openLeadCount, 1);
    assert.equal(dMember.sales.annualSaving.value, 12000);
});
test('M04 master CRUD, validation, usage, sanitized history, delete protection and Admin permissions', async () => {
    const { masterRequest } = await import('../src/modules/masters/masters.service');
    const { g, fuel, type, source, stage } = fixture();
    const pt = masterRequest(g, 'POST', { masterType: 'payment-terms' }, { code: 'NET30', name: 'Net 30', days: 30 }, {}, '/masters/payment-terms');
    assert.equal(pt.days, 30);
    assert.throws(() => masterRequest(g, 'POST', { masterType: 'payment-terms' }, { code: 'BAD', name: 'Bad', days: -5 }, {}, '/masters/payment-terms'), /non-negative whole number/);
    assert.throws(() => masterRequest(g, 'POST', { masterType: 'tax-rates' }, { code: 'GST150', name: 'GST 150', percent: 150, effectiveFrom: '2026-01-01' }, {}, '/masters/tax-rates'), /0–100/);
    // Usage and history on referenced fuel
    const lead = g.create('leads', { companyName: 'Fuel User Co', leadTypeId: type.id, sourceId: source.id, stageId: stage.id, fuelId: fuel.id });
    const usage = masterRequest(g, 'GET', { masterType: 'fuels', id: fuel.id }, {}, {}, '/masters/fuels/' + fuel.id + '/usage');
    assert.ok(usage.count >= 1);
    assert.ok(usage.references.some((r: any) => r.id === lead.id && r.label === 'Fuel User Co'));
    const hist = masterRequest(g, 'GET', { masterType: 'fuels', id: fuel.id }, {}, {}, '/masters/fuels/' + fuel.id + '/history');
    assert.equal(hist.auditEntityId, fuel.id);
    assert.ok(Array.isArray(hist.history) && hist.history.length >= 1);
    // Referenced master cannot be deleted
    assert.throws(() => masterRequest(g, 'DELETE', { masterType: 'fuels', id: fuel.id }, {}, { version: fuel.version }, '/masters/fuels/' + fuel.id), /Referenced master record cannot be deleted/);
    // Non-admin cannot create masters
    g.actor = { id: 'mem', employeeId: 'emp-mem', organizationId: 'org', roleCode: 'Member', fullName: 'Member' };
    assert.throws(() => masterRequest(g, 'POST', { masterType: 'brands' }, { code: 'BR1', name: 'Brand 1' }, {}, '/masters/brands'), /Admin|Forbidden/);
});
test('M03 office CRUD/validation, organisation chart, hierarchy cycles and role isolation', async () => {
    const { execute } = await import('../src/modules/workflows/engine');
    const { validateEmployeeHierarchy } = await import('../src/common/dispatcher.service');
    const { g } = fixture();
    const op = (path: string, method: string, mod = '') => ({ path: '/api/v1' + path, method, fields: '', response: '', access: '', module: mod });
    const st = g.create('master:states', { code: 'TS', name: 'Telangana', active: true });
    const desig = g.create('master:designations', { code: 'MGR', name: 'Area Manager', active: true });
    const off = execute(g, op('/offices', 'POST'), {}, { name: 'Hyderabad HQ', city: 'Hyderabad', stateId: st.id, timezone: 'Asia/Kolkata' }, {});
    assert.equal(off.city, 'Hyderabad');
    assert.equal(off.stateId, st.id);
    assert.throws(() => execute(g, op('/offices', 'POST'), {}, { name: 'Hyderabad HQ' }, {}), /Office name already exists/);
    assert.throws(() => execute(g, op('/offices', 'POST'), {}, { name: 'Bad TZ', timezone: 'Mars/Olympus' }, {}), /Invalid timezone/);
    // Hierarchy & cycle validation
    const mgr = g.create('employees', { fullName: 'Manager One', officeId: off.id, designationId: desig.id, roleCode: 'Manager' });
    const rep = g.create('employees', { fullName: 'Rep One', officeId: off.id, reportingManagerId: mgr.id, roleCode: 'Member' });
    const inactiveMgr = g.create('employees', { fullName: 'Inactive Mgr', officeId: off.id, active: false });
    assert.throws(() => validateEmployeeHierarchy(g, mgr.id, { reportingManagerId: mgr.id }), /cannot report to themselves/);
    assert.throws(() => validateEmployeeHierarchy(g, mgr.id, { reportingManagerId: rep.id }), /Circular reporting/);
    assert.throws(() => validateEmployeeHierarchy(g, rep.id, { reportingManagerId: inactiveMgr.id }), /active employee/);
    // Cannot delete office with assigned employees
    assert.throws(() => execute(g, op('/offices/{id}', 'DELETE'), { id: off.id }, {}, { version: off.version }), /Move or unlink assigned employees/);
    // Org chart returns nested fields & filters by officeId / rootEmployeeId / role scope
    const chart = execute(g, op('/organisation/chart', 'GET', 'People and attendance'), {}, {}, { officeId: off.id, rootEmployeeId: mgr.id });
    assert.equal(chart.length, 2);
    assert.equal(chart.find((n: any) => n.id === mgr.id)?.designation, 'Area Manager');
    g.create('roles', { name: 'Member', code: 'Member', permissions: [{ moduleCode: 'employees', actions: ['read'], scope: 'own' }] });
    g.actor = { id: 'u-rep', employeeId: rep.id, organizationId: 'org', roleCode: 'Member', fullName: 'Rep One' };
    const memberChart = execute(g, op('/organisation/chart', 'GET', 'People and attendance'), {}, {}, {});
    assert.equal(memberChart.length, 1);
    assert.equal(memberChart[0].id, rep.id);
});
test('FS01 tasks export/calendar/timeline, historical office delete protection, master usage isolation and dashboard today changePercent', async () => {
    const { execute } = await import('../src/modules/workflows/engine');
    const { masterRequest } = await import('../src/modules/masters/masters.service');
    const { g, type, source, stage, fuel } = fixture();
    const op = (path: string, method: string, mod = '') => ({ path: '/api/v1' + path, method, fields: '', response: '', access: '', module: mod });
    // Tasks export, calendar, timeline
    const emp = g.create('employees', { fullName: 'Task Owner', roleCode: 'Member' });
    g.create('tasks', { title: '=Task Alpha', ownerId: emp.id, assigneeIds: [emp.id], dueDate: '2026-12-10', status: 'todo' });
    g.create('tasks', { title: 'Task Beta', ownerId: emp.id, assigneeIds: [emp.id], dueDate: '2026-12-25', status: 'todo' });
    const cal = execute(g, op('/tasks/calendar', 'GET'), {}, {}, { fromDate: '2026-12-01', toDate: '2026-12-15', assigneeId: emp.id });
    assert.equal(cal.data.length, 1);
    assert.equal(cal.data[0].title, '=Task Alpha');
    const tl = execute(g, op('/tasks/timeline', 'GET'), {}, {}, { fromDate: '2026-12-20', toDate: '2026-12-31' });
    assert.equal(tl.data.length, 1);
    const exp = execute(g, op('/tasks/export', 'POST'), {}, { dueFrom: '2026-12-01', dueTo: '2026-12-15' }, {});
    assert.equal(exp.data.length, 1);
    assert.ok(exp.csv.includes("'=Task Alpha"));
    // Historical (inactive) employee blocks office delete
    const offHist = execute(g, op('/offices', 'POST'), {}, { name: 'Legacy Branch' }, {});
    g.create('employees', { fullName: 'Former Staff', officeId: offHist.id, active: false });
    assert.throws(() => execute(g, op('/offices/{id}', 'DELETE'), { id: offHist.id }, {}, { version: offHist.version }), /historical staff/);
    // Dashboard today returns null changePercent
    const tDash = execute(g, op('/dashboard', 'GET'), {}, {}, { range: 'today' });
    assert.equal(tDash.sales.annualSaving.changePercent, null);
    // Master usage respects canSee for Member role
    const otherLead = g.create('leads', { companyName: 'Secret Fuel Lead', leadTypeId: type.id, sourceId: source.id, stageId: stage.id, fuelId: fuel.id, ownerId: 'other-user' });
    g.create('roles', { name: 'Member', code: 'Member', permissions: [{ moduleCode: 'masters', actions: ['read'], scope: 'all' }, { moduleCode: 'leads', actions: ['read'], scope: 'own' }] });
    g.actor = { id: 'u-emp', employeeId: emp.id, organizationId: 'org', roleCode: 'Member', fullName: 'Task Owner' };
    const mUsage = masterRequest(g, 'GET', { masterType: 'fuels', id: fuel.id }, {}, {}, '/masters/fuels/' + fuel.id + '/usage');
    assert.ok(!mUsage.references.some((r: any) => r.id === otherLead.id));
});
test('leads dynamic rules: unassigned owner, GSTIN state code, form-options follow-up rules, and KL/MT import conversion', async () => {
    const { importPreview, storedFile } = await import('../src/modules/workflows/files');
    const { g, type, source, stage, fuel } = fixture();
    g.update(fuel, { density: '0.95' }, false);
    g.create('master:units', { code: 'L', name: 'Litre', dimension: 'volume', conversionMultiplier: 1 });
    g.create('master:units', { code: 'KL', name: 'Kilolitre', dimension: 'volume', conversionMultiplier: 1000 });
    g.create('follow-up-rules', { stageId: stage.id, intervalDays: 4, active: true });
    // Explicit ownerId: null persists as Unassigned and matches ownerId='unassigned' filter
    const unassigned = saveLead(g, { companyName: 'Unassigned Plant', leadTypeId: type.id, sourceId: source.id, phone: '9000000001', ownerId: null });
    assert.equal(unassigned.ownerId, null);
    const assigned = saveLead(g, { companyName: 'Assigned Plant', leadTypeId: type.id, sourceId: source.id, phone: '9000000002' });
    assert.ok(assigned.ownerId);
    const onlyUnassigned = filterRows(g.list('leads'), { ownerId: 'unassigned' });
    assert.deepEqual(onlyUnassigned.map(x => x.id), [unassigned.id]);
    // GSTIN invalid state code & invalid check digit rejected; valid GSTIN accepted
    assert.throws(() => saveLead(g, { companyName: 'Bad GST State', leadTypeId: type.id, sourceId: source.id, phone: '9000000003', gstin: '50AAPFU0939F1Z0' }), /GSTIN/i);
    assert.throws(() => saveLead(g, { companyName: 'Bad GST Check', leadTypeId: type.id, sourceId: source.id, phone: '9000000003', gstin: '27AAPFU0939F1Z0' }), /GSTIN/i);
    const validGst = saveLead(g, { companyName: 'Valid GST Plant', leadTypeId: type.id, sourceId: source.id, phone: '9000000009', gstin: '27AAPFU0939F1ZV' });
    assert.equal(validGst.gstin, '27AAPFU0939F1ZV');
    // /leads/form-options returns follow-up-rules
    const formOpts = execute(g, { path: '/api/v1/leads/form-options', method: 'GET', fields: '', response: '', access: '', module: 'Leads' }, {}, {}, {});
    assert.ok(Array.isArray(formOpts['follow-up-rules']));
    assert.equal(formOpts['follow-up-rules'][0].intervalDays, 4);
    // Lead import converts KL and MT columns to litres
    const csvText = 'Company,Phone,Fuel,Daily KL,Monthly MT,Owner\nImport KL Co,9000000004,FO,2.5,,Unassigned\nImport MT Co,9000000005,FO,,19,Unassigned\n';
    const fileRec = await storedFile(g, 'leads.csv', 'text/csv', Buffer.from(csvText, 'utf8'));
    const preview = await importPreview(g, 'leads', { fileId: fileRec.id, defaultLeadTypeId: type.id });
    assert.equal(preview.errors.length, 0);
    assert.equal(preview.rows.length, 2);
    assert.equal(Number(preview.rows[0].dailyConsumption), 2500);
    assert.equal(preview.rows[0].ownerId, null);
    assert.equal(Number(preview.rows[1].monthlyConsumption), 20000);
});
test('lead page & proposal builder integration: stageHistory, lead rename renames tasks, manual visit pin, standalone notes, proposal->lead sync, and master-driven sizing', async () => {
    const { proposalSizing } = await import('../src/modules/leads/calculations');
    const { syncProposalWithLead } = await import('../src/modules/leads/leads.service');
    const { g, type, source, stage, fuel } = fixture();
    const propSent = g.create('master:lead-stages', { code: 'Proposal Sent', name: 'Proposal Sent', closesLead: false, followUpDays: 3, points: 12 });
    const tpl = g.create('proposal-templates', { name: 'Standard', active: true });
    const lead = saveLead(g, { companyName: 'Alpha Asphalt Works', leadTypeId: type.id, sourceId: source.id, phone: '9000000010', siteLatitude: 17.385, siteLongitude: 78.4867 });
    assert.ok(lead.stageHistory && lead.stageHistory[stage.id]);
    // Renaming lead renames its linked tasks
    saveLead(g, { companyName: 'Beta Asphalt Works', version: lead.version }, lead.id);
    const renamedTasks = g.list('tasks').filter(t => t.leadId === lead.id);
    assert.ok(renamedTasks.some(t => String(t.title).includes('Beta Asphalt Works')));
    assert.ok(!renamedTasks.some(t => String(t.title).includes('Alpha Asphalt Works')));
    // Manual pin check-in & reverse-geocoded address preserved
    const visit = visitAction(g, undefined, 'check-in', { leadId: lead.id, latitude: 17.385, longitude: 78.4867, manualPin: true, address: 'NH-65 Industrial Area, Hyderabad' });
    assert.equal(visit.manualPin, true);
    assert.equal(visit.locationSource, 'manual');
    assert.equal(visit.checkInAddress, 'NH-65 Industrial Area, Hyderabad');
    // Standalone general note (not tied to a lead)
    const noteOp = { path: '/api/v1/notes', method: 'POST', fields: '', response: '', access: '', module: 'Notes' };
    const note = execute(g, noteOp, {}, { entityType: 'general', text: 'Weekly dispatch review notes' }, {});
    assert.equal(note.entityType, 'general');
    assert.equal(note.text, 'Weekly dispatch review notes');
    // Proposal save moves lead to Proposal Sent, creates +3d follow-up, and logs to lead timeline
    const propOp = { path: '/api/v1/proposals', method: 'POST', fields: '', response: '', access: '', module: 'Proposals' };
    const prop = execute(g, propOp, {}, { templateId: tpl.id, companyName: 'Beta Asphalt Works', leadId: lead.id, referenceNumber: 'CE/BETA/LPG/2026-01' }, {});
    const updatedLead = g.get('leads', lead.id);
    assert.equal(updatedLead.stageId, propSent.id);
    assert.ok(updatedLead.stageHistory?.[propSent.id]);
    assert.equal(updatedLead.followUpDate, plusDays(today(g.timezone), 3));
    // Document sync attaches file to proposal and emits timeline event
    syncProposalWithLead(g, prop, { fileId: 'file-pdf-1', format: 'pdf', fileName: 'Clear_Energy_Proposal.pdf' });
    assert.equal(prop.generatedFiles.length, 1);
    assert.equal(prop.generatedFiles[0].fileId, 'file-pdf-1');
    assert.ok(g.events.some(ev => ev.actionCode === 'proposal-document' && ev.entityId === lead.id));
    // Shared sizing: capacity-only 160 TPH asphalt -> 480 kg/hr, 3 vaporisers, 18 cylinders (8000 kg cap), 13 m x 6 m bank, 25 m x 6 m area
    const sz = proposalSizing({ industry: 'asphalt', equipment: [{ otherName: 'Asphalt dryer drum', capacity: 160, unit: 'TPH' }] }, g);
    assert.equal(sz.kgph, 480);
    assert.equal(sz.vaporisers, 3);
    assert.equal(sz.cylinders, 18);
    assert.equal(sz.manifolds, 9);
    assert.equal(sz.footprintText, '13 m × 6 m');
    assert.equal(sz.areaText, '25 m × 6 m');
    // Master override for vaporiser rating & kg/tonne
    g.create('settings', { code: 'proposal-sizing', vaporiserUnit: 300, kgLpgPerTonneMix: 4.0 });
    const customSz = proposalSizing({ industry: 'asphalt', equipment: [{ otherName: 'Asphalt dryer drum', capacity: 150, unit: 'TPH' }] }, g);
    assert.equal(customSz.kgph, 600);
    assert.equal(customSz.vaporisers, 3); // ceil(600/300)+1 = 3
});
test('vendor module: GSTIN validation & duplicate check, quote superseding, enriched comparison, PO lead-time task, performance metrics, and item duplicate merge', async () => {
    const { g } = fixture();
    const cat = g.create('master:item-categories', { code: 'FILT', name: 'Filters & strainers' });
    const sub = g.create('master:item-subcategories', { code: 'GASFILT', name: 'Gas filters', categoryId: cat.id });
    const vCat = g.create('master:vendor-categories', { code: 'VALVES', name: 'Valves & instrumentation' });
    const vType = g.create('master:vendor-types', { code: 'OEM', name: 'OEM / Dealer' });
    const unit = g.create('master:units', { code: 'NOS', name: 'No.', dimension: 'count' });
    const item1 = g.create('items', { name: 'Gas filter Madas FM060000-D20', sku: 'MAD-D20-A', zohoItemId: 'Z-1001', categoryId: cat.id, subcategoryId: sub.id, unitId: unit.id, purchaseCost: '3049.65', status: 'active' });
    const item2 = g.create('items', { name: 'Gas filter Madas FM060000-D20 (alt)', sku: 'MAD-D20-B', zohoItemId: 'Z-1002', categoryId: cat.id, subcategoryId: sub.id, unitId: unit.id, purchaseCost: '3400', status: 'active' });

    const postVendor = { path: '/api/v1/vendors', method: 'POST', fields: '', response: '', access: '', module: 'Vendors' };
    // Invalid GSTIN rejected (bad checksum)
    assert.throws(() => execute(g, postVendor, {}, { name: 'Bad GST Vendor', vendorTypeId: vType.id, categoryIds: [vCat.id], gstin: '36ABCDE1234F1Z0' }, {}), /Invalid GSTIN/);
    // Valid GSTIN accepted (27AAPFU0939F1ZV)
    const v1 = execute(g, postVendor, {}, { name: 'Madas Gas Dealer', vendorTypeId: vType.id, categoryIds: [vCat.id], gstin: '27AAPFU0939F1ZV', city: 'Mumbai', leadTimeDays: 10 }, {});
    assert.equal(v1.status, 'Active');
    assert.equal(v1.statusHistory.length, 1);
    // Duplicate GSTIN rejected
    assert.throws(() => execute(g, postVendor, {}, { name: 'Other Vendor Same GST', vendorTypeId: vType.id, categoryIds: [vCat.id], gstin: '27AAPFU0939F1ZV' }, {}), /GSTIN already exists/);
    // Duplicate name rejected
    assert.throws(() => execute(g, postVendor, {}, { name: 'madas gas dealer', vendorTypeId: vType.id, categoryIds: [vCat.id] }, {}), /name already exists/);
    const v2 = execute(g, postVendor, {}, { name: 'Industrial Valves Co', vendorTypeId: vType.id, categoryIds: [vCat.id], city: 'Hyderabad', leadTimeDays: 5 }, {});

    // Superseding quote for same vendor + item keeps history
    const postQuote = { path: '/api/v1/vendors/{id}/quotes', method: 'POST', fields: '', response: '', access: '', module: 'Vendors' };
    const q1Old = execute(g, postQuote, { id: v1.id }, { itemId: item1.id, unitPrice: '3500', gstPercent: 18, leadTimeDays: '12', productNote: 'Old rate' }, {});
    const q1New = execute(g, postQuote, { id: v1.id }, { itemId: item1.id, unitPrice: '3049.65', gstPercent: 18, leadTimeDays: '14', productNote: 'Madas genuine DN20', validUntil: plusDays(today(g.timezone), 30) }, {});
    assert.equal(g.get('quotes', q1Old.id).superseded, true);
    assert.equal(g.get('quotes', q1New.id).superseded, false);
    // Second vendor quotes item2 (the duplicate Zoho item!) + an expired quote on item1
    execute(g, postQuote, { id: v2.id }, { itemId: item2.id, unitPrice: '3400', gstPercent: 18, leadTimeDays: '5', validUntil: plusDays(today(g.timezone), 30) }, {});

    // Admin merges duplicate item2 into item1
    const mergeOp = { path: '/api/v1/items/{id}/merge', method: 'POST', fields: '', response: '', access: '', module: 'Items and item approvals' };
    const merged = execute(g, mergeOp, { id: item1.id }, { duplicateItemId: item2.id }, {});
    assert.ok(merged.mergedZohoIds.includes('Z-1002'));
    assert.equal(merged.reassigned.quotes, 1);
    assert.equal(g.get('items', item2.id).active, false);
    assert.equal(g.get('items', item2.id).status, 'merged');

    // Raise PO to v1 -> delivery task due date derived from quote leadTimeDays (14 days)
    const poOp = { path: '/api/v1/purchase-orders', method: 'POST', fields: '', response: '', access: '', module: 'Vendors' };
    const po = execute(g, poOp, {}, { vendorId: v1.id, lines: [{ itemId: item1.id, quantity: 2, unitId: unit.id, unitPrice: 3049.65 }] }, {});
    const deliveryTask = g.get('tasks', po.deliveryTaskId);
    assert.equal(deliveryTask.dueDate, plusDays(today(g.timezone), 14));

    // Rate PO close-out -> performance & comparison reflect rating and lastPoPrice
    const rateOp = { path: '/api/v1/purchase-orders/{id}/ratings', method: 'POST', fields: '', response: '', access: '', module: 'Vendors' };
    execute(g, rateOp, { id: po.id }, { rating: 5, onTime: true, qualityRejected: false, responseDays: 1, dispute: false }, {});
    const perfOp = { path: '/api/v1/vendors/{id}/performance', method: 'GET', fields: '', response: '', access: '', module: 'Vendors' };
    const perf = execute(g, perfOp, { id: v1.id }, {}, {});
    assert.equal(perf.averageRating, 5);
    assert.equal(perf.onTimeDeliveryRate, 100);
    assert.equal(perf.qualityRejections, 0);
    assert.equal(perf.l1Count, 1);

    // Quote comparison excludes superseded quote, computes landedPrice, diffVsL1, lastPoPrice, vendorRating
    const cmpOp = { path: '/api/v1/quote-comparisons', method: 'POST', fields: '', response: '', access: '', module: 'Vendors' };
    const cmp = execute(g, cmpOp, {}, { itemIds: [item1.id] }, {});
    assert.equal(cmp.length, 1);
    assert.equal(cmp[0].quotes.length, 2); // only active q1New + moved v2 quote
    assert.equal(cmp[0].l1Price, 3049.65);
    assert.equal(cmp[0].quotes[0].isL1, true);
    assert.equal(cmp[0].quotes[0].landedPrice, 3598.59);
    assert.equal(cmp[0].quotes[0].lastPoPrice, 3049.65);
    assert.equal(cmp[0].quotes[0].vendorRating, 5);
    assert.equal(cmp[0].quotes[1].diffVsL1, 350.35);

    // Status history recorded on status change (Blacklisted requires Admin + reason)
    const statusOp = { path: '/api/v1/vendors/{id}/status', method: 'PATCH', fields: '', response: '', access: '', module: 'Vendors' };
    execute(g, statusOp, { id: v2.id }, { statusId: 'Blacklisted', reason: 'Repeated delays', version: v2.version }, {});
    assert.equal(g.get('vendors', v2.id).statusHistory.length, 2);
    assert.equal(g.get('vendors', v2.id).statusHistory[1].reason, 'Repeated delays');
});
test('modules 14-24 fixes: input schemas, announcement read RBAC & cancel-schedule, leave filters, today regularisations, dashboard offices & inventory customer stock', async () => {
    const { validateBody } = await import('../src/common/input');
    const { checkOperation } = await import('../src/modules/workflows/access');
    const { g, type, source, stage, warehouse } = fixture();
    const office = g.create('offices', { name: 'HQ', code: 'HQ' });
    const emp = g.create('employees', { fullName: 'Test Member', officeId: office.id });
    const lead = saveLead(g, { companyName: 'Cust Lead', leadTypeId: type.id, sourceId: source.id, phone: '9000000099', ownerId: emp.id });
    // 1. validateBody allows version on PATCH /leave/requests/{id}, version:0 on PUT /reporting-timings/{employeeId}, and opening-balances without top-level quantity
    const patchLeaveOp = { path: '/api/v1/leave/requests/{id}', method: 'PATCH', fields: 'LeaveRequest update', response: '', access: '', module: 'Leave' };
    assert.equal(validateBody(patchLeaveOp, { reason: 'Updated reason', version: 1 }).version, 1);
    const timingOp = { path: '/api/v1/reporting-timings/{employeeId}', method: 'PUT', fields: 'Timing except employeeId from path', response: '', access: '', module: 'Reporting timings' };
    assert.equal(validateBody(timingOp, { startTime: '09:30', endTime: '18:30', graceMinutes: 15, workingDays: [1, 2, 3, 4, 5, 6], effectiveFrom: today(g.timezone), version: 0 }).version, 0);
    const openBalOp = { path: '/api/v1/inventory/opening-balances', method: 'POST', fields: 'warehouseId*, lines[]* (InventoryLine), effectiveDate*, reason*', response: '', access: '', module: 'Inventory' };
    const wh = warehouse;
    const cat = g.create('master:item-categories', { code: 'VAL', name: 'Valves' });
    const sub = g.create('master:item-subcategories', { code: 'BALL', name: 'Ball', categoryId: cat.id });
    const unit = g.create('master:units', { code: 'NOS', name: 'No.', dimension: 'count' });
    const item = g.create('items', { name: 'Ball Valve 1in', categoryId: cat.id, subcategoryId: sub.id, unitId: unit.id, purchaseCost: '500' });
    assert.equal(validateBody(openBalOp, { warehouseId: wh.id, effectiveDate: today(g.timezone), reason: 'Initial', lines: [{ itemId: item.id, quantity: 10, unitCost: 500 }] }).lines.length, 1);

    // 2. Member with announcements:read can POST /announcements/{id}/read; Admin can cancel-schedule cleanly
    const memberRole = g.create('roles', { code: 'Member', name: 'Member', permissions: [{ moduleCode: 'announcements', actions: ['read'], scope: 'all' }, { moduleCode: 'leave', actions: ['approve', 'read'], scope: 'all' }] });
    const memberGraph = Object.assign(Object.create(g), { actor: { id: 'u-mem', employeeId: emp.id, roleCode: memberRole.code, fullName: 'Member' } });
    checkOperation(memberGraph, { path: '/api/v1/announcements/{id}/read', method: 'POST', fields: '', response: '', access: '', module: 'Announcements' });
    checkOperation(memberGraph, { path: '/api/v1/leave/requests/{id}/reapprove', method: 'POST', fields: '', response: '', access: '', module: 'Leave' });
    const ann = g.create('announcements', { title: 'Test', content: 'Body', audienceType: 'all', channels: ['App'], status: 'scheduled', scheduledAt: new Date(Date.now() + 3600000).toISOString() });
    const schedJob = g.create('jobs', { type: 'scheduled-announcement', status: 'queued', payload: { announcementId: ann.id } });
    const cancelledAnn = execute(g, { path: '/api/v1/announcements/{id}/cancel-schedule', method: 'POST', fields: '', response: '', access: '', module: 'Announcements' }, { id: ann.id }, { version: ann.version }, {});
    assert.equal(cancelledAnn.status, 'draft');
    assert.equal(cancelledAnn.scheduledAt, null);
    assert.equal(g.get('jobs', schedJob.id).status, 'cancelled');

    // 3. Today includes pendingRegularisations & pendingCompOff; Dashboard includes regularisations in approvals & office filterOptions
    g.create('attendance-regularisations', { employeeId: emp.id, date: today(g.timezone), checkInAt: new Date().toISOString(), reason: 'Traffic', status: 'Pending' });
    g.create('comp-off-claims', { employeeId: emp.id, workedDate: today(g.timezone), reason: 'Sunday site', status: 'Pending' });
    const td = execute(g, { path: '/api/v1/today', method: 'GET', fields: '', response: '', access: '', module: 'Today' }, {}, {}, {});
    assert.equal(td.pendingRegularisations.length, 1);
    assert.equal(td.pendingCompOff.length, 1);
    assert.equal(td.operations.approvals.regularisations, 1);
    assert.ok(td.filterOptions.offices.some((o: any) => o.id === office.id));

    // 4. Inventory customer-stock subtracts posted returns
    g.create('inventory-movements', { type: 'issue', warehouseId: wh.id, leadId: lead.id, status: 'delivered', lines: [{ itemId: item.id, quantity: 5 }] });
    g.create('inventory-movements', { type: 'ret', warehouseId: wh.id, leadId: lead.id, status: 'posted', lines: [{ itemId: item.id, quantity: 2 }] });
    const custStock = execute(g, { path: '/api/v1/inventory/customer-stock/{leadId}', method: 'GET', fields: '', response: '', access: '', module: 'Inventory' }, { leadId: lead.id }, {}, {});
    assert.equal(custStock.length, 1);
    assert.equal(custStock[0].quantity, 3);
});

test('CR-29 & CR-30: internal notes RBAC, @mention and reply notifications, Expo push dispatch, reminder title/cancel/filters', async () => {
    const { execute } = await import('../src/modules/workflows/engine');
    const { sendExpoPushMessages } = await import('../src/modules/notifications/expo-push.service');
    const { g } = fixture();
    const op = (path: string, method: string) => ({ path: '/api/v1' + path, method, fields: '', response: '', access: '', module: 'Comments' });
    const mgrRole = g.create('roles', { code: 'Manager', name: 'Manager', permissions: [{ moduleCode: 'tasks', actions: ['read', 'write'], scope: 'all' }, { moduleCode: 'comments', actions: ['read', 'write'], scope: 'all' }, { moduleCode: 'notes', actions: ['read', 'write'], scope: 'all' }, { moduleCode: 'reminders', actions: ['read', 'write'], scope: 'all' }] });
    const memRole = g.create('roles', { code: 'Member', name: 'Member', permissions: [{ moduleCode: 'tasks', actions: ['read', 'write'], scope: 'all' }, { moduleCode: 'comments', actions: ['read', 'write'], scope: 'all' }, { moduleCode: 'notes', actions: ['read', 'write'], scope: 'all' }, { moduleCode: 'reminders', actions: ['read', 'write'], scope: 'all' }] });
    const mgrEmp = g.create('employees', { fullName: 'Priya Manager', roleId: mgrRole.id, roleCode: 'Manager', userId: 'u-mgr' });
    const memEmp = g.create('employees', { fullName: 'Ravi Member', roleId: memRole.id, roleCode: 'Member', userId: 'u-mem' });
    const task = g.create('tasks', { title: 'Boiler inspection', ownerId: memEmp.id, assigneeIds: [memEmp.id], status: 'todo', dueDate: '2026-12-30' });

    // 1. Admin creates an internal comment mentioning BOTH Ravi (Member) and Priya (Manager) -> only Priya gets notified
    const intCmt = execute(g, op('/comments', 'POST'), {}, { entityType: 'tasks', entityId: task.id, text: 'Internal check @Ravi Member @Priya Manager', internal: true, mentionedUserIds: [memEmp.id, mgrEmp.id] }, {});
    assert.equal(intCmt.internal, true);
    const intNotifs = g.list('notifications').filter((n: any) => n.commentId === intCmt.id);
    assert.equal(intNotifs.length, 1);
    assert.deepEqual(intNotifs[0].recipientIds, [mgrEmp.id]);

    // 2. Member cannot see internal comment or create internal comment/note
    const origActor = g.actor;
    g.actor = { id: 'u-mem', organizationId: 'org', employeeId: memEmp.id, roleCode: 'Member', fullName: 'Ravi Member' };
    const memVisible = execute(g, op('/comments', 'GET'), {}, {}, { entityType: 'tasks', entityId: task.id });
    assert.equal(memVisible.data.length, 0);
    assert.throws(() => execute(g, op('/comments', 'POST'), {}, { entityType: 'tasks', entityId: task.id, text: 'Sneaky internal', internal: true }, {}), /managers and admins/);
    assert.throws(() => execute(g, op('/notes', 'POST'), {}, { entityType: 'tasks', entityId: task.id, text: 'Sneaky note', internal: true }, {}), /managers and admins/);
    assert.throws(() => execute(g, op('/reminders', 'POST'), {}, { entityType: 'tasks', entityId: task.id, recipientIds: [mgrEmp.id], channels: ['App'], message: 'Ping', scheduleType: 'now' }, {}), /managers and admins/);

    // 3. Public comment & reply notifications
    g.actor = origActor;
    const pubCmt = execute(g, op('/comments', 'POST'), {}, { entityType: 'tasks', entityId: task.id, text: 'Hello @Ravi Member please upload photos', internal: false }, {});
    assert.ok(g.list('notifications').some((n: any) => n.commentId === pubCmt.id && n.recipientIds.includes(memEmp.id) && n.notificationType === 'mention'));
    g.actor = { id: 'u-mem', organizationId: 'org', employeeId: memEmp.id, roleCode: 'Member', fullName: 'Ravi Member' };
    const reply = execute(g, op('/comments', 'POST'), {}, { entityType: 'tasks', entityId: task.id, text: 'On it!', parentCommentId: pubCmt.id }, {});
    assert.ok(g.list('comments').some((c: any) => c.id === reply.id));
    // Parent author is Admin (ownerId=null/createdBy=origActor.id); verify reply created cleanly
    assert.equal(reply.parentCommentId, pubCmt.id);

    // 4. Reminder stores descriptive title, filters by entityType/entityId, and cancels queued job
    g.actor = origActor;
    const rem = execute(g, op('/reminders', 'POST'), {}, { entityType: 'tasks', entityId: task.id, recipientIds: [memEmp.id], channels: ['App'], message: 'Please finish today', scheduleType: 'once', scheduledAt: new Date(Date.now() + 3600000).toISOString() }, {});
    assert.equal(rem.title, 'Reminder · Boiler inspection');
    assert.equal(rem.createdByName, origActor.fullName);
    const filtered = execute(g, op('/reminders', 'GET'), {}, {}, { entityType: 'tasks', entityId: task.id, status: 'scheduled' });
    assert.equal(filtered.data.length, 1);
    const queuedJob = g.list('jobs').find((j: any) => j.payload?.reminderId === rem.id);
    assert.equal(queuedJob?.status, 'queued');
    execute(g, op('/reminders/{id}/cancel', 'POST'), { id: rem.id }, { version: rem.version }, {});
    assert.equal(g.get('jobs', queuedJob!.id).status, 'cancelled');

    // 5. Expo push sends to registered push-tokens matching employeeId & counts tickets
    const sentBodies: any[] = [];
    const fakeDb = { resource: { findMany: async () => [{ ownerId: 'u-mem', data: { token: 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxx]', userId: 'u-mem', employeeId: memEmp.id, platform: 'android' } }] } };
    const pushResult = await sendExpoPushMessages(fakeDb, 'org', [{ title: rem.title, body: 'Please finish today', recipientIds: [memEmp.id], data: { entityType: 'tasks', entityId: task.id } }], (async (_url: any, init: any) => {
        sentBodies.push(JSON.parse(init.body));
        return { ok: true, json: async () => ({ data: [{ status: 'ok' }] }) };
    }) as any);
    assert.equal(pushResult.sent, 1);
    assert.equal(pushResult.failed, 0);
    assert.equal(sentBodies[0][0].to, 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxx]');
    assert.equal(sentBodies[0][0].title, 'Reminder · Boiler inspection');
});

test('Leave appeal appends to journey with proof attachments, re-approval notifies member, and announcements accept pinned', async () => {
    const { leaveAction } = await import('../src/modules/workflows/workflow.service');
    const { validateBody } = await import('../src/common/input');
    const { g } = fixture();
    const lt = g.create('master:leave-types', { code: 'CL', name: 'Casual Leave', annualAllowance: 12, balanceTracked: true });
    const emp = g.create('employees', { fullName: 'Kiran Member', roleCode: 'Member' });
    g.create('leave-policies', { leaveTypeId: lt.id, effectiveFrom: '2020-01-01', annualDays: 12, annualQuota: 12, annualEntitlement: 12, entitlement: 12, appealEnabled: true, maxAppeals: 1, appealDays: 7 });
    const req = g.create('leave-requests', { employeeId: emp.id, leaveTypeId: lt.id, fromDate: '2026-12-28', toDate: '2026-12-28', days: 1, status: 'Pending', journey: [] });
    const rej = leaveAction(g, req.id, 'reject', { reason: 'Busy day', version: req.version });
    assert.equal(rej.status, 'Rejected');
    assert.ok(g.list('notifications').some((n: any) => n.entityId === req.id && n.recipientIds.includes(emp.id) && n.notificationType === 'leave-decision'));
    const origActor = g.actor;
    g.actor = { id: 'u-kiran', organizationId: 'org', employeeId: emp.id, roleCode: 'Member', fullName: 'Kiran Member' };
    const app = leaveAction(g, req.id, 'appeal', { reason: 'Medical proof', attachmentIds: ['file-proof-1'], version: rej.version });
    assert.equal(app.status, 'Appealed');
    assert.ok(app.attachmentIds.includes('file-proof-1'));
    assert.ok(app.journey.some((j: any) => j.action === 'appeal' && j.attachmentIds?.includes('file-proof-1')));
    g.actor = origActor;
    const reapp = leaveAction(g, req.id, 'reapprove', { note: 'Approved after review', version: app.version });
    assert.equal(reapp.status, 'Re-approved');
    assert.ok(g.list('notifications').some((n: any) => n.entityId === req.id && /re-approved/i.test(n.title)));
    const annValidated = validateBody({ path: '/api/v1/announcements/{id}', method: 'PATCH', fields: 'Path: id; Body: editable Announcement fields + version*', response: '', access: '', module: 'Announcements' }, { pinned: true, version: 1 });
    assert.equal(annValidated.pinned, true);
});

test('Standalone notes accept title, default to visible for Members, and restrict internal flag on create/update', async () => {
    const { validateBody } = await import('../src/common/input');
    const { g } = fixture();
    const memRole = g.create('roles', { code: 'Member', name: 'Member', permissions: [{ moduleCode: 'notes', actions: ['read', 'write', 'delete'], scope: 'own' }] });
    const emp = g.create('employees', { fullName: 'Neha Rep', roleId: memRole.id, roleCode: 'Member' });
    const postOp = { path: '/api/v1/notes', method: 'POST', fields: 'entityType*, entityId*, text*, attachmentIds[], internal', response: '', access: '', module: 'Comments, notes, files and reminders' };
    const patchOp = { path: '/api/v1/notes/{id}', method: 'PATCH', fields: 'text, attachmentIds[], version*', response: '', access: '', module: 'Comments, notes, files and reminders' };
    const getOp = { path: '/api/v1/notes', method: 'GET', fields: 'Query: entityType*, entityId*, page, pageSize', response: '', access: '', module: 'Comments, notes, files and reminders' };
    const delOp = { path: '/api/v1/notes/{id}', method: 'DELETE', fields: 'Query: version*', response: '', access: '', module: 'Comments, notes, files and reminders' };

    g.actor = { id: 'u-neha', organizationId: 'org', employeeId: emp.id, roleCode: 'Member', fullName: 'Neha Rep' };
    const createBody = validateBody(postOp, { entityType: 'general', entityId: 'general', title: 'Weekly check', text: 'Call supplier', internal: false });
    const created = execute(g, postOp, {}, createBody, {});
    assert.equal(created.title, 'Weekly check');
    assert.equal(created.authorName, 'Neha Rep');
    assert.equal(created.internal, false);

    // Member cannot create or escalate internal notes
    assert.throws(() => execute(g, postOp, {}, { entityType: 'general', entityId: 'general', text: 'Hidden', internal: true }, {}), /managers and admins/i);
    const patchBad = validateBody(patchOp, { text: 'Updated', internal: true, version: created.version });
    assert.throws(() => execute(g, patchOp, { id: created.id }, patchBad, {}), /managers and admins/i);

    // Member can list and update own note (including title)
    const listed = execute(g, getOp, {}, {}, { entityType: 'general', entityId: 'general' });
    assert.equal(listed.data.length, 1);
    const patchOk = validateBody(patchOp, { title: 'Weekly check v2', text: 'Called supplier', version: created.version });
    const updated = execute(g, patchOp, { id: created.id }, patchOk, {});
    assert.equal(updated.title, 'Weekly check v2');
    assert.equal(updated.text, 'Called supplier');

    // Member can delete own note
    execute(g, delOp, { id: updated.id }, {}, { version: String(updated.version) });
    const afterDel = execute(g, getOp, {}, {}, { entityType: 'general', entityId: 'general' });
    assert.equal(afterDel.data.length, 0);
});

test('Bug report 28 Dec regressions: LDO/HSD sizing ignores missing fuelCode, Manager retains proposal discount, and Manager sees team visit/logo files', async () => {
    const { proposalSizing } = await import('../src/modules/leads/calculations');
    const { canSee, redact } = await import('../src/modules/workflows/access');
    const { g } = fixture();
    const litre = g.create('master:units', { code: 'L', name: 'Litre', dimension: 'volume', conversionMultiplier: 1 });
    const fo = g.create('master:fuels', { code: 'FO', name: 'Furnace oil (FO)', unitId: litre.id, lpgConversionFactor: '0.60', co2Factor: '3.12' });
    const ldo = g.create('master:fuels', { code: 'LDO', name: 'Light diesel oil (LDO)', unitId: litre.id, lpgConversionFactor: '0.68', co2Factor: '2.68' });
    const hsd = g.create('master:fuels', { code: 'HSD', name: 'HSD / diesel', unitId: litre.id, lpgConversionFactor: '0.65', co2Factor: '2.68' });
    assert.ok(fo.id);

    // Bug 01: LDO & HSD sizing from fuelId without fuelCode (never falls back to FO 120 kg/hr)
    const ldoSized = proposalSizing({ dailyConsumption: 2000, operatingHoursPerDay: 10, fuelId: ldo.id }, g);
    assert.equal(ldoSized.fuelCode, 'LDO');
    assert.equal(ldoSized.kgph, 136);
    assert.ok(ldoSized.effectiveSettings?.factor?.LDO === 0.68);
    const hsdSized = proposalSizing({ dailyConsumption: 2000, operatingHoursPerDay: 10, fuelId: hsd.id }, g);
    assert.equal(hsdSized.fuelCode, 'HSD');
    assert.equal(hsdSized.kgph, 130);

    // Bug 03: redact keeps proposal discount for Manager, strips internalNetOffPerKg, strips discount for Member
    const sample = { id: 'p1', discount: '15', internalNetOffPerKg: '12', monthlySavings: '820362' };
    g.actor = { id: 'u-mgr', organizationId: 'org', employeeId: 'mgr-1', roleCode: 'Manager', fullName: 'Mgr' };
    const mgrView = redact(g, sample);
    assert.equal(mgrView.discount, '15');
    assert.equal(mgrView.internalNetOffPerKg, undefined);
    g.actor = { id: 'u-mem', organizationId: 'org', employeeId: 'mem-1', roleCode: 'Member', fullName: 'Mem' };
    const memView = redact(g, sample);
    assert.equal(memView.discount, undefined);

    // Bugs 06 & 07: Manager can see team member's visit attachment and proposal logo even without direct 'files' permission
    const mgrRole = g.create('roles', {
        code: 'Manager',
        name: 'Manager',
        permissions: [
            { moduleCode: 'field', actions: ['read', 'write'], scope: 'team' },
            { moduleCode: 'visits', actions: ['read', 'write'], scope: 'team' },
            { moduleCode: 'proposals', actions: ['read', 'write'], scope: 'team' },
        ],
    });
    const mgrEmp = g.create('employees', { fullName: 'Mgr Emp', roleId: mgrRole.id, roleCode: 'Manager' });
    const repEmp = g.create('employees', { fullName: 'Rep Emp', reportingManagerId: mgrEmp.id, roleCode: 'Member' });
    const visit = g.create('visits', { employeeId: repEmp.id, ownerId: repEmp.id, leadId: 'lead-x', checkInAt: '2026-12-28T05:00:00.000Z' });
    const visitFile = g.create('files', { originalName: 'site.jpg', mimeType: 'image/jpeg', purpose: 'visit-photo', entityType: 'visits', entityId: visit.id, ownerId: repEmp.id });
    const logoFile = g.create('files', { originalName: 'logo.png', mimeType: 'image/png', purpose: 'proposal_logo', ownerId: repEmp.id });
    g.actor = { id: 'u-mgr-2', organizationId: 'org', employeeId: mgrEmp.id, roleCode: 'Manager', fullName: 'Mgr Emp' };
    assert.equal(canSee(g, visitFile), true);
    assert.equal(canSee(g, logoFile), true);
});

test('TD-04 GET /api/v1/follow-ups honors tasks/leads permissions and explicit follow-ups deny', async () => {
    const { checkOperation } = await import('../src/modules/workflows/access');
    const op = { path: '/api/v1/follow-ups', method: 'GET', fields: '', response: '', access: '', module: 'Tasks and follow-ups' };
    const { g } = fixture();
    g.create('roles', {
        code: 'Manager',
        name: 'Manager',
        permissions: [
            { moduleCode: 'leads', actions: ['read', 'write'], scope: 'team' },
            { moduleCode: 'tasks', actions: ['read', 'write'], scope: 'team' },
        ],
    });
    g.actor = { id: 'u-mgr', organizationId: 'org', employeeId: 'mgr-1', roleCode: 'Manager', fullName: 'Manager' };
    assert.doesNotThrow(() => checkOperation(g, op));

    const { g: gDenied } = fixture();
    gDenied.create('roles', {
        code: 'Manager',
        name: 'Manager',
        permissions: [
            { moduleCode: 'leads', actions: ['read'], scope: 'team' },
            { moduleCode: 'tasks', actions: ['read'], scope: 'team' },
            { moduleCode: 'follow-ups', actions: [], scope: 'none' },
        ],
    });
    gDenied.actor = { id: 'u-mgr', organizationId: 'org', employeeId: 'mgr-1', roleCode: 'Manager', fullName: 'Manager' };
    assert.throws(() => checkOperation(gDenied, op));
});

test('TD-08 POST /api/v1/leads/:id/follow-ups records actor, note, timestamp, next date, and audit event', async () => {
    const { g } = fixture();
    g.create('roles', { code: 'Manager', name: 'Manager', permissions: [{ moduleCode: 'leads', actions: ['read', 'write'], scope: 'team' }, { moduleCode: 'tasks', actions: ['read', 'write'], scope: 'team' }] });
    const lt = g.create('master:lead-types', { code: 'ind', name: 'Industrial' });
    const src = g.create('master:lead-sources', { code: 'web', name: 'Web' });
    const st = g.create('master:lead-stages', { code: 'New', name: 'New', followUpDays: 2, closesLead: false });
    const outcome = g.create('master:visit-outcomes', { code: 'pos', name: 'Positive' });
    const lead = g.create('leads', { companyName: 'Test Plant', leadTypeId: lt.id, sourceId: src.id, stageId: st.id, ownerId: 'mgr-1', followUpDate: '2026-12-28' });
    g.actor = { id: 'u-mgr', organizationId: 'org', employeeId: 'mgr-1', roleCode: 'Manager', fullName: 'QA Manager' };
    const postOp = { path: '/api/v1/leads/{id}/follow-ups', method: 'POST', fields: '', response: '', access: '', module: 'Leads' };
    const fu = execute(g, postOp, { id: lead.id }, { outcomeId: outcome.id, notes: 'Called plant head', followUpDate: '2026-12-30' }, {});
    assert.equal(fu.createdByName, 'QA Manager');
    assert.equal(fu.employeeName, 'QA Manager');
    assert.equal(fu.notes, 'Called plant head');
    assert.equal(fu.followUpDate, '2026-12-30');
    assert.equal(g.get('leads', lead.id).followUpDate, '2026-12-30');
    assert.ok(g.events.some((e: any) => e.actionCode === 'follow-up-logged' && e.entityId === lead.id && e.changes?.followUpDate === '2026-12-30' && e.changes?.notes === 'Called plant head'));
});

test('TD-09 decorateOwnerNames resolves user-only Admin and employee owners consistently while keeping unassigned leads null', async () => {
    const { decorateOwnerNames } = await import('../src/common/dispatcher.service');
    const employees = [{ id: 'emp-1', userId: 'u-1', fullName: 'Gaurav' }];
    const accounts = [
        { id: 'u-1', employeeId: 'emp-1', fullName: 'Gaurav' },
        { id: 'u-admin', employeeId: null, fullName: 'Grid Administrator' },
    ];
    const leadUserOnly = { id: 'l-1', kind: 'leads', ownerId: 'u-admin', companyName: 'qwedqwe' };
    const leadUnassigned = { id: 'l-2', kind: 'leads', ownerId: null, ownerName: 'Stale Name', companyName: 'Unassigned Co' };
    const leadEmp = { id: 'l-3', kind: 'leads', ownerId: 'emp-1', companyName: 'Trst' };
    const taskForUnassigned = { id: 't-1', kind: 'tasks', ownerId: 'u-admin', assigneeIds: ['u-admin'], lead: leadUnassigned };

    const todayResult = decorateOwnerNames(
        { dueFollowups: [leadUserOnly, leadUnassigned, leadEmp], myFollowups: [leadUserOnly], leadRows: [leadUserOnly, leadUnassigned, leadEmp], dueTasks: [taskForUnassigned], myTasks: [] },
        '/today',
        employees,
        accounts,
    );
    assert.equal(todayResult.dueFollowups[0].ownerName, 'Grid Administrator');
    assert.equal(todayResult.dueFollowups[1].ownerName, null);
    assert.equal(todayResult.dueFollowups[2].ownerName, 'Gaurav');
    assert.equal(todayResult.dueTasks[0].ownerName, 'Grid Administrator');
    assert.deepEqual(todayResult.dueTasks[0].assigneeNames, ['Grid Administrator']);
    assert.equal(todayResult.dueTasks[0].lead.ownerName, null);

    const leadsResult = decorateOwnerNames({ data: [leadUserOnly, leadUnassigned, leadEmp], meta: { total: 3 } }, '/leads', employees, accounts);
    assert.equal(leadsResult.data[0].ownerName, 'Grid Administrator');
    assert.equal(leadsResult.data[1].ownerName, null);
    assert.equal(leadsResult.data[2].ownerName, 'Gaurav');

    const singleLead = decorateOwnerNames(leadUserOnly, '/leads/{id}', employees, accounts);
    assert.equal(singleLead.ownerName, 'Grid Administrator');

    const followUpsResult = decorateOwnerNames({ data: [taskForUnassigned], meta: { total: 1 } }, '/follow-ups', employees, accounts);
    assert.equal(followUpsResult.data[0].ownerName, 'Grid Administrator');
    assert.equal(followUpsResult.data[0].lead.ownerName, null);
});

test('Attendance reminder persists reminded state on GET /today and blocks duplicate check-in reminders same day', async () => {
    const { g } = fixture();
    g.create('roles', {
        code: 'Manager',
        name: 'Manager',
        permissions: [
            { moduleCode: 'employees', actions: ['read'], scope: 'team' },
            { moduleCode: 'attendance', actions: ['read', 'write'], scope: 'team' },
            { moduleCode: 'reminders', actions: ['read', 'write'], scope: 'team' },
            { moduleCode: 'today', actions: ['read'], scope: 'team' },
        ],
    });
    const mgr = g.create('employees', { fullName: 'Manager', roleCode: 'Manager', active: true });
    const emp = g.create('employees', { fullName: 'Raj', roleCode: 'Member', reportingManagerId: mgr.id, active: true });
    g.create('reporting-timings', { employeeId: emp.id, startTime: '09:30', endTime: '18:30', graceMinutes: 15, workingDays: [1, 2, 3, 4, 5, 6, 0], effectiveFrom: '2026-01-01' });
    g.actor = { id: 'u-mgr', organizationId: 'org', employeeId: mgr.id, roleCode: 'Manager', fullName: 'Manager' };
    const postOp = { path: '/api/v1/reminders', method: 'POST', fields: '', response: '', access: '', module: 'Reminders' };
    const created = execute(g, postOp, {}, { entityType: 'employees', entityId: emp.id, recipientIds: [emp.id], channels: ['App'], message: 'Please check in for today or contact your manager.', scheduleType: 'now' }, {});
    assert.equal(created.status, 'queued');
    assert.throws(() => execute(g, postOp, {}, { entityType: 'employees', entityId: emp.id, recipientIds: [emp.id], channels: ['App'], message: 'Please check in for today or contact your manager.', scheduleType: 'now' }, {}), /already queued/i);
    const todayOp = { path: '/api/v1/today', method: 'GET', fields: '', response: '', access: '', module: 'Today' };
    const todayRes = execute(g, todayOp, {}, {}, {});
    const rajRow = todayRes.absences.find((row: any) => row.employee?.id === emp.id);
    assert.ok(rajRow, 'expected Raj in absences');
    assert.equal(rajRow.reminded, true);
    assert.equal(rajRow.reminder.id, created.id);
    assert.ok(todayRes.remindedEmployeeIdsToday.includes(emp.id));
});

test('Mark absent persists actor/timestamp on GET /today and unmark-absent restores attendance cleanly', async () => {
    const { g } = fixture();
    g.create('roles', {
        code: 'Manager',
        name: 'Manager',
        permissions: [
            { moduleCode: 'employees', actions: ['read'], scope: 'team' },
            { moduleCode: 'attendance', actions: ['read', 'write'], scope: 'team' },
            { moduleCode: 'today', actions: ['read'], scope: 'team' },
        ],
    });
    const mgr = g.create('employees', { fullName: 'Rajender Reddy', roleCode: 'Manager', active: true });
    const emp = g.create('employees', { fullName: 'Amit Patil', roleCode: 'Member', reportingManagerId: mgr.id, active: true });
    g.create('reporting-timings', { employeeId: emp.id, startTime: '09:30', endTime: '18:30', graceMinutes: 15, workingDays: [1, 2, 3, 4, 5, 6, 0], effectiveFrom: '2026-01-01' });
    g.actor = { id: 'u-mgr', organizationId: 'org', employeeId: mgr.id, roleCode: 'Manager', fullName: 'Rajender Reddy' };

    const markOp = { path: '/api/v1/attendance/mark-absent', method: 'POST', fields: '', response: '', access: '', module: 'People and attendance' };
    const unmarkOp = { path: '/api/v1/attendance/unmark-absent', method: 'POST', fields: '', response: '', access: '', module: 'People and attendance' };
    const todayOp = { path: '/api/v1/today', method: 'GET', fields: '', response: '', access: '', module: 'Today' };

    const marked = execute(g, markOp, {}, { employeeId: emp.id, reason: 'Marked absent from Today' }, {});
    assert.equal(marked.markedByName, 'Rajender Reddy');
    assert.ok(marked.markedAt);

    const afterMark = execute(g, todayOp, {}, {}, {});
    const rowAfterMark = afterMark.absences.find((row: any) => row.employee?.id === emp.id);
    assert.equal(rowAfterMark.result.markedAbsent, true);
    assert.equal(rowAfterMark.result.markedAbsentByName, 'Rajender Reddy');
    assert.ok(rowAfterMark.result.markedAbsentAt);
    assert.ok(rowAfterMark.result.absentRecordId);

    const undone = execute(g, unmarkOp, {}, { employeeId: emp.id }, {});
    assert.equal(undone.undone, true);

    const afterUndo = execute(g, todayOp, {}, {}, {});
    const rowAfterUndo = afterUndo.absences.find((row: any) => row.employee?.id === emp.id);
    assert.equal(rowAfterUndo.result.markedAbsent, false);
    assert.equal(rowAfterUndo.result.absentRecordId, null);
});

test('Item review metadata: decorateOwnerNames fills requesterName/submittedByName on pendingItemRequests and Today includes taxRates', async () => {
    const { decorateOwnerNames } = await import('../src/common/dispatcher.service');
    const employees = [{ id: 'emp-1', userId: 'u-1', fullName: 'Ravi Kumar' }];
    const accounts = [{ id: 'u-1', employeeId: 'emp-1', fullName: 'Ravi Kumar' }];
    const out = decorateOwnerNames(
        { pendingItemRequests: [{ id: 'ir-1', ownerId: 'emp-1', name: 'Hose', purchaseCost: 410, sellingPrice: 520 }] },
        '/today',
        employees,
        accounts,
    );
    assert.equal(out.pendingItemRequests[0].requesterName, 'Ravi Kumar');
    assert.equal(out.pendingItemRequests[0].submittedByName, 'Ravi Kumar');

    const { g } = fixture();
    g.create('roles', { code: 'Admin', name: 'Admin', permissions: [] });
    g.create('roles', { code: 'Member', name: 'Member', permissions: [{ moduleCode: 'leave', actions: ['read', 'write'], scope: 'own' }] });
    const tax = g.create('master:tax-rates', { name: 'GST 18%', percent: 18, active: true });
    g.actor = { id: 'u-admin', organizationId: 'org', employeeId: null, roleCode: 'Admin', fullName: 'Grid Administrator' };
    const todayOp = { path: '/api/v1/today', method: 'GET', fields: '', response: '', access: '', module: 'Today' };
    const todayRes = execute(g, todayOp, {}, {}, {});
    assert.ok(Array.isArray(todayRes.taxRates));
    assert.equal(todayRes.taxRates[0].id, tax.id);
});

test('Overdue task reminder persists reminded state on GET /today and blocks duplicate immediate reminders same day', async () => {
    const { g } = fixture();
    g.create('roles', {
        code: 'Admin',
        name: 'Admin',
        permissions: [],
    });
    const emp = g.create('employees', { fullName: 'Sneha', roleCode: 'Member', active: true });
    const task = g.create('tasks', { title: 'Vizag Distilleries – Follow up', code: 'TSK-00005', ownerId: emp.id, assigneeIds: [emp.id], dueDate: '2026-12-20', status: 'todo' });
    g.actor = { id: 'u-admin', organizationId: 'org', employeeId: null, roleCode: 'Admin', fullName: 'Grid Administrator' };
    const postOp = { path: '/api/v1/reminders', method: 'POST', fields: '', response: '', access: '', module: 'Reminders' };
    const created = execute(g, postOp, {}, { entityType: 'tasks', entityId: task.id, recipientIds: [emp.id], channels: ['App'], message: 'Reminder: Vizag Distilleries – Follow up', scheduleType: 'now' }, {});
    assert.equal(created.status, 'queued');
    assert.throws(() => execute(g, postOp, {}, { entityType: 'tasks', entityId: task.id, recipientIds: [emp.id], channels: ['App'], message: 'Reminder: Vizag Distilleries – Follow up', scheduleType: 'now' }, {}), /already sent/i);
    const todayOp = { path: '/api/v1/today', method: 'GET', fields: '', response: '', access: '', module: 'Today' };
    const todayRes = execute(g, todayOp, {}, {}, {});
    const taskRow = todayRes.dueTasks.find((row: any) => row.id === task.id);
    assert.ok(taskRow, 'expected overdue task in dueTasks');
    assert.equal(taskRow.reminded, true);
    assert.equal(taskRow.reminder.id, created.id);
    assert.ok(todayRes.remindedTaskIdsToday.includes(task.id));
});

test('Push notification alignment: channelId, EXPO_ACCESS_TOKEN, DeviceNotRegistered cleanup, status endpoint, and eventKey catalog', async () => {
    const { sendExpoPushMessages, getPushTokenStatus } = await import('../src/modules/notifications/expo-push.service');
    const updatedTokens: any[] = [];
    const fakeDb: any = {
        resource: {
            findMany: async () => [
                { id: 'pt-1', ownerId: 'u-1', active: true, data: { token: 'ExponentPushToken[valid-token-12345678]', userId: 'u-1', employeeId: 'emp-1', platform: 'android', updatedAt: '2026-12-28T10:00:00Z' } },
                { id: 'pt-2', ownerId: 'u-2', active: true, data: { token: 'ExponentPushToken[stale-token-98765432]', userId: 'u-2', employeeId: 'emp-2', platform: 'ios', updatedAt: '2026-12-28T09:00:00Z' } },
            ],
            update: async (args: any) => { updatedTokens.push(args); return args; },
        },
    };
    const captured: any[] = [];
    const prevToken = process.env.EXPO_ACCESS_TOKEN;
    process.env.EXPO_ACCESS_TOKEN = 'test-expo-token';
    try {
        const res = await sendExpoPushMessages(
            fakeDb,
            'org',
            [
                { title: 'Urgent appeal', body: 'Check appeal', recipientIds: ['emp-1'], channelId: 'urgent', priority: 'high', data: { eventKey: 'v_app', urgent: true, entityType: 'leave-requests', entityId: 'lv-1' } },
                { title: 'Task update', body: 'Assigned', recipientIds: ['emp-2'], data: { eventKey: 't_assign', entityType: 'tasks', entityId: 't-1' } },
            ],
            (async (_url: any, init: any) => {
                captured.push({ headers: init.headers, body: JSON.parse(init.body) });
                return { ok: true, json: async () => ({ data: [{ status: 'ok' }, { status: 'error', details: { error: 'DeviceNotRegistered' } }] }) };
            }) as any,
        );
        assert.equal(res.sent, 1);
        assert.equal(res.failed, 1);
        assert.equal(captured[0].headers.Authorization, 'Bearer test-expo-token');
        assert.equal(captured[0].body[0].channelId, 'urgent');
        assert.equal(captured[0].body[0].priority, 'high');
        assert.equal(captured[0].body[1].channelId, 'default');
        assert.equal(updatedTokens.length, 1);
        assert.equal(updatedTokens[0].where.id, 'pt-2');
        assert.equal(updatedTokens[0].data.active, false);
    } finally {
        if (prevToken === undefined) delete process.env.EXPO_ACCESS_TOKEN;
        else process.env.EXPO_ACCESS_TOKEN = prevToken;
    }

    const statusSelf = await getPushTokenStatus(fakeDb, { id: 'u-1', employeeId: 'emp-1', organizationId: 'org', roleCode: 'Member', fullName: 'Emp 1' });
    assert.equal(statusSelf.connected, true);
    assert.equal(statusSelf.activeCount, 1);
    assert.equal(statusSelf.devices[0].tokenSuffix, '…2345678]');
    const statusAdmin = await getPushTokenStatus(fakeDb, { id: 'u-admin', employeeId: null, organizationId: 'org', roleCode: 'Admin', fullName: 'Admin' }, { all: 'true' });
    assert.equal(statusAdmin.activeCount, 2);

    // Event keys emitted by task assign, lead assign/stage, and leave apply/appeal/decision
    const { g } = fixture();
    g.create('roles', { code: 'Admin', name: 'Admin', permissions: [] });
    g.create('roles', { code: 'Member', name: 'Member', permissions: [{ moduleCode: 'leave', actions: ['read', 'write'], scope: 'own' }] });
    const mgr = g.create('employees', { fullName: 'Mgr', roleCode: 'Manager', active: true });
    const emp = g.create('employees', { fullName: 'Emp', roleCode: 'Member', reportingManagerId: mgr.id, active: true });
    const pr = g.create('master:task-priorities', { name: 'High', code: 'High' });
    const lt = g.create('master:lead-types', { name: 'Industrial', code: 'ind' });
    const src = g.create('master:lead-sources', { name: 'Web', code: 'web' });
    const st1 = g.create('master:lead-stages', { name: 'New', code: 'New', followUpDays: 2, closesLead: false });
    const st2 = g.create('master:lead-stages', { name: 'Qualified', code: 'Qualified', followUpDays: 7, closesLead: false });
    const lvt = g.create('master:leave-types', { name: 'Casual', code: 'CL', balanceTracked: false });
    g.create('reporting-timings', { employeeId: emp.id, startTime: '09:30', endTime: '18:30', graceMinutes: 15, workingDays: [0, 1, 2, 3, 4, 5, 6], effectiveFrom: '2026-01-01' });

    g.actor = { id: 'u-admin', organizationId: 'org', employeeId: null, roleCode: 'Admin', fullName: 'Admin' };
    execute(g, { path: '/api/v1/tasks', method: 'POST', fields: '', response: '', access: '', module: 'Tasks' }, {}, { title: 'Inspect site', assigneeIds: [emp.id], priorityId: pr.id, dueDate: '2026-12-31' }, {});
    const lead = execute(g, { path: '/api/v1/leads', method: 'POST', fields: '', response: '', access: '', module: 'Leads' }, {}, { companyName: 'Push Co', leadTypeId: lt.id, sourceId: src.id, ownerId: emp.id, phone: '9000000000' }, {});
    execute(g, { path: '/api/v1/leads/{id}/stage', method: 'PATCH', fields: '', response: '', access: '', module: 'Leads' }, { id: lead.id }, { stageId: st2.id, version: lead.version }, {});

    g.actor = { id: 'u-emp', organizationId: 'org', employeeId: emp.id, roleCode: 'Member', fullName: 'Emp' };
    const lv = execute(g, { path: '/api/v1/leave/requests', method: 'POST', fields: '', response: '', access: '', module: 'Leave' }, {}, { leaveTypeId: lvt.id, fromDate: '2026-12-29', toDate: '2026-12-29', reason: 'Personal' }, {});
    g.actor = { id: 'u-admin', organizationId: 'org', employeeId: null, roleCode: 'Admin', fullName: 'Admin' };
    const rej = execute(g, { path: '/api/v1/leave/requests/{id}/reject', method: 'POST', fields: '', response: '', access: '', module: 'Leave' }, { id: lv.id }, { reason: 'Peak day', version: lv.version }, {});
    g.actor = { id: 'u-emp', organizationId: 'org', employeeId: emp.id, roleCode: 'Member', fullName: 'Emp' };
    execute(g, { path: '/api/v1/leave/requests/{id}/appeal', method: 'POST', fields: '', response: '', access: '', module: 'Leave' }, { id: lv.id }, { reason: 'Family emergency', version: rej.version }, {});

    const keys = new Set(g.list('notifications').map((n: any) => n.eventKey));
    for (const expected of ['t_assign', 'l_assign', 'l_stage', 'v_apply', 'v_dec', 'v_app']) {
        assert.ok(keys.has(expected), `expected notification eventKey ${expected}`);
    }
    assert.equal(g.list('notifications').find((n: any) => n.eventKey === 'v_app')?.urgent, true);
});

test('Device metadata tracking: push-tokens and devices registry persist real deviceId, model, manufacturer, OS and app version', async () => {
    const { extractDeviceMetadata, listRegisteredDevices, registerPushToken, getPushTokenStatus } = await import('../src/modules/notifications/expo-push.service');
    const resources: any[] = [];
    let seq = 1;
    const fakeDb: any = {
        resource: {
            findFirst: async ({ where }: any) => resources.find((r) => r.organizationId === where.organizationId && r.kind === where.kind && r.code === where.code && !r.deletedAt) || null,
            findMany: async ({ where }: any) => resources.filter((r) => r.organizationId === where.organizationId && r.kind === where.kind && !r.deletedAt),
            create: async ({ data }: any) => {
                const row = { id: `res-${seq++}`, version: 1, deletedAt: null, updatedAt: new Date().toISOString(), ...data };
                resources.push(row);
                return row;
            },
            update: async ({ where, data }: any) => {
                const row = resources.find((r) => r.id === where.id);
                if (row) Object.assign(row, { ...data, version: row.version + 1, updatedAt: new Date().toISOString() });
                return row;
            },
        },
    };
    // Bare "android" / "ios" strings are ignored as unique deviceId
    const bare = extractDeviceMetadata({ deviceId: 'android', platform: 'android' }, { 'x-device-id': 'android-uuid-1234', 'x-device-model': 'Pixel 8', 'x-app-version': '0.1.0' });
    assert.equal(bare.deviceId, 'android-uuid-1234');
    assert.equal(bare.model, 'Pixel 8');
    assert.equal(bare.appVersion, '0.1.0');

    const actor = { id: 'u-1', employeeId: 'emp-1', organizationId: 'org', roleCode: 'Member', fullName: 'Raj' };
    const reg = await registerPushToken(fakeDb, actor, {
        token: 'ExponentPushToken[device-meta-123456]',
        platform: 'android',
        deviceId: 'android-uuid-1234',
        deviceName: 'Google Pixel 8',
        model: 'Pixel 8',
        manufacturer: 'Google',
        osVersion: '34',
        appVersion: '0.1.0',
        appBuild: '12',
    });
    assert.equal(reg.registered, true);
    assert.equal(reg.deviceId, 'android-uuid-1234');

    const status = await getPushTokenStatus(fakeDb, actor);
    assert.equal(status.devices[0].deviceId, 'android-uuid-1234');
    assert.equal(status.devices[0].model, 'Pixel 8');
    assert.equal(status.devices[0].manufacturer, 'Google');
    assert.equal(status.devices[0].osVersion, '34');
    assert.equal(status.devices[0].appVersion, '0.1.0');

    const devs = await listRegisteredDevices(fakeDb, actor);
    assert.equal(devs.count, 1);
    assert.equal(devs.devices[0].deviceId, 'android-uuid-1234');
    assert.equal(devs.devices[0].deviceName, 'Google Pixel 8');
    assert.equal(devs.devices[0].pushTokenId, reg.id);
});

test('Vendors bug report 29 Dec regressions: readable code, descriptive leadTime & custom quote item, On Hold note + PO block, multi-line PO GST', () => {
    const { g } = fixture();
    const postVendor = { path: '/api/v1/vendors', method: 'POST', fields: '', response: '', module: 'Vendors', access: '' };
    const v1 = execute(g, postVendor, {}, { name: 'Madas Mumbai', vendorTypeId: 'vt-1', categoryIds: ['vc-1'] }, {});
    assert.match(String(v1.code || ''), /^V-\d{4}$/);

    const postQuote = { path: '/api/v1/vendors/{id}/quotes', method: 'POST', fields: '', response: '', module: 'Vendors', access: '' };
    const q1 = execute(g, postQuote, { id: v1.id }, { itemName: 'Custom Burner Nozzle', unitPrice: '1500', gstPercent: 18, leadTime: 'ex-stock', fileId: 'f-1', quotationFile: 'madas-quote.pdf' }, {});
    assert.equal(q1.itemName, 'Custom Burner Nozzle');
    assert.equal(q1.leadTime, 'ex-stock');
    assert.equal(q1.fileId, 'f-1');

    // Supersede custom item quote by normalized name
    const q2 = execute(g, postQuote, { id: v1.id }, { itemName: 'custom burner nozzle', unitPrice: '1400', leadTime: '5 days' }, {});
    assert.equal(g.get('quotes', q1.id).superseded, true);
    assert.equal(q2.superseded, false);
    assert.equal(q2.leadTime, '5 days');

    // Multi-line PO computes per-line GST accurately
    const poOp = { path: '/api/v1/purchase-orders', method: 'POST', fields: '', response: '', module: 'Vendors', access: '' };
    const po = execute(g, poOp, {}, {
        vendorId: v1.id,
        lines: [
            { itemName: 'Item A', quantity: 2, unitPrice: '100', gstPercent: 18 },
            { itemName: 'Item B', quantity: 1, unitPrice: '200', gstPercent: 12 },
        ],
    }, {});
    assert.equal(po.subTotal, 400);
    assert.equal(po.gstAmount, 60);
    assert.equal(po.grandTotal, 460);

    // Put on hold persists reason + team note and blocks new POs until resumed
    const statusOp = { path: '/api/v1/vendors/{id}/status', method: 'PATCH', fields: '', response: '', module: 'Vendors', access: '' };
    const held = execute(g, statusOp, { id: v1.id }, { statusId: 'On Hold', reason: 'Pending document renewal', note: 'Await updated PESO cert', version: v1.version }, {});
    assert.equal(held.status, 'On Hold');
    assert.equal(held.holdReason, 'Pending document renewal');
    assert.equal(held.holdNote, 'Await updated PESO cert');
    assert.equal(held.statusHistory[held.statusHistory.length - 1].note, 'Await updated PESO cert');

    assert.throws(() => {
        execute(g, poOp, {}, { vendorId: v1.id, lines: [{ itemName: 'Item A', quantity: 1, unitPrice: '100' }] }, {});
    }, /on hold/i);

    // Resuming clears hold metadata and allows POs again
    const resumed = execute(g, statusOp, { id: v1.id }, { statusId: 'Active', note: 'Cert received', version: held.version }, {});
    assert.equal(resumed.status, 'Active');
    assert.equal(resumed.holdReason, null);
    assert.equal(resumed.holdNote, null);
});

test('Inventory bug report 29 Dec acceptance checks: GRN 30@1275, reserve 4, dispatch/deliver, transfer, signed adj, doc numbers, cost redaction', () => {
    const { g } = fixture();
    const wh1 = g.create('warehouses', { name: 'LB Nagar warehouse', code: 'LBN', active: true });
    const wh2 = g.create('warehouses', { name: 'Dulapally warehouse', code: 'DLP', active: true });
    const item = g.create('items', { name: 'Ball valve 3/4"', sku: 'BV-075', active: true });
    const vendor = g.list('vendors')[0] || g.create('vendors', { name: 'Valve Corp' });
    const lead = g.create('leads', { companyName: 'K2 Infragen Ltd', ownerId: g.actor.employeeId || g.actor.id });

    // 1. Receive 30 units at ₹1,275 -> value ₹38,250, GRN-0001
    const grn = execute(g, { path: '/api/v1/inventory/receipts', method: 'POST', fields: '', response: '', module: 'Inventory', access: '' }, {}, {
        warehouseId: wh1.id, vendorId: vendor.id, supplierReference: 'INV-881', receivedDate: '2026-12-29',
        lines: [{ itemId: item.id, quantity: 30, unitCost: 1275 }],
    }, {});
    assert.equal(grn.status, 'posted');
    assert.match(String(grn.documentNumber || ''), /^GRN-\d{4}$/);
    const afterGrn = stock(g, item.id, wh1.id);
    assert.equal(afterGrn.onHand, '30');
    assert.equal(afterGrn.averageCost, '1275.00');
    assert.equal(Number(afterGrn.onHand) * Number(afterGrn.averageCost), 38250);

    // 2. Request & auto-approve 4 units as Manager -> on hand 30, reserved 4, available 26
    const issue = execute(g, { path: '/api/v1/inventory/material-requests', method: 'POST', fields: '', response: '', module: 'Inventory', access: '' }, {}, {
        warehouseId: wh1.id, leadId: lead.id, purpose: 'Supply against order',
        lines: [{ itemId: item.id, quantity: 4 }],
    }, {});
    assert.equal(issue.status, 'approved');
    assert.match(String(issue.documentNumber || ''), /^ISS-\d{4}$/);
    const afterReserve = stock(g, item.id, wh1.id);
    assert.equal(afterReserve.onHand, '30');
    assert.equal(afterReserve.reserved, '4');
    assert.equal(afterReserve.available, '26');

    // 3. Dispatch 4 units -> on hand 26, in transit 4
    const dispatched = execute(g, { path: '/api/v1/inventory/movements/{id}/dispatch', method: 'POST', fields: '', response: '', module: 'Inventory', access: '' }, { id: issue.id }, {
        version: issue.version, vehicleNumber: 'TS09AB1234', driverName: 'Ramesh',
    }, {});
    assert.equal(dispatched.status, 'dispatched');
    const afterDispatch = stock(g, item.id, wh1.id);
    assert.equal(afterDispatch.onHand, '26');
    assert.equal(afterDispatch.inTransit, '4');

    // 4. Deliver 4 units with POD -> on hand 26, in transit 0
    const delivered = execute(g, { path: '/api/v1/inventory/movements/{id}/deliver', method: 'POST', fields: '', response: '', module: 'Inventory', access: '' }, { id: issue.id }, {
        version: dispatched.version, receiverName: 'Site Supervisor', photoFileId: 'pod-file-1',
    }, {});
    assert.equal(delivered.status, 'delivered');
    assert.equal(stock(g, item.id, wh1.id).inTransit, '0');

    // 5. Same-warehouse transfer rejected; valid transfer A -> B moves stock
    assert.throws(() => {
        execute(g, { path: '/api/v1/inventory/transfers', method: 'POST', fields: '', response: '', module: 'Inventory', access: '' }, {}, {
            sourceWarehouseId: wh1.id, destinationWarehouseId: wh1.id, lines: [{ itemId: item.id, quantity: 5 }],
        }, {});
    }, /differ/i);
    const xfer = execute(g, { path: '/api/v1/inventory/transfers', method: 'POST', fields: '', response: '', module: 'Inventory', access: '' }, {}, {
        sourceWarehouseId: wh1.id, destinationWarehouseId: wh2.id, lines: [{ itemId: item.id, quantity: 5 }],
    }, {});
    assert.match(String(xfer.documentNumber || ''), /^XFR-\d{4}$/);
    assert.equal(stock(g, item.id, wh1.id).onHand, '21');
    assert.equal(stock(g, item.id, wh2.id).onHand, '5');

    // 6. Signed adjustment -2 with reason -> A has 19
    const adj = execute(g, { path: '/api/v1/inventory/adjustments', method: 'POST', fields: '', response: '', module: 'Inventory', access: '' }, {}, {
        warehouseId: wh1.id, reason: 'Physical count difference', lines: [{ itemId: item.id, quantity: -2 }],
    }, {});
    assert.match(String(adj.documentNumber || ''), /^ADJ-\d{4}$/);
    assert.equal(stock(g, item.id, wh1.id).onHand, '19');

    // 7. Cost fields redacted for Member role
    const memberG = Object.assign(Object.create(g), { actor: { ...g.actor, roleCode: 'Member' } });
    const redactedStock = redact(memberG, afterGrn);
    assert.equal('averageCost' in redactedStock, false);
    const redactedGrn = redact(memberG, grn);
    assert.equal('unitCost' in redactedGrn.lines[0], false);
});
