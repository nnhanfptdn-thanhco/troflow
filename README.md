# TroFlow

**Live Demo:** **[nnhanfptdn-thanhco.github.io/troflow](https://nnhanfptdn-thanhco.github.io/troflow/)**

Full-stack boarding-house (nhà trọ) management, monthly utility billing (supporting both flat landlord tariffs and Vietnam EVN 6-tier progressive electricity), and offline EMVCo NAPAS 247 **VietQR** invoice generation system.

## Key Engineering Highlights

- **Idempotent Monthly Invoicing:** Enforces a composite `UNIQUE (room_id, billing_month)` database constraint and deterministic `idempotencyKey` (`roomId::YYYY-MM`) so double-clicks or retry storms return `409 Conflict` instead of issuing duplicate rent bills.
- **Offline EMVCo NAPAS 247 VietQR Encoder (`src/core/vietqr.ts`):** Builds standard TLV payloads (`00`, `01`, `38` with NAPAS AID `A000000727`, `53=704` VND, `54` amount, `58=VN`, `62` ASCII-normalized memo) with verified **CRC-16/CCITT-FALSE** Tag `63` checksum and renders scannable QR images completely offline via `qrcode`.
- **Dual Electricity Tariff Engine (`src/core/billing.ts`):** Calculates both fixed per-kWh boarding-house rates and Vietnam EVN 6-tier residential progressive rates (`0-50`, `51-100`, `101-200`, `201-300`, `301-400`, `401+` kWh) with itemized tier breakdowns and monotonic meter validation (`new >= prev`).
- **Role-Based Access Control (RBAC) & SQLite/PostgreSQL:** Hono REST API protected by signed HMAC-SHA256 Bearer tokens isolating `TENANT` users strictly to their assigned room while restricting room creation, billing, dashboard metrics, and payment recording to `LANDLORD`. Includes native `node:sqlite` (`DatabaseSync`) runtime and production PostgreSQL DDL (`db/schema.sql`).
- **Docker & CI/CD:** Multi-stage Node 24 `Dockerfile`, `docker-compose.yml` with PostgreSQL healthcheck, GitHub Actions CI (`typecheck` + `vitest` + `vite build`), and automated GitHub Pages Live Demo deployment.

## Architecture & Tech Stack

- **Frontend Live Demo:** React 19, TypeScript, Vite, CSS design tokens, offline `qrcode` generator
- **Backend API:** Node.js 24, Hono, Zod v4 validation, HMAC-SHA256 auth (`src/server/auth.ts`), OpenAPI 3.1 spec (`/api/openapi.json`)
- **Database:** `node:sqlite` (`DatabaseSync`) for zero-setup execution + PostgreSQL schema (`db/schema.sql`)
- **Testing & CI:** Vitest (`tests/billing.test.ts`, `tests/vietqr.test.ts`, `tests/api.test.ts`) + GitHub Actions

## API Endpoints

- `GET /api/health` - Service health status
- `GET /api/openapi.json` - OpenAPI 3.1 JSON specification
- `POST /api/auth/login` - Issue HMAC Bearer token (`LANDLORD` or `TENANT`)
- `GET /api/dashboard/summary` - Occupancy & revenue KPIs + audit logs (`LANDLORD` only)
- `GET /api/rooms` | `POST /api/rooms` - Room inventory & lease management
- `GET /api/invoices` - Role-scoped invoices with VietQR payload
- `POST /api/invoices/generate` - Meter validation + idempotent invoice generation (`409` on duplicates)
- `POST /api/invoices/:id/payments` - Partial/full payment ledger update (`UNPAID -> PARTIAL -> PAID`)

## Local Development

```bash
npm install
npm run typecheck
npm test
```

Run frontend and API server locally in two terminals:

```bash
npm run dev:api
npm run dev:web
```

Or run via Docker Compose:

```bash
docker compose up --build
```
