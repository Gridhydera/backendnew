import "dotenv/config";
import mariadb from "mariadb";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { randomUUID } from "node:crypto";

// This creates one named verification schema and refuses to reuse an existing one.
const databaseName = `grid_calc_verify_${new Date().toISOString().slice(0, 10).replaceAll("-", "")}_${randomUUID().replaceAll("-", "").slice(0, 8)}`;
const databaseUrl = new URL(process.env.DATABASE_URL);
const connection = await mariadb.createConnection({
  host: databaseUrl.hostname,
  port: Number(databaseUrl.port || 3306),
  user: decodeURIComponent(databaseUrl.username),
  password: decodeURIComponent(databaseUrl.password),
  database: "mysql",
});
try {
  const existing = await connection.query("SHOW DATABASES LIKE ?", [databaseName]);
  if (existing.length) throw new Error("Disposable verification schema already exists; refusing to reuse it.");
  await connection.query(`CREATE DATABASE ${databaseName} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
} finally {
  await connection.end();
}

databaseUrl.pathname = `/${databaseName}`;
const env = {
  ...process.env,
  DATABASE_URL: databaseUrl.toString(),
  ADMIN_EMAIL: "admin@grid.local",
  ADMIN_PASSWORD: "GridTestPassword2026",
  SETTINGS_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  EMAIL_WEBHOOK_SECRET: "disposable-grid-email-webhook-secret",
  WHATSAPP_APP_SECRET: "disposable-grid-whatsapp-app-secret",
  GRID_VERIFY_DISPOSABLE: "true",
  NODE_ENV: "production",
  GRID_VERIFY_FRONTEND_DIR: "../newfe",
  UPLOAD_DIRECTORY: path.resolve("verification-calc-uploads"),
};

const commands = [
  ["migrate", ["node_modules/prisma/build/index.js", "migrate", "deploy"]],
  ["initial seed", ["--import", "tsx", "prisma/seed.ts"]],
  ["repeatable master seed", ["--import", "tsx", "prisma/seed-masters.ts"]],
  ["authenticated stack verification", ["--import", "tsx", "tools/verify-stack.ts"]],
];
for (const [label, args] of commands) {
  console.log(`Running ${label} against ${databaseName}...`);
  const result = spawnSync(process.execPath, args, { cwd: process.cwd(), env, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(`Verification passed against disposable schema ${databaseName}.`);
