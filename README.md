# Grid CRM backend

NestJS + TypeScript API with Prisma and MySQL. The included API catalog describes 300 routes. This is a backend package; the frontend ZIP remains separate and needs its local/mock data calls replaced with API calls.

## Requirements

- Node.js 24.15+ (or 22.22.2+) and npm
- MySQL 8.4 (or Docker Compose for the included local database)

## Local setup

1. Run `npm ci`.
2. Copy `.env.example` to `.env`.
3. Set `DATABASE_URL` to your MySQL connection URL. For the supplied Compose database, set `MYSQL_PASSWORD` and `MYSQL_ROOT_PASSWORD`, and put the same user password in `DATABASE_URL`. URL-encode special characters in the URL password.
4. Set `ADMIN_EMAIL` and an `ADMIN_PASSWORD` of at least 8 characters. Quoted dotenv values are supported; an `ADMIN_PASSWORD` already set in the process environment takes precedence over the value in `.env`.
5. Generate `SETTINGS_ENCRYPTION_KEY` with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` and put the output in `.env`. Retain this key to decrypt configured provider credentials.
6. If using the included database, run `docker compose up -d mysql` and wait for it to become healthy.
7. Run `npm run db:migrate`, then `npm run db:seed`.
8. Run `npm run build`, then `npm start`. For development use `npm run dev`.

Default address: http://127.0.0.1:4000. Interactive API docs: http://127.0.0.1:4000/api/docs. Health routes: `/api/v1/health/live` and `/api/v1/health/ready`.

The seed creates the initial organisation, administrator and sample configuration. Review pricing, leave policies, office details and reporting times before business use. It does not create customer transactions or reset an existing administrator password.

## Frontend integration

Use `/api/v1` as the API prefix. Login with `POST /api/v1/auth/login` and JSON `{ "email": "...", "password": "..." }`. Use `credentials: 'include'` on browser requests. Read `data.csrfToken` from the login response and send it as `X-CSRF-Token` on subsequent writes. Set `CORS_ORIGINS` to the exact frontend origin(s), comma separated. Most responses wrap output in `data`; inspect the catalog and Swagger for operation-specific fields. Versioned changes need the current record version.

Example:

```js
const response = await fetch('http://localhost:4000/api/v1/auth/login', {
  method: 'POST', credentials: 'include',
  headers: {'Content-Type': 'application/json'},
  body: JSON.stringify({email, password})
});
const payload = await response.json();
if (!response.ok) throw new Error(payload.error?.message || 'Login failed');
const csrfToken = payload.data.csrfToken;
```

Use one hostname consistently (for example `localhost`) for the frontend and API during local cookie testing.

## Included features

Session authentication, password hashing and reset flows, role and record access checks, configurable masters, leads and follow-ups, proposal calculations, tasks, people and attendance, leave workflows, inventory, vendors and purchasing, reports, imports/exports, uploads, audit and background notification jobs. See `docs/Grid-Backend-API-Catalog.md` and its JSON counterpart for the route contract. Provider email/WhatsApp delivery requires your own credentials and channel settings; it is not activated merely by installing this package.

## Verification and limits

At packaging: `npm test` passed 505 tests, including HTTP integration using an in-memory Prisma test double; `npm run build` passed. Route coverage checks confirm all 300 catalog method/path pairs have controller routes. Route registration does not prove every business scenario works.

A fresh database migration/seed and all 300 catalog routes were exercised against MariaDB 11.8.9. The built frontend was also tested through its same-origin proxy with JSDOM; see the integrated package test report. External email and WhatsApp delivery were not exercised. Run these checks against a disposable database and your configured providers before deployment. All 300 route fixtures reached successful responses in the final matrix. Internal engine fallbacks remain for dispatcher-owned paths; those paths are handled before the engine in HTTP requests. A successful fixture per route does not establish exhaustive business-scenario coverage.

The current storage layer loads organisation resources into memory per transaction and serialises organisation writes. Benchmark with your expected data volume before scaling. Uploaded files use local disk; preserve `UPLOAD_DIRECTORY` on a persistent volume. This package has not undergone a production security review. Use HTTPS, protect secrets, set production configuration and review permissions before exposing a deployment.

## Commands

- `npm test`: automated contracts, HTTP integration, workflow and worker checks
- `npm run build`: generate Prisma client and compile
- `npm run db:validate`: validate Prisma schema
- `npm run db:migrate`: deploy checked-in migrations
- `npm run db:seed`: initialise an administrator and configuration
- `npm run api:generate`: regenerate controllers from the catalog

Source code, lockfile, schema, migration, tests, catalog and supporting assets are included. Dependencies, compiled output, real credentials and runtime uploads are excluded from the ZIP.
