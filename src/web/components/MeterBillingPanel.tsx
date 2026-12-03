import { useEffect, useState } from 'react';
import {
  buildTransferMemo,
  calculateElectricityCost,
  validateMeterReadings,
} from '../../core/billing.ts';
import type { BankConfig, Invoice, PricingConfig, Room, TariffMode } from '../../core/types.ts';
import { formatVnd } from './VietQrPanel.tsx';

interface MeterBillingPanelProps {
  rooms: Room[];
  invoices: Invoice[];
  pricing: PricingConfig;
  bankConfig: BankConfig;
  selectedRoomId: string;
  onSelectRoomId: (roomId: string) => void;
  onGenerateInvoice: (input: {
    roomId: string;
    billingMonth: string;
    tariffMode: TariffMode;
    newElectric: number;
    newWater: number;
  }) => { ok: boolean; error?: string; invoice?: Invoice };
}

export function MeterBillingPanel({
  rooms,
  invoices,
  pricing,
  bankConfig,
  selectedRoomId,
  onSelectRoomId,
  onGenerateInvoice,
}: MeterBillingPanelProps) {
  const occupiedRooms = rooms.filter((r) => r.status === 'OCCUPIED');
  const activeRoom =
    occupiedRooms.find((r) => r.id === selectedRoomId) || occupiedRooms[0] || null;

  const [billingMonth, setBillingMonth] = useState<string>('2026-12');
  const [tariffMode, setTariffMode] = useState<TariffMode>('EVN_TIERED');
  const [newElectricInput, setNewElectricInput] = useState<string>('');
  const [newWaterInput, setNewWaterInput] = useState<string>('');
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeRoom) return;
    setNewElectricInput(String(activeRoom.lastElectricKwh + 125));
    setNewWaterInput(String(activeRoom.lastWaterM3 + 7));
    setSubmitError(null);
  }, [activeRoom?.id]);

  if (!activeRoom) {
    return (
      <section className="panel">
        <h2 className="section-heading">Chốt điện nước và lập hóa đơn</h2>
        <p className="workspace-lead">Hiện chưa có phòng nào đang cho thuê để chốt chỉ số.</p>
      </section>
    );
  }

  const parsedElectric = Number(newElectricInput);
  const parsedWater = Number(newWaterInput);
  const meterCheck = validateMeterReadings(
    activeRoom.lastElectricKwh,
    parsedElectric,
    activeRoom.lastWaterM3,
    parsedWater
  );

  const duplicateExists = invoices.some(
    (inv) => inv.roomId === activeRoom.id && inv.billingMonth === billingMonth
  );

  const electricPreview = meterCheck.valid
    ? calculateElectricityCost(meterCheck.electricUsageKwh, tariffMode, pricing)
    : null;
  const waterPreviewVnd = meterCheck.valid ? meterCheck.waterUsageM3 * pricing.waterVndPerM3 : 0;
  const totalPreviewVnd = electricPreview
    ? activeRoom.baseRentVnd + electricPreview.totalVnd + waterPreviewVnd + activeRoom.serviceFeeVnd
    : 0;
  const memoPreview = buildTransferMemo(activeRoom.code, billingMonth);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    const result = onGenerateInvoice({
      roomId: activeRoom.id,
      billingMonth,
      tariffMode,
      newElectric: parsedElectric,
      newWater: parsedWater,
    });
    if (!result.ok && result.error) {
      setSubmitError(result.error);
    }
  };

  return (
    <div className="split-grid">
      <form className="panel" onSubmit={handleSubmit}>
        <div className="panel-head">
          <div>
            <h2 className="section-heading">Chốt chỉ số điện nước</h2>
            <p className="workspace-lead">
              Nhập chỉ số công tơ mới, chọn biểu giá điện và phát hành hóa đơn VietQR chống xuất trùng.
            </p>
          </div>
        </div>

        {submitError && <div className="banner-notice banner-notice--error">{submitError}</div>}

        {duplicateExists && !submitError && (
          <div className="banner-notice">
            Lưu ý: Phòng <strong>{activeRoom.code}</strong> đã có hóa đơn tháng{' '}
            <strong className="tabular">{billingMonth}</strong>. Bấm phát hành sẽ kích hoạt khóa chống trùng (Idempotency).
          </div>
        )}

        <div className="field-grid">
          <div className="field">
            <label htmlFor="meter-room-select">Phòng đang thuê</label>
            <select
              id="meter-room-select"
              className="input-control"
              value={activeRoom.id}
              onChange={(e) => onSelectRoomId(e.target.value)}
            >
              {occupiedRooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code} ({r.tenantName})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="meter-month-input">Kỳ thanh toán (YYYY-MM)</label>
            <input
              id="meter-month-input"
              type="month"
              className="input-control tabular"
              value={billingMonth}
              onChange={(e) => {
                setBillingMonth(e.target.value);
                setSubmitError(null);
              }}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="new-electric-input">
              Số điện mới (số cũ: <span className="tabular">{activeRoom.lastElectricKwh}</span> kWh)
            </label>
            <input
              id="new-electric-input"
              type="number"
              className="input-control tabular"
              value={newElectricInput}
              onChange={(e) => {
                setNewElectricInput(e.target.value);
                setSubmitError(null);
              }}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="new-water-input">
              Số nước mới (số cũ: <span className="tabular">{activeRoom.lastWaterM3}</span> m3)
            </label>
            <input
              id="new-water-input"
              type="number"
              className="input-control tabular"
              value={newWaterInput}
              onChange={(e) => {
                setNewWaterInput(e.target.value);
                setSubmitError(null);
              }}
              required
            />
          </div>

          <div className="field field--full">
            <label>Biểu giá tiền điện áp dụng</label>
            <div className="segmented-group" role="tablist" aria-label="Chọn biểu giá điện">
              <button
                type="button"
                role="tab"
                className="seg-btn"
                aria-selected={tariffMode === 'EVN_TIERED'}
                onClick={() => setTariffMode('EVN_TIERED')}
              >
                Điện 6 bậc EVN (sinh hoạt)
              </button>
              <button
                type="button"
                role="tab"
                className="seg-btn"
                aria-selected={tariffMode === 'FLAT'}
                onClick={() => setTariffMode('FLAT')}
              >
                Giá chủ trọ cố định ({pricing.flatElectricVnd.toLocaleString('vi-VN')} đ/kWh)
              </button>
            </div>
          </div>
        </div>

        {!meterCheck.valid && (
          <div className="banner-notice banner-notice--error" style={{ marginTop: '1rem' }}>
            {meterCheck.error}
          </div>
        )}

        <div style={{ marginTop: '1.25rem' }}>
          <button type="submit" className="btn-primary" disabled={!meterCheck.valid}>
            Xuất hóa đơn và tạo VietQR
          </button>
        </div>
      </form>

      <section className="panel" aria-label="Bảng dự tính tiền phòng và điện nước">
        <h2 className="section-heading">Bảng tạm tính phòng {activeRoom.code}</h2>
        <p className="workspace-lead">
          Tài khoản nhận: {bankConfig.bankShortName} · <span className="mono">{bankConfig.accountNumber}</span>
        </p>

        {electricPreview ? (
          <>
            <div className="kv-list">
              <div className="kv-row">
                <span>Tiền thuê phòng</span>
                <span className="tabular">{formatVnd(activeRoom.baseRentVnd)}</span>
              </div>
              <div className="kv-row">
                <span>
                  Điện tiêu thụ (<strong className="tabular">{electricPreview.totalKwh} kWh</strong>)
                </span>
                <span className="tabular">{formatVnd(electricPreview.totalVnd)}</span>
              </div>
              <div className="kv-row">
                <span>
                  Nước tiêu thụ (<strong className="tabular">{meterCheck.waterUsageM3} m3</strong> ×{' '}
                  {pricing.waterVndPerM3.toLocaleString('vi-VN')} đ)
                </span>
                <span className="tabular">{formatVnd(waterPreviewVnd)}</span>
              </div>
              <div className="kv-row">
                <span>Phí dịch vụ cố định</span>
                <span className="tabular">{formatVnd(activeRoom.serviceFeeVnd)}</span>
              </div>
              <div className="kv-row kv-total">
                <span>Tổng tiền cần thu</span>
                <span className="tabular">{formatVnd(totalPreviewVnd)}</span>
              </div>
              <div className="kv-row">
                <span>Nội dung chuyển khoản VietQR</span>
                <span className="mono" style={{ fontWeight: 700 }}>
                  {memoPreview}
                </span>
              </div>
            </div>

            <div className="divider-top">
              <h3 className="sub-heading" style={{ marginBottom: '0.5rem' }}>
                Chi tiết bậc điện
              </h3>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Mức áp dụng</th>
                      <th className="text-right">Sản lượng</th>
                      <th className="text-right">Đơn giá</th>
                      <th className="text-right">Thành tiền</th>
                    </tr>
                  </thead>
                  <tbody>
                    {electricPreview.breakdown.map((tier) => (
                      <tr key={tier.label}>
                        <td>{tier.label}</td>
                        <td className="text-right tabular">{tier.kwh} kWh</td>
                        <td className="text-right tabular">
                          {tier.unitPriceVnd.toLocaleString('vi-VN')} đ
                        </td>
                        <td className="text-right tabular">{formatVnd(tier.subtotalVnd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : (
          <p className="workspace-lead" style={{ marginTop: '1rem' }}>
            Sửa lại chỉ số công tơ hợp lệ để xem bảng tạm tính tự động.
          </p>
        )}
      </section>
    </div>
  );
}
