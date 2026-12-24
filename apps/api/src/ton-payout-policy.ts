// CRC16-CCITT, as specified by TON user-friendly address encoding.
export function tonAddressChecksum(bytes: Uint8Array) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
export function normalizeTonAddress(value: unknown, network: 'mainnet' | 'testnet'): string | null {
  if (typeof value !== 'string') return null;
  const raw = /^0:([a-fA-F0-9]{64})$/.exec(value);
  if (raw) return '0:' + raw[1]!.toLowerCase();
  if (!/^[A-Za-z0-9_-]{48}$/.test(value) && !/^[A-Za-z0-9+/]{48}$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length !== 36 || ![0x11, 0x51, 0x91, 0xd1].includes(bytes[0]!) || bytes[1] !== 0 ||
      (network === 'mainnet' && (bytes[0]! & 0x80) !== 0) ||
      tonAddressChecksum(bytes.subarray(0, 34)) !== bytes.readUInt16BE(34)) return null;
  return '0:' + bytes.subarray(2, 34).toString('hex');
}
export type FeePayer = 'GPOINT' | 'CREATOR';
export const TON_USDT_MASTER = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
export function microUsdt(value: unknown): bigint | null {
  return typeof value === 'string' && /^(0|[1-9]\d{0,17})$/.test(value) ? BigInt(value) : null;
}
export function usdtSettlement(gross: bigint, conversionFee: bigint, transferFee: bigint, conversionPayer: FeePayer, transferPayer: FeePayer) {
  if (gross <= 0n || conversionFee < 0n || transferFee < 0n ||
      !['GPOINT','CREATOR'].includes(conversionPayer) || !['GPOINT','CREATOR'].includes(transferPayer)) throw new RangeError('INVALID_SETTLEMENT');
  const net = gross - (conversionPayer === 'CREATOR' ? conversionFee : 0n) - (transferPayer === 'CREATOR' ? transferFee : 0n);
  if (net <= 0n) throw new RangeError('INVALID_SETTLEMENT');
  return net;
}
export function tonPayoutPolicy(env: NodeJS.ProcessEnv = process.env) {
  const minimum = env.GPOINT_PAYOUT_MIN_MICRO_USDT ?? '', id = env.GPOINT_PAYOUT_CONTRACT_ID ?? '';
  const conversionPayer = env.GPOINT_PAYOUT_CONVERSION_FEE_PAYER, transferPayer = env.GPOINT_PAYOUT_TRANSFER_FEE_PAYER;
  const days = env.GPOINT_PAYOUT_PROCESSING_BUSINESS_DAYS ?? '';
  if (env.GPOINT_PAYOUT_REQUESTS !== 'true' || env.GPOINT_PAYOUT_RAIL !== 'TON_USDT_MANUAL' ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !/^[1-9]\d{0,17}$/.test(minimum) ||
      !/^[1-9]\d?$/.test(days) ||
      !['GPOINT','CREATOR'].includes(conversionPayer ?? '') || !['GPOINT','CREATOR'].includes(transferPayer ?? '')) return null;
  return { id, minimumMicroUsdt: BigInt(minimum), conversionPayer: conversionPayer as FeePayer, transferPayer: transferPayer as FeePayer,
    processingBusinessDays: Number(days) };
}
