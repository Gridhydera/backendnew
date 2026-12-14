import "dotenv/config";
import assert from "node:assert/strict";

const databaseName = process.env.GRID_VERIFY_DB_NAME;
if (!/^grid_calc_verify_[a-z0-9_]+$/i.test(databaseName || "")) {
  throw new Error("Set GRID_VERIFY_DB_NAME to a disposable grid_calc_verify_* schema.");
}
const databaseUrl = new URL(process.env.DATABASE_URL);
databaseUrl.pathname = `/${databaseName}`;
process.env.DATABASE_URL = databaseUrl.toString();
process.env.PORT = "4010";
process.env.HOST = "127.0.0.1";
process.env.RUN_WORKER = "false";
process.env.SETTINGS_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const { bootstrap } = await import("../src/main.ts");
const app = await bootstrap();
const base = "http://127.0.0.1:4010";
async function call(method, path, body, cookie = "", csrf = "") {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (csrf) headers["X-CSRF-Token"] = csrf;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(base + path, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data, cookie: response.headers.get("set-cookie") };
}
try {
  const login = await call("POST", "/api/v1/auth/login", {
    email: "admin@grid.local",
    password: "GridTestPassword2026",
  });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  const cookie = login.cookie?.split(";")[0];
  const csrf = login.data.data.csrfToken;
  const pick = async (type, code) => {
    const response = await call("GET", `/api/v1/masters/${type}`, undefined, cookie);
    assert.equal(response.status, 200, JSON.stringify(response.data));
    const rows = response.data.data?.items || response.data.data || [];
    const row = rows.find((item) => item.code === code);
    assert.ok(row, `Missing ${type} master ${code}`);
    return row.id;
  };
  const [leadTypeId, sourceId, fuelId, klUnitId] = await Promise.all([
    pick("lead-types", "ind"), pick("lead-sources", "inbound"),
    pick("fuels", "FO"), pick("units", "KL"),
  ]);
  const asOfDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const basis = await call("GET", `/api/v1/price-bases/effective?asOfDate=${asOfDate}`, undefined, cookie);
  assert.equal(basis.status, 200, JSON.stringify(basis.data));
  const common = { companyName: "Calculation HTTP verification", leadTypeId, sourceId, fuelId };
  const preview = await call("POST", "/api/v1/leads/estimate-preview", {
    ...common,
    dailyConsumption: "1.8",
    dailyConsumptionMax: "2.2",
    dailyUnitId: klUnitId,
    workingDaysPerMonth: "26",
  }, cookie, csrf);
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  const calculation = preview.data.data || preview.data;
  assert.equal(calculation.dailyConsumptionBase, 2000);
  assert.equal(calculation.monthlyConsumptionBase, 52000);
  assert.equal(calculation.monthlySavings, "486304.00");
  const expired = await call("POST", "/api/v1/leads/estimate-preview", {
    ...common, dailyConsumption: "1000", asOfDate: "2025-12-31",
  }, cookie, csrf);
  assert.equal(expired.status, 400, JSON.stringify(expired.data));
  assert.match(expired.data.error?.message || "", /No price basis covers/);
  const templatesResponse = await call("GET", "/api/v1/proposal-templates?page=1&pageSize=200", undefined, cookie);
  assert.equal(templatesResponse.status, 200, JSON.stringify(templatesResponse.data));
  const templates = templatesResponse.data.data?.items || templatesResponse.data.data || [];
  const template = templates.find((row) => row.active !== false) || templates[0];
  assert.ok(template, "A proposal template is required for the existing preview API.");
  const proposalResponse = await call("POST", "/api/v1/proposals/calculation-preview", {
    templateId: template.id,
    companyName: "Proposal calculation HTTP verification",
    fuelId,
    dailyConsumption: "1000",
    monthlyConsumption: "26000",
    consumptionUnitId: await pick("units", "L"),
    operatingHoursPerDay: "8",
    workingDaysPerMonth: "26",
    customerFuelPrice: "80",
    model: "epc",
  }, cookie, csrf);
  assert.equal(proposalResponse.status, 200, JSON.stringify(proposalResponse.data));
  const proposal = proposalResponse.data.data || proposalResponse.data;
  assert.equal(proposal.historicalPeriodsAvailable, 1);
  assert.equal(proposal.savingsComparison?.n, 1);
  assert.equal(proposal.pricingStatus, "incomplete");
  assert.equal(proposal.paybackMonths, null);
  const noCsrf = await call("POST", "/api/v1/leads/estimate-preview", {
    ...common, dailyConsumption: "1000",
  }, cookie);
  assert.equal(noCsrf.status, 401, JSON.stringify(noCsrf.data));
  console.log(JSON.stringify({
    status: "passed",
    database: databaseName,
    checks: [
      { name: "effective price basis and fuel-ID lookup", status: "passed" },
      { name: "1.8–2.2 KL/day range to 52,000 L/month", expected: "486304.00", actual: calculation.monthlySavings, status: "passed" },
      { name: "expired date has no fallback", status: "passed" },
      { name: "proposal preview reports one actual price period and leaves payback unavailable without priced BOQ", expectedPeriods: 1, actualPeriods: proposal.historicalPeriodsAvailable, averageMonthlySaving: proposal.savingsComparison?.avg, boqTotal: proposal.boq?.total ?? null, actualPaybackMonths: proposal.paybackMonths, status: "passed" },
      { name: "CSRF rejects authenticated write without token", actualStatus: noCsrf.status, status: "passed" },
    ],
  }, null, 2));
} finally {
  await app.close();
}
