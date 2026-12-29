import hashlib
import importlib.util
import json
import re
import subprocess
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]
MIGRATION_NAME = "20261105100000_gpoint_chat_policy_and_history_fences"
MIGRATION = ROOT / "packages/db/prisma/migrations" / MIGRATION_NAME / "migration.sql"
ALLOWLIST = ROOT / "packages/db/prisma/production-approved-migrations.json"
POSTGRES_REHEARSAL = ROOT / "tests/integration/gpoint-chat-schema-docker.py"


def test_postgres_rehearsal_waits_for_final_tcp_server(monkeypatch):
    spec = importlib.util.spec_from_file_location('schema_rehearsal', POSTGRES_REHEARSAL)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    final_server_ready = False
    tcp_probes = 0

    class ReachedFixture(Exception):
        pass

    def docker(*args, **kwargs):
        nonlocal final_server_ready, tcp_probes
        if 'pg_isready' in args:
            # PostgreSQL's temporary init server accepts socket connections
            # before shutting down; only its final server listens on TCP.
            if '-h' in args and args[args.index('-h') + 1] == '127.0.0.1':
                tcp_probes += 1
                final_server_ready = tcp_probes >= 2
                return subprocess.CompletedProcess(args, 0 if final_server_ready else 1)
            return subprocess.CompletedProcess(args, 0)
        if 'psql' in args:
            if not final_server_ready:
                raise RuntimeError('the database system is shutting down')
            raise ReachedFixture()
        return subprocess.CompletedProcess(args, 0)

    monkeypatch.setattr(module, 'docker', docker)
    monkeypatch.setattr(module.time, 'sleep', lambda _: None)
    monkeypatch.setattr('sys.argv', ['schema-rehearsal'])
    with pytest.raises(ReachedFixture):
        module.main()
    assert tcp_probes == 2


def test_gpoint_cutover_installs_one_global_policy_without_reading_regional_policy():
    sql = MIGRATION.read_text(encoding="utf-8").lower()

    assert "create table if not exists \"gpointchatpolicyprofile\"" in sql
    assert "agata.regional_policy_profiles" not in sql
    assert "'gpoint-terms-v1','gpoint-privacy-v1','active'" in sql
    assert '"minimum_age":18' in sql
    assert '"ai_disclosure_required":true' in sql
    assert 'from agata.consents' in sql
    assert 'from agata.age_assurances' in sql
    assert 'from agata.ai_disclosure_receipts' not in sql
    for table in ("agata.conversations", "agata.messages", "agata.memories"):
        assert f"from {table}" not in sql
    for table in (
        'insert into "gpointlegacyconversationfence"',
        'insert into "gpointlegacyconversationarchive"',
        'insert into "gpointlegacymessagearchive"',
    ):
        assert table not in sql


def test_schema_only_pilot_migration_is_the_exact_production_allowlisted_checksum():
    manifest = json.loads(ALLOWLIST.read_text(encoding="utf-8"))
    expected = hashlib.sha256(MIGRATION.read_bytes()).hexdigest()

    assert manifest["migrations"].get(MIGRATION_NAME) == expected


def test_postgres_rehearsal_checks_global_policy_legacy_state_and_archive_non_transfer():
    rehearsal = POSTGRES_REHEARSAL.read_text(encoding="utf-8")

    assert "GPOINT_AGATA_SOURCE_STATE_UNCHANGED=PASS" in rehearsal
    assert "GPOINT_GLOBAL_POLICY=PASS version=1 terms=gpoint-terms-v1 privacy=gpoint-privacy-v1" in rehearsal
    assert "GPOINT_LATEST_CONSENT_AND_AGE_WINS=PASS consent_rows=4 active_chat_rows=1 active_memory_rows=0 age=latest-event-state-wins" in rehearsal
    assert "GPOINT_NEW_DISCLOSURE_REQUIRED=PASS legacy_receipt_stays_in_agata=true" in rehearsal
    assert "GPOINT_AGATA_HISTORY_AND_MEMORY_NOT_COPIED=PASS" in rehearsal


def test_global_self_attestation_version_accounts_for_legacy_non_global_age_rows():
    # The database uniqueness constraint is per user across all scopes, not
    # per tenant. Both entry and chat attestations must allocate the next
    # version under the same user-row lock, including legacy age rows.
    schema = (ROOT / "packages/db/prisma/schema.prisma").read_text()
    age_model = schema.split("model GpointAgeAssurance {", 1)[1].split("\n}", 1)[0]
    assert "@@unique([userId, version]" in age_model
    for path in ("apps/api/src/gpoint-chat-store.ts", "apps/api/src/app-age-store.ts"):
        source = (ROOT / path).read_text()
        lock = 'SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE'
        lookup = "tx.gpointAgeAssurance.findFirst({ where: { userId }, orderBy: { version: 'desc' } })"
        create = "tx.gpointAgeAssurance.create("
        assert source.index(lock) < source.index(lookup) < source.index(create)
        assert "version: (latest?.version ?? 0) + 1" in source
        assert "jurisdiction" not in source


def test_gpoint_messages_never_reuses_legacy_agata_jurisdiction():
    source = (ROOT / "apps/api/src/messages.ts").read_text()
    # The retired AGATA transport carried an explicit GLOBAL jurisdiction.
    # Eros uses the tenant-pinned GPoint policy, without a jurisdiction field.
    store = (ROOT / "apps/api/src/gpoint-chat-store.ts").read_text()
    assert "jurisdiction" not in source
    assert "jurisdiction" not in store
    assert "agata-client" not in source
    assert "agata-integration" not in source
    assert not re.search(r"\bagata\s*\.", source, re.IGNORECASE)
    assert "return recordGpointChatConsent(prisma, userId," in source
    # Unified onboarding returns the same tenant-pinned age record plus the
    # creator policy notice. Scope the assertion to the authenticated endpoint.
    self_attest = source.split("@Post('self-attest')", 1)[1]
    assert "const userId = authenticatedUser(headers);" in self_attest
    assert "if (body?.confirmed18Plus !== true)" in self_attest
    # Age persistence must complete before the optional notice is loaded.
    assert re.search(
        r"const ageAssurance = await recordGpointSelfAttestation\(prisma, userId, body\.confirmed18Plus\);\s*"
        r"return withOptionalCreatorPolicyNotice\(userId, ageAssurance, creatorServiceNotice\);",
        self_attest,
    )
    state = source.split("@Get('state')", 1)[1].split("@Post('policy-acceptance')", 1)[0]
    assert re.search(
        r"const ageAssurance = await loadGpointAgeAssurance\(prisma, userId\);\s*"
        r"return withOptionalCreatorPolicyNotice\(userId, ageAssurance, creatorServiceNotice\);",
        state,
    )
    assert "sourceTenantId: tenantId" in store
    assert "GPOINT_CHAT_POLICY_TENANT_ID" in store
    assert "await requireMessageAgeAssurance(userId);" in source
    send = source.split("@Post('creator/:creatorId')", 1)[1].split("@Controller('age-assurance')", 1)[0]
    # Points hooks must preserve the authenticated Eros call and its tracking flags.
    assert re.search(
        r"result = await sendErosMessage\(userId, creatorId, creator, clientMessageId, text,"
        r" !testPersonaManagement && !creator\.profile\?\.isTestPersona, verifiedRevenueUser, hooks, "
        r"typeof body\.postId === 'string' \? body\.postId : undefined, isWebSession\(token\)\);",
        send,
    )
    assert "const clientMessageId = body.clientMessageId;" in send
    assert "await attachPointsSession(prisma, userId, clientMessageId, claim.token, erosUserId, sessionId)" in send
    assert "await settlePoints(prisma, userId, clientMessageId, { responseId })" in send
    assert "resolveVerifiedTelegramProductionSession(token, telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!)) === userId" in send
    assert send.index("await requireMessageAgeAssurance(userId);") < send.index("await sendErosMessage(")
    assert send.index("await canRouteErosChat(userId, creator)") < send.index("await sendErosMessage(")
    # Budget reservations must fail before generation and release in finally.
    assert send.index("await requireMessageAgeAssurance(userId);") < send.index("await reserveAiBudget(userId, tier)")
    assert send.index("await assertChatAccess(prisma, userId)") < send.index("await reserveAiBudget(userId, tier)")
    assert send.index("await reserveAiBudget(userId, tier)") < send.index("await sendErosMessage(")
    assert re.search(r"if \(!releaseBudget\) throw new HttpException\(\{ code: 'AI_BUDGET_LIMITED' \}, 429\);", send)
    assert re.search(
        r"try \{\s*const token = [^;]+;\s*const verifiedRevenueUser = [\s\S]*?;"
        r"[\s\S]*?result = await sendErosMessage\([^;]+;[\s\S]*?throw error;\s*\}\s*"
        r"return result;\s*\} finally \{ await releaseBudget\(\); \}", send
    )
    assert send.index("await reservePoints(") < send.index("await sendErosMessage(")
    assert send.index("resolveVerifiedTelegramProductionSession(token,") < send.index("await sendErosMessage(")



def test_local_eros_queue_integration_uses_test_allowlist_mode():
    script = (ROOT / "services/eros-engine/run-local-e2e.sh").read_text()
    start = script.index('docker_local run --name "$integration_container"')
    end = script.index("echo LOCAL_E2E_GPOINT_QUEUE_RLS_TENANT_ISOLATION=PASS", start)
    isolated_runner = script[start:end]
    assert "-e NODE_ENV=test" in isolated_runner
    assert "-e EROS_WORKER_DISPOSABLE_TEST_DB=1" in isolated_runner


def test_consent_migration_keeps_only_the_latest_legacy_active_row_current():
    sql = MIGRATION.read_text(encoding="utf-8").lower()
    assert re.search(
        r'row_number\(\) over \(partition by c\.tenant_id,c\.user_id,c\.purpose\s+'
        r'order by coalesce\(c\.revoked_at,c\.granted_at\) desc,\s*case when c\.revoked_at is null then 1 else 0 end,c\.granted_at desc,c\.id desc\) as latest_event_rank',
        sql,
    )
    assert re.search(r'when revoked_at is null and latest_event_rank > 1 then latest_event_at', sql)
    assert re.search(
        r'order by u\.id,\s*case when a\.status=\'expired\' then coalesce\(a\.expires_at,a\.created_at\)\s*'
        r'else coalesce\(a\.verified_at,a\.asserted_at,a\.created_at\) end desc,\s*'
        r'a\.created_at desc,a\.version desc,a\.id desc', sql,
    )
