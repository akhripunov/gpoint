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
  return { enabled, valid: Boolean(env.REDIS_URL && requests && userMicros && globalMicros && reservation && parallel),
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
if requests >= tonumber(ARGV[2]) or userCost + amount > tonumber(ARGV[3]) or total + amount > tonumber(ARGV[5]) then return 0 end
redis.call('HINCRBY', user, 'requests', 1)
redis.call('HINCRBY', user, 'cost', amount)
redis.call('EXPIRE', user, 172800)
redis.call('INCRBY', global, amount)
redis.call('EXPIRE', global, 172800)
redis.call('ZADD', lease, tonumber(t[1]) + 300, ARGV[6])
redis.call('EXPIRE', lease, 360)
return 1
`;
let client: Redis | undefined;
export async function reserveAiBudget(userId: string): Promise<(() => Promise<void>) | null> {
  const policy = aiCostPolicy();
  if (!policy.enabled) return async () => {};
  if (!policy.valid) return null;
  try {
    client ??= new Redis(process.env.REDIS_URL!, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 2000 });
    if (client.status === 'wait') await client.connect();
    const id = createHash('sha256').update(userId).digest('hex');
    const lease = 'gpoint:ai:lease:' + id;
    const token = randomUUID();
    const result = await client.eval(RESERVE_SCRIPT, 3, 'gpoint:ai:user:' + id, 'gpoint:ai:global', lease,
      policy.reservation, policy.requests, policy.userMicros, policy.parallel, policy.globalMicros, token);
    if (result !== 1) return null;
    const redis = client;
    return async () => { try { await redis.zrem(lease, token); } catch { console.warn('AI_BUDGET_LEASE_RELEASE_FAILED'); } };
  } catch { console.warn('AI_BUDGET_RESERVATION_FAILED'); return null; }
}
