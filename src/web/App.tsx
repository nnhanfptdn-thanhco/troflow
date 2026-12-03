import { useEffect, useMemo, useState } from 'react';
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
  Invoice,
  InvoiceStatus,
  PricingConfig,
  Room,
  RoomStatus,
  TariffMode,
  UserRole,
} from '../core/types.ts';
import { buildVietQrPayload, VIETQR_BANKS } from '../core/vietqr.ts';
import { MeterBillingPanel } from './components/MeterBillingPanel.tsx';
import { formatVnd, VietQrPanel } from './components/VietQrPanel.tsx';

type TabKey = 'rooms' | 'meter' | 'invoices' | 'settings';

interface PersistedState {
  rooms: Room[];
  invoices: Invoice[];
  bankConfig: BankConfig;
  pricing: PricingConfig;
  auditLogs: AuditLogEntry[];
}

const STORAGE_KEY = 'troflow_demo_state_v1';

const ROOM_STATUS_LABELS: Record<RoomStatus, string> = {
  OCCUPIED: 'Đang thuê',
  VACANT: 'Phòng trống',
  MAINTENANCE: 'Bảo trì',
};

const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  PAID: 'Đã thu đủ',
  PARTIAL: 'Thu một phần',
  UNPAID: 'Chưa thu',
  OVERDUE: 'Quá hạn',
};

function createFreshState(): PersistedState {
  const pricing: PricingConfig = {
    ...DEFAULT_PRICING_CONFIG,
    evnTiers: [...DEFAULT_PRICING_CONFIG.evnTiers],
  };
  const bankConfig: BankConfig = { ...DEFAULT_BANK_CONFIG };
  const seed = createSeedData(pricing, bankConfig);
  return {
    rooms: seed.rooms,
    invoices: seed.invoices,
    bankConfig,
    pricing,
    auditLogs: seed.auditLogs,
  };
}

function loadInitialState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createFreshState();
    const parsed = JSON.parse(raw) as PersistedState;
    if (Array.isArray(parsed.rooms) && Array.isArray(parsed.invoices) && parsed.bankConfig) {
      return parsed;
    }
  } catch {
    // Fallback to clean seed state if localStorage is unavailable or corrupted
  }
  return createFreshState();
}

export function App() {
  const [state, setState] = useState<PersistedState>(loadInitialState);
  const [activeTab, setActiveTab] = useState<TabKey>('rooms');
  const [role, setRole] = useState<UserRole>('LANDLORD');
  const tenantRoomId = 'room-p201';

  const [roomFilter, setRoomFilter] = useState<'ALL' | RoomStatus>('ALL');
  const [roomSearch, setRoomSearch] = useState<string>('');
  const [showAddRoom, setShowAddRoom] = useState<boolean>(false);

  const [newRoomCode, setNewRoomCode] = useState<string>('');
  const [newRoomFloor, setNewRoomFloor] = useState<string>('4');
  const [newRoomArea, setNewRoomArea] = useState<string>('24');
  const [newRoomRent, setNewRoomRent] = useState<string>('2900000');
  const [newRoomStatus, setNewRoomStatus] = useState<RoomStatus>('VACANT');
  const [newTenantName, setNewTenantName] = useState<string>('');
  const [newTenantPhone, setNewTenantPhone] = useState<string>('');
  const [roomFormError, setRoomFormError] = useState<string | null>(null);

  const [meterRoomId, setMeterRoomId] = useState<string>('room-p201');
  const [invoiceFilter, setInvoiceFilter] = useState<'ALL' | InvoiceStatus>('ALL');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(
    () => state.invoices[0]?.id || null
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota issues in restricted browser modes
    }
  }, [state]);

  const isLandlord = role === 'LANDLORD';

  const visibleRooms = useMemo(() => {
    const base = isLandlord
      ? state.rooms
      : state.rooms.filter((r) => r.id === tenantRoomId);
    return base.filter((room) => {
      const matchStatus = roomFilter === 'ALL' || room.status === roomFilter;
      const q = roomSearch.trim().toLowerCase();
      const matchSearch =
        !q ||
        room.code.toLowerCase().includes(q) ||
        (room.tenantName || '').toLowerCase().includes(q);
      return matchStatus && matchSearch;
    });
  }, [state.rooms, isLandlord, roomFilter, roomSearch]);

  const visibleInvoices = useMemo(() => {
    const base = isLandlord
      ? state.invoices
      : state.invoices.filter((inv) => inv.roomId === tenantRoomId);
    return base.filter((inv) => invoiceFilter === 'ALL' || inv.status === invoiceFilter);
  }, [state.invoices, isLandlord, invoiceFilter]);

  const activeInvoice = useMemo(() => {
    const found = visibleInvoices.find((i) => i.id === selectedInvoiceId);
    return found || visibleInvoices[0] || null;
  }, [visibleInvoices, selectedInvoiceId]);

  const summary = useMemo(
    () => computeDashboardSummary(state.rooms, state.invoices),
    [state.rooms, state.invoices]
  );

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  const handleRoleChange = (nextRole: UserRole) => {
    setRole(nextRole);
    setShowAddRoom(false);
    if (nextRole === 'TENANT' && activeTab === 'meter') {
      setActiveTab('invoices');
    }
  };

  const handleCreateRoom = (e: React.FormEvent) => {
    e.preventDefault();
    setRoomFormError(null);
    const cleanCode = newRoomCode.trim().toUpperCase();
    if (!cleanCode) {
      setRoomFormError('Vui lòng nhập mã phòng (ví dụ: P401).');
      return;
    }
    if (state.rooms.some((r) => r.code.toUpperCase() === cleanCode)) {
      setRoomFormError(`Mã phòng ${cleanCode} đã tồn tại trong hệ thống.`);
      return;
    }
    if (newRoomStatus === 'OCCUPIED' && !newTenantName.trim()) {
      setRoomFormError('Phòng đang thuê cần nhập tên khách thuê.');
      return;
    }

    const created: Room = {
      id: `room-${cleanCode.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
      code: cleanCode,
      floor: Math.max(0, Number(newRoomFloor) || 1),
      areaSqm: Math.max(8, Number(newRoomArea) || 20),
      baseRentVnd: Math.max(0, Number(newRoomRent) || 2500000),
      serviceFeeVnd: 150000,
      status: newRoomStatus,
      tenantName: newRoomStatus === 'OCCUPIED' ? newTenantName.trim() : null,
      tenantPhone: newRoomStatus === 'OCCUPIED' ? newTenantPhone.trim() || null : null,
      leaseStart: newRoomStatus === 'OCCUPIED' ? '2026-12-01' : null,
      leaseEnd: newRoomStatus === 'OCCUPIED' ? '2027-12-01' : null,
      lastElectricKwh: 0,
      lastWaterM3: 0,
    };

    const log: AuditLogEntry = {
      id: `log-${Date.now()}`,
      actorRole: 'LANDLORD',
      action: 'ROOM_CREATED',
      targetId: created.id,
      detail: `Thêm phòng ${created.code} (${ROOM_STATUS_LABELS[created.status]}).`,
      createdAt: new Date().toISOString(),
    };

    setState((prev) => ({
      ...prev,
      rooms: [...prev.rooms, created],
      auditLogs: [log, ...prev.auditLogs],
    }));
    setNewRoomCode('');
    setNewTenantName('');
    setNewTenantPhone('');
    setShowAddRoom(false);
    showToast(`Đã thêm phòng ${created.code}.`);
  };

  const handleGenerateInvoice = (input: {
    roomId: string;
    billingMonth: string;
    tariffMode: TariffMode;
    newElectric: number;
    newWater: number;
  }): { ok: boolean; error?: string; invoice?: Invoice } => {
    const room = state.rooms.find((r) => r.id === input.roomId);
    if (!room) {
      return { ok: false, error: 'Không tìm thấy phòng đã chọn.' };
    }

    const duplicate = state.invoices.some(
      (inv) => inv.roomId === room.id && inv.billingMonth === input.billingMonth
    );
    if (duplicate) {
      return {
        ok: false,
        error: `Hóa đơn phòng ${room.code} kỳ ${input.billingMonth} đã tồn tại (HTTP 409 Idempotency). Mở tab Hóa đơn & VietQR để xem phiếu thu.`,
      };
    }

    try {
      const invoice = generateMonthlyInvoice({
        id: `inv-${room.code.toLowerCase()}-${input.billingMonth}`,
        room,
        billingMonth: input.billingMonth,
        tariffMode: input.tariffMode,
        newElectric: input.newElectric,
        newWater: input.newWater,
        pricing: state.pricing,
        bankConfig: state.bankConfig,
        dueDate: `${input.billingMonth}-05`,
        createdAt: new Date().toISOString(),
      });

      const log: AuditLogEntry = {
        id: `log-${Date.now()}`,
        actorRole: 'LANDLORD',
        action: 'INVOICE_GENERATED',
        targetId: invoice.id,
        detail: `Xuất hóa đơn ${invoice.billingMonth} cho phòng ${room.code}: ${formatVnd(invoice.totalVnd)}.`,
        createdAt: new Date().toISOString(),
      };

      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.map((r) =>
          r.id === room.id
            ? { ...r, lastElectricKwh: input.newElectric, lastWaterM3: input.newWater }
            : r
        ),
        invoices: [invoice, ...prev.invoices],
        auditLogs: [log, ...prev.auditLogs],
      }));

      setSelectedInvoiceId(invoice.id);
      setInvoiceFilter('ALL');
      setActiveTab('invoices');
      showToast(`Đã lập hóa đơn ${invoice.billingMonth} cho phòng ${room.code} và tạo mã VietQR.`);
      return { ok: true, invoice };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  };

  const handleRecordPayment = (
    invoiceId: string,
    amountVnd: number,
    note: string
  ): string | null => {
    const target = state.invoices.find((i) => i.id === invoiceId);
    if (!target) return 'Không tìm thấy hóa đơn.';
    try {
      const updated = applyInvoicePayment(
        target,
        amountVnd,
        note,
        new Date().toISOString(),
        `pay-${Date.now()}`,
        state.bankConfig
      );
      const log: AuditLogEntry = {
        id: `log-${Date.now()}`,
        actorRole: 'LANDLORD',
        action: 'PAYMENT_RECORDED',
        targetId: updated.id,
        detail: `Thu ${formatVnd(amountVnd)} cho phòng ${updated.roomCode} (${INVOICE_STATUS_LABELS[updated.status]}).`,
        createdAt: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        invoices: prev.invoices.map((i) => (i.id === invoiceId ? updated : i)),
        auditLogs: [log, ...prev.auditLogs],
      }));
      return null;
    } catch (err) {
      return (err as Error).message;
    }
  };

  const handleUpdateConfig = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const bankBin = String(formData.get('bankBin') || DEFAULT_BANK_CONFIG.bankBin);
    const selectedBank = VIETQR_BANKS.find((b) => b.bin === bankBin) || VIETQR_BANKS[0];
    const nextBank: BankConfig = {
      bankBin: selectedBank.bin,
      bankShortName: selectedBank.shortName,
      accountNumber: String(formData.get('accountNumber') || DEFAULT_BANK_CONFIG.accountNumber).trim(),
      accountHolder: String(formData.get('accountHolder') || DEFAULT_BANK_CONFIG.accountHolder).trim(),
    };
    const nextPricing: PricingConfig = {
      ...state.pricing,
      flatElectricVnd: Math.max(500, Number(formData.get('flatElectricVnd')) || 3800),
      waterVndPerM3: Math.max(1000, Number(formData.get('waterVndPerM3')) || 18000),
    };

    const refreshedInvoices = state.invoices.map((inv) => {
      const remaining = Math.max(0, inv.totalVnd - inv.paidVnd);
      return {
        ...inv,
        vietQr: buildVietQrPayload({
          bankBin: nextBank.bankBin,
          accountNumber: nextBank.accountNumber,
          amountVnd: remaining,
          memo: inv.transferMemo,
        }),
      };
    });

    setState((prev) => ({
      ...prev,
      bankConfig: nextBank,
      pricing: nextPricing,
      invoices: refreshedInvoices,
    }));
    showToast('Đã cập nhật cấu hình ngân hàng VietQR và đơn giá.');
  };

  const handleResetDemo = () => {
    const fresh = createFreshState();
    setState(fresh);
    setSelectedInvoiceId(fresh.invoices[0]?.id || null);
    setRoomFilter('ALL');
    setInvoiceFilter('ALL');
    setRoomSearch('');
    showToast('Đã khôi phục toàn bộ dữ liệu mẫu ban đầu.');
  };

  const openMeterForRoom = (roomId: string) => {
    setMeterRoomId(roomId);
    setActiveTab('meter');
  };

  return (
    <div>
      <header className="app-header">
        <div className="container header-bar">
          <div className="brand-group">
            <span className="brand-mark">TroFlow</span>
            <span className="brand-sub">FPT City Đà Nẵng · Quản lý Trọ &amp; VietQR</span>
          </div>

          <nav className="segmented-group" role="tablist" aria-label="Điều hướng chức năng">
            <button
              type="button"
              role="tab"
              className="seg-btn"
              aria-selected={activeTab === 'rooms'}
              onClick={() => setActiveTab('rooms')}
            >
              Phòng &amp; Tổng quan
            </button>
            {isLandlord && (
              <button
                type="button"
                role="tab"
                className="seg-btn"
                aria-selected={activeTab === 'meter'}
                onClick={() => setActiveTab('meter')}
              >
                Chốt điện nước
              </button>
            )}
            <button
              type="button"
              role="tab"
              className="seg-btn"
              aria-selected={activeTab === 'invoices'}
              onClick={() => setActiveTab('invoices')}
            >
              Hóa đơn &amp; VietQR
            </button>
            <button
              type="button"
              role="tab"
              className="seg-btn"
              aria-selected={activeTab === 'settings'}
              onClick={() => setActiveTab('settings')}
            >
              Cấu hình
            </button>
          </nav>

          <div className="segmented-group" role="group" aria-label="Chuyển vai trò kiểm thử RBAC">
            <button
              type="button"
              className="seg-btn"
              aria-pressed={role === 'LANDLORD'}
              onClick={() => handleRoleChange('LANDLORD')}
            >
              Chủ trọ
            </button>
            <button
              type="button"
              className="seg-btn"
              aria-pressed={role === 'TENANT'}
              onClick={() => handleRoleChange('TENANT')}
            >
              Khách thuê P201
            </button>
          </div>
        </div>
      </header>

      <main className="container workspace-main">
        {toastMessage && (
          <div className="banner-notice banner-notice--success no-print" role="status">
            {toastMessage}
          </div>
        )}

        {!isLandlord && (
          <div className="banner-notice no-print">
            Đang mô phỏng tài khoản <strong>Khách thuê phòng P201 (Trần Thảo Vy)</strong>: quyền truy cập được cô lập chỉ xem hợp đồng và hóa đơn của phòng P201, ẩn toàn bộ doanh thu và phòng khác.
          </div>
        )}

        {activeTab === 'rooms' && (
          <div>
            <div className="page-bar">
              <div>
                <h1 className="workspace-title">
                  {isLandlord ? 'Tổng quan khu trọ và danh sách phòng' : 'Thông tin phòng thuê P201'}
                </h1>
                <p className="workspace-lead">
                  {isLandlord
                    ? 'Theo dõi tình trạng lấp đầy, công nợ thu tiền tháng và chỉ số công tơ gần nhất từng phòng.'
                    : 'Xem thông tin hợp đồng, giá thuê và chỉ số điện nước đã chốt gần nhất.'}
                </p>
              </div>
              {isLandlord && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setShowAddRoom((prev) => !prev)}
                >
                  {showAddRoom ? 'Đóng form thêm phòng' : 'Thêm phòng mới'}
                </button>
              )}
            </div>

            {isLandlord && (
              <section className="kpi-strip" aria-label="Chỉ số vận hành khu trọ">
                <div className="kpi-cell">
                  <div className="kpi-label">Tỷ lệ lấp đầy</div>
                  <div className="kpi-value">{summary.occupancyRate}%</div>
                  <div className="kpi-note">
                    {summary.occupiedRooms}/{summary.totalRooms} phòng đang thuê
                  </div>
                </div>
                <div className="kpi-cell">
                  <div className="kpi-label">Tổng đã thu</div>
                  <div className="kpi-value">{formatVnd(summary.totalCollectedVnd)}</div>
                  <div className="kpi-note">Trên tổng {formatVnd(summary.totalBilledVnd)}</div>
                </div>
                <div className="kpi-cell">
                  <div className="kpi-label">Còn phải thu</div>
                  <div className="kpi-value">{formatVnd(summary.totalOutstandingVnd)}</div>
                  <div className="kpi-note">Chờ chuyển khoản VietQR</div>
                </div>
                <div className="kpi-cell">
                  <div className="kpi-label">Hóa đơn quá hạn</div>
                  <div className="kpi-value">{summary.overdueCount}</div>
                  <div className="kpi-note">Cần nhắc đóng tiền phòng</div>
                </div>
              </section>
            )}

            {isLandlord && showAddRoom && (
              <form className="panel" style={{ marginBottom: '1.5rem' }} onSubmit={handleCreateRoom}>
                <div className="panel-head">
                  <h2 className="section-heading">Thêm phòng trọ mới</h2>
                </div>
                {roomFormError && (
                  <div className="banner-notice banner-notice--error">{roomFormError}</div>
                )}
                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="new-room-code">Mã phòng</label>
                    <input
                      id="new-room-code"
                      type="text"
                      className="input-control"
                      placeholder="Ví dụ: P401"
                      value={newRoomCode}
                      onChange={(e) => setNewRoomCode(e.target.value)}
                      required
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="new-room-status">Trạng thái</label>
                    <select
                      id="new-room-status"
                      className="input-control"
                      value={newRoomStatus}
                      onChange={(e) => setNewRoomStatus(e.target.value as RoomStatus)}
                    >
                      <option value="VACANT">Phòng trống</option>
                      <option value="OCCUPIED">Đang thuê</option>
                      <option value="MAINTENANCE">Bảo trì</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="new-room-floor">Tầng</label>
                    <input
                      id="new-room-floor"
                      type="number"
                      className="input-control tabular"
                      value={newRoomFloor}
                      onChange={(e) => setNewRoomFloor(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="new-room-area">Diện tích (m2)</label>
                    <input
                      id="new-room-area"
                      type="number"
                      className="input-control tabular"
                      value={newRoomArea}
                      onChange={(e) => setNewRoomArea(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="new-room-rent">Giá thuê cơ bản (VND)</label>
                    <input
                      id="new-room-rent"
                      type="number"
                      step={50000}
                      className="input-control tabular"
                      value={newRoomRent}
                      onChange={(e) => setNewRoomRent(e.target.value)}
                    />
                  </div>
                  {newRoomStatus === 'OCCUPIED' && (
                    <>
                      <div className="field">
                        <label htmlFor="new-tenant-name">Tên khách thuê</label>
                        <input
                          id="new-tenant-name"
                          type="text"
                          className="input-control"
                          placeholder="Họ và tên"
                          value={newTenantName}
                          onChange={(e) => setNewTenantName(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="new-tenant-phone">Số điện thoại</label>
                        <input
                          id="new-tenant-phone"
                          type="text"
                          className="input-control tabular"
                          placeholder="09xx xxx xxx"
                          value={newTenantPhone}
                          onChange={(e) => setNewTenantPhone(e.target.value)}
                        />
                      </div>
                    </>
                  )}
                </div>
                <div style={{ marginTop: '1rem', display: 'flex', gap: '0.65rem' }}>
                  <button type="submit" className="btn-primary">
                    Lưu phòng mới
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setShowAddRoom(false)}
                  >
                    Hủy
                  </button>
                </div>
              </form>
            )}

            <section className="panel">
              {isLandlord && (
                <div className="toolbar-row">
                  <div className="segmented-group" role="tablist" aria-label="Lọc trạng thái phòng">
                    {(
                      [
                        ['ALL', 'Tất cả'],
                        ['OCCUPIED', 'Đang thuê'],
                        ['VACANT', 'Phòng trống'],
                        ['MAINTENANCE', 'Bảo trì'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        className="seg-btn"
                        aria-selected={roomFilter === key}
                        onClick={() => setRoomFilter(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <input
                    type="search"
                    className="input-control"
                    style={{ maxWidth: '17rem' }}
                    placeholder="Tìm mã phòng hoặc khách thuê..."
                    aria-label="Tìm phòng hoặc khách thuê"
                    value={roomSearch}
                    onChange={(e) => setRoomSearch(e.target.value)}
                  />
                </div>
              )}

              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Phòng</th>
                      <th>Trạng thái</th>
                      <th>Khách thuê</th>
                      <th className="text-right">Giá thuê</th>
                      <th className="text-right">Công tơ điện</th>
                      <th className="text-right">Đồng hồ nước</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRooms.map((room) => (
                      <tr key={room.id}>
                        <td>
                          <strong>{room.code}</strong>
                          <div className="field-hint tabular">
                            Tầng {room.floor} · {room.areaSqm} m2
                          </div>
                        </td>
                        <td>
                          <span className={`status-cell status--${room.status}`}>
                            {ROOM_STATUS_LABELS[room.status]}
                          </span>
                        </td>
                        <td>
                          {room.tenantName ? (
                            <>
                              <div>{room.tenantName}</div>
                              <div className="field-hint tabular">
                                {room.tenantPhone} · Hết hạn {room.leaseEnd}
                              </div>
                            </>
                          ) : (
                            <span className="field-hint">Chưa có khách thuê</span>
                          )}
                        </td>
                        <td className="text-right tabular">
                          <strong>{formatVnd(room.baseRentVnd)}</strong>
                          <div className="field-hint">DV: {formatVnd(room.serviceFeeVnd)}</div>
                        </td>
                        <td className="text-right tabular">{room.lastElectricKwh} kWh</td>
                        <td className="text-right tabular">{room.lastWaterM3} m3</td>
                        <td>
                          {isLandlord && room.status === 'OCCUPIED' ? (
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => openMeterForRoom(room.id)}
                            >
                              Chốt số tháng mới
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => setActiveTab('invoices')}
                            >
                              Xem hóa đơn
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'meter' && isLandlord && (
          <div>
            <div className="page-bar">
              <div>
                <h1 className="workspace-title">Chốt điện nước và phát hành hóa đơn</h1>
                <p className="workspace-lead">
                  Hỗ trợ cả đơn giá cố định chủ trọ lẫn biểu giá 6 bậc sinh hoạt EVN, tự động sinh mã chuyển khoản VietQR.
                </p>
              </div>
            </div>
            <MeterBillingPanel
              rooms={state.rooms}
              invoices={state.invoices}
              pricing={state.pricing}
              bankConfig={state.bankConfig}
              selectedRoomId={meterRoomId}
              onSelectRoomId={setMeterRoomId}
              onGenerateInvoice={handleGenerateInvoice}
            />
          </div>
        )}

        {activeTab === 'invoices' && (
          <div>
            <div className="page-bar">
              <div>
                <h1 className="workspace-title">
                  {isLandlord ? 'Hóa đơn thu tiền và VietQR' : 'Hóa đơn phòng P201'}
                </h1>
                <p className="workspace-lead">
                  Chọn từng hóa đơn để hiển thị mã VietQR điền sẵn số tiền, kiểm tra chuỗi EMVCo TLV hoặc ghi nhận thanh toán.
                </p>
              </div>
            </div>

            <div className="split-grid">
              <section className="panel no-print">
                <div className="toolbar-row">
                  <div className="segmented-group" role="tablist" aria-label="Lọc hóa đơn">
                    {(
                      [
                        ['ALL', 'Tất cả'],
                        ['UNPAID', 'Chưa thu'],
                        ['PARTIAL', 'Thu một phần'],
                        ['OVERDUE', 'Quá hạn'],
                        ['PAID', 'Đã thu đủ'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        className="seg-btn"
                        aria-selected={invoiceFilter === key}
                        onClick={() => setInvoiceFilter(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Phòng / Kỳ</th>
                        <th>Trạng thái</th>
                        <th className="text-right">Tổng tiền</th>
                        <th className="text-right">Còn lại</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleInvoices.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="field-hint">
                            Không có hóa đơn nào trong bộ lọc hiện tại.
                          </td>
                        </tr>
                      ) : (
                        visibleInvoices.map((inv) => {
                          const rem = Math.max(0, inv.totalVnd - inv.paidVnd);
                          const isSelected = activeInvoice?.id === inv.id;
                          return (
                            <tr
                              key={inv.id}
                              className={`is-selectable ${isSelected ? 'is-selected' : ''}`}
                              onClick={() => setSelectedInvoiceId(inv.id)}
                            >
                              <td>
                                <strong>
                                  {inv.roomCode} · {inv.billingMonth}
                                </strong>
                                <div className="field-hint">{inv.tenantName}</div>
                              </td>
                              <td>
                                <span className={`status-cell status--${inv.status}`}>
                                  {INVOICE_STATUS_LABELS[inv.status]}
                                </span>
                              </td>
                              <td className="text-right tabular">{formatVnd(inv.totalVnd)}</td>
                              <td className="text-right tabular">
                                <strong>{formatVnd(rem)}</strong>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              <VietQrPanel
                invoice={activeInvoice}
                bankConfig={state.bankConfig}
                isLandlord={isLandlord}
                onRecordPayment={handleRecordPayment}
              />
            </div>
          </div>
        )}

        {activeTab === 'settings' && (
          <div>
            <div className="page-bar">
              <div>
                <h1 className="workspace-title">Cấu hình ngân hàng VietQR và đơn giá</h1>
                <p className="workspace-lead">
                  Tài khoản nhận tiền mặc định dùng dữ liệu minh họa để tạo mã VietQR chuẩn EMVCo kiểm thử an toàn.
                </p>
              </div>
              <button type="button" className="btn-secondary" onClick={handleResetDemo}>
                Khôi phục dữ liệu mẫu
              </button>
            </div>

            <div className="split-grid">
              <form className="panel" onSubmit={handleUpdateConfig}>
                <h2 className="section-heading" style={{ marginBottom: '1rem' }}>
                  Thông tin nhận chuyển khoản và biểu giá
                </h2>
                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="cfg-bank">Ngân hàng NAPAS</label>
                    <select
                      id="cfg-bank"
                      name="bankBin"
                      className="input-control"
                      defaultValue={state.bankConfig.bankBin}
                    >
                      {VIETQR_BANKS.map((bank) => (
                        <option key={bank.bin} value={bank.bin}>
                          {bank.shortName} ({bank.bin})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="cfg-acc">Số tài khoản nhận (demo)</label>
                    <input
                      id="cfg-acc"
                      name="accountNumber"
                      type="text"
                      className="input-control mono"
                      defaultValue={state.bankConfig.accountNumber}
                    />
                  </div>
                  <div className="field field--full">
                    <label htmlFor="cfg-holder">Tên chủ tài khoản</label>
                    <input
                      id="cfg-holder"
                      name="accountHolder"
                      type="text"
                      className="input-control"
                      defaultValue={state.bankConfig.accountHolder}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="cfg-elec">Giá điện cố định (VND/kWh)</label>
                    <input
                      id="cfg-elec"
                      name="flatElectricVnd"
                      type="number"
                      className="input-control tabular"
                      defaultValue={state.pricing.flatElectricVnd}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="cfg-water">Giá nước (VND/m3)</label>
                    <input
                      id="cfg-water"
                      name="waterVndPerM3"
                      type="number"
                      className="input-control tabular"
                      defaultValue={state.pricing.waterVndPerM3}
                    />
                  </div>
                </div>
                <div style={{ marginTop: '1.15rem' }}>
                  <button type="submit" className="btn-primary">
                    Lưu cấu hình và làm mới QR
                  </button>
                </div>
              </form>

              <section className="panel">
                <h2 className="section-heading" style={{ marginBottom: '0.75rem' }}>
                  Nhật ký thao tác hệ thống
                </h2>
                {isLandlord ? (
                  <div className="kv-list">
                    {state.auditLogs.slice(0, 8).map((log) => (
                      <div className="kv-row" key={log.id}>
                        <div>
                          <span className="mono" style={{ fontSize: 'var(--text-sm)', fontWeight: 700 }}>
                            {log.action}
                          </span>
                          <div>{log.detail}</div>
                        </div>
                        <span className="field-hint tabular">
                          {new Date(log.createdAt).toLocaleDateString('vi-VN')}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="workspace-lead">
                    Chuyển sang vai trò Chủ trọ để xem nhật ký kiểm toán và thay đổi cấu hình hệ thống.
                  </p>
                )}
              </section>
            </div>
          </div>
        )}
      </main>

      <footer className="app-footer">
        <div className="container footer-row">
          <span>
            TroFlow · Hệ thống quản lý trọ, điện nước 6 bậc EVN và thanh toán VietQR EMVCo
          </span>
          <div style={{ display: 'flex', gap: '1.25rem', flexWrap: 'wrap' }}>
            <a
              href="https://github.com/nnhanfptdn-thanhco/troflow"
              target="_blank"
              rel="noopener noreferrer"
            >
              Mã nguồn &amp; API trên GitHub
            </a>
            <a
              href="https://nnhanfptdn-thanhco.github.io/"
              target="_blank"
              rel="noopener noreferrer"
            >
              Portfolio Trương Nam Nhân
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
