import { Redis } from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';

export function aiCostPolicy(env: NodeJS.ProcessEnv = process.env) {
  const enabled = env.GPOINT_AI_COST_CONTROL === 'true';
  const positive = (key: string) => {
    const raw = env[key] ?? '';
    const n = Number(raw);
    return /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(n) && n <= 1_000_000_000 ? n : null;
  };
  const requests = positive('GPOINT_AI_DAILY_REQUEST_LIMIT');
  const userMicros = positive('GPOINT_AI_DAILY_USER_BUDGET_MICROUSD');
  const globalMicros = positive('GPOINT_AI_DAILY_GLOBAL_BUDGET_MICROUSD');
  const reservation = positive('GPOINT_AI_MAX_REQUEST_MICROUSD');
  const parallel = positive('GPOINT_AI_USER_CONCURRENCY');
  return { enabled, valid: Boolean(env.REDIS_URL && (requests || !env.GPOINT_AI_DAILY_REQUEST_LIMIT) && userMicros && globalMicros && reservation && parallel),
    requests: requests ?? 0, userMicros: userMicros ?? 0, globalMicros: globalMicros ?? 0,
    reservation: reservation ?? 0, parallel: parallel ?? 0 };
}

// Reservations are deliberately conservative until provider usage is reconciled.
// Redis TIME defines the UTC window consistently across API instances.
export const RESERVE_SCRIPT = `
local t = redis.call('TIME')
local day = math.floor(tonumber(t[1]) / 86400)
local user = KEYS[1] .. ':' .. day
local global = KEYS[2] .. ':' .. day
local lease = KEYS[3]
redis.call('ZREMRANGEBYSCORE', lease, '-inf', t[1])
if redis.call('ZCARD', lease) >= tonumber(ARGV[4]) then return 0 end
local requests = tonumber(redis.call('HGET', user, 'requests') or '0')
local userCost = tonumber(redis.call('HGET', user, 'cost') or '0')
local total = tonumber(redis.call('GET', global) or '0')
local amount = tonumber(ARGV[1])
if (tonumber(ARGV[2]) > 0 and requests >= tonumber(ARGV[2])) or userCost + amount > tonumber(ARGV[3]) or total + amount > tonumber(ARGV[5]) then return 0 end
redis.call('HINCRBY', user, 'requests', 1)
redis.call('HINCRBY', user, 'cost', amount)
redis.call('EXPIRE', user, 172800)
redis.call('INCRBY', global, amount)
redis.call('EXPIRE', global, 172800)
redis.call('ZADD', lease, tonumber(t[1]) + 300, ARGV[6])
redis.call('EXPIRE', lease, 360)
if KEYS[4] then redis.call('SET', KEYS[4], day .. ':' .. amount, 'EX', 172800) end
return 1
`;
// A reservation survives process failure as a conservative charge. Only a trusted
// provider usage receipt can reduce it. Settlement and lease renewal are atomic.
export const SETTLE_SCRIPT = `
local receipt = redis.call('GET', KEYS[4])
if not receipt then return 0 end
local day, amount = string.match(receipt, '^(%d+):(%d+)$')
if not day then return 0 end
local actual = tonumber(ARGV[2])
if actual and actual >= 0 then
  local delta = actual - tonumber(amount)
  redis.call('HINCRBY', KEYS[1] .. ':' .. day, 'cost', delta)
  redis.call('INCRBY', KEYS[2] .. ':' .. day, delta)
end
redis.call('ZREM', KEYS[3], ARGV[1])
redis.call('DEL', KEYS[4])
return 1
`;
export const RENEW_SCRIPT = `
if redis.call('EXISTS', KEYS[2]) == 0 then return 0 end
local t = redis.call('TIME')
local score = redis.call('ZSCORE', KEYS[1], ARGV[1])
if not score or tonumber(score) <= tonumber(t[1]) then return 0 end
redis.call('ZADD', KEYS[1], tonumber(t[1]) + 300, ARGV[1])
redis.call('EXPIRE', KEYS[1], 360)
return 1
`;
let client: Redis | undefined;
export type AiAccessTier = 'free' | 'referral' | 'plus' | 'pro';
export function tierAiCostPolicy(tier: AiAccessTier, env: NodeJS.ProcessEnv = process.env) {
  const base = aiCostPolicy(env);
  const key = `GPOINT_AI_${tier.toUpperCase()}_DAILY_BUDGET_MICROUSD`;
  const raw = env[key];
  const value = Number(raw);
  const valid = !!raw && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(value) && value <= 1_000_000_000;
  return { ...base, userMicros: valid ? value : base.userMicros, valid: base.valid && (tier === 'pro' ? valid : !raw || valid) };
}
// Pro is offered only with explicitly configured, larger admission limits.
export function proAiPolicyReady(env: NodeJS.ProcessEnv = process.env) {
  const plus = env.GPOINT_AI_PLUS_DAILY_BUDGET_MICROUSD;
  const pro = env.GPOINT_AI_PRO_DAILY_BUDGET_MICROUSD;
  const valid = (v: string | undefined) => !!v && /^[1-9]\d*$/.test(v) && Number.isSafeInteger(Number(v)) && Number(v) <= 1_000_000_000;
  return aiCostPolicy(env).enabled && aiCostPolicy(env).valid && valid(plus) && valid(pro) && Number(pro) > Number(plus);
}
export async function reserveAiBudget(userId: string, tier: AiAccessTier = 'free'): Promise<((actualMicroUsd?: number) => Promise<void>) | null> {
  if (tier === 'pro' && !proAiPolicyReady()) return null;
  const policy = tierAiCostPolicy(tier);
  if (!policy.enabled) return async () => {};
  if (!policy.valid) return null;
  try {
    client ??= new Redis(process.env.REDIS_URL!, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 2000 });
    if (client.status === 'wait') await client.connect();
    const id = createHash('sha256').update(userId).digest('hex');
    const user = 'gpoint:ai:user:' + id, global = 'gpoint:ai:global', lease = 'gpoint:ai:lease:' + id;
    const token = randomUUID(), receipt = 'gpoint:ai:reservation:' + token;
    const redis = client;
    const result = await redis.eval(RESERVE_SCRIPT, 4, user, global, lease, receipt,
      policy.reservation, policy.requests, policy.userMicros, policy.parallel, policy.globalMicros, token);
    if (result !== 1) return null;
    const timer = setInterval(() => { void redis.eval(RENEW_SCRIPT, 2, lease, receipt, token)
      .then(result => { if (result !== 1) console.warn('AI_BUDGET_LEASE_LOST'); })
      .catch(() => console.warn('AI_BUDGET_LEASE_RENEW_FAILED')); }, 60_000);
    timer.unref();
    return async (actual?: number) => {
      clearInterval(timer);
      if (actual !== undefined && (!Number.isSafeInteger(actual) || actual < 0 || actual > 1_000_000_000)) throw new Error('INVALID_AI_USAGE');
      try {
        // Missing usage retains the entire reservation, including after a crash.
        await redis.eval(SETTLE_SCRIPT, 4, user, global, lease, receipt, token, actual === undefined ? '-1' : String(actual));
      } catch { console.warn('AI_BUDGET_SETTLEMENT_FAILED'); }
    };
  } catch { console.warn('AI_BUDGET_RESERVATION_FAILED'); return null; }
}
