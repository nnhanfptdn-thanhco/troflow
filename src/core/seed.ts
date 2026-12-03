import { applyInvoicePayment, DEFAULT_PRICING_CONFIG, generateMonthlyInvoice } from './billing.ts';
import type { AuditLogEntry, BankConfig, Invoice, PricingConfig, Room } from './types.ts';

export const DEFAULT_BANK_CONFIG: BankConfig = {
  bankBin: '970422',
  bankShortName: 'MB Bank',
  accountNumber: '0905123456',
  accountHolder: 'TRUONG NAM NHAN (DEMO)',
};

export function createInitialRooms(): Room[] {
  return [
    {
      id: 'room-p101',
      code: 'P101',
      floor: 1,
      areaSqm: 22,
      baseRentVnd: 2600000,
      serviceFeeVnd: 150000,
      status: 'OCCUPIED',
      tenantName: 'Nguyễn Minh Khoa',
      tenantPhone: '0905 112 340',
      leaseStart: '2026-06-01',
      leaseEnd: '2027-06-01',
      lastElectricKwh: 1420,
      lastWaterM3: 118,
    },
    {
      id: 'room-p102',
      code: 'P102',
      floor: 1,
      areaSqm: 24,
      baseRentVnd: 2800000,
      serviceFeeVnd: 150000,
      status: 'VACANT',
      tenantName: null,
      tenantPhone: null,
      leaseStart: null,
      leaseEnd: null,
      lastElectricKwh: 890,
      lastWaterM3: 64,
    },
    {
      id: 'room-p201',
      code: 'P201',
      floor: 2,
      areaSqm: 25,
      baseRentVnd: 3000000,
      serviceFeeVnd: 150000,
      status: 'OCCUPIED',
      tenantName: 'Trần Thảo Vy',
      tenantPhone: '0935 884 219',
      leaseStart: '2026-08-15',
      leaseEnd: '2027-08-15',
      lastElectricKwh: 2150,
      lastWaterM3: 176,
    },
    {
      id: 'room-p202',
      code: 'P202',
      floor: 2,
      areaSqm: 25,
      baseRentVnd: 3000000,
      serviceFeeVnd: 150000,
      status: 'OCCUPIED',
      tenantName: 'Lê Hoàng Nam',
      tenantPhone: '0914 550 772',
      leaseStart: '2026-01-10',
      leaseEnd: '2026-12-25',
      lastElectricKwh: 1845,
      lastWaterM3: 142,
    },
    {
      id: 'room-p301',
      code: 'P301',
      floor: 3,
      areaSqm: 28,
      baseRentVnd: 3300000,
      serviceFeeVnd: 180000,
      status: 'OCCUPIED',
      tenantName: 'Phạm Gia Huy',
      tenantPhone: '0978 331 095',
      leaseStart: '2026-09-01',
      leaseEnd: '2027-09-01',
      lastElectricKwh: 1120,
      lastWaterM3: 95,
    },
    {
      id: 'room-p302',
      code: 'P302',
      floor: 3,
      areaSqm: 24,
      baseRentVnd: 2900000,
      serviceFeeVnd: 150000,
      status: 'MAINTENANCE',
      tenantName: null,
      tenantPhone: null,
      leaseStart: null,
      leaseEnd: null,
      lastElectricKwh: 740,
      lastWaterM3: 52,
    },
  ];
}

export function createSeedData(
  pricing: PricingConfig = DEFAULT_PRICING_CONFIG,
  bankConfig: BankConfig = DEFAULT_BANK_CONFIG
): {
  rooms: Room[];
  invoices: Invoice[];
  auditLogs: AuditLogEntry[];
} {
  const rooms = createInitialRooms();

  const p101Room: Room = { ...rooms[0], lastElectricKwh: 1320, lastWaterM3: 110 };
  let invP101 = generateMonthlyInvoice({
    id: 'inv-p101-2026-11',
    room: p101Room,
    billingMonth: '2026-11',
    tariffMode: 'FLAT',
    newElectric: 1420,
    newWater: 118,
    pricing,
    bankConfig,
    dueDate: '2026-12-05',
    createdAt: '2026-11-30T09:00:00Z',
  });
  invP101 = applyInvoicePayment(
    invP101,
    invP101.totalVnd,
    'Chuyển khoản đủ tháng 11 qua VietQR',
    '2026-12-01T14:22:00Z',
    'pay-001',
    bankConfig
  );

  const p201Room: Room = { ...rooms[2], lastElectricKwh: 2015, lastWaterM3: 168 };
  let invP201 = generateMonthlyInvoice({
    id: 'inv-p201-2026-11',
    room: p201Room,
    billingMonth: '2026-11',
    tariffMode: 'EVN_TIERED',
    newElectric: 2150,
    newWater: 176,
    pricing,
    bankConfig,
    dueDate: '2026-12-05',
    createdAt: '2026-11-30T09:15:00Z',
  });
  invP201 = applyInvoicePayment(
    invP201,
    2000000,
    'Đặt cọc đợt 1 tiền phòng tháng 11',
    '2026-12-02T08:40:00Z',
    'pay-002',
    bankConfig
  );

  const p202Room: Room = { ...rooms[3], lastElectricKwh: 1730, lastWaterM3: 135 };
  const invP202 = generateMonthlyInvoice({
    id: 'inv-p202-2026-11',
    room: p202Room,
    billingMonth: '2026-11',
    tariffMode: 'FLAT',
    newElectric: 1845,
    newWater: 142,
    pricing,
    bankConfig,
    dueDate: '2026-12-01',
    createdAt: '2026-11-26T10:00:00Z',
    initialStatus: 'OVERDUE',
  });

  const p301Room: Room = { ...rooms[4], lastElectricKwh: 990, lastWaterM3: 88 };
  const invP301 = generateMonthlyInvoice({
    id: 'inv-p301-2026-11',
    room: p301Room,
    billingMonth: '2026-11',
    tariffMode: 'EVN_TIERED',
    newElectric: 1120,
    newWater: 95,
    pricing,
    bankConfig,
    dueDate: '2026-12-05',
    createdAt: '2026-11-30T11:10:00Z',
  });

  const auditLogs: AuditLogEntry[] = [
    {
      id: 'log-001',
      actorRole: 'LANDLORD',
      action: 'INVOICE_GENERATED',
      targetId: invP101.id,
      detail: 'Tạo hóa đơn tháng 2026-11 cho phòng P101 (cố định).',
      createdAt: '2026-11-30T09:00:00Z',
    },
    {
      id: 'log-002',
      actorRole: 'LANDLORD',
      action: 'PAYMENT_RECORDED',
      targetId: invP101.id,
      detail: `Xác nhận thu đủ ${invP101.totalVnd.toLocaleString('vi-VN')} đ cho phòng P101.`,
      createdAt: '2026-12-01T14:22:00Z',
    },
    {
      id: 'log-003',
      actorRole: 'LANDLORD',
      action: 'PAYMENT_RECORDED',
      targetId: invP201.id,
      detail: 'Xác nhận thu một phần 2.000.000 đ cho phòng P201.',
      createdAt: '2026-12-02T08:40:00Z',
    },
  ];

  return {
    rooms,
    invoices: [invP201, invP301, invP202, invP101],
    auditLogs,
  };
}
