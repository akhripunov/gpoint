// Eros SSE uses Crockford Base32 ULIDs. History serializes the same 128 bits as UUIDs.
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ulidPattern = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function erosMessageUuid(id: string): string | null {
  let hex: string;
  if (uuidPattern.test(id)) hex = id.replaceAll('-', '').toLowerCase();
  else if (ulidPattern.test(id)) {
    let value = 0n;
    for (const char of id.toUpperCase()) value = (value << 5n) | BigInt(alphabet.indexOf(char));
    hex = value.toString(16).padStart(32, '0');
  } else return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Derive the exact SSE spelling for a UUID returned by Eros history.
export function erosMessageUlid(id: string): string | null {
  if (!uuidPattern.test(id)) return null;
  let value = BigInt(`0x${id.replaceAll('-', '')}`), result = '';
  for (let i = 0; i < 26; i++) { result = alphabet[Number(value & 31n)] + result; value >>= 5n; }
  return result;
}
