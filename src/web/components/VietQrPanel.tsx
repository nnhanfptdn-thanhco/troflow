import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { BankConfig, Invoice, InvoiceStatus } from '../../core/types.ts';

interface VietQrPanelProps {
  invoice: Invoice | null;
  bankConfig: BankConfig;
  isLandlord: boolean;
  onRecordPayment: (invoiceId: string, amountVnd: number, note: string) => string | null;
}

const STATUS_LABELS: Record<InvoiceStatus, string> = {
  PAID: 'Đã thu đủ',
  PARTIAL: 'Thu một phần',
  UNPAID: 'Chưa thu',
  OVERDUE: 'Quá hạn',
};

export function formatVnd(value: number): string {
  return `${Math.round(value).toLocaleString('vi-VN')} đ`;
}

export function VietQrPanel({
  invoice,
  bankConfig,
  isLandlord,
  onRecordPayment,
}: VietQrPanelProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [showInspector, setShowInspector] = useState(false);
  const [copiedMemo, setCopiedMemo] = useState(false);
  const [payAmount, setPayAmount] = useState<string>('');
  const [payNote, setPayNote] = useState<string>('Thanh toán chuyển khoản VietQR');
  const [payFeedback, setPayFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  const remaining = invoice ? Math.max(0, invoice.totalVnd - invoice.paidVnd) : 0;

  useEffect(() => {
    setPayFeedback(null);
    if (!invoice) {
      setQrDataUrl('');
      return;
    }
    setPayAmount(remaining > 0 ? String(remaining) : '');

    let cancelled = false;
    QRCode.toDataURL(invoice.vietQr.payload, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0F1C2E', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [invoice, remaining]);

  if (!invoice) {
    return (
      <section className="panel">
        <h2 className="section-heading">Phiếu thu và mã VietQR</h2>
        <p className="workspace-lead">
          Chọn một hóa đơn ở bảng bên cạnh để xem chi tiết điện nước, mã quét VietQR và lịch sử thanh toán.
        </p>
      </section>
    );
  }

  const handleCopyMemo = async () => {
    try {
      await navigator.clipboard.writeText(invoice.transferMemo);
      setCopiedMemo(true);
      setTimeout(() => setCopiedMemo(false), 1600);
    } catch {
      setCopiedMemo(false);
    }
  };

  const handleSubmitPayment = (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(payAmount.replace(/[^0-9]/g, ''));
    const err = onRecordPayment(invoice.id, numeric, payNote);
    if (err) {
      setPayFeedback({ ok: false, msg: err });
    } else {
      setPayFeedback({
        ok: true,
        msg: `Đã ghi nhận thanh toán ${formatVnd(numeric)} cho phòng ${invoice.roomCode}.`,
      });
    }
  };

  return (
    <section className="panel" aria-label="Chi tiết phiếu thu và mã VietQR">
      <div className="panel-head">
        <div>
          <h2 className="section-heading">
            Phiếu thu phòng {invoice.roomCode} ({invoice.billingMonth})
          </h2>
          <p className="workspace-lead">
            Khách thuê: {invoice.tenantName} · Hạn đóng: <span className="tabular">{invoice.dueDate}</span>
          </p>
        </div>
        <div className="no-print" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <span className={`status-cell status--${invoice.status}`}>
            {STATUS_LABELS[invoice.status]}
          </span>
          <button type="button" className="btn-secondary" onClick={() => window.print()}>
            In biên lai
          </button>
        </div>
      </div>

      <div className="qr-stage">
        {qrDataUrl ? (
          <img
            src={qrDataUrl}
            alt={`Mã VietQR thu tiền phòng ${invoice.roomCode} tháng ${invoice.billingMonth}`}
            className="qr-img"
            width={210}
            height={210}
          />
        ) : (
          <div className="qr-img" aria-hidden="true" />
        )}
        <div>
          <div className="sub-heading">
            {bankConfig.bankShortName} · <span className="mono">{bankConfig.accountNumber}</span>
          </div>
          <div className="field-hint">{bankConfig.accountHolder}</div>
          <div style={{ marginTop: '0.4rem', fontWeight: 700 }} className="tabular">
            {remaining > 0 ? `Cần thanh toán: ${formatVnd(remaining)}` : 'Hóa đơn đã thanh toán đủ'}
          </div>
          <div
            style={{
              marginTop: '0.5rem',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem',
              flexWrap: 'wrap',
              justifyContent: 'center',
            }}
          >
            <span className="mono" style={{ fontSize: 'var(--text-sm)' }}>
              {invoice.transferMemo}
            </span>
            <button type="button" className="btn-secondary no-print" onClick={handleCopyMemo}>
              {copiedMemo ? 'Đã chép' : 'Sao chép nội dung CK'}
            </button>
          </div>
        </div>
      </div>

      <div className="kv-list">
        <div className="kv-row">
          <span>Tiền phòng cơ bản</span>
          <span className="tabular">{formatVnd(invoice.rentVnd)}</span>
        </div>
        <div className="kv-row">
          <span>
            Tiền điện ({invoice.prevElectric} đến {invoice.newElectric}:{' '}
            <strong className="tabular">{invoice.electricUsageKwh} kWh</strong>,{' '}
            {invoice.tariffMode === 'EVN_TIERED' ? '6 bậc EVN' : 'cố định'})
          </span>
          <span className="tabular">{formatVnd(invoice.electricVnd)}</span>
        </div>
        {invoice.electricBreakdown.length > 1 && (
          <div className="field-hint" style={{ paddingLeft: '0.75rem' }}>
            {invoice.electricBreakdown
              .map(
                (t) =>
                  `${t.label}: ${t.kwh} kWh × ${t.unitPriceVnd.toLocaleString('vi-VN')} = ${formatVnd(t.subtotalVnd)}`
              )
              .join(' | ')}
          </div>
        )}
        <div className="kv-row">
          <span>
            Tiền nước ({invoice.prevWater} đến {invoice.newWater}:{' '}
            <strong className="tabular">{invoice.waterUsageM3} m3</strong>)
          </span>
          <span className="tabular">{formatVnd(invoice.waterVnd)}</span>
        </div>
        <div className="kv-row">
          <span>Phí dịch vụ (rác, wifi, vệ sinh)</span>
          <span className="tabular">{formatVnd(invoice.serviceVnd)}</span>
        </div>
        <div className="kv-row kv-total">
          <span>Tổng cộng hóa đơn</span>
          <span className="tabular">{formatVnd(invoice.totalVnd)}</span>
        </div>
        <div className="kv-row">
          <span>Đã thanh toán</span>
          <span className="tabular">{formatVnd(invoice.paidVnd)}</span>
        </div>
        <div className="kv-row kv-total">
          <span>Còn phải thu</span>
          <span className="tabular">{formatVnd(remaining)}</span>
        </div>
      </div>

      {invoice.payments.length > 0 && (
        <div className="divider-top">
          <h3 className="sub-heading" style={{ marginBottom: '0.5rem' }}>
            Lịch sử thanh toán
          </h3>
          <div className="kv-list" style={{ marginTop: 0 }}>
            {invoice.payments.map((p) => (
              <div className="kv-row" key={p.id}>
                <span>
                  {p.note} ({new Date(p.paidAt).toLocaleDateString('vi-VN')})
                </span>
                <span className="tabular" style={{ fontWeight: 700 }}>
                  +{formatVnd(p.amountVnd)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {isLandlord && remaining > 0 && (
        <form className="divider-top no-print" onSubmit={handleSubmitPayment}>
          <h3 className="sub-heading" style={{ marginBottom: '0.75rem' }}>
            Ghi nhận thanh toán
          </h3>
          {payFeedback && (
            <div
              className={`banner-notice ${payFeedback.ok ? 'banner-notice--success' : 'banner-notice--error'}`}
            >
              {payFeedback.msg}
            </div>
          )}
          <div className="field-grid">
            <div className="field">
              <label htmlFor="pay-amount-input">Số tiền thu (VND)</label>
              <input
                id="pay-amount-input"
                type="number"
                className="input-control tabular"
                min={1000}
                max={remaining}
                step={1000}
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="pay-note-input">Ghi chú giao dịch</label>
              <input
                id="pay-note-input"
                type="text"
                className="input-control"
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
              />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.65rem', marginTop: '0.85rem', flexWrap: 'wrap' }}>
            <button type="submit" className="btn-primary">
              Xác nhận đã thu tiền
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setPayAmount(String(remaining))}
            >
              Điền đủ {formatVnd(remaining)}
            </button>
          </div>
        </form>
      )}

      <div className="divider-top no-print">
        <button
          type="button"
          className="btn-secondary"
          aria-expanded={showInspector}
          onClick={() => setShowInspector((prev) => !prev)}
        >
          {showInspector ? 'Ẩn cấu trúc EMVCo TLV & CRC-16' : 'Kiểm tra chuỗi EMVCo TLV & CRC-16'}
        </button>

        {showInspector && (
          <div style={{ marginTop: '0.85rem' }}>
            <div className="field-hint">
              Chuỗi chuẩn NAPAS 247 (Tag 63 CRC-16/CCITT-FALSE = <strong className="mono">{invoice.vietQr.crc16}</strong>):
            </div>
            <div className="raw-payload">{invoice.vietQr.payload}</div>
            <div className="table-scroll" style={{ marginTop: '0.75rem' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Tag</th>
                    <th>Trường dữ liệu EMVCo</th>
                    <th>Giá trị</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.vietQr.segments.map((seg) => (
                    <tr key={seg.tag}>
                      <td className="mono">{seg.tag}</td>
                      <td>{seg.name}</td>
                      <td className="mono" style={{ wordBreak: 'break-all' }}>
                        {seg.value}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
