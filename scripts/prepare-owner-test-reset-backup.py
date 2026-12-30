#!/usr/bin/env python3
"""Protected operator tool. Reuse the native encrypted Eros backup and restore gate.

Run only on the authorized VPS with EROS_JWT_SECRET securely supplied in the
process environment. Optional execution submits the fresh proof directly to
the protected GPoint API after separate Telegram approval.
"""
import argparse
import hashlib
import hmac
import importlib.util
import json
import os
from pathlib import Path
import re
import time
import urllib.request

ID = re.compile(r"[A-Za-z0-9_-]{1,64}\Z")
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\Z", re.I)
DOMAIN = "gpoint-owner-test-backup/v1"
MAX_AGE_MS = 600_000


def b64(value):
    import base64
    return base64.urlsafe_b64encode(value).decode().rstrip("=")


def make_proof(scope, fingerprint, backup_sha, created_ms, secret):
    if (len(secret.encode()) < 32 or not all(ID.fullmatch(v) for v in scope[:2])
            or not all(UUID.fullmatch(v) for v in scope[2:])
            or not all(re.fullmatch(r"[a-f0-9]{64}", v) for v in (fingerprint, backup_sha))):
        raise ValueError("invalid proof inputs")
    payload = b64(json.dumps([DOMAIN, *scope, fingerprint, backup_sha, created_ms],
                             separators=(",", ":"), ensure_ascii=True).encode())
    key = hmac.new(secret.encode(), DOMAIN.encode(), hashlib.sha256).digest()
    return payload + "." + b64(hmac.new(key, payload.encode(), hashlib.sha256).digest())


def fingerprint(rows):
    if not isinstance(rows, list) or not 1 <= len(rows) <= 500:
        raise ValueError("invalid session inventory")
    if any(not isinstance(r, list) or len(r) != 3 or not UUID.fullmatch(r[0])
           or r[1] != "text" or type(r[2]) is not int for r in rows):
        raise ValueError("non-text or invalid session")
    rows = sorted(rows, key=lambda row: row[0].lower())
    if len({r[0].lower() for r in rows}) != len(rows):
        raise ValueError("duplicate session")
    return hashlib.sha256(json.dumps([[r[0].lower(), r[1], r[2]] for r in rows],
                                     separators=(",", ":")).encode()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("owner-user-id", "creator-id", "eros-user-id", "instance-id"):
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--execute-request-id", help="Execute an already Telegram-approved reset after backup verification")
    args = parser.parse_args()
    if args.execute_request_id and not UUID.fullmatch(args.execute_request_id):
        parser.error("invalid reset request ID")
    scope = [args.owner_user_id, args.creator_id, args.eros_user_id.lower(), args.instance_id.lower()]
    secret = os.environ.get("EROS_JWT_SECRET", "")
    if os.geteuid() != 0 or len(secret.encode()) < 32 or not all(ID.fullmatch(v) for v in scope[:2]) or not all(UUID.fullmatch(v) for v in scope[2:]):
        raise SystemExit("Protected operator identity, scope and signing configuration required")
    spec = importlib.util.spec_from_file_location("eros_native_backup", Path(__file__).with_name("eros-native-database.py"))
    native = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(native)
    created_ms = int(time.time() * 1000)
    run_id = f"{time.time_ns() % 10**19}-1"
    backup, digest = native._prepare_backup_and_restore(run_id)
    restored = "eros_check_" + run_id.replace("-", "_")
    try:
        # Only the isolated restored database is queried. UUIDs are validated above.
        query = f"""SELECT json_build_object(
          'owner', EXISTS(SELECT 1 FROM engine.persona_instances WHERE id='{scope[3]}'::uuid AND owner_uid='{scope[2]}'::uuid),
          'events', (SELECT count(*) FROM engine.persona_events WHERE instance_id='{scope[3]}'::uuid AND ends_at > now()),
          'groups', (SELECT count(*) FROM engine.chat_session_members m JOIN engine.chat_sessions s ON s.id=m.member_session_id
                     WHERE s.user_id='{scope[2]}'::uuid AND s.instance_id='{scope[3]}'::uuid),
          'activities', (SELECT count(*) FROM engine.chat_sessions WHERE user_id='{scope[2]}'::uuid
                     AND instance_id='{scope[3]}'::uuid AND NOT archived AND channel='activity'),
          'sessions', (SELECT json_agg(json_build_array(id::text, lower(channel::text),
            floor(extract(epoch FROM last_active_at)*1000)::bigint) ORDER BY id)
            FROM engine.chat_sessions WHERE user_id='{scope[2]}'::uuid AND instance_id='{scope[3]}'::uuid
              AND NOT archived AND channel NOT IN ('group', 'activity'))
        )"""
        facts = json.loads(native._docker_psql(restored, query))
        if not facts["owner"] or facts["events"] or facts["groups"] or facts["activities"]:
            raise ValueError("relationship has unexpected ownership or active external effects")
        fp = fingerprint(facts["sessions"])
        if int(time.time() * 1000) - created_ms > MAX_AGE_MS:
            raise ValueError("backup exceeds proof freshness window")
        proof = make_proof(scope, fp, digest, created_ms, secret)
        if args.execute_request_id:
            # Never expose the proof to the MCP, shell arguments or logs.
            class NoRedirect(urllib.request.HTTPRedirectHandler):
                def redirect_request(self, req, fp, code, msg, headers, newurl):
                    raise ValueError("reset endpoint redirect rejected")
            url = ("https://gpoint.one/api/creator/me/personas/" + scope[1]
                   + "/test-chat/owner-relationship-reset/execute")
            request = urllib.request.Request(url, data=json.dumps({
                "requestId": args.execute_request_id, "backupProof": proof
            }).encode(), headers={"Content-Type": "application/json"}, method="POST")
            try:
                with urllib.request.build_opener(NoRedirect()).open(request, timeout=300) as response:
                    result = json.load(response)
            except Exception:
                raise SystemExit("RESET_NOT_CONFIRMED: inspect protected server state before retrying") from None
            if result.get("status") != "completed":
                raise SystemExit("RESET_NOT_CONFIRMED: inspect protected server state before retrying")
            print(f"OWNER_TEST_BACKUP_RESTORE=PASS SHA256={digest} RESET=COMPLETED")
            return
        output = native.BACKUP_DIR / f"owner-test-reset-{run_id}.proof"
        fd = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "w") as stream:
            stream.write(proof + "\n")
            stream.flush()
            os.fsync(stream.fileno())
        print(f"OWNER_TEST_BACKUP_RESTORE=PASS SHA256={digest} PROOF_FILE={output}")
    finally:
        native._drop_database(restored)


if __name__ == "__main__":
    main()
