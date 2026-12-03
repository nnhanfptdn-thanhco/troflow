export type UserRole = 'LANDLORD' | 'TENANT';

export type RoomStatus = 'OCCUPIED' | 'VACANT' | 'MAINTENANCE';

export type InvoiceStatus = 'UNPAID' | 'PARTIAL' | 'PAID' | 'OVERDUE';

export type TariffMode = 'FLAT' | 'EVN_TIERED';

export interface BankOption {
  bin: string;
  shortName: string;
  fullName: string;
}

export interface BankConfig {
  bankBin: string;
  bankShortName: string;
  accountNumber: string;
  accountHolder: string;
}

export interface EvnTierRate {
  label: string;
  limitKwh: number | null;
  priceVnd: number;
}

export interface PricingConfig {
  flatElectricVnd: number;
  waterVndPerM3: number;
  evnTiers: EvnTierRate[];
}

export interface Room {
  id: string;
  code: string;
  floor: number;
  areaSqm: number;
  baseRentVnd: number;
  serviceFeeVnd: number;
  status: RoomStatus;
  tenantName: string | null;
  tenantPhone: string | null;
  leaseStart: string | null;
  leaseEnd: string | null;
  lastElectricKwh: number;
  lastWaterM3: number;
}

export interface ElectricTierBreakdown {
  label: string;
  kwh: number;
  unitPriceVnd: number;
  subtotalVnd: number;
}

export interface ElectricCostResult {
  mode: TariffMode;
  totalKwh: number;
  totalVnd: number;
  breakdown: ElectricTierBreakdown[];
}

export interface PaymentRecord {
  id: string;
  amountVnd: number;
  note: string;
  paidAt: string;
}

export interface VietQrSegment {
  tag: string;
  name: string;
  value: string;
}

export interface VietQrResult {
  payload: string;
  crc16: string;
  bankBin: string;
  accountNumber: string;
  amountVnd: number;
  memo: string;
  segments: VietQrSegment[];
}

export interface Invoice {
  id: string;
  roomId: string;
  roomCode: string;
  tenantName: string;
  billingMonth: string;
  idempotencyKey: string;
  tariffMode: TariffMode;
  prevElectric: number;
  newElectric: number;
  electricUsageKwh: number;
  electricBreakdown: ElectricTierBreakdown[];
  prevWater: number;
  newWater: number;
  waterUsageM3: number;
  rentVnd: number;
  electricVnd: number;
  waterVnd: number;
  serviceVnd: number;
  totalVnd: number;
  paidVnd: number;
  status: InvoiceStatus;
  transferMemo: string;
  vietQr: VietQrResult;
  dueDate: string;
  createdAt: string;
  payments: PaymentRecord[];
}

export interface AuditLogEntry {
  id: string;
  actorRole: UserRole;
  action: string;
  targetId: string;
  detail: string;
  createdAt: string;
}

export interface DashboardSummary {
  totalRooms: number;
  occupiedRooms: number;
  vacantRooms: number;
  occupancyRate: number;
  totalBilledVnd: number;
  totalCollectedVnd: number;
  totalOutstandingVnd: number;
  overdueCount: number;
}
