import importlib.util
import json
from pathlib import Path
import hashlib
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("eros_native_database", ROOT / "scripts/eros-native-database.py")
DB = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(DB)


def ledger(version=1, checksum="a" * 96, description="initial"):
    return [{"version": version, "description": description, "success": True, "checksum": checksum}]


def facts(database="eros"):
    return {"name": database, "owner": "eros_ddl", "allowConnect": True,
            "publicConnect": False, "runtimeConnect": True, "migratorConnect": True,
            "runtimeDbCreate": False, "migratorDbCreate": False, "runtimeDbTemp": True,
            "otherConnect": [],
            "marker": "a" * 48, "extension": "0.8.6", "engineOwner": "eros_ddl",
            "clusterSystemIdentifier": "742001",
            "runtimeSchemaUsage": True, "runtimeSchemaCreate": False,
            "migratorSchemaUsage": True, "migratorSchemaCreate": True,
            "runtimePublicSchemaCreate": False,
            "runtimePublicSchemaUsage": True, "migratorPublicSchemaCreate": True,
            "runtimeUnauthorizedTables": 0, "runtimeUnauthorizedSequences": 0, "serverVersionNum": 160001,
            "runtimeForeign": [], "migratorForeign": [], "sizeBytes": 1024,
            "roles": [{"name": "eros_ddl", "login": False, "superuser": False, "createdb": False,
                       "createrole": False, "bypassrls": False, "inherit": False},
                      {"name": "eros_runtime", "login": True, "superuser": False, "createdb": False,
                       "createrole": False, "bypassrls": True, "inherit": False},
                      {"name": "eros_migrator", "login": True, "superuser": False, "createdb": False,
                       "createrole": False, "bypassrls": False, "inherit": False}]}


class ErosNativeDatabaseTests(unittest.TestCase):
    def test_backup_restore_fails_closed_when_tmpfs_cannot_hold_two_plaintext_copies(self):
        required = 2 * 1024 + 256 * 1024 * 1024
        with patch.object(DB, "_tmpfs_free_bytes", return_value=required - 1):
            with self.assertRaisesRegex(RuntimeError, "insufficient tmpfs storage"):
                DB._require_tmpfs_capacity(1024)

    def test_backup_restore_accepts_tmpfs_headroom_for_two_plaintext_copies(self):
        required = 2 * 1024 + 256 * 1024 * 1024
        with patch.object(DB, "_tmpfs_free_bytes", return_value=required):
            DB._require_tmpfs_capacity(1024)

    def test_recovery_backup_is_age_encrypted_without_putting_plaintext_in_argv(self):
        plaintext_bytes = b"synthetic postgres dump content"
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "plain.dump"
            staged = Path(directory) / "recovery.dump.age"
            source.write_bytes(plaintext_bytes)

            def encrypt(argv, **kwargs):
                self.assertEqual(argv[:3], ["age", "-r", "age1" + "a" * 58])
                self.assertEqual(Path(argv[-1]), staged)
                self.assertEqual(kwargs["stdin"].read(), plaintext_bytes)
                staged.write_bytes(b"age-encryption.org/v1\nsynthetic-ciphertext")
                return SimpleNamespace(returncode=0, stdout="", stderr="")

            with patch.object(DB, "_age_recipient", return_value="age1" + "a" * 58), \
                 patch.object(DB, "_run", side_effect=encrypt) as run:
                DB._encrypt_backup_to_staged_path(source, staged)
            self.assertEqual(run.call_count, 1)
            self.assertNotIn(plaintext_bytes.decode(), " ".join(run.call_args.args[0]))
            self.assertNotIn(plaintext_bytes, staged.read_bytes())
            self.assertEqual(staged.stat().st_mode & 0o777, 0o600)

    def test_recovery_backup_rejects_non_age_output_and_removes_partial_stage(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "plain.dump"
            staged = Path(directory) / "recovery.dump.age"
            source.write_bytes(b"synthetic postgres dump")

            def corrupt_encrypt(_argv, **_kwargs):
                staged.write_bytes(b"plaintext or corrupt bytes")
                return SimpleNamespace(returncode=0, stdout="", stderr="")

            with patch.object(DB, "_age_recipient", return_value="age1" + "a" * 58), \
                 patch.object(DB, "_run", side_effect=corrupt_encrypt):
                with self.assertRaisesRegex(RuntimeError, "not age-encrypted"):
                    DB._encrypt_backup_to_staged_path(source, staged)
            self.assertFalse(staged.exists())

    def test_world_writer_requires_exact_effective_permissions_and_no_foreign_connect(self):
        valid = facts()
        valid["worldWriterExists"] = True
        valid["otherConnect"] = ["eros_world_writer"]
        with patch.object(DB, "_docker_psql", side_effect=[json.dumps(valid), "t"]) as psql:
            self.assertEqual(DB._database_facts("a" * 48)["otherConnect"], ["eros_world_writer"])
            self.assertIn("WITH writer AS", psql.call_args.args[1])
        with patch.object(DB, "_docker_psql", side_effect=[json.dumps(valid), "f"]):
            with self.assertRaisesRegex(RuntimeError, "world writer effective ACL"):
                DB._database_facts("a" * 48)
        for unexpected in ([], ["eros_world_writer", "other_role"]):
            bad = dict(valid, otherConnect=unexpected)
            with patch.object(DB, "_docker_psql", return_value=json.dumps(bad)):
                with self.assertRaisesRegex(RuntimeError, "identity or ACL"):
                    DB._database_facts("a" * 48)
        restored = dict(facts("eros_check_123_1"), worldWriterExists=True)
        with patch.object(DB, "_docker_psql", return_value=json.dumps(restored)) as psql:
            DB._database_facts("a" * 48, "eros_check_123_1")
            self.assertEqual(psql.call_count, 1)

    def test_database_inventory_quotes_database_names_as_sql_string_literals(self):
        database = "eros_check_123_1"
        with patch.object(DB, "_docker_psql", return_value=json.dumps(facts(database))) as psql:
            DB._database_facts("a" * 48, database)
        query = psql.call_args.args[1]
        self.assertIn("d.datname='eros_check_123_1'", query)
        self.assertIn("x.datname NOT IN ('eros','eros_check_123_1')", query)
        self.assertNotIn('d.datname="eros_check_123_1"', query)

    def test_acl_gate_accepts_dedicated_database_and_rejects_each_boundary(self):
        with patch.object(DB, "_docker_psql", return_value=json.dumps(facts())):
            self.assertEqual(DB._database_facts("a" * 48)["owner"], "eros_ddl")
        for key, value in (("owner", "postgres"), ("publicConnect", True),
                           ("runtimeForeign", ["gpoint"]), ("migratorForeign", ["postgres"]),
                           ("otherConnect", ["other_role"]),
                           ("runtimeDbCreate", True), ("migratorDbCreate", True),
                           ("runtimeDbTemp", False), ("runtimeSchemaUsage", False),
                           ("runtimeSchemaCreate", True), ("runtimePublicSchemaCreate", True),
                           ("migratorSchemaCreate", False), ("runtimeUnauthorizedTables", 1),
                           ("runtimeUnauthorizedSequences", 1), ("runtimeConnect", False),
                           ("migratorConnect", False),
                           ("marker", "b" * 48), ("engineOwner", "postgres")):
            bad = facts(); bad[key] = value
            with patch.object(DB, "_docker_psql", return_value=json.dumps(bad)):
                with self.subTest(key=key), self.assertRaisesRegex(RuntimeError, "identity or ACL"):
                    DB._database_facts("a" * 48)

    def test_role_acl_rejects_superuser_and_wrong_runtime_bypass(self):
        for role_name, key, value in (("eros_runtime", "superuser", True),
                                      ("eros_runtime", "bypassrls", False),
                                      ("eros_migrator", "createdb", True),
                                      ("eros_ddl", "login", True)):
            bad = facts()
            next(row for row in bad["roles"] if row["name"] == role_name)[key] = value
            with patch.object(DB, "_docker_psql", return_value=json.dumps(bad)):
                with self.subTest(role=role_name, key=key), self.assertRaisesRegex(RuntimeError, "role privileges"):
                    DB._database_facts("a" * 48)

    def test_sqlx_ledger_allows_empty_bootstrap_but_rejects_missing_ledger_with_tables(self):
        with patch.object(DB, "_docker_psql", side_effect=["f", "0"]):
            self.assertEqual(DB._ledger(), [])
        with patch.object(DB, "_docker_psql", side_effect=["f", "1"]):
            with self.assertRaisesRegex(RuntimeError, "without its stock SQLx ledger"):
                DB._ledger()

    def test_sqlx_ledger_rejects_failed_rows_and_duplicate_versions(self):
        bad_rows = [ledger()[0] | {"success": False}, ledger()[0], ledger()[0]]
        for rows in ([bad_rows[0]], bad_rows[1:]):
            with patch.object(DB, "_docker_psql", side_effect=["t", json.dumps(rows)]):
                with self.assertRaisesRegex(RuntimeError, "failed or malformed|duplicated"):
                    DB._ledger()

    def test_sqlx_ledger_accepts_stock_sha384_and_rejects_non_sha384_checksums(self):
        with patch.object(DB, "_docker_psql", side_effect=["t", json.dumps(ledger())]):
            self.assertEqual(DB._ledger(), ledger())
        with patch.object(DB, "_docker_psql", side_effect=["t", json.dumps(ledger(checksum="a" * 64))]):
            with self.assertRaisesRegex(RuntimeError, "failed or malformed"):
                DB._ledger()

    def test_migration_delta_accepts_noop_or_append_and_rejects_drift(self):
        old = ledger()
        self.assertEqual(DB._migration_delta(old, old), [])
        self.assertEqual(DB._migration_delta(old, old + ledger(2, "b" * 96, "next")),
                         ledger(2, "b" * 96, "next"))
        with self.assertRaisesRegex(RuntimeError, "changed or removed"):
            DB._migration_delta(old, ledger(1, "c" * 96))
        with self.assertRaisesRegex(RuntimeError, "changed or removed"):
            DB._migration_delta(old, [])
        existing = [ledger(1)[0], ledger(3, "c" * 64, "later")[0]]
        with self.assertRaisesRegex(RuntimeError, "behind the live SQLx head"):
            DB._migration_delta(existing, [existing[0], ledger(2, "b" * 64, "late-old")[0], existing[1]])

    def test_official_v250_baseline_fold_requires_exact_upstream_and_history(self):
        old = [ledger(version, f"{version:096x}", f"migration_{version}")[0]
               for version in range(78)]
        squashed = [ledger(version, *reversed(DB.EROS_V270_HISTORY[version]))[0]
                    for version in (0, 78, 79, 80, 81)]
        self.assertEqual(DB._validate_baseline_transition(old, squashed, DB.EROS_V250_SHA), squashed)
        with self.assertRaisesRegex(RuntimeError, "confirmed upstream"):
            DB._validate_baseline_transition(old, squashed, "f" * 40)
        damaged = [dict(row) for row in squashed]
        damaged[1]["checksum"] = "0" * 96
        with self.assertRaisesRegex(RuntimeError, "exact upstream migration history"):
            DB._validate_baseline_transition(old, damaged, DB.EROS_V250_SHA)
        with self.assertRaisesRegex(RuntimeError, "confirmed upstream|exact upstream migration history"):
            DB._validate_baseline_transition(old[:-1], squashed, DB.EROS_V250_SHA)

    def test_confirmed_v231_source_manifest_checks_versions_descriptions_and_checksums(self):
        rows = [ledger(version, f"{version:096x}", f"migration_{version}")[0]
                for version in range(72)]
        digest = DB._migration_history_digest(rows)
        with patch.object(DB, "EROS_V221_HISTORY_SHA256", digest):
            self.assertEqual(DB._validate_v231_source_history(rows, DB.EROS_V231_SHA), rows)
            for field, value in (("version", 99), ("description", "changed"),
                                 ("checksum", "0" * 96)):
                damaged = [dict(row) for row in rows]
                damaged[5][field] = value
                with self.subTest(field=field), self.assertRaisesRegex(RuntimeError, "source SQLx history"):
                    DB._validate_v231_source_history(damaged, DB.EROS_V231_SHA)
            with self.assertRaisesRegex(RuntimeError, "source SQLx history"):
                DB._validate_v231_source_history(rows[:-1], DB.EROS_V231_SHA)
            with self.assertRaisesRegex(RuntimeError, "confirmed v2.3.1 upstream"):
                DB._validate_v231_source_history(rows, "f" * 40)

    def test_v270_ledger_uses_sqlx_descriptions_with_spaces(self):
        rows = [ledger(version, checksum, description.replace("_", " "))[0]
                for version, (description, checksum) in DB.EROS_V270_HISTORY.items()]
        self.assertEqual(rows[1]["description"], "chat images events event")
        self.assertEqual(DB._validate_v270_history(rows), rows)

    def test_official_v270_history_requires_exact_versions_and_checksums(self):
        rows = [ledger(version, *reversed(DB.EROS_V270_HISTORY[version]))[0]
                for version in DB.EROS_V270_HISTORY]
        self.assertEqual(DB._validate_v270_history(rows), rows)
        with self.assertRaisesRegex(RuntimeError, "exact upstream migration history"):
            DB._validate_v270_history(rows[:-1])
        damaged = [dict(row) for row in rows]
        damaged[-1]["description"] = "unconfirmed"
        with self.assertRaisesRegex(RuntimeError, "exact upstream migration history"):
            DB._validate_v270_history(damaged)

    def test_official_v281_history_requires_the_exact_0086_and_0087_checksums(self):
        rows = [ledger(version, *reversed(DB.EROS_V281_HISTORY[version]))[0]
                for version in DB.EROS_V281_HISTORY]
        self.assertEqual(DB._validate_v281_history(rows), rows)
        self.assertEqual([row["version"] for row in rows], [0, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87])
        damaged = [dict(row) for row in rows]
        damaged[-1]["checksum"] = "0" * 96
        with self.assertRaisesRegex(RuntimeError, "exact upstream migration history"):
            DB._validate_v281_history(damaged)

    def test_v281_migration_rehearsal_starts_only_from_a_known_empty_or_v270_history(self):
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        known = [ledger(version, *reversed(DB.EROS_V270_HISTORY[version]))[0]
                 for version in DB.EROS_V270_HISTORY]
        unsupported = known + [ledger(90, "a" * 96, "unknown")[0]]
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V281_SHA):
            self.assertEqual(DB._migration_stage_images([], image), [(image, DB.EROS_V281_SHA)])
            self.assertEqual(DB._migration_stage_images(known, image), [(image, DB.EROS_V281_SHA)])
            current = [ledger(version, *reversed(DB.EROS_V281_HISTORY[version]))[0]
                       for version in DB.EROS_V281_HISTORY]
            self.assertEqual(DB._migration_stage_images(current, image), [(image, DB.EROS_V281_SHA)])
            with self.assertRaisesRegex(RuntimeError, "unknown or unsupported"):
                DB._migration_stage_images(unsupported, image)

    def test_v270_to_v281_rehearsal_applies_and_readbacks_only_official_0086_and_0087(self):
        before = [ledger(version, *reversed(DB.EROS_V270_HISTORY[version]))[0]
                  for version in DB.EROS_V270_HISTORY]
        target = [ledger(version, *reversed(DB.EROS_V281_HISTORY[version]))[0]
                  for version in DB.EROS_V281_HISTORY]
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V281_SHA), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_ledger", return_value=target):
            actual, pending, receipts = DB._run_migration_chain(image, "eros_check_1_1", {}, before)
        self.assertEqual(actual, target)
        self.assertEqual([row["version"] for row in pending], [86, 87])
        migrate.assert_called_once_with(image, "eros_check_1_1", {})
        self.assertEqual(receipts[0]["upstreamSha"], DB.EROS_V281_SHA)

    def test_v284_exact_upgrade_and_unknown_or_corrupted_history_rejection(self):
        before = [ledger(v, *reversed(DB.EROS_V281_HISTORY[v]))[0] for v in DB.EROS_V281_HISTORY]
        target = [ledger(v, *reversed(DB.EROS_V284_HISTORY[v]))[0] for v in DB.EROS_V284_HISTORY]
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        self.assertEqual([r["version"] for r in target], [0, *range(78, 91)])
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V284_SHA), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_ledger", return_value=target):
            actual, pending, receipts = DB._run_migration_chain(image, "eros_check_1_1", {}, before)
            self.assertEqual(actual, target)
            self.assertEqual([r["version"] for r in pending], [88, 89, 90])
            self.assertEqual(receipts[0]["upstreamSha"], DB.EROS_V284_SHA)
            migrate.assert_called_once()
            migrate.reset_mock()
            for damaged in (before[:-1], before[:-1] + [dict(before[-1], checksum="0"*96)]):
                with self.assertRaisesRegex(RuntimeError, "history"):
                    DB._run_migration_chain(image, "eros_check_1_1", {}, damaged)
            migrate.assert_not_called()
            self.assertEqual(DB._migration_stage_images(target, image), [(image, DB.EROS_V284_SHA)])
        with self.assertRaisesRegex(RuntimeError, "exact upstream migration history"):
            DB._validate_exact_history(target[:-1], DB.EROS_V284_HISTORY)

    def test_v292_exact_upgrade_and_unknown_or_corrupted_history_rejection(self):
        before = [ledger(v, *reversed(DB.EROS_V284_HISTORY[v]))[0] for v in DB.EROS_V284_HISTORY]
        target = [ledger(v, *reversed(DB.EROS_V292_HISTORY[v]))[0] for v in DB.EROS_V292_HISTORY]
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        self.assertEqual([r["version"] for r in target], [0, *range(78, 92)])
        self.assertEqual(target[:-1], before)
        self.assertEqual(target[-1], ledger(91, "b956caa465bbfdefbe46384ab8a00e5bd301d17da6d847053c75b46a9e4d4e225b22fe59b91188494c2258e829bd52bf",
                                             "chat images events instance time idx")[0])
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V292_SHA), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_ledger", return_value=target):
            actual, pending, receipts = DB._run_migration_chain(image, "eros_check_1_1", {}, before)
            self.assertEqual(actual, target)
            self.assertEqual([r["version"] for r in pending], [91])
            self.assertEqual(receipts[0]["upstreamSha"], DB.EROS_V292_SHA)
            migrate.assert_called_once_with(image, "eros_check_1_1", {})
            migrate.reset_mock()
            for damaged in (before[:-1], before[:-1] + [dict(before[-1], checksum="0" * 96)],
                            target[:-1] + [dict(target[-1], success=False)],
                            target[:-1] + [dict(target[-1], checksum="0" * 96)],
                            target + ledger(92, "a" * 96, "unknown")):
                with self.assertRaisesRegex(RuntimeError, "history"):
                    DB._run_migration_chain(image, "eros_check_1_1", {}, damaged)
            migrate.assert_not_called()
            self.assertEqual(DB._migration_stage_images([], image), [(image, DB.EROS_V292_SHA)])
            actual, pending, _ = DB._run_migration_chain(image, "eros_check_1_1", {}, target)
            self.assertEqual(actual, target)
            self.assertEqual(pending, [])
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V292_SHA), \
             patch.object(DB, "_run_migrator"), \
             patch.object(DB, "_ledger", return_value=before):
            with self.assertRaisesRegex(RuntimeError, "exact upstream migration history"):
                DB._run_migration_chain(image, "eros_check_1_1", {}, before)

    def test_v2103_exact_upgrade_and_unknown_or_corrupted_history_rejection(self):
        before = [ledger(v, *reversed(DB.EROS_V292_HISTORY[v]))[0] for v in DB.EROS_V292_HISTORY]
        target = [ledger(v, *reversed(DB.EROS_V2103_HISTORY[v]))[0] for v in DB.EROS_V2103_HISTORY]
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        self.assertEqual([r["version"] for r in target], [0, *range(78, 97)])
        self.assertEqual(target[:-5], before)
        self.assertEqual([r["version"] for r in target[-5:]], list(range(92, 97)))
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V2103_SHA), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_ledger", return_value=target):
            actual, pending, receipts = DB._run_migration_chain(image, "eros_check_1_1", {}, before)
            self.assertEqual(actual, target)
            self.assertEqual([r["version"] for r in pending], list(range(92, 97)))
            self.assertEqual(receipts[0]["upstreamSha"], DB.EROS_V2103_SHA)
            migrate.assert_called_once_with(image, "eros_check_1_1", {})
            migrate.reset_mock()
            for damaged in (before[:-1], before[:-1] + [dict(before[-1], checksum="0" * 96)],
                            target[:-1] + [dict(target[-1], success=False)],
                            target[:-1] + [dict(target[-1], checksum="0" * 96)],
                            target + ledger(97, "a" * 96, "unknown")):
                with self.assertRaisesRegex(RuntimeError, "history"):
                    DB._run_migration_chain(image, "eros_check_1_1", {}, damaged)
            migrate.assert_not_called()
            self.assertEqual(DB._migration_stage_images([], image), [(image, DB.EROS_V2103_SHA)])
            actual, pending, _ = DB._run_migration_chain(image, "eros_check_1_1", {}, target)
            self.assertEqual(actual, target)
            self.assertEqual(pending, [])
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V2103_SHA), \
             patch.object(DB, "_run_migrator"), \
             patch.object(DB, "_ledger", return_value=before):
            with self.assertRaisesRegex(RuntimeError, "exact upstream migration history"):
                DB._run_migration_chain(image, "eros_check_1_1", {}, before)

    def test_v2112_exact_upgrade_and_unknown_or_corrupted_history_rejection(self):
        before = [ledger(v, *reversed(DB.EROS_V2103_HISTORY[v]))[0] for v in DB.EROS_V2103_HISTORY]
        target = [ledger(v, *reversed(DB.EROS_V2112_HISTORY[v]))[0] for v in DB.EROS_V2112_HISTORY]
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        self.assertEqual([r["version"] for r in target], [0, *range(78, 98)])
        self.assertEqual(target[:-1], before)
        self.assertEqual([r["version"] for r in target[-1:]], [97])
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V2112_SHA), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_ledger", return_value=target):
            actual, pending, receipts = DB._run_migration_chain(image, "eros_check_1_1", {}, before)
            self.assertEqual(actual, target)
            self.assertEqual([r["version"] for r in pending], [97])
            self.assertEqual(receipts[0]["upstreamSha"], DB.EROS_V2112_SHA)
            migrate.assert_called_once_with(image, "eros_check_1_1", {})
            migrate.reset_mock()
            for damaged in (before[:-1], before[:-1] + [dict(before[-1], checksum="0" * 96)],
                            target[:-1] + [dict(target[-1], success=False)],
                            target[:-1] + [dict(target[-1], checksum="0" * 96)],
                            target + ledger(98, "a" * 96, "unknown")):
                with self.assertRaisesRegex(RuntimeError, "history"):
                    DB._run_migration_chain(image, "eros_check_1_1", {}, damaged)
            migrate.assert_not_called()
            self.assertEqual(DB._migration_stage_images([], image), [(image, DB.EROS_V2112_SHA)])
            actual, pending, _ = DB._run_migration_chain(image, "eros_check_1_1", {}, target)
            self.assertEqual(actual, target)
            self.assertEqual(pending, [])
            actual, pending, _ = DB._run_migration_chain(image, "eros_check_1_1", {}, [])
            self.assertEqual(actual, target)
            self.assertEqual([r["version"] for r in pending], [0, *range(78, 98)])
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V2112_SHA), \
             patch.object(DB, "_run_migrator"), \
             patch.object(DB, "_ledger", return_value=before):
            with self.assertRaisesRegex(RuntimeError, "exact upstream migration history"):
                DB._run_migration_chain(image, "eros_check_1_1", {}, before)

    def test_v2113_exact_no_migration_upgrade_and_fail_closed(self):
        target = [ledger(v, *reversed(DB.EROS_V2112_HISTORY[v]))[0] for v in DB.EROS_V2112_HISTORY]
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V2113_SHA), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_ledger", return_value=target):
            actual, pending, receipts = DB._run_migration_chain(image, "eros_check_1_1", {}, target)
            self.assertEqual(actual, target)
            self.assertEqual(pending, [])
            self.assertEqual(receipts[0]["upstreamSha"], DB.EROS_V2113_SHA)
            migrate.assert_called_once_with(image, "eros_check_1_1", {})
            migrate.reset_mock()
            for damaged in (target[:-1], target[:-1] + [dict(target[-1], checksum="0" * 96)],
                            target[:-1] + [dict(target[-1], success=False)], target + ledger(98, "a" * 96, "unknown")):
                with self.assertRaisesRegex(RuntimeError, "history"):
                    DB._run_migration_chain(image, "eros_check_1_1", {}, damaged)
            migrate.assert_not_called()
            actual, pending, _ = DB._run_migration_chain(image, "eros_check_1_1", {}, [])
            self.assertEqual(actual, target)
            self.assertEqual([r["version"] for r in pending], [0, *range(78, 98)])
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V2113_SHA), \
             patch.object(DB, "_run_migrator"), \
             patch.object(DB, "_ledger", return_value=target[:-1]):
            with self.assertRaisesRegex(RuntimeError, "changed or removed an applied SQLx migration"):
                DB._run_migration_chain(image, "eros_check_1_1", {}, target)

    def test_v311_exact_two_migrations_noop_bootstrap_and_fail_closed(self):
        before = [ledger(v, *reversed(DB.EROS_V2112_HISTORY[v]))[0] for v in DB.EROS_V2112_HISTORY]
        target = [ledger(v, *reversed(DB.EROS_V311_HISTORY[v]))[0] for v in DB.EROS_V311_HISTORY]
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        self.assertEqual(target[:-2], before)
        self.assertEqual([r["version"] for r in target], [0, *range(78, 100)])
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V311_SHA), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_ledger", return_value=target):
            for initial, expected in ((before, [98, 99]), (target, []), ([], [0, *range(78, 100)])):
                actual, pending, receipts = DB._run_migration_chain(image, "eros_check_1_1", {}, initial)
                self.assertEqual(actual, target)
                self.assertEqual([r["version"] for r in pending], expected)
                self.assertEqual(receipts[0]["upstreamSha"], DB.EROS_V311_SHA)
            migrate.reset_mock()
            for damaged in (before[:-1], target[:-1], before[:-1] + [dict(before[-1], checksum="0" * 96)],
                            target[:-1] + [dict(target[-1], success=False)],
                            target + ledger(100, "a" * 96, "unknown")):
                with self.assertRaisesRegex(RuntimeError, "history"):
                    DB._run_migration_chain(image, "eros_check_1_1", {}, damaged)
            migrate.assert_not_called()
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V311_SHA), \
             patch.object(DB, "_run_migrator"), \
             patch.object(DB, "_ledger", return_value=target[:-1]):
            with self.assertRaisesRegex(RuntimeError, "exact upstream migration history"):
                DB._run_migration_chain(image, "eros_check_1_1", {}, before)

    def test_v312_exact_noop_bootstrap_and_fail_closed(self):
        target = [ledger(v, *reversed(DB.EROS_V311_HISTORY[v]))[0] for v in DB.EROS_V311_HISTORY]
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V312_SHA), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_ledger", return_value=target):
            for initial, expected in ((target, []), ([], [0, *range(78, 100)])):
                actual, pending, receipts = DB._run_migration_chain(image, "eros_check_1_1", {}, initial)
                self.assertEqual(actual, target)
                self.assertEqual([r["version"] for r in pending], expected)
                self.assertEqual(receipts[0]["upstreamSha"], DB.EROS_V312_SHA)
            migrate.reset_mock()
            for damaged in (target[:-2], target[:-1], target[:-1] + [dict(target[-1], checksum="0" * 96)],
                            target[:-1] + [dict(target[-1], success=False)], target + ledger(100, "a" * 96, "unknown")):
                with self.assertRaisesRegex(RuntimeError, "history"):
                    DB._run_migration_chain(image, "eros_check_1_1", {}, damaged)
            migrate.assert_not_called()
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V312_SHA), \
             patch.object(DB, "_run_migrator"), \
             patch.object(DB, "_ledger", return_value=target + ledger(100, "a" * 96, "unknown")):
            with self.assertRaisesRegex(RuntimeError, "exact upstream migration history"):
                DB._run_migration_chain(image, "eros_check_1_1", {}, target)

    def test_v311_world_compatibility_read_only_and_fail_closed(self):
        with patch.object(DB, "_docker_psql", side_effect=["0", "0"]) as read:
            DB._validate_v311_world_compatibility("eros")
            self.assertEqual(read.call_count, 2)
            self.assertTrue(all(call.args[0] == "eros" and call.args[1].startswith("SELECT count(*)") for call in read.call_args_list))
        for counts, reason in ((["1"], "without a nonblank worldview"), (["0", "1"], "removed world key"), (["unexpected"], "without a nonblank worldview")):
            with patch.object(DB, "_docker_psql", side_effect=counts):
                with self.assertRaisesRegex(RuntimeError, reason):
                    DB._validate_v311_world_compatibility("eros")

    def test_v221_to_v270_rehearsal_uses_only_pinned_official_migrators_in_order(self):
        before = [ledger(version, f"{version:096x}", f"migration_{version}")[0]
                  for version in range(72)]
        through_v231 = before + [ledger(version, f"{version:096x}", f"migration_{version}")[0]
                                 for version in range(72, 78)]
        folded = [ledger(version, *reversed(DB.EROS_V270_HISTORY[version]))[0]
                  for version in (0, 78, 79, 80, 81)]
        target = [ledger(version, *reversed(DB.EROS_V270_HISTORY[version]))[0]
                  for version in DB.EROS_V270_HISTORY]
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        with patch.object(DB, "EROS_V221_HISTORY_SHA256", DB._migration_history_digest(before)), \
             patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V270_SHA), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_ledger", side_effect=[through_v231, folded, target]):
            actual, pending, receipts = DB._run_migration_chain(image, "eros_check_1_1", {}, before)
        self.assertEqual(actual, target)
        self.assertEqual([row["version"] for row in pending], list(range(72, 86)))
        self.assertEqual([call.args[0] for call in migrate.call_args_list],
                         [DB.EROS_V231_IMAGE, DB.EROS_V250_IMAGE, image])
        self.assertEqual([receipt["upstreamSha"] for receipt in receipts],
                         [DB.EROS_V231_SHA, DB.EROS_V250_SHA, DB.EROS_V270_SHA])

    def test_existing_v231_history_is_checksum_checked_before_baseline_fold(self):
        before = [ledger(version, f"{version:096x}", f"migration_{version}")[0]
                  for version in range(78)]
        folded = [ledger(version, *reversed(DB.EROS_V270_HISTORY[version]))[0]
                  for version in (0, 78, 79, 80, 81)]
        target = [ledger(version, *reversed(DB.EROS_V270_HISTORY[version]))[0]
                  for version in DB.EROS_V270_HISTORY]
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        with patch.object(DB, "EROS_V231_HISTORY_SHA256", DB._migration_history_digest(before)), \
             patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V270_SHA), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_ledger", side_effect=[before, folded, target]):
            actual, pending, _ = DB._run_migration_chain(image, "eros_check_1_1", {}, before)
        self.assertEqual(actual, target)
        self.assertEqual([row["version"] for row in pending], list(range(78, 86)))
        self.assertEqual([call.args[0] for call in migrate.call_args_list],
                         [DB.EROS_V231_IMAGE, DB.EROS_V250_IMAGE, image])

    def test_v270_rehearsal_rejects_unknown_prebaseline_history_before_running_migrator(self):
        unsupported = ledger(0) + ledger(2, "b" * 96, "gap")
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V270_SHA), \
             patch.object(DB, "_run_migrator") as migrate:
            with self.assertRaisesRegex(RuntimeError, "unknown or unsupported"):
                DB._migration_stage_images(unsupported, image)
        migrate.assert_not_called()

    def test_v270_checks_full_source_checksum_manifest_before_any_migrator(self):
        source = [ledger(version, f"{version:096x}", f"migration_{version}")[0]
                  for version in range(72)]
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V270_SHA), \
             patch.object(DB, "_run_migrator") as migrate:
            with self.assertRaisesRegex(RuntimeError, "confirmed v2.3.1 upstream"):
                DB._run_migration_chain(image, "eros_check_1_1", {}, source)
        migrate.assert_not_called()

    def test_exact_image_run_identity_and_dsn_database_rewrite(self):
        with self.assertRaisesRegex(ValueError, "exact Eros candidate"):
            DB.lifecycle("prepare", "main", "ghcr.io/akhripunov/gpoint-eros@sha256:" + "a" * 64, "1-1")
        with self.assertRaisesRegex(ValueError, "exact Eros candidate"):
            DB.lifecycle("prepare", "a" * 40, "ghcr.io/akhripunov/gpoint-eros:latest", "1-1")
        self.assertEqual(DB._dsn_for_database("postgresql://eros_migrator:p%40ss@gpoint-eros-db:5432/eros", "eros_check_1_1"),
                         "postgresql://eros_migrator:p%40ss@gpoint-eros-db:5432/eros_check_1_1")

    def test_postgres_runtime_identity_requires_live_container_and_persistent_mounts(self):
        mounts = [{"Type": "volume", "Name": "postgres-data", "Source": "/var/lib/docker/volumes/postgres-data",
                   "Destination": "/var/lib/postgresql/data", "RW": True}]
        output = "a" * 64 + "|sha256:" + "b" * 64 + "|" + json.dumps(mounts) + "|true"
        with patch.object(DB, "_run", return_value=type("Result", (), {"stdout": output})()):
            identity = DB._postgres_identity()
        self.assertEqual(identity["containerId"], "a" * 64)
        self.assertEqual(identity["imageId"], "sha256:" + "b" * 64)
        with patch.object(DB, "_run", return_value=type("Result", (), {"stdout": "a" * 64 + "|sha256:" + "b" * 64 + "|[]|true"})()):
            with self.assertRaisesRegex(RuntimeError, "identity is incomplete"):
                DB._postgres_identity()

    def test_isolated_backup_restore_grants_only_runtime_roles_and_cleans_partial_restore(self):
        backup = Path("/protected/eros.dump.age")
        calls = []
        with tempfile.TemporaryDirectory() as directory, \
             patch.object(DB, "_decrypt_backup_to_tmpfs", return_value=Path(directory) / "decrypted.dump") as decrypt, \
             patch.object(DB, "_docker_psql", side_effect=lambda database, sql: calls.append((database, sql))), \
             patch.object(DB, "_run_stream") as restore:
            decrypted = decrypt.return_value
            decrypted.write_bytes(b"synthetic decrypted dump")
            DB._restore_backup_into(backup, "eros_check_123_1")
            self.assertEqual(restore.call_args.args[1], decrypted)
            self.assertFalse(decrypted.exists(), "decrypted temporary restore file must be removed")
        self.assertIn("CREATE DATABASE", calls[0][1])
        self.assertIn("REVOKE CONNECT ON DATABASE", calls[1][1])
        self.assertIn("TO eros_runtime, eros_migrator", calls[1][1])
        self.assertIn("pg_restore --exit-on-error", restore.call_args.args[0][-3])
        with tempfile.TemporaryDirectory() as directory:
            decrypted = Path(directory) / "decrypted.dump"
            decrypted.write_bytes(b"synthetic decrypted dump")
            with patch.object(DB, "_decrypt_backup_to_tmpfs", return_value=decrypted), \
                 patch.object(DB, "_docker_psql", side_effect=[None, RuntimeError("ACL grant failed")]), \
                 patch.object(DB, "_run_stream") as restore, patch.object(DB, "_drop_database") as drop:
                with self.assertRaisesRegex(RuntimeError, "ACL grant failed"):
                    DB._restore_backup_into(backup, "eros_check_123_1")
            self.assertFalse(decrypted.exists())
        restore.assert_not_called()
        drop.assert_called_once_with("eros_check_123_1")

    def test_apply_skips_schema_apply_when_rehearsal_has_no_pending_migrations(self):
        plan = {"schema": "gpoint-eros-native-db-plan/v1", "candidateSha": "a" * 40,
                "image": "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64,
                "runId": "123-1", "databaseIdentity": "a" * 48,
                "postgresIdentity": {"containerId": "d" * 64, "imageId": "sha256:" + "e" * 64,
                                     "mountsSha256": "f" * 64}, "clusterSystemIdentifier": "742001",
                "backupPath": "/opt/gpoint/backups/eros/native-123-1.dump.age",
                "backupSha256": hashlib.sha256(b"exact backup").hexdigest(),
                "baselineLedger": ledger(), "baselineLedgerSha256": DB._ledger_digest(ledger()),
                "targetLedger": ledger(), "targetLedgerSha256": DB._ledger_digest(ledger()),
                "pendingMigrations": [], "schemaApply": False, "rollbackCheck": False}
        with patch.object(DB, "_read_env", return_value={"EROS_DATABASE_IDENTITY": "a" * 48}), \
             patch.object(DB, "_postgres_identity", return_value=plan["postgresIdentity"]), \
             patch.object(DB, "_database_facts", return_value=facts()), \
             patch.object(DB, "_ledger", return_value=ledger()), \
             patch.object(DB, "BACKUP_DIR", Path("/opt/gpoint/backups/eros")), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_load_plan", return_value=plan), \
             patch.object(DB, "_file_digest", return_value=plan["backupSha256"]):
            DB._safe_write_plan = lambda *_: None
            result = DB.lifecycle("apply", "a" * 40, plan["image"], "123-1")
        self.assertFalse(result["schemaApply"])
        migrate.assert_not_called()

    def _run_prepare(self, *, before=None, after=None, mode="prepare"):
        before = ledger() if before is None else before
        after = before if after is None else after
        written = []
        with patch.object(DB, "_read_env", return_value={"EROS_DATABASE_IDENTITY": "a" * 48}), \
             patch.object(DB, "_postgres_identity", return_value={"containerId": "d" * 64,
                 "imageId": "sha256:" + "e" * 64, "mountsSha256": "f" * 64}), \
             patch.object(DB, "_database_facts", side_effect=[facts(), facts("eros_check_123_1"), facts("eros_check_123_1")]), \
             patch.object(DB, "_ledger", side_effect=[before, before, after]), \
             patch.object(DB, "_prepare_backup_and_restore", return_value=(Path("/opt/gpoint/backups/eros/native-123-1.dump.age"), "c" * 64)), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_image_upstream_sha", return_value="a" * 40), \
             patch.object(DB, "_safe_write_plan", side_effect=lambda path, plan: written.append(plan)), \
             patch.object(DB, "_drop_database") as drop:
            if mode == "rollback-check":
                result = DB.lifecycle(mode, "a" * 40, "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64, "123-1")
            else:
                result = DB.lifecycle(mode, "a" * 40, "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64, "123-1")
        return result, written, migrate, drop

    def test_prepare_rehearses_noop_and_pending_upgrade_on_isolated_restore(self):
        plan, written, migrate, drop = self._run_prepare()
        self.assertEqual(plan["pendingMigrations"], [])
        self.assertEqual(len(written), 1)
        migrate.assert_called_once_with("ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64,
                                        "eros_check_123_1", {"EROS_DATABASE_IDENTITY": "a" * 48})
        drop.assert_called_once_with("eros_check_123_1")

    def test_prepare_blocks_before_plan_when_post_migration_acl_drifts(self):
        written = []
        with patch.object(DB, "_read_env", return_value={"EROS_DATABASE_IDENTITY": "a" * 48}), \
             patch.object(DB, "_postgres_identity", return_value={"containerId": "d" * 64,
                 "imageId": "sha256:" + "e" * 64, "mountsSha256": "f" * 64}), \
             patch.object(DB, "_database_facts", side_effect=[facts(), facts("eros_check_123_1"),
                 RuntimeError("dedicated Eros database identity or ACL gate failed")]), \
             patch.object(DB, "_ledger", side_effect=[ledger(), ledger(), ledger()]), \
             patch.object(DB, "_prepare_backup_and_restore", return_value=(Path("/opt/gpoint/backups/eros/native-123-1.dump.age"), "c" * 64)), \
             patch.object(DB, "_run_migrator"), \
             patch.object(DB, "_image_upstream_sha", return_value="a" * 40), \
             patch.object(DB, "_safe_write_plan", side_effect=lambda path, plan: written.append(plan)), \
             patch.object(DB, "_drop_database") as drop:
            with self.assertRaisesRegex(RuntimeError, "identity or ACL gate failed"):
                DB.lifecycle("prepare", "a" * 40, "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64, "123-1")
        self.assertEqual(written, [])
        drop.assert_called_once_with("eros_check_123_1")

    def test_live_apply_runs_only_rehearsed_delta_and_verifies_exact_ledger(self):
        old = ledger()
        added = ledger(2, "b" * 64, "next")
        target = old + added
        plan = {"schema": "gpoint-eros-native-db-plan/v1", "candidateSha": "a" * 40,
                "image": "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64,
                "runId": "123-1", "databaseIdentity": "a" * 48,
                "postgresIdentity": {"containerId": "d" * 64, "imageId": "sha256:" + "e" * 64,
                                     "mountsSha256": "f" * 64}, "clusterSystemIdentifier": "742001",
                "backupPath": "/opt/gpoint/backups/eros/native-123-1.dump.age",
                "backupSha256": hashlib.sha256(b"exact backup").hexdigest(),
                "baselineLedger": old, "baselineLedgerSha256": DB._ledger_digest(old),
                "targetLedger": target, "targetLedgerSha256": DB._ledger_digest(target),
                "pendingMigrations": added,
                "migrationStages": [{"image": "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64,
                                     "upstreamSha": "a" * 40,
                                     "ledgerSha256": DB._ledger_digest(target)}],
                "schemaApply": True, "rollbackCheck": False}
        with patch.object(DB, "_read_env", return_value={"EROS_DATABASE_IDENTITY": "a" * 48}), \
             patch.object(DB, "_postgres_identity", return_value=plan["postgresIdentity"]), \
             patch.object(DB, "_database_facts", side_effect=[facts(), facts()]), \
             patch.object(DB, "_ledger", side_effect=[old, target]), \
             patch.object(DB, "BACKUP_DIR", Path("/opt/gpoint/backups/eros")), \
             patch.object(DB, "_load_plan", return_value=plan), \
             patch.object(DB, "_file_digest", return_value=plan["backupSha256"]), \
             patch.object(DB, "_image_upstream_sha", return_value="a" * 40), \
             patch.object(DB, "_run_migrator") as migrate:
            result = DB.lifecycle("apply", "a" * 40, plan["image"], "123-1")
        self.assertEqual(result["targetLedger"], target)
        migrate.assert_called_once_with(plan["image"], "eros", {"EROS_DATABASE_IDENTITY": "a" * 48})

    def test_live_apply_blocks_changed_stage_plan_before_any_migration(self):
        old = ledger()
        target = old + ledger(2, "b" * 96, "next")
        image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64
        plan = {"schema": "gpoint-eros-native-db-plan/v1", "candidateSha": "a" * 40,
                "image": image, "runId": "123-1", "databaseIdentity": "a" * 48,
                "postgresIdentity": {"containerId": "d" * 64, "imageId": "sha256:" + "e" * 64,
                                     "mountsSha256": "f" * 64}, "clusterSystemIdentifier": "742001",
                "backupPath": "/opt/gpoint/backups/eros/native-123-1.dump.age",
                "backupSha256": "c" * 64, "baselineLedger": old,
                "baselineLedgerSha256": DB._ledger_digest(old), "targetLedger": target,
                "targetLedgerSha256": DB._ledger_digest(target),
                "pendingMigrations": [target[-1]], "migrationStages": [], "rollbackCheck": False}
        with patch.object(DB, "_read_env", return_value={"EROS_DATABASE_IDENTITY": "a" * 48}), \
             patch.object(DB, "_postgres_identity", return_value=plan["postgresIdentity"]), \
             patch.object(DB, "_database_facts", return_value=facts()), \
             patch.object(DB, "_ledger", return_value=old), \
             patch.object(DB, "BACKUP_DIR", Path("/opt/gpoint/backups/eros")), \
             patch.object(DB, "_load_plan", return_value=plan), \
             patch.object(DB, "_file_digest", return_value=plan["backupSha256"]), \
             patch.object(DB, "_image_upstream_sha", return_value="a" * 40), \
             patch.object(DB, "_run_migrator") as migrate:
            with self.assertRaisesRegex(RuntimeError, "stage plan differs"):
                DB.lifecycle("apply", "a" * 40, image, "123-1")
        migrate.assert_not_called()

    def test_live_apply_rejects_database_drift_or_changed_backup_before_migration(self):
        old = ledger()
        plan = {"schema": "gpoint-eros-native-db-plan/v1", "candidateSha": "a" * 40,
                "image": "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64,
                "runId": "123-1", "databaseIdentity": "a" * 48,
                "postgresIdentity": {"containerId": "d" * 64, "imageId": "sha256:" + "e" * 64,
                                     "mountsSha256": "f" * 64}, "clusterSystemIdentifier": "742001",
                "backupPath": "/opt/gpoint/backups/eros/native-123-1.dump.age",
                "backupSha256": "c" * 64, "baselineLedger": old,
                "baselineLedgerSha256": DB._ledger_digest(old), "targetLedger": old,
                "targetLedgerSha256": DB._ledger_digest(old), "pendingMigrations": [],
                "schemaApply": False, "rollbackCheck": False}
        with patch.object(DB, "_read_env", return_value={"EROS_DATABASE_IDENTITY": "a" * 48}), \
             patch.object(DB, "_postgres_identity", return_value={"containerId": "d" * 64,
                 "imageId": "sha256:" + "e" * 64, "mountsSha256": "f" * 64}), \
             patch.object(DB, "BACKUP_DIR", Path("/opt/gpoint/backups/eros")), \
             patch.object(DB, "_load_plan", return_value=plan), \
             patch.object(DB, "_run_migrator") as migrate:
            with patch.object(DB, "_file_digest", return_value="d" * 64):
                with self.assertRaisesRegex(RuntimeError, "backup is missing or changed"):
                    DB.lifecycle("apply", "a" * 40, plan["image"], "123-1")
            migrate.assert_not_called()
            with patch.object(DB, "_file_digest", return_value="c" * 64), \
                 patch.object(DB, "_database_facts", return_value=facts()), \
                 patch.object(DB, "_ledger", return_value=ledger(1, "d" * 64)):
                with self.assertRaisesRegex(RuntimeError, "changed after isolated migration rehearsal"):
                    DB.lifecycle("apply", "a" * 40, plan["image"], "123-1")
            migrate.assert_not_called()


        newer = ledger(2, "b" * 64, "next")
        plan, written, migrate, drop = self._run_prepare(after=ledger() + newer)
        self.assertEqual(plan["pendingMigrations"], newer)
        self.assertTrue(plan["schemaApply"])
        self.assertEqual(len(written), 1)
        drop.assert_called_once_with("eros_check_123_1")

    def test_rollback_compatibility_requires_zero_migrations_and_records_no_downgrade_evidence(self):
        plan, written, migrate, drop = self._run_prepare(mode="rollback-check")
        self.assertTrue(plan["rollbackCheck"])
        self.assertEqual(plan["pendingMigrations"], [])
        self.assertEqual(len(written), 1)
        self.assertTrue(written[0]["rollbackCheck"])
        drop.assert_called_once_with("eros_check_123_1")
        with self.assertRaisesRegex(RuntimeError, "image rollback is incompatible"):
            self._run_prepare(mode="rollback-check", after=ledger() + ledger(2, "b" * 64, "next"))

    def test_eros_image_rollback_verification_requires_unchanged_database_and_recovery_backup(self):
        old = ledger()
        plan = {"schema": "gpoint-eros-native-db-plan/v1", "candidateSha": "a" * 40,
                "image": "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64,
                "runId": "123-1", "databaseIdentity": "a" * 48,
                "postgresIdentity": {"containerId": "d" * 64, "imageId": "sha256:" + "e" * 64,
                                     "mountsSha256": "f" * 64}, "clusterSystemIdentifier": "742001",
                "backupPath": "/opt/gpoint/backups/eros/native-123-1.dump.age",
                "backupSha256": "c" * 64, "baselineLedger": old,
                "targetLedger": old, "pendingMigrations": [], "rollbackCheck": True}
        with patch.object(DB, "_read_env", return_value={"EROS_DATABASE_IDENTITY": "a" * 48}), \
             patch.object(DB, "_postgres_identity", return_value=plan["postgresIdentity"]), \
             patch.object(DB, "_database_facts", return_value=facts()), \
             patch.object(DB, "_ledger", return_value=old), \
             patch.object(DB, "_load_plan", return_value=plan), \
             patch.object(DB, "_file_digest", return_value="c" * 64), \
             patch.object(DB, "_run_migrator") as migrate:
            result = DB.lifecycle("verify-unchanged", "a" * 40, plan["image"], "123-1")
        self.assertTrue(result["rollbackCheck"])
        migrate.assert_not_called()
        with patch.object(DB, "_read_env", return_value={"EROS_DATABASE_IDENTITY": "a" * 48}), \
             patch.object(DB, "_postgres_identity", return_value=plan["postgresIdentity"]), \
             patch.object(DB, "_database_facts", return_value=facts()), \
             patch.object(DB, "_ledger", return_value=ledger(2, "d" * 64, "unexpected")), \
             patch.object(DB, "_load_plan", return_value=plan), \
             patch.object(DB, "_file_digest", return_value="c" * 64):
            with self.assertRaisesRegex(RuntimeError, "database changed during image rollback"):
                DB.lifecycle("verify-unchanged", "a" * 40, plan["image"], "123-1")


class ErosWorldWriterHistoryTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("eros_world_writer", ROOT / "scripts/eros-world-writer.py")
        self.writer = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.writer)
        self.image = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "b" * 64

    def rows(self, history):
        return [ledger(version, *reversed(history[version]))[0] for version in history]

    def test_writer_accepts_only_exact_history_for_known_candidate(self):
        db = self.writer.DB
        for upstream, history in (
            (db.EROS_V281_SHA, db.EROS_V281_HISTORY),
            (db.EROS_V284_SHA, db.EROS_V284_HISTORY),
            (db.EROS_V292_SHA, db.EROS_V292_HISTORY),
            (db.EROS_V2103_SHA, db.EROS_V2103_HISTORY),
            (db.EROS_V2112_SHA, db.EROS_V2112_HISTORY),
            (db.EROS_V2113_SHA, db.EROS_V2112_HISTORY),
            (db.EROS_V311_SHA, db.EROS_V311_HISTORY),
            (db.EROS_V312_SHA, db.EROS_V311_HISTORY),
            (db.EROS_V332_SHA, db.EROS_V332_HISTORY),
            (db.EROS_V340_SHA, db.EROS_V340_HISTORY),
        ):
            with self.subTest(upstream=upstream), \
                 patch.object(db, "_image_upstream_sha", return_value=upstream) as inspect, \
                 patch.object(db, "_ledger", return_value=self.rows(history)) as live:
                self.writer.verify_candidate_history(self.image)
                inspect.assert_called_once_with(self.image)
                live.assert_called_once_with("eros")

    def test_writer_blocks_unknown_old_and_corrupt_history_before_credentials(self):
        db = self.writer.DB
        good = self.rows(db.EROS_V2103_HISTORY)
        corrupted = [dict(row) for row in good]
        corrupted[-1]["checksum"] = "0" * 96
        with patch.object(db, "_image_upstream_sha", return_value="f" * 40), \
             patch.object(db, "_ledger") as live:
            with self.assertRaisesRegex(RuntimeError, "unsupported Eros upstream"):
                self.writer.verify_candidate_history(self.image)
            live.assert_not_called()
        for bad in (self.rows(db.EROS_V281_HISTORY), corrupted, good[:-1]):
            with patch.object(db, "_image_upstream_sha", return_value=db.EROS_V2103_SHA), \
                 patch.object(db, "_ledger", return_value=bad):
                with self.assertRaisesRegex(RuntimeError, "exact upstream migration history"):
                    self.writer.verify_candidate_history(self.image)

    def test_writer_rejects_v2112_old_or_damaged_history(self):
        db = self.writer.DB
        target = self.rows(db.EROS_V2112_HISTORY)
        for bad in (self.rows(db.EROS_V2103_HISTORY),
                    target[:-1] + [dict(target[-1], checksum="0" * 96)],
                    target[:-1] + [dict(target[-1], success=False)]):
            for upstream in (db.EROS_V2112_SHA, db.EROS_V2113_SHA):
                with patch.object(db, "_image_upstream_sha", return_value=upstream), \
                     patch.object(db, "_ledger", return_value=bad):
                    with self.assertRaisesRegex(RuntimeError, "exact upstream migration history"):
                        self.writer.verify_candidate_history(self.image)

    def test_writer_rejects_v311_old_partial_or_corrupt_history(self):
        db = self.writer.DB
        target = self.rows(db.EROS_V311_HISTORY)
        for bad in (self.rows(db.EROS_V2112_HISTORY), target[:-1], target[:-1] + [dict(target[-1], checksum="0" * 96)], target[:-1] + [dict(target[-1], success=False)]):
            for upstream in (db.EROS_V311_SHA, db.EROS_V312_SHA):
                with patch.object(db, "_image_upstream_sha", return_value=upstream), \
                     patch.object(db, "_ledger", return_value=bad):
                    with self.assertRaisesRegex(RuntimeError, "exact upstream migration history"):
                        self.writer.verify_candidate_history(self.image)

    def test_provision_checks_exact_candidate_before_reading_writer_credentials(self):
        writer = self.writer
        with patch.object(writer.os, "geteuid", return_value=0), \
             patch.object(writer.DB, "lifecycle") as lifecycle, \
             patch.object(writer, "verify_candidate_history", side_effect=RuntimeError("history mismatch")) as verify, \
             patch.object(writer.SEC, "read_world_writer_env") as read_secret:
            acl_sha = hashlib.sha256((ROOT / "services/eros-engine/world-enrollment/writer-acl.sql").read_bytes()).hexdigest()
            with self.assertRaisesRegex(RuntimeError, "history mismatch"):
                writer.provision("a" * 40, self.image, "123-1", acl_sha, "ghcr.io/akhripunov/gpoint-runtime@sha256:" + "c" * 64)
            lifecycle.assert_called_once_with("verify-applied", "a" * 40, self.image, "123-1")
            verify.assert_called_once_with(self.image)
            read_secret.assert_not_called()


if __name__ == "__main__":
    unittest.main()


class ErosV332MigrationTests(unittest.TestCase):
    @staticmethod
    def rows(history):
        return [{"version": version, "description": description, "checksum": checksum, "success": True}
                for version, (description, checksum) in history.items()]

    def test_exact_official_stages_and_noop(self):
        image = "candidate-image"
        baseline = self.rows(DB.EROS_V311_HISTORY)
        stages = [self.rows(history) for history in
                  (DB.EROS_V315_HISTORY, DB.EROS_V322_HISTORY, DB.EROS_V332_HISTORY)]
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V332_SHA), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_ledger", side_effect=stages):
            final, pending, receipts = DB._run_migration_chain(image, "eros_check_1_1", {}, baseline)
        self.assertEqual([call.args[0] for call in migrate.call_args_list],
                         [DB.EROS_V315_IMAGE, DB.EROS_V322_IMAGE, image])
        self.assertEqual(final, stages[-1])
        self.assertEqual([row["version"] for row in pending], list(range(100, 110)))
        self.assertEqual([r["upstreamSha"] for r in receipts],
                         [DB.EROS_V315_SHA, DB.EROS_V322_SHA, DB.EROS_V332_SHA])
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V332_SHA), \
             patch.object(DB, "_run_migrator"), patch.object(DB, "_ledger", return_value=final):
            _, pending, _ = DB._run_migration_chain(image, "eros_check_1_1", {}, final)
        self.assertEqual(pending, [])

    def test_unknown_or_corrupted_history_stops_before_migration(self):
        baseline = self.rows(DB.EROS_V311_HISTORY)
        baseline[-1]["checksum"] = "0" * 96
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V332_SHA), \
             patch.object(DB, "_run_migrator") as migrate:
            for rows in (baseline, baseline[:-1], self.rows(DB.EROS_V322_HISTORY)):
                with self.assertRaises(RuntimeError):
                    DB._run_migration_chain("candidate-image", "eros_check_1_1", {}, rows)
            migrate.assert_not_called()

    def test_checkpoint_mismatch_stops_before_next_stage(self):
        baseline = self.rows(DB.EROS_V311_HISTORY)
        corrupted = self.rows(DB.EROS_V315_HISTORY)
        corrupted[-1]["checksum"] = "0" * 96
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V332_SHA), \
             patch.object(DB, "_run_migrator") as migrate, \
             patch.object(DB, "_ledger", return_value=corrupted):
            with self.assertRaises(RuntimeError):
                DB._run_migration_chain("candidate-image", "eros_check_1_1", {}, baseline)
            self.assertEqual(migrate.call_count, 1)


class ErosV340MigrationTests(unittest.TestCase):
    rows = staticmethod(ErosV332MigrationTests.rows)

    def test_exact_fold_and_two_migrations_noop_and_bootstrap(self):
        target = self.rows(DB.EROS_V340_HISTORY)
        for before, pending in [(self.rows(DB.EROS_V332_HISTORY), [110, 111]), (target, []), ([], [0, 110, 111])]:
            with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V340_SHA), \
                 patch.object(DB, "_run_migrator") as migrate, patch.object(DB, "_ledger", return_value=target):
                final, applied, receipts = DB._run_migration_chain("candidate-image", "eros_check_1_1", {}, before)
            self.assertEqual(final, target)
            self.assertEqual([row["version"] for row in applied], pending)
            self.assertEqual([r["upstreamSha"] for r in receipts], [DB.EROS_V340_SHA])
            migrate.assert_called_once()

    def test_unknown_partial_or_corrupt_history_stops(self):
        source = self.rows(DB.EROS_V332_HISTORY)
        broken = self.rows(DB.EROS_V340_HISTORY)
        broken[-1]["checksum"] = "0" * 96
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V340_SHA), \
             patch.object(DB, "_run_migrator") as migrate:
            for before in (source[:-1], broken, self.rows(DB.EROS_V322_HISTORY), self.rows(DB.EROS_V340_HISTORY)[:-1]):
                with self.assertRaises(RuntimeError):
                    DB._run_migration_chain("candidate-image", "eros_check_1_1", {}, before)
            migrate.assert_not_called()
            with patch.object(DB, "_ledger", return_value=broken), self.assertRaises(RuntimeError):
                DB._run_migration_chain("candidate-image", "eros_check_1_1", {}, source)
            migrate.assert_called_once()


class ErosV351MigrationTests(unittest.TestCase):
    rows = staticmethod(ErosV332MigrationTests.rows)

    def test_exact_stages_and_noop(self):
        old = self.rows(DB.EROS_V340_HISTORY)
        intermediate = self.rows(DB.EROS_V342_HISTORY)
        target = self.rows(DB.EROS_V351_HISTORY)
        for before, ledgers, versions, stages in [
            (old, [intermediate, target], [112, 113, 114], [DB.EROS_V342_SHA, DB.EROS_V351_SHA]),
            (intermediate, [target], [113, 114], [DB.EROS_V351_SHA]),
            (target, [target], [], [DB.EROS_V351_SHA]),
        ]:
            with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V351_SHA), \
                 patch.object(DB, "_verify_v342_image") as verify, \
                 patch.object(DB, "_run_migrator") as migrate, patch.object(DB, "_ledger", side_effect=ledgers):
                final, applied, receipts = DB._run_migration_chain("candidate", "eros", {}, before)
            self.assertEqual(final, target)
            self.assertEqual([r["version"] for r in applied], versions)
            self.assertEqual([r["upstreamSha"] for r in receipts], stages)
            self.assertEqual(migrate.call_count, len(stages))
            self.assertEqual(verify.call_count, int(DB.EROS_V342_SHA in stages))

    def test_partial_or_corrupt_history_never_migrates(self):
        old = self.rows(DB.EROS_V340_HISTORY)
        corrupt = self.rows(DB.EROS_V342_HISTORY)
        corrupt[-1]["checksum"] = "0" * 96
        with patch.object(DB, "_image_upstream_sha", return_value=DB.EROS_V351_SHA), \
             patch.object(DB, "_run_migrator") as migrate:
            for before in ([], old[:-1], corrupt, self.rows(DB.EROS_V351_HISTORY)[:-1]):
                with self.assertRaises(RuntimeError):
                    DB._run_migration_chain("candidate", "eros", {}, before)
            migrate.assert_not_called()

    def test_preservation_rejects_lost_rows_and_populated_new_tables(self):
        DB._validate_preserved_counts({"memories": 3, "new": 0}, {"memories": 3})
        for actual in ({"memories": 2}, {"memories": 3, "new": 1}, {}):
            with self.assertRaises(RuntimeError):
                DB._validate_preserved_counts(actual, {"memories": 3})

    def test_intermediate_image_requires_exact_digest_platform_and_version(self):
        image = DB.EROS_V342_IMAGE
        info = {"RepoDigests": [image], "Os": "linux", "Architecture": "amd64",
                "Config": {"Labels": {"org.opencontainers.image.version": "3.4.2"}}}
        with patch.object(DB, "_run", return_value=SimpleNamespace(stdout=json.dumps(info))):
            DB._verify_v342_image(image)
        for key, value in (("RepoDigests", []), ("Architecture", "arm64"), ("Config", {})):
            broken = {**info, key: value}
            with patch.object(DB, "_run", return_value=SimpleNamespace(stdout=json.dumps(broken))):
                with self.assertRaises(RuntimeError):
                    DB._verify_v342_image(image)
