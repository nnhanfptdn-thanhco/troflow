import { DatabaseSync } from 'node:sqlite';
import {
  applyInvoicePayment,
  computeDashboardSummary,
  DEFAULT_PRICING_CONFIG,
  generateMonthlyInvoice,
} from '../core/billing.ts';
import { createSeedData, DEFAULT_BANK_CONFIG } from '../core/seed.ts';
import type {
  AuditLogEntry,
  BankConfig,
  DashboardSummary,
  Invoice,
  PricingConfig,
  Room,
  TariffMode,
  UserRole,
} from '../core/types.ts';

export class DuplicateInvoiceError extends Error {
  constructor(roomCode: string, billingMonth: string) {
    super(`Hóa đơn cho phòng ${roomCode} tháng ${billingMonth} đã tồn tại (chống xuất trùng Idempotency).`);
    this.name = 'DuplicateInvoiceError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export interface CreateRoomInput {
  code: string;
  floor: number;
  areaSqm: number;
  baseRentVnd: number;
  serviceFeeVnd: number;
  status: 'OCCUPIED' | 'VACANT' | 'MAINTENANCE';
  tenantName?: string | null;
  tenantPhone?: string | null;
  leaseStart?: string | null;
  leaseEnd?: string | null;
  lastElectricKwh?: number;
  lastWaterM3?: number;
}

export interface GenerateInvoiceInput {
  roomId: string;
  billingMonth: string;
  tariffMode: TariffMode;
  newElectric: number;
  newWater: number;
  dueDate?: string;
}

export class TroFlowStore {
  private db: DatabaseSync;
  private bankConfig: BankConfig;
  private pricingConfig: PricingConfig;

  constructor(dbPath = ':memory:') {
    this.db = new DatabaseSync(dbPath);
    this.bankConfig = { ...DEFAULT_BANK_CONFIG };
    this.pricingConfig = { ...DEFAULT_PRICING_CONFIG, evnTiers: [...DEFAULT_PRICING_CONFIG.evnTiers] };
    this.initSchema();
    this.seedIfEmpty();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        floor INTEGER NOT NULL,
        area_sqm REAL NOT NULL,
        base_rent_vnd INTEGER NOT NULL,
        service_fee_vnd INTEGER NOT NULL,
        status TEXT NOT NULL,
        tenant_name TEXT,
        tenant_phone TEXT,
        lease_start TEXT,
        lease_end TEXT,
        last_electric_kwh INTEGER NOT NULL DEFAULT 0,
        last_water_m3 INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS invoices (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id),
        room_code TEXT NOT NULL,
        tenant_name TEXT NOT NULL,
        billing_month TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        tariff_mode TEXT NOT NULL,
        prev_electric INTEGER NOT NULL,
        new_electric INTEGER NOT NULL,
        electric_usage_kwh INTEGER NOT NULL,
        electric_breakdown_json TEXT NOT NULL,
        prev_water INTEGER NOT NULL,
        new_water INTEGER NOT NULL,
        water_usage_m3 INTEGER NOT NULL,
        rent_vnd INTEGER NOT NULL,
        electric_vnd INTEGER NOT NULL,
        water_vnd INTEGER NOT NULL,
        service_vnd INTEGER NOT NULL,
        total_vnd INTEGER NOT NULL,
        paid_vnd INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        transfer_memo TEXT NOT NULL,
        vietqr_json TEXT NOT NULL,
        due_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payments_json TEXT NOT NULL,
        UNIQUE(room_id, billing_month)
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        target_id TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  private seedIfEmpty(): void {
    const countRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM rooms').get() as { cnt: number };
    if (countRow.cnt > 0) return;

    const { rooms, invoices, auditLogs } = createSeedData(this.pricingConfig, this.bankConfig);

    const insertRoom = this.db.prepare(`
      INSERT INTO rooms (
        id, code, floor, area_sqm, base_rent_vnd, service_fee_vnd,
        status, tenant_name, tenant_phone, lease_start, lease_end,
        last_electric_kwh, last_water_m3
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const r of rooms) {
      insertRoom.run(
        r.id,
        r.code,
        r.floor,
        r.areaSqm,
        r.baseRentVnd,
        r.serviceFeeVnd,
        r.status,
        r.tenantName,
        r.tenantPhone,
        r.leaseStart,
        r.leaseEnd,
        r.lastElectricKwh,
        r.lastWaterM3
      );
    }

    const insertInv = this.db.prepare(`
      INSERT INTO invoices (
        id, room_id, room_code, tenant_name, billing_month, idempotency_key,
        tariff_mode, prev_electric, new_electric, electric_usage_kwh, electric_breakdown_json,
        prev_water, new_water, water_usage_m3, rent_vnd, electric_vnd, water_vnd,
        service_vnd, total_vnd, paid_vnd, status, transfer_memo, vietqr_json,
        due_date, created_at, payments_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const inv of invoices) {
      this.runInsertInvoice(insertInv, inv);
    }

    const insertLog = this.db.prepare(`
      INSERT INTO audit_logs (id, actor_role, action, target_id, detail, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const log of auditLogs) {
      insertLog.run(log.id, log.actorRole, log.action, log.targetId, log.detail, log.createdAt);
    }
  }

  private runInsertInvoice(stmt: ReturnType<DatabaseSync['prepare']>, inv: Invoice): void {
    stmt.run(
      inv.id,
      inv.roomId,
      inv.roomCode,
      inv.tenantName,
      inv.billingMonth,
      inv.idempotencyKey,
      inv.tariffMode,
      inv.prevElectric,
      inv.newElectric,
      inv.electricUsageKwh,
      JSON.stringify(inv.electricBreakdown),
      inv.prevWater,
      inv.newWater,
      inv.waterUsageM3,
      inv.rentVnd,
      inv.electricVnd,
      inv.waterVnd,
      inv.serviceVnd,
      inv.totalVnd,
      inv.paidVnd,
      inv.status,
      inv.transferMemo,
      JSON.stringify(inv.vietQr),
      inv.dueDate,
      inv.createdAt,
      JSON.stringify(inv.payments)
    );
  }

  private mapRoom(row: Record<string, unknown>): Room {
    return {
      id: String(row.id),
      code: String(row.code),
      floor: Number(row.floor),
      areaSqm: Number(row.area_sqm),
      baseRentVnd: Number(row.base_rent_vnd),
      serviceFeeVnd: Number(row.service_fee_vnd),
      status: String(row.status) as Room['status'],
      tenantName: row.tenant_name ? String(row.tenant_name) : null,
      tenantPhone: row.tenant_phone ? String(row.tenant_phone) : null,
      leaseStart: row.lease_start ? String(row.lease_start) : null,
      leaseEnd: row.lease_end ? String(row.lease_end) : null,
      lastElectricKwh: Number(row.last_electric_kwh),
      lastWaterM3: Number(row.last_water_m3),
    };
  }

  private mapInvoice(row: Record<string, unknown>): Invoice {
    return {
      id: String(row.id),
      roomId: String(row.room_id),
      roomCode: String(row.room_code),
      tenantName: String(row.tenant_name),
      billingMonth: String(row.billing_month),
      idempotencyKey: String(row.idempotency_key),
      tariffMode: String(row.tariff_mode) as TariffMode,
      prevElectric: Number(row.prev_electric),
      newElectric: Number(row.new_electric),
      electricUsageKwh: Number(row.electric_usage_kwh),
      electricBreakdown: JSON.parse(String(row.electric_breakdown_json)),
      prevWater: Number(row.prev_water),
      newWater: Number(row.new_water),
      waterUsageM3: Number(row.water_usage_m3),
      rentVnd: Number(row.rent_vnd),
      electricVnd: Number(row.electric_vnd),
      waterVnd: Number(row.water_vnd),
      serviceVnd: Number(row.service_vnd),
      totalVnd: Number(row.total_vnd),
      paidVnd: Number(row.paid_vnd),
      status: String(row.status) as Invoice['status'],
      transferMemo: String(row.transfer_memo),
      vietQr: JSON.parse(String(row.vietqr_json)),
      dueDate: String(row.due_date),
      createdAt: String(row.created_at),
      payments: JSON.parse(String(row.payments_json)),
    };
  }

  getRooms(roomFilterId?: string): Room[] {
    if (roomFilterId) {
      const rows = this.db
        .prepare('SELECT * FROM rooms WHERE id = ? ORDER BY code ASC')
        .all(roomFilterId) as Record<string, unknown>[];
      return rows.map((r) => this.mapRoom(r));
    }
    const rows = this.db.prepare('SELECT * FROM rooms ORDER BY code ASC').all() as Record<string, unknown>[];
    return rows.map((r) => this.mapRoom(r));
  }

  getRoomById(roomId: string): Room | null {
    const row = this.db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapRoom(row) : null;
  }

  createRoom(input: CreateRoomInput): Room {
    const code = input.code.trim().toUpperCase();
    const id = `room-${code.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const existing = this.db.prepare('SELECT id FROM rooms WHERE code = ?').get(code);
    if (existing) {
      throw new ValidationError(`Mã phòng ${code} đã tồn tại.`);
    }

    const room: Room = {
      id,
      code,
      floor: input.floor,
      areaSqm: input.areaSqm,
      baseRentVnd: input.baseRentVnd,
      serviceFeeVnd: input.serviceFeeVnd,
      status: input.status,
      tenantName: input.status === 'OCCUPIED' ? input.tenantName || null : null,
      tenantPhone: input.status === 'OCCUPIED' ? input.tenantPhone || null : null,
      leaseStart: input.status === 'OCCUPIED' ? input.leaseStart || null : null,
      leaseEnd: input.status === 'OCCUPIED' ? input.leaseEnd || null : null,
      lastElectricKwh: input.lastElectricKwh ?? 0,
      lastWaterM3: input.lastWaterM3 ?? 0,
    };

    this.db
      .prepare(
        `INSERT INTO rooms (
          id, code, floor, area_sqm, base_rent_vnd, service_fee_vnd,
          status, tenant_name, tenant_phone, lease_start, lease_end,
          last_electric_kwh, last_water_m3
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        room.id,
        room.code,
        room.floor,
        room.areaSqm,
        room.baseRentVnd,
        room.serviceFeeVnd,
        room.status,
        room.tenantName,
        room.tenantPhone,
        room.leaseStart,
        room.leaseEnd,
        room.lastElectricKwh,
        room.lastWaterM3
      );

    this.appendAuditLog('LANDLORD', 'ROOM_CREATED', room.id, `Tạo phòng ${room.code}.`);
    return room;
  }

  getInvoices(roomFilterId?: string): Invoice[] {
    if (roomFilterId) {
      const rows = this.db
        .prepare('SELECT * FROM invoices WHERE room_id = ? ORDER BY billing_month DESC, created_at DESC')
        .all(roomFilterId) as Record<string, unknown>[];
      return rows.map((r) => this.mapInvoice(r));
    }
    const rows = this.db
      .prepare('SELECT * FROM invoices ORDER BY billing_month DESC, created_at DESC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapInvoice(r));
  }

  generateInvoice(input: GenerateInvoiceInput): Invoice {
    const room = this.getRoomById(input.roomId);
    if (!room) {
      throw new NotFoundError(`Không tìm thấy phòng ${input.roomId}.`);
    }

    const existing = this.db
      .prepare('SELECT id FROM invoices WHERE room_id = ? AND billing_month = ?')
      .get(room.id, input.billingMonth);
    if (existing) {
      throw new DuplicateInvoiceError(room.code, input.billingMonth);
    }

    let invoice: Invoice;
    try {
      invoice = generateMonthlyInvoice({
        id: `inv-${room.code.toLowerCase()}-${input.billingMonth}`,
        room,
        billingMonth: input.billingMonth,
        tariffMode: input.tariffMode,
        newElectric: input.newElectric,
        newWater: input.newWater,
        pricing: this.pricingConfig,
        bankConfig: this.bankConfig,
        dueDate: input.dueDate || `${input.billingMonth}-05`,
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      throw new ValidationError((err as Error).message);
    }

    this.db.exec('BEGIN');
    try {
      const stmt = this.db.prepare(`
        INSERT INTO invoices (
          id, room_id, room_code, tenant_name, billing_month, idempotency_key,
          tariff_mode, prev_electric, new_electric, electric_usage_kwh, electric_breakdown_json,
          prev_water, new_water, water_usage_m3, rent_vnd, electric_vnd, water_vnd,
          service_vnd, total_vnd, paid_vnd, status, transfer_memo, vietqr_json,
          due_date, created_at, payments_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      this.runInsertInvoice(stmt, invoice);

      this.db
        .prepare('UPDATE rooms SET last_electric_kwh = ?, last_water_m3 = ? WHERE id = ?')
        .run(input.newElectric, input.newWater, room.id);

      this.appendAuditLog(
        'LANDLORD',
        'INVOICE_GENERATED',
        invoice.id,
        `Lập hóa đơn ${invoice.billingMonth} cho phòng ${room.code} (${invoice.totalVnd.toLocaleString('vi-VN')} đ).`
      );
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      const msg = (err as Error).message || '';
      if (msg.includes('UNIQUE constraint failed')) {
        throw new DuplicateInvoiceError(room.code, input.billingMonth);
      }
      throw err;
    }

    return invoice;
  }

  recordPayment(invoiceId: string, amountVnd: number, note: string): Invoice {
    const row = this.db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      throw new NotFoundError(`Không tìm thấy hóa đơn ${invoiceId}.`);
    }
    const existing = this.mapInvoice(row);

    let updated: Invoice;
    try {
      updated = applyInvoicePayment(
        existing,
        amountVnd,
        note,
        new Date().toISOString(),
        `pay-${Date.now()}`,
        this.bankConfig
      );
    } catch (err) {
      throw new ValidationError((err as Error).message);
    }

    this.db
      .prepare('UPDATE invoices SET paid_vnd = ?, status = ?, vietqr_json = ?, payments_json = ? WHERE id = ?')
      .run(
        updated.paidVnd,
        updated.status,
        JSON.stringify(updated.vietQr),
        JSON.stringify(updated.payments),
        updated.id
      );

    this.appendAuditLog(
      'LANDLORD',
      'PAYMENT_RECORDED',
      updated.id,
      `Ghi nhận ${amountVnd.toLocaleString('vi-VN')} đ cho phòng ${updated.roomCode} (${updated.status}).`
    );

    return updated;
  }

  getSummary(): DashboardSummary {
    return computeDashboardSummary(this.getRooms(), this.getInvoices());
  }

  getAuditLogs(): AuditLogEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 50')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      actorRole: String(r.actor_role) as UserRole,
      action: String(r.action),
      targetId: String(r.target_id),
      detail: String(r.detail),
      createdAt: String(r.created_at),
    }));
  }

  private appendAuditLog(actorRole: UserRole, action: string, targetId: string, detail: string): void {
    this.db
      .prepare(
        'INSERT INTO audit_logs (id, actor_role, action, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(`log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, actorRole, action, targetId, detail, new Date().toISOString());
  }

  close(): void {
    this.db.close();
  }
}
