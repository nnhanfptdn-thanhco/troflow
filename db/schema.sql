-- TroFlow PostgreSQL Production Schema
-- Supports normalized boarding-house room leases, utility meters, idempotent invoicing,
-- partial/full payments, and immutable audit logs.

CREATE TABLE IF NOT EXISTS buildings (
    id              VARCHAR(64) PRIMARY KEY,
    name            VARCHAR(120) NOT NULL,
    address         TEXT NOT NULL,
    bank_bin        VARCHAR(16) NOT NULL,
    bank_account    VARCHAR(40) NOT NULL,
    account_name    VARCHAR(120) NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rooms (
    id                  VARCHAR(64) PRIMARY KEY,
    building_id         VARCHAR(64) NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
    code                VARCHAR(24) NOT NULL UNIQUE,
    floor               INT NOT NULL CHECK (floor >= 0),
    area_sqm            NUMERIC(6, 2) NOT NULL CHECK (area_sqm > 0),
    base_rent_vnd       BIGINT NOT NULL CHECK (base_rent_vnd >= 0),
    service_fee_vnd     BIGINT NOT NULL DEFAULT 0 CHECK (service_fee_vnd >= 0),
    status              VARCHAR(16) NOT NULL CHECK (status IN ('OCCUPIED', 'VACANT', 'MAINTENANCE')),
    tenant_name         VARCHAR(120),
    tenant_phone        VARCHAR(32),
    lease_start         DATE,
    lease_end           DATE,
    last_electric_kwh   INT NOT NULL DEFAULT 0 CHECK (last_electric_kwh >= 0),
    last_water_m3       INT NOT NULL DEFAULT 0 CHECK (last_water_m3 >= 0),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invoices (
    id                  VARCHAR(64) PRIMARY KEY,
    room_id             VARCHAR(64) NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
    billing_month       CHAR(7) NOT NULL CHECK (billing_month ~ '^\d{4}-\d{2}$'),
    idempotency_key     VARCHAR(96) NOT NULL UNIQUE,
    tariff_mode         VARCHAR(16) NOT NULL CHECK (tariff_mode IN ('FLAT', 'EVN_TIERED')),
    prev_electric       INT NOT NULL CHECK (prev_electric >= 0),
    new_electric        INT NOT NULL CHECK (new_electric >= prev_electric),
    prev_water          INT NOT NULL CHECK (prev_water >= 0),
    new_water           INT NOT NULL CHECK (new_water >= prev_water),
    rent_vnd            BIGINT NOT NULL CHECK (rent_vnd >= 0),
    electric_vnd        BIGINT NOT NULL CHECK (electric_vnd >= 0),
    water_vnd           BIGINT NOT NULL CHECK (water_vnd >= 0),
    service_vnd         BIGINT NOT NULL CHECK (service_vnd >= 0),
    total_vnd           BIGINT NOT NULL CHECK (total_vnd >= 0),
    paid_vnd            BIGINT NOT NULL DEFAULT 0 CHECK (paid_vnd >= 0 AND paid_vnd <= total_vnd),
    status              VARCHAR(16) NOT NULL CHECK (status IN ('UNPAID', 'PARTIAL', 'PAID', 'OVERDUE')),
    transfer_memo       VARCHAR(64) NOT NULL,
    vietqr_payload      TEXT NOT NULL,
    due_date            DATE NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (room_id, billing_month)
);

CREATE INDEX IF NOT EXISTS idx_invoices_month_status ON invoices (billing_month, status);

CREATE TABLE IF NOT EXISTS payments (
    id              VARCHAR(64) PRIMARY KEY,
    invoice_id      VARCHAR(64) NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    amount_vnd      BIGINT NOT NULL CHECK (amount_vnd > 0),
    note            VARCHAR(240),
    paid_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments (invoice_id, paid_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
    id              VARCHAR(64) PRIMARY KEY,
    actor_role      VARCHAR(16) NOT NULL CHECK (actor_role IN ('LANDLORD', 'TENANT')),
    action          VARCHAR(64) NOT NULL,
    target_id       VARCHAR(64) NOT NULL,
    detail          TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
