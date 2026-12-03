import type { BankOption, VietQrResult, VietQrSegment } from './types.ts';

export const VIETQR_BANKS: BankOption[] = [
  { bin: '970422', shortName: 'MB Bank', fullName: 'Ngân hàng TMCP Quân đội (MB)' },
  { bin: '970436', shortName: 'Vietcombank', fullName: 'Ngân hàng TMCP Ngoại thương Việt Nam' },
  { bin: '970407', shortName: 'Techcombank', fullName: 'Ngân hàng TMCP Kỹ thương Việt Nam' },
  { bin: '970418', shortName: 'BIDV', fullName: 'Ngân hàng TMCP Đầu tư và Phát triển VN' },
  { bin: '970415', shortName: 'VietinBank', fullName: 'Ngân hàng TMCP Công thương Việt Nam' },
  { bin: '970416', shortName: 'ACB', fullName: 'Ngân hàng TMCP Á Châu' },
  { bin: '970423', shortName: 'TPBank', fullName: 'Ngân hàng TMCP Tiên Phong' },
  { bin: '970432', shortName: 'VPBank', fullName: 'Ngân hàng TMCP Việt Nam Thịnh Vượng' },
];

function formatTlv(tag: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${tag}${len}${value}`;
}

/**
 * Strips Vietnamese diacritics and unsupported symbols so bank apps parse the memo reliably.
 */
export function normalizeTransferMemo(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9 \-_.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50);
}

/**
 * Computes CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) as required by EMVCo Tag 63.
 */
export function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i += 1) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export interface BuildVietQrInput {
  bankBin: string;
  accountNumber: string;
  amountVnd: number;
  memo: string;
}

/**
 * Encodes a genuine NAPAS 247 VietQR EMVCo TLV string with Tag 63 CRC-16 checksum.
 */
export function buildVietQrPayload(input: BuildVietQrInput): VietQrResult {
  const bankBin = input.bankBin.replace(/\D/g, '').slice(0, 8);
  const accountNumber = input.accountNumber.replace(/[^A-Za-z0-9]/g, '').slice(0, 32);
  const amountVnd = Math.max(0, Math.round(input.amountVnd));
  const memo = normalizeTransferMemo(input.memo);

  const beneficiaryOrg =
    formatTlv('00', bankBin) + formatTlv('01', accountNumber);
  const merchantAccountInfo =
    formatTlv('00', 'A000000727') +
    formatTlv('01', beneficiaryOrg) +
    formatTlv('02', 'QRIBFTTA');

  const segments: VietQrSegment[] = [
    { tag: '00', name: 'Payload Format Indicator', value: '01' },
    { tag: '01', name: 'Point of Initiation Method', value: amountVnd > 0 ? '12' : '11' },
    { tag: '38', name: 'NAPAS 247 Beneficiary Info', value: merchantAccountInfo },
    { tag: '53', name: 'Transaction Currency (VND)', value: '704' },
  ];

  if (amountVnd > 0) {
    segments.push({ tag: '54', name: 'Transaction Amount (VND)', value: String(amountVnd) });
  }

  segments.push({ tag: '58', name: 'Country Code', value: 'VN' });

  if (memo.length > 0) {
    const additionalData = formatTlv('08', memo);
    segments.push({ tag: '62', name: 'Additional Data (Memo)', value: additionalData });
  }

  const bodyWithoutCrc =
    segments.map((seg) => formatTlv(seg.tag, seg.value)).join('') + '6304';
  const crc16 = crc16CcittFalse(bodyWithoutCrc);
  const payload = `${bodyWithoutCrc}${crc16}`;

  segments.push({ tag: '63', name: 'CRC-16/CCITT-FALSE', value: crc16 });

  return {
    payload,
    crc16,
    bankBin,
    accountNumber,
    amountVnd,
    memo,
    segments,
  };
}
