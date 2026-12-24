import test from 'node:test';
import assert from 'node:assert/strict';
import { microUsdt, normalizeTonAddress, tonAddressChecksum, tonPayoutPolicy, TON_USDT_MASTER, usdtSettlement } from '../src/ton-payout-policy.js';

test('TON addresses validate checksum and reject testnet on mainnet', () => {
  const raw = normalizeTonAddress(TON_USDT_MASTER, 'mainnet');
  assert.match(raw!, /^0:[a-f0-9]{64}$/);
  assert.equal(normalizeTonAddress(raw, 'mainnet'), raw);
  const bytes = Buffer.from(TON_USDT_MASTER, 'base64url');
  bytes[0] = 0x91; bytes.writeUInt16BE(tonAddressChecksum(bytes.subarray(0, 34)), 34);
  assert.equal(normalizeTonAddress(bytes.toString('base64url'), 'mainnet'), null);
  assert.equal(normalizeTonAddress(bytes.toString('base64url'), 'testnet'), raw);
  bytes[35] = bytes[35]! ^ 1;
  assert.equal(normalizeTonAddress(bytes.toString('base64url'), 'testnet'), null);
  assert.equal(normalizeTonAddress('not-an-address', 'mainnet'), null);
});
test('approved terms are configurable and fail closed', () => {
  const env = { GPOINT_PAYOUT_REQUESTS: 'true', GPOINT_PAYOUT_RAIL: 'TON_USDT_MANUAL', GPOINT_PAYOUT_CONTRACT_ID: 'v1',
    GPOINT_PAYOUT_MIN_MICRO_USDT: '20000000', GPOINT_PAYOUT_CONVERSION_FEE_PAYER: 'GPOINT',
    GPOINT_PAYOUT_TRANSFER_FEE_PAYER: 'GPOINT', GPOINT_PAYOUT_PROCESSING_BUSINESS_DAYS: '3' };
  assert.equal(tonPayoutPolicy({}) , null);
  assert.equal(tonPayoutPolicy(env)?.minimumMicroUsdt, 20_000_000n);
  assert.equal(tonPayoutPolicy({ ...env, GPOINT_PAYOUT_REQUESTS: 'false' }), null);
  assert.equal(tonPayoutPolicy({ ...env, GPOINT_PAYOUT_MIN_MICRO_USDT: '0' }), null);
  assert.equal(usdtSettlement(20_000_000n, 12345n, 6789n, 'GPOINT', 'GPOINT'), 20_000_000n);
  assert.equal(usdtSettlement(20_000_000n, 12345n, 6789n, 'CREATOR', 'CREATOR'), 19_980_866n);
  assert.throws(() => usdtSettlement(1n, 2n, 0n, 'CREATOR', 'GPOINT'));
  for (const v of ['-1','1.2','01',null]) assert.equal(microUsdt(v), null);
});
