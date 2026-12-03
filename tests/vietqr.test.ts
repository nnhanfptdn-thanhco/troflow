import { describe, expect, it } from 'vitest';
import {
  buildVietQrPayload,
  crc16CcittFalse,
  normalizeTransferMemo,
  VIETQR_BANKS,
} from '../src/core/vietqr.ts';

describe('VietQR EMVCo NAPAS 247 encoder', () => {
  it('computes standard CRC-16/CCITT-FALSE test vector ("123456789" -> "29B1")', () => {
    expect(crc16CcittFalse('123456789')).toBe('29B1');
  });

  it('strips Vietnamese diacritics and symbols cleanly for transfer memos', () => {
    expect(normalizeTransferMemo('Phòng P201 - Tháng 12/2026 (điện + nước)')).toBe(
      'Phong P201 - Thang 12 2026 dien nuoc'
    );
  });

  it('builds valid EMVCo payload with NAPAS AID, VND 704, amount, memo, and verified Tag 63 CRC', () => {
    const qr = buildVietQrPayload({
      bankBin: '970422',
      accountNumber: '0905123456',
      amountVnd: 3580000,
      memo: 'TRO P201 T122026',
    });

    expect(qr.payload.startsWith('000201010212')).toBe(true);
    expect(qr.payload).toContain('A000000727');
    expect(qr.payload).toContain('970422');
    expect(qr.payload).toContain('0905123456');
    expect(qr.payload).toContain('QRIBFTTA');
    expect(qr.payload).toContain('5303704');
    expect(qr.payload).toContain('54073580000');
    expect(qr.payload).toContain('5802VN');
    expect(qr.payload).toContain('TRO P201 T122026');

    const bodyForCrc = qr.payload.slice(0, -4);
    const embeddedCrc = qr.payload.slice(-4);
    expect(crc16CcittFalse(bodyForCrc)).toBe(embeddedCrc);
    expect(qr.crc16).toBe(embeddedCrc);
  });

  it('uses static initiation code 11 when amount is 0 and exposes official NAPAS bank list', () => {
    const qr = buildVietQrPayload({
      bankBin: '970436',
      accountNumber: '1012345678',
      amountVnd: 0,
      memo: 'TRO P101',
    });
    expect(qr.payload.startsWith('000201010211')).toBe(true);
    expect(qr.segments.some((s) => s.tag === '54')).toBe(false);
    expect(VIETQR_BANKS.length).toBeGreaterThanOrEqual(8);
  });
});
