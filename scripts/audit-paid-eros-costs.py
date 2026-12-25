#!/usr/bin/env python3
"""Read-only aggregate paid-period Eros cost audit on the existing GPoint VPS.

Run through scripts/gpoint-vps-runner.sh with REMOTE_CMD='python3 -'.
No conversation content, account IDs, tokens, or connection strings are emitted.
"""
import json
import re
import subprocess
import sys
import uuid

USER_NAMESPACE = uuid.UUID('b92c2772-7534-5a7c-8eed-ec08e0a9c45b')
MAX_PERIODS = 10000
DAYS = 30


def run(args, sql=None):
    result = subprocess.run(args, input=sql, text=True, capture_output=True, timeout=20)
    if result.returncode:
        raise RuntimeError('READ_ONLY_QUERY_FAILED')
    return result.stdout.strip()


def database_for(names, prefix):
    matches = [name for name in names if re.fullmatch(re.escape(prefix) + r'[0-9a-f]{40}-[0-9]+-[0-9]+', name)]
    if len(matches) != 1:
        raise RuntimeError('CONTAINER_IDENTITY_UNVERIFIED')
    info = json.loads(run(['docker', 'inspect', matches[0]]))[0]
    env = dict(item.split('=', 1) for item in info['Config']['Env'] if '=' in item)
    from urllib.parse import unquote, urlsplit
    url = urlsplit(env['DATABASE_URL'])
    if url.scheme not in ('postgres', 'postgresql') or not url.path.lstrip('/'):
        raise RuntimeError('DATABASE_IDENTITY_UNVERIFIED')
    return unquote(url.path.lstrip('/'))


def query(database, sql):
    return run(['docker', 'exec', '-i', '-e', 'TARGET_DB=' + database,
                '-e', 'PGOPTIONS=-c default_transaction_read_only=on',
                'shared_postgres_1', 'sh', '-c',
                'exec psql -X -q -A -t -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$TARGET_DB"'], sql)


def paid_periods(rows):
    result = []
    for line in rows.splitlines():
        user, start, end = json.loads(line)
        if not isinstance(user, str) or not user or len(user) > 128:
            raise RuntimeError('INVALID_PAID_PERIOD')
        if type(start) is not int or type(end) is not int or start >= end:
            raise RuntimeError('INVALID_PAID_PERIOD')
        result.append((str(uuid.uuid5(USER_NAMESPACE, user)), start, end))
    if len(result) > MAX_PERIODS:
        raise RuntimeError('PAID_PERIOD_LIMIT_EXCEEDED')
    return result


def usage_sql(periods):
    # UUIDs are generated locally, and timestamps are validated integers.
    values = ','.join("('%s'::uuid,%d,%d)" % p for p in periods)
    if not values:
        raise RuntimeError('NO_PERIODS')
    return f"""SET statement_timeout='5s';
    WITH periods(user_id, start_ms, end_ms) AS (VALUES {values}),
    per_user AS (
      SELECT u.user_id, count(g.generation_id) AS calls,
        count(CASE WHEN jsonb_typeof(g.usage->'cost')='number' THEN
          CASE WHEN (g.usage->>'cost')::numeric >= 0 THEN g.generation_id END END) AS priced,
        sum(CASE WHEN jsonb_typeof(g.usage->'cost')='number' THEN
          CASE WHEN (g.usage->>'cost')::numeric >= 0 THEN (g.usage->>'cost')::numeric END END) AS cost
      FROM (SELECT DISTINCT user_id FROM periods) u
      LEFT JOIN engine.chat_sessions s ON s.user_id=u.user_id
      LEFT JOIN engine.llm_generations g ON g.session_id=s.id
        AND g.created_at >= now() - interval '{DAYS} days'
        AND EXISTS (SELECT 1 FROM periods p WHERE p.user_id=u.user_id
          AND g.created_at >= to_timestamp(p.start_ms / 1000.0)
          AND g.created_at < to_timestamp(p.end_ms / 1000.0))
      GROUP BY u.user_id, s.user_id
    ), totals AS (
      SELECT user_id, sum(calls) AS calls, sum(priced) AS priced, sum(cost) AS cost
      FROM per_user GROUP BY user_id
    )
    SELECT json_build_object('paid_users', count(*), 'users_with_priced_usage', count(cost),
      'generations', coalesce(sum(calls),0), 'priced_generations', coalesce(sum(priced),0),
      'recorded_cost_usd', sum(cost), 'mean_recorded_usd_per_priced_user', avg(cost),
      'p50_recorded_usd_per_priced_user', percentile_cont(0.5) WITHIN GROUP (ORDER BY cost),
      'p95_recorded_usd_per_priced_user', percentile_cont(0.95) WITHIN GROUP (ORDER BY cost),
      'max_recorded_usd_per_priced_user', max(cost)) FROM totals;"""


def all_generation_usage_sql():
    # Include non-session generations and retries when they have recorded usage.
    # Provider-side costs without a generation receipt remain unmeasured.
    return f"""SET statement_timeout='5s';
      SELECT json_build_object('generations', count(*),
        'priced_generations', count(*) FILTER (WHERE jsonb_typeof(usage->'cost')='number'
          AND CASE WHEN jsonb_typeof(usage->'cost')='number' THEN (usage->>'cost')::numeric >= 0 ELSE false END),
        'recorded_cost_usd', sum(CASE WHEN jsonb_typeof(usage->'cost')='number'
          THEN CASE WHEN (usage->>'cost')::numeric >= 0 THEN (usage->>'cost')::numeric END END))
      FROM engine.llm_generations WHERE created_at >= now() - interval '{DAYS} days';"""


def main():
    names = run(['docker', 'ps', '--format', '{{.Names}}']).splitlines()
    core = database_for(names, 'gpoint-core-api-')
    eros = database_for(names, 'gpoint-eros-pilot-engine-')
    rows = query(core, f"""SET statement_timeout='5s';
      SELECT json_build_array(s."userId",
        floor(extract(epoch from p."startsAt" AT TIME ZONE 'UTC')*1000)::bigint,
        floor(extract(epoch from p."endsAt" AT TIME ZONE 'UTC')*1000)::bigint)
      FROM "PremiumSubscription" s JOIN "PremiumSubscriptionPeriod" p ON p."subscriptionId"=s.id
      WHERE s."authorizationEnvironment"='production' AND p."refundedAt" IS NULL
        AND p."startsAt" <= now() AT TIME ZONE 'UTC'
        AND p."endsAt" > (now() - interval '{DAYS} days') AT TIME ZONE 'UTC'
      LIMIT {MAX_PERIODS + 1};""")
    periods = paid_periods(rows)
    result = json.loads(query(eros, usage_sql(periods))) if periods else {'paid_users': 0}
    result.update(window_days=DAYS, source='eros.llm_generations.usage.cost',
                  coverage='session-linked recorded costs only; missing and non-session costs excluded')
    result['all_recorded_generations'] = json.loads(query(eros, all_generation_usage_sql()))
    result['all_generation_coverage'] = 'Includes recorded background and retry generations; embeddings and missing receipts may be outside this table. Reconcile with provider billing.'
    print(json.dumps(result, sort_keys=True))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('PAID_EROS_COST_AUDIT=BLOCKED (identity, query or schema verification failed)', file=sys.stderr)
        sys.exit(1)
