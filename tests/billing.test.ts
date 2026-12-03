import { describe, expect, it } from 'vitest';
import {
  applyInvoicePayment,
  buildInvoiceIdempotencyKey,
  calculateElectricityCost,
  computeDashboardSummary,
  DEFAULT_PRICING_CONFIG,
  generateMonthlyInvoice,
  validateMeterReadings,
} from '../src/core/billing.ts';
import { createSeedData, DEFAULT_BANK_CONFIG } from '../src/core/seed.ts';

describe('validateMeterReadings', () => {
  it('accepts valid monotonic increases', () => {
    const res = validateMeterReadings(1420, 1555, 118, 126);
    expect(res.valid).toBe(true);
    expect(res.electricUsageKwh).toBe(135);
    expect(res.waterUsageM3).toBe(8);
  });

  it('rejects negative readings and regressive electric/water meters', () => {
    expect(validateMeterReadings(-1, 10, 0, 5).valid).toBe(false);
    expect(validateMeterReadings(200, 195, 10, 15).valid).toBe(false);
    expect(validateMeterReadings(200, 210, 20, 18).valid).toBe(false);
  });
});

describe('calculateElectricityCost', () => {
  it('computes flat boarding-house electricity rate accurately', () => {
    const res = calculateElectricityCost(120, 'FLAT', DEFAULT_PRICING_CONFIG);
    expect(res.totalVnd).toBe(456000);
    expect(res.breakdown).toHaveLength(1);
    expect(res.breakdown[0]?.kwh).toBe(120);
  });

  it('computes EVN 6-tier progressive tariff across 3 tiers (135 kWh)', () => {
    const res = calculateElectricityCost(135, 'EVN_TIERED', DEFAULT_PRICING_CONFIG);
    expect(res.breakdown).toHaveLength(3);
    expect(res.totalVnd).toBe(50 * 1893 + 50 * 1956 + 35 * 2271);
  });

  it('computes EVN 6-tier progressive tariff across all 6 tiers (450 kWh)', () => {
    const res = calculateElectricityCost(450, 'EVN_TIERED', DEFAULT_PRICING_CONFIG);
    expect(res.breakdown).toHaveLength(6);
    expect(res.totalVnd).toBe(1190350);
  });
});

describe('invoice generation, idempotency key & payment ledger', () => {
  it('builds deterministic idempotency key per room and month', () => {
    expect(buildInvoiceIdempotencyKey('room-p201', '2026-12')).toBe('room-p201::2026-12');
  });

  it('prevents generating invoices for vacant rooms', () => {
    const { rooms } = createSeedData();
    const vacant = rooms.find((r) => r.status === 'VACANT');
    expect(vacant).toBeDefined();
    expect(() =>
      generateMonthlyInvoice({
        id: 'inv-vacant',
        room: vacant!,
        billingMonth: '2026-12',
        tariffMode: 'FLAT',
        newElectric: vacant!.lastElectricKwh + 10,
        newWater: vacant!.lastWaterM3 + 1,
        pricing: DEFAULT_PRICING_CONFIG,
        bankConfig: DEFAULT_BANK_CONFIG,
        dueDate: '2026-12-05',
        createdAt: '2026-12-03T10:00:00Z',
      })
    ).toThrow();
  });

  it('handles partial and full payments and refreshes VietQR remaining amount', () => {
    const { rooms } = createSeedData();
    const room = rooms.find((r) => r.code === 'P101')!;
    const inv = generateMonthlyInvoice({
      id: 'inv-p101-test',
      room,
      billingMonth: '2026-12',
      tariffMode: 'FLAT',
      newElectric: room.lastElectricKwh + 100,
      newWater: room.lastWaterM3 + 5,
      pricing: DEFAULT_PRICING_CONFIG,
      bankConfig: DEFAULT_BANK_CONFIG,
      dueDate: '2026-12-05',
      createdAt: '2026-12-03T10:00:00Z',
    });

    const partial = applyInvoicePayment(
      inv,
      1000000,
      'Đợt 1',
      '2026-12-04T09:00:00Z',
      'pay-a',
      DEFAULT_BANK_CONFIG
    );
    expect(partial.status).toBe('PARTIAL');
    expect(partial.paidVnd).toBe(1000000);
    expect(partial.vietQr.amountVnd).toBe(inv.totalVnd - 1000000);

    expect(() =>
      applyInvoicePayment(
        partial,
        inv.totalVnd,
        'Quá số nợ',
        '2026-12-05T09:00:00Z',
        'pay-bad',
        DEFAULT_BANK_CONFIG
      )
    ).toThrow();

    const paid = applyInvoicePayment(
      partial,
      inv.totalVnd - 1000000,
      'Thanh toán phần còn lại',
      '2026-12-05T09:00:00Z',
      'pay-b',
      DEFAULT_BANK_CONFIG
    );
    expect(paid.status).toBe('PAID');
    expect(paid.paidVnd).toBe(inv.totalVnd);
    expect(paid.payments).toHaveLength(2);
  });

  it('computes accurate dashboard summary from seed data', () => {
    const { rooms, invoices } = createSeedData();
    const summary = computeDashboardSummary(rooms, invoices);
    expect(summary.totalRooms).toBe(6);
    expect(summary.occupiedRooms).toBe(4);
    expect(summary.overdueCount).toBe(1);
    expect(summary.totalCollectedVnd + summary.totalOutstandingVnd).toBe(summary.totalBilledVnd);
  });
});
