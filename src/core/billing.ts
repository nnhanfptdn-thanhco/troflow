import type {
  BankConfig,
  DashboardSummary,
  ElectricCostResult,
  ElectricTierBreakdown,
  Invoice,
  InvoiceStatus,
  PaymentRecord,
  PricingConfig,
  Room,
  TariffMode,
} from './types.ts';
import { buildVietQrPayload } from './vietqr.ts';

export const DEFAULT_PRICING_CONFIG: PricingConfig = {
  flatElectricVnd: 3800,
  waterVndPerM3: 18000,
  evnTiers: [
    { label: 'Bậc 1 (0 đến 50 kWh)', limitKwh: 50, priceVnd: 1893 },
    { label: 'Bậc 2 (51 đến 100 kWh)', limitKwh: 50, priceVnd: 1956 },
    { label: 'Bậc 3 (101 đến 200 kWh)', limitKwh: 100, priceVnd: 2271 },
    { label: 'Bậc 4 (201 đến 300 kWh)', limitKwh: 100, priceVnd: 2860 },
    { label: 'Bậc 5 (301 đến 400 kWh)', limitKwh: 100, priceVnd: 3197 },
    { label: 'Bậc 6 (Từ 401 kWh trở lên)', limitKwh: null, priceVnd: 3302 },
  ],
};

export interface MeterValidationResult {
  valid: boolean;
  error?: string;
  electricUsageKwh: number;
  waterUsageM3: number;
}

export function validateMeterReadings(
  prevElectric: number,
  newElectric: number,
  prevWater: number,
  newWater: number
): MeterValidationResult {
  if (
    !Number.isFinite(prevElectric) ||
    !Number.isFinite(newElectric) ||
    !Number.isFinite(prevWater) ||
    !Number.isFinite(newWater)
  ) {
    return {
      valid: false,
      error: 'Chỉ số điện và nước phải là số hợp lệ.',
      electricUsageKwh: 0,
      waterUsageM3: 0,
    };
  }

  if (prevElectric < 0 || newElectric < 0 || prevWater < 0 || newWater < 0) {
    return {
      valid: false,
      error: 'Chỉ số công tơ điện và nước không được nhỏ hơn 0.',
      electricUsageKwh: 0,
      waterUsageM3: 0,
    };
  }

  if (newElectric < prevElectric) {
    return {
      valid: false,
      error: `Chỉ số điện mới (${newElectric}) không thể nhỏ hơn chỉ số cũ (${prevElectric}).`,
      electricUsageKwh: 0,
      waterUsageM3: 0,
    };
  }

  if (newWater < prevWater) {
    return {
      valid: false,
      error: `Chỉ số nước mới (${newWater}) không thể nhỏ hơn chỉ số cũ (${prevWater}).`,
      electricUsageKwh: 0,
      waterUsageM3: 0,
    };
  }

  return {
    valid: true,
    electricUsageKwh: Math.round(newElectric - prevElectric),
    waterUsageM3: Math.round(newWater - prevWater),
  };
}

export function calculateElectricityCost(
  usageKwh: number,
  mode: TariffMode,
  pricing: PricingConfig = DEFAULT_PRICING_CONFIG
): ElectricCostResult {
  const kwh = Math.max(0, Math.round(usageKwh));

  if (mode === 'FLAT') {
    const subtotalVnd = kwh * pricing.flatElectricVnd;
    return {
      mode,
      totalKwh: kwh,
      totalVnd: subtotalVnd,
      breakdown: [
        {
          label: `Giá điện cố định (${pricing.flatElectricVnd.toLocaleString('vi-VN')} đ/kWh)`,
          kwh,
          unitPriceVnd: pricing.flatElectricVnd,
          subtotalVnd,
        },
      ],
    };
  }

  let remaining = kwh;
  const breakdown: ElectricTierBreakdown[] = [];
  let totalVnd = 0;

  for (const tier of pricing.evnTiers) {
    if (remaining <= 0) break;
    const tierUsage = tier.limitKwh === null ? remaining : Math.min(remaining, tier.limitKwh);
    const subtotal = tierUsage * tier.priceVnd;
    breakdown.push({
      label: tier.label,
      kwh: tierUsage,
      unitPriceVnd: tier.priceVnd,
      subtotalVnd: subtotal,
    });
    totalVnd += subtotal;
    remaining -= tierUsage;
  }

  if (breakdown.length === 0) {
    breakdown.push({
      label: pricing.evnTiers[0].label,
      kwh: 0,
      unitPriceVnd: pricing.evnTiers[0].priceVnd,
      subtotalVnd: 0,
    });
  }

  return {
    mode,
    totalKwh: kwh,
    totalVnd,
    breakdown,
  };
}

export function buildInvoiceIdempotencyKey(roomId: string, billingMonth: string): string {
  return `${roomId.trim()}::${billingMonth.trim()}`;
}

export function buildTransferMemo(roomCode: string, billingMonth: string): string {
  const [year, month] = billingMonth.split('-');
  const compactMonth = month && year ? `T${month}${year}` : billingMonth.replace(/[^0-9]/g, '');
  return `TRO ${roomCode.toUpperCase()} ${compactMonth}`.trim();
}

export interface GenerateInvoiceParams {
  id: string;
  room: Room;
  billingMonth: string;
  tariffMode: TariffMode;
  newElectric: number;
  newWater: number;
  pricing: PricingConfig;
  bankConfig: BankConfig;
  dueDate: string;
  createdAt: string;
  initialStatus?: InvoiceStatus;
}

export function generateMonthlyInvoice(params: GenerateInvoiceParams): Invoice {
  const validation = validateMeterReadings(
    params.room.lastElectricKwh,
    params.newElectric,
    params.room.lastWaterM3,
    params.newWater
  );
  if (!validation.valid) {
    throw new Error(validation.error || 'Chỉ số điện nước không hợp lệ.');
  }

  if (params.room.status !== 'OCCUPIED' || !params.room.tenantName) {
    throw new Error(`Phòng ${params.room.code} hiện chưa có khách thuê để lập hóa đơn.`);
  }

  const electricCost = calculateElectricityCost(
    validation.electricUsageKwh,
    params.tariffMode,
    params.pricing
  );
  const waterVnd = validation.waterUsageM3 * params.pricing.waterVndPerM3;
  const rentVnd = params.room.baseRentVnd;
  const serviceVnd = params.room.serviceFeeVnd;
  const totalVnd = rentVnd + electricCost.totalVnd + waterVnd + serviceVnd;

  const transferMemo = buildTransferMemo(params.room.code, params.billingMonth);
  const vietQr = buildVietQrPayload({
    bankBin: params.bankConfig.bankBin,
    accountNumber: params.bankConfig.accountNumber,
    amountVnd: totalVnd,
    memo: transferMemo,
  });

  return {
    id: params.id,
    roomId: params.room.id,
    roomCode: params.room.code,
    tenantName: params.room.tenantName,
    billingMonth: params.billingMonth,
    idempotencyKey: buildInvoiceIdempotencyKey(params.room.id, params.billingMonth),
    tariffMode: params.tariffMode,
    prevElectric: params.room.lastElectricKwh,
    newElectric: params.newElectric,
    electricUsageKwh: validation.electricUsageKwh,
    electricBreakdown: electricCost.breakdown,
    prevWater: params.room.lastWaterM3,
    newWater: params.newWater,
    waterUsageM3: validation.waterUsageM3,
    rentVnd,
    electricVnd: electricCost.totalVnd,
    waterVnd,
    serviceVnd,
    totalVnd,
    paidVnd: 0,
    status: params.initialStatus || 'UNPAID',
    transferMemo,
    vietQr,
    dueDate: params.dueDate,
    createdAt: params.createdAt,
    payments: [],
  };
}

export function applyInvoicePayment(
  invoice: Invoice,
  amountVnd: number,
  note: string,
  paidAt: string,
  paymentId: string,
  bankConfig: BankConfig
): Invoice {
  const cleanAmount = Math.round(amountVnd);
  const remaining = invoice.totalVnd - invoice.paidVnd;

  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    throw new Error('Số tiền thanh toán phải lớn hơn 0 VND.');
  }

  if (cleanAmount > remaining) {
    throw new Error(
      `Số tiền thanh toán (${cleanAmount.toLocaleString('vi-VN')} đ) vượt quá công nợ còn lại (${remaining.toLocaleString('vi-VN')} đ).`
    );
  }

  const nextPaidVnd = invoice.paidVnd + cleanAmount;
  const nextRemaining = invoice.totalVnd - nextPaidVnd;
  const nextStatus: InvoiceStatus = nextRemaining === 0 ? 'PAID' : 'PARTIAL';

  const record: PaymentRecord = {
    id: paymentId,
    amountVnd: cleanAmount,
    note: note.trim() || 'Thanh toán chuyển khoản VietQR',
    paidAt,
  };

  const nextQr = buildVietQrPayload({
    bankBin: bankConfig.bankBin,
    accountNumber: bankConfig.accountNumber,
    amountVnd: nextRemaining,
    memo: invoice.transferMemo,
  });

  return {
    ...invoice,
    paidVnd: nextPaidVnd,
    status: nextStatus,
    vietQr: nextQr,
    payments: [...invoice.payments, record],
  };
}

export function computeDashboardSummary(rooms: Room[], invoices: Invoice[]): DashboardSummary {
  const totalRooms = rooms.length;
  const occupiedRooms = rooms.filter((r) => r.status === 'OCCUPIED').length;
  const vacantRooms = rooms.filter((r) => r.status === 'VACANT').length;
  const occupancyRate = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 100) : 0;

  let totalBilledVnd = 0;
  let totalCollectedVnd = 0;
  let overdueCount = 0;

  for (const inv of invoices) {
    totalBilledVnd += inv.totalVnd;
    totalCollectedVnd += inv.paidVnd;
    if (inv.status === 'OVERDUE') {
      overdueCount += 1;
    }
  }

  return {
    totalRooms,
    occupiedRooms,
    vacantRooms,
    occupancyRate,
    totalBilledVnd,
    totalCollectedVnd,
    totalOutstandingVnd: Math.max(0, totalBilledVnd - totalCollectedVnd),
    overdueCount,
  };
}
