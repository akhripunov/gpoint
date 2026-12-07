import importlib.util
from pathlib import Path
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('eros_secrets', ROOT / 'scripts/eros-production-secrets.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ErosProductionSecretTests(unittest.TestCase):
    def _openrouter_fixture(self, root):
        path = root / 'openrouter.env'
        path.write_text('OPENROUTER_API_KEY=synthetic-provider-key-123456789\n')
        path.chmod(0o600)
        return path

    def _voyage_fixture(self, root):
        path = root / 'voyage.env'
        path.write_text('VOYAGE_API_KEY=synthetic-voyage-key-abcdefghijklmnopqrstuvwxyz\n')
        path.chmod(0o600)
        return path

    def test_openrouter_credential_required_and_preserved_on_regeneration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'eros.env'
            output = root / 'eros-engine.env'
            key_path = root / 'openrouter.env'
            MODULE.provision(source, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')
            with self.assertRaisesRegex(RuntimeError, 'credential is unavailable'):
                MODULE.write_native_engine_env(source, output, openrouter_env=key_path)
            self.assertFalse(output.exists())
            key_path = self._openrouter_fixture(root)
            voyage_path = self._voyage_fixture(root)
            first = MODULE.write_native_engine_env(source, output, openrouter_env=key_path, voyage_env=voyage_path)
            original = output.read_bytes()
            second = MODULE.write_native_engine_env(source, output, openrouter_env=key_path, voyage_env=voyage_path)
            self.assertEqual(original, output.read_bytes())
            self.assertEqual(first, second)
            self.assertIn(b'OPENROUTER_API_KEY=synthetic-provider-key-123456789', original)
            self.assertNotIn('synthetic-provider-key', first)
            key_path.chmod(0o644)
            with self.assertRaisesRegex(RuntimeError, 'permissions are unsafe'):
                MODULE.write_native_engine_env(source, output, openrouter_env=key_path, voyage_env=voyage_path)
            self.assertEqual(original, output.read_bytes())

    def test_openrouter_model_preflight_checks_pinned_models_without_live_network(self):
        import json
        from unittest.mock import MagicMock
        with tempfile.TemporaryDirectory() as tmp:
            key_path = self._openrouter_fixture(Path(tmp))
            calls = []
            def fake(request, timeout):
                body = json.loads(request.data)
                calls.append(body)
                response = MagicMock()
                response.status = 200
                response.read.return_value = json.dumps({'model': body['model'], 'choices': [{'message': {'content': 'READY'}}]}).encode()
                response.__enter__.return_value = response
                return response
            models = MODULE.verify_openrouter_models(credential_path=key_path, requester=fake)
            self.assertEqual(models, ('deepseek/deepseek-v4.1-flash-1017', 'deepseek/deepseek-v4-flash-0731'))
            self.assertEqual([x['model'] for x in calls], list(models))
            self.assertTrue(all(x['max_tokens'] == 32 for x in calls))
            self.assertTrue(all(x['reasoning'] == {'enabled': False} for x in calls))
            def rejected(request, timeout):
                raise MODULE.HTTPError(request.full_url, 402, 'synthetic failure', None, None)
            with self.assertRaisesRegex(RuntimeError, 'HTTP 402'):
                MODULE.verify_openrouter_models(credential_path=key_path, requester=rejected)

    def test_generates_persistent_credentials_without_emitting_values(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'eros.env'
            output = MODULE.provision(path, source_sha='a' * 40,
                                      image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                                      tenant_id='12345678-1234-4234-8234-123456789abc')
            first = MODULE.read_env(path)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(output, 'EROS_SECRET_STORE=READY')
            self.assertEqual(first['EROS_SOURCE_SHA'], 'a' * 40)
            self.assertEqual(first['EROS_TENANT_ID'], '12345678-1234-4234-8234-123456789abc')
            self.assertEqual(first['EROS_TEST_USER_IDS'], '')
            self.assertEqual(first['EROS_TEST_CREATOR_IDS'], '')
            self.assertTrue(first['EROS_JWT_SECRET'])
            self.assertNotIn('EROS_EMBEDDING_API_KEY', first)
            self.assertTrue(first['EROS_WORKER_SIGNING_SECRET'])
            self.assertTrue(first['EROS_WORKER_GATEWAY_TOKEN'])
            self.assertEqual(first['EROS_RUNTIME_DATABASE_URL'].split('@')[1], 'gpoint-eros-db:5432/eros')
            self.assertEqual(first['EROS_MIGRATOR_DATABASE_URL'].split('@')[1], 'gpoint-eros-db:5432/eros')
            self.assertNotIn(first['EROS_JWT_SECRET'], output)
            self.assertEqual(MODULE.provision(path, source_sha='c' * 40,
                                             image='ghcr.io/akhripunov/eros@sha256:' + 'd' * 64,
                                             tenant_id='12345678-1234-4234-8234-123456789abc'), output)
            second = MODULE.read_env(path)
            for key in ('EROS_JWT_SECRET', 'EROS_WORKER_SIGNING_SECRET',
                        'EROS_WORKER_GATEWAY_TOKEN', 'EROS_RUNTIME_PASSWORD', 'EROS_MIGRATOR_PASSWORD'):
                self.assertEqual(second[key], first[key])
            self.assertEqual(second['EROS_SOURCE_SHA'], 'c' * 40)

    def test_native_engine_environment_maps_stock_runtime_credentials_and_keeps_migrator_private(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'eros.env'
            output = root / 'eros-engine.env'
            MODULE.provision(source, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')
            self.assertEqual(MODULE.write_native_engine_env(source, output, openrouter_env=self._openrouter_fixture(root),
                                                            voyage_env=self._voyage_fixture(root)), 'EROS_NATIVE_ENV=READY')
            values = dict(line.split('=', 1) for line in output.read_text().splitlines())
            secrets = MODULE.read_env(source)
            self.assertEqual(output.stat().st_mode & 0o777, 0o600)
            self.assertEqual(values['DATABASE_URL'], secrets['EROS_RUNTIME_DATABASE_URL'])
            self.assertEqual(values['GPOINT_API_KEY'], secrets['EROS_BRIDGE_API_KEY'])
            self.assertEqual(values['SUPABASE_JWT_SECRET'], secrets['EROS_JWT_SECRET'])
            self.assertNotIn('EROS_PILOT_EMBEDDING_PROBE_URL', values)
            self.assertEqual(values['MODEL_CONFIG_PATH'], '/etc/eros-engine/model_config.toml')
            self.assertEqual(values['OPENROUTER_API_KEY'], 'synthetic-provider-key-123456789')
            self.assertNotIn('EROS_MIGRATOR_DATABASE_URL', values)

    def test_retired_embedding_key_is_optional_without_weakening_required_secrets(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / 'eros.env'
            production = root / 'production.env'
            engine = root / 'engine.env'
            api = root / 'api.env'
            tenant = '12345678-1234-4234-8234-123456789abc'
            args = dict(source_sha='a' * 40,
                        image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                        tenant_id=tenant)
            production.write_text('')
            MODULE.provision(path, **args)
            before = MODULE.read_env(path)
            self.assertNotIn('EROS_EMBEDDING_API_KEY', before)
            self.assertEqual(MODULE.check_prerequisites(path, **args), 'EXISTING')
            MODULE.provision(path, **args)
            self.assertEqual(MODULE.read_env(path), before)
            openrouter = self._openrouter_fixture(root)
            voyage = self._voyage_fixture(root)
            MODULE.write_native_engine_env(path, engine, openrouter_env=openrouter, voyage_env=voyage)
            MODULE.write_native_api_env(path, production, api)
            self.assertNotIn('GPOINT_EMBEDDINGS_API_KEY=', engine.read_text())
            self.assertNotIn('EROS_EMBEDDING_API_KEY=', api.read_text())
            self.assertIn('VOYAGE_API_KEY=', engine.read_text())
            self.assertNotIn('EROS_OLLAMA_EMBEDDING_URL=', api.read_text())
            # Legacy stores are still accepted, without rotation or deletion.
            with path.open('a') as stream:
                stream.write('EROS_EMBEDDING_API_KEY=synthetic-retired-key\n')
            self.assertEqual(MODULE.check_prerequisites(path, **args), 'EXISTING')
            MODULE.provision(path, **args)
            self.assertEqual(MODULE.read_env(path)['EROS_EMBEDDING_API_KEY'], 'synthetic-retired-key')
            MODULE.write_native_engine_env(path, engine, openrouter_env=openrouter, voyage_env=voyage)
            MODULE.write_native_api_env(path, production, api)
            self.assertNotIn('GPOINT_EMBEDDINGS_API_KEY=', engine.read_text())
            self.assertNotIn('EROS_EMBEDDING_API_KEY=', api.read_text())
            self.assertEqual(MODULE.read_env(path)['EROS_EMBEDDING_API_KEY'], 'synthetic-retired-key')
            # Missing real credentials must still stop before Apply.
            path.write_text('\n'.join(line for line in path.read_text().splitlines()
                                      if not line.startswith('EROS_BRIDGE_API_KEY=')) + '\n')
            original = path.read_bytes()
            for check in (MODULE.check_prerequisites, MODULE.provision):
                with self.assertRaisesRegex(RuntimeError, 'incomplete'):
                    check(path, **args)
            self.assertEqual(path.read_bytes(), original)

    def test_native_engine_environment_reads_voyage_key_from_protected_file_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'eros.env'
            output = root / 'eros-engine.env'
            openrouter = self._openrouter_fixture(root)
            voyage = root / 'voyage.env'
            voyage.write_text('VOYAGE_API_KEY=synthetic-voyage-key-abcdefghijklmnopqrstuvwxyz\n')
            voyage.chmod(0o600)
            MODULE.provision(source, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')
            result = MODULE.write_native_engine_env(source, output, openrouter_env=openrouter,
                                                    voyage_env=voyage)
            values = dict(line.split('=', 1) for line in output.read_text().splitlines())
            self.assertEqual(values['VOYAGE_API_KEY'], 'synthetic-voyage-key-abcdefghijklmnopqrstuvwxyz')
            self.assertEqual(output.stat().st_mode & 0o777, 0o600)
            self.assertNotIn('synthetic-voyage-key', result)
            voyage.chmod(0o644)
            original = output.read_bytes()
            with self.assertRaisesRegex(RuntimeError, 'Voyage credential permissions are unsafe'):
                MODULE.write_native_engine_env(source, output, openrouter_env=openrouter, voyage_env=voyage)
            self.assertEqual(output.read_bytes(), original)

    def test_native_api_environment_is_created_with_required_keys_and_never_logs_values(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'eros.env'
            production = root / 'production.env'
            output = root / 'eros-api.env'
            tenant = '12345678-1234-4234-8234-123456789abc'
            MODULE.provision(source, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id=tenant)
            production.write_text('GPOINT_AGATA_WORKER_TOKEN=worker-secret\n'
                                  'EROS_OLLAMA_EMBEDDING_URL=http://retired.invalid/api/embed\n')
            result = MODULE.write_native_api_env(source, production, output)
            values = dict(line.split('=', 1) for line in output.read_text().splitlines())
            self.assertEqual(result, 'EROS_API_ENV=READY')
            self.assertEqual(output.stat().st_mode & 0o777, 0o600)
            self.assertEqual(values['EROS_DATA_MODE'], 'gpoint-owned')
            self.assertEqual(values['EROS_ENABLED'], 'true')
            self.assertEqual(values['EROS_SERVICE_URL'], 'http://gpoint-eros:8080')
            self.assertEqual(values['EROS_WORKER_TENANT_ID'], tenant)
            self.assertEqual(values['GPOINT_CHAT_POLICY_TENANT_ID'], tenant)
            self.assertNotIn('GPOINT_CHAT_POLICY_JURISDICTION', values)
            self.assertNotIn('GPOINT_CHAT_POLICY_MARKET', values)
            self.assertEqual(values['GPOINT_EROS_WORKER_TOKEN'], MODULE.read_env(source)['EROS_WORKER_GATEWAY_TOKEN'])
            self.assertNotIn('GPOINT_AGATA_WORKER_TOKEN', values)
            self.assertNotIn('EROS_OLLAMA_EMBEDDING_URL', values)
            self.assertEqual(values['EROS_PRODUCTION_TEST_USER_IDS'], '')
            self.assertNotIn('worker-secret', result)
            for key in ('EROS_JWT_SECRET', 'EROS_BRIDGE_API_KEY', 'EROS_WORKER_SIGNING_SECRET'):
                self.assertEqual(values[key], MODULE.read_env(source)[key])

    def test_native_api_environment_uses_dedicated_eros_worker_auth_without_agata_config(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'eros.env'
            production = root / 'production.env'
            output = root / 'eros-api.env'
            tenant = '12345678-1234-4234-8234-123456789abc'
            MODULE.provision(source, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id=tenant)
            production.write_text('')

            result = MODULE.write_native_api_env(source, production, output)

            values = dict(line.split('=', 1) for line in output.read_text().splitlines())
            secrets = MODULE.read_env(source)
            self.assertEqual(result, 'EROS_API_ENV=READY')
            self.assertEqual(values['EROS_SERVICE_URL'], 'http://gpoint-eros:8080')
            self.assertEqual(values['GPOINT_EROS_WORKER_TOKEN'], secrets['EROS_WORKER_GATEWAY_TOKEN'])
            self.assertNotIn('GPOINT_AGATA_WORKER_TOKEN', values)
            self.assertNotIn(secrets['EROS_WORKER_GATEWAY_TOKEN'], result)

    def test_genome_write_secret_is_additively_generated_and_only_mapped_to_native_services(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'eros.env'
            engine_output = root / 'eros-engine.env'
            api_output = root / 'eros-api.env'
            production = root / 'production.env'
            production.write_text('')
            tenant = '12345678-1234-4234-8234-123456789abc'
            MODULE.provision(source, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/gpoint-eros@sha256:' + 'b' * 64,
                             tenant_id=tenant)
            previous = MODULE.read_env(source)
            previous.pop('GENOME_WRITE_SECRET', None)
            source.write_text(''.join(f'{key}={value}\n' for key, value in previous.items()))
            source.chmod(0o600)

            self.assertEqual(MODULE.check_prerequisites(source, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/gpoint-eros@sha256:' + 'b' * 64,
                             tenant_id=tenant), 'EXISTING_ADD_SECRET')
            MODULE.provision(source, source_sha='c' * 40,
                             image='ghcr.io/akhripunov/gpoint-eros@sha256:' + 'd' * 64,
                             tenant_id=tenant)
            upgraded = MODULE.read_env(source)
            self.assertGreaterEqual(len(upgraded['GENOME_WRITE_SECRET'].encode()), 32)
            for key, value in previous.items():
                if key in {'EROS_SOURCE_SHA', 'EROS_IMAGE', 'EROS_TEST_USER_IDS', 'EROS_TEST_CREATOR_IDS'}:
                    continue
                self.assertEqual(upgraded[key], value, key)
            MODULE.write_native_engine_env(source, engine_output, openrouter_env=self._openrouter_fixture(root),
                                           voyage_env=self._voyage_fixture(root))
            MODULE.write_native_api_env(source, production, api_output)
            engine = dict(line.split('=', 1) for line in engine_output.read_text().splitlines())
            api = dict(line.split('=', 1) for line in api_output.read_text().splitlines())
            self.assertEqual(engine['GENOME_WRITE_SECRET'], upgraded['GENOME_WRITE_SECRET'])
            self.assertEqual(api['EROS_GENOME_WRITE_SECRET'], upgraded['GENOME_WRITE_SECRET'])

    def test_genome_write_secret_must_be_at_least_32_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / 'eros.env'
            MODULE.provision(source, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/gpoint-eros@sha256:' + 'b' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')
            values = MODULE.read_env(source)
            values['GENOME_WRITE_SECRET'] = 'x' * 31
            source.write_text(''.join(f'{key}={value}\n' for key, value in values.items()))
            source.chmod(0o600)
            with self.assertRaisesRegex(RuntimeError, 'genome write secret is too short'):
                MODULE.check_prerequisites(source, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/gpoint-eros@sha256:' + 'b' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')

    def test_native_api_environment_ignores_obsolete_geographic_policy_values(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'eros.env'
            production = root / 'production.env'
            output = root / 'eros-api.env'
            MODULE.provision(source, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')
            production.write_text('GPOINT_CHAT_POLICY_JURISDICTION=US\nGPOINT_CHAT_POLICY_MARKET=us\n')
            self.assertEqual(MODULE.write_native_api_env(source, production, output), 'EROS_API_ENV=READY')
            values = dict(line.split('=', 1) for line in output.read_text().splitlines())
            self.assertNotIn('GPOINT_CHAT_POLICY_JURISDICTION', values)
            self.assertNotIn('GPOINT_CHAT_POLICY_MARKET', values)

    def test_native_api_environment_rejects_duplicate_production_keys_without_writing(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'eros.env'
            production = root / 'production.env'
            output = root / 'eros-api.env'
            tenant = '12345678-1234-4234-8234-123456789abc'
            MODULE.provision(source, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id=tenant)
            production.write_text('GPOINT_CHAT_POLICY_TENANT_ID=' + tenant + '\n'
                                  'GPOINT_CHAT_POLICY_TENANT_ID=' + tenant + '\n'
                                  'GPOINT_AGATA_WORKER_TOKEN=worker-secret\n')
            with self.assertRaisesRegex(RuntimeError, 'duplicate keys'):
                MODULE.write_native_api_env(source, production, output)
            self.assertFalse(output.exists())

    def test_rejects_unexpected_permissions_and_malformed_identity_without_replacing_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'eros.env'
            path.write_text('EROS_JWT_SECRET=existing\n')
            path.chmod(0o644)
            with self.assertRaisesRegex(RuntimeError, 'permissions'):
                MODULE.provision(path, source_sha='a' * 40,
                                 image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                                 tenant_id='12345678-1234-4234-8234-123456789abc')
            self.assertEqual(path.read_text(), 'EROS_JWT_SECRET=existing\n')
            self.assertEqual(MODULE.read_env(path)['EROS_JWT_SECRET'], 'existing')

    def test_rejects_symlinked_secret_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / 'outside.env'
            target.write_text('preserve-me\n')
            path = root / 'eros.env'
            path.symlink_to(target)
            with self.assertRaisesRegex(RuntimeError, 'symlink'):
                MODULE.provision(path, source_sha='a' * 40,
                                 image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                                 tenant_id='12345678-1234-4234-8234-123456789abc')
            self.assertEqual(target.read_text(), 'preserve-me\n')

    def test_rejects_symlinked_secret_directory_before_creating_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / 'real'
            target.mkdir()
            linked = root / 'linked'
            linked.symlink_to(target, target_is_directory=True)
            with self.assertRaisesRegex(RuntimeError, 'directory cannot be a symlink'):
                MODULE.provision(linked / 'eros.env', source_sha='a' * 40,
                                 image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                                 tenant_id='12345678-1234-4234-8234-123456789abc')
            self.assertEqual(list(target.iterdir()), [])

    def test_rejects_unknown_or_incomplete_existing_entries_without_rotation(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'eros.env'
            path.write_text('EROS_JWT_SECRET=existing\nUNEXPECTED=value\n')
            path.chmod(0o600)
            with self.assertRaisesRegex(RuntimeError, 'unexpected'):
                MODULE.provision(path, source_sha='a' * 40,
                                 image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                                 tenant_id='12345678-1234-4234-8234-123456789abc')
            self.assertIn('EROS_JWT_SECRET=existing', path.read_text())

    def test_uses_independent_cryptographic_values_for_each_secret(self):
        with tempfile.TemporaryDirectory() as tmp:
            values = MODULE._new_values('a' * 40, 'ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                                        '12345678-1234-4234-8234-123456789abc')
            tokens = [values[key] for key in ('EROS_JWT_SECRET',
                                               'EROS_WORKER_SIGNING_SECRET', 'EROS_RUNTIME_PASSWORD',
                                               'EROS_MIGRATOR_PASSWORD', 'EROS_DATABASE_IDENTITY')]
            self.assertEqual(len(set(tokens)), len(tokens))
            self.assertTrue(all(len(token) >= 43 for token in tokens))

    def test_provision_clears_route_allowlists_until_synthetic_isolation_is_approved(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'eros.env'
            MODULE.provision(path, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')
            original = path.read_text()
            path.write_text(original.replace('EROS_TEST_USER_IDS=\n', 'EROS_TEST_USER_IDS=real-user-should-not-survive\n')
                             .replace('EROS_TEST_CREATOR_IDS=\n', 'EROS_TEST_CREATOR_IDS=real-creator-should-not-survive\n'))
            path.chmod(0o600)
            MODULE.provision(path, source_sha='c' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'd' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')
            values = MODULE.read_env(path)
            self.assertEqual(values['EROS_TEST_USER_IDS'], '')
            self.assertEqual(values['EROS_TEST_CREATOR_IDS'], '')

    def test_database_provisioning_uses_a_dedicated_db_and_restricted_roles(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'eros.env'
            MODULE.provision(path, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')
            results = iter(['[]', 'false', '{"memberships": 0, "foreign_database_owners": 0, "foreign_database_connections": 0, "existing_eros_roles": 0}', '', '', '', '[]'])
            calls = []
            def run(args, **kwargs):
                calls.append((args, kwargs))
                return SimpleNamespace(returncode=0, stdout=next(results), stderr='')
            with patch.object(MODULE.subprocess, 'run', side_effect=run):
                self.assertEqual(MODULE.provision_database(path), 'EROS_DATABASE_ROLES=READY')
            self.assertEqual(len(calls), 7)
            sql = '\n'.join(call[1]['input'] for call in calls)
            self.assertIn('CREATE DATABASE eros OWNER eros_ddl', sql)
            self.assertIn('eros_deployment_identity', sql)
            self.assertIn('REVOKE CONNECT ON DATABASE gpoint FROM eros_runtime, eros_migrator', sql)
            self.assertIn('NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS', sql)
            self.assertIn('NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS', sql)
            self.assertIn("has_database_privilege('eros_runtime', datname, 'CONNECT')", sql)
            self.assertIn("acl.grantee=0 AND acl.privilege_type='CONNECT'", sql)
            for key in MODULE.SECRET_KEYS:
                self.assertNotIn(MODULE.read_env(path)[key], 'EROS_DATABASE_ROLES=READY')

    def test_public_connect_acl_blocks_before_creating_database_or_roles(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'eros.env'
            MODULE.provision(path, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')
            with patch.object(MODULE, '_psql', return_value='["gpoint", "postgres"]') as psql:
                with self.assertRaisesRegex(RuntimeError, 'PUBLIC CONNECT'):
                    MODULE.provision_database(path)
            self.assertEqual(psql.call_count, 1)

    def test_existing_database_requires_owner_and_matching_identity_before_role_changes(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'eros.env'
            MODULE.provision(path, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')
            with patch.object(MODULE, '_psql', side_effect=['[]', 'true', 'eros_ddl', 'wrong-identity']) as psql:
                with self.assertRaisesRegex(RuntimeError, 'identity'):
                    MODULE.provision_database(path)
            self.assertEqual(psql.call_count, 4)

    def test_unexpected_role_membership_blocks_before_grants_or_password_changes(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'eros.env'
            MODULE.provision(path, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')
            with patch.object(MODULE, '_psql', side_effect=['[]', 'false', '{"memberships": 1, "foreign_database_owners": 0, "foreign_database_connections": 0, "existing_eros_roles": 0}']) as psql:
                with self.assertRaisesRegex(RuntimeError, 'role inventory is unsafe'):
                    MODULE.provision_database(path)
            self.assertEqual(psql.call_count, 3)

    def test_orphaned_eros_role_blocks_database_creation(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'eros.env'
            MODULE.provision(path, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')
            results = iter(['[]', 'false', '{"memberships": 0, "foreign_database_owners": 0, "foreign_database_connections": 0, "existing_eros_roles": 1}'])
            with patch.object(MODULE, '_psql', side_effect=lambda *args, **kwargs: next(results)) as psql:
                with self.assertRaisesRegex(RuntimeError, 'role inventory is unsafe'):
                    MODULE.provision_database(path)
            self.assertEqual(psql.call_count, 3)

    def test_database_errors_are_sanitized(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'eros.env'
            MODULE.provision(path, source_sha='a' * 40,
                             image='ghcr.io/akhripunov/eros@sha256:' + 'b' * 64,
                             tenant_id='12345678-1234-4234-8234-123456789abc')
            secret = MODULE.read_env(path)['EROS_RUNTIME_PASSWORD']
            failed = SimpleNamespace(returncode=1, stdout='', stderr='bad SQL ' + secret)
            with patch.object(MODULE.subprocess, 'run', return_value=failed):
                with self.assertRaisesRegex(RuntimeError, 'credential output') as error:
                    MODULE.provision_database(path)
            self.assertNotIn(secret, str(error.exception))

    def test_existing_postgres_is_attached_once_to_private_eros_network_with_stable_alias(self):
        network = [{"Driver": "bridge", "Internal": True,
                    "IPAM": {"Config": [{"Subnet": "172.31.254.0/24", "Gateway": "172.31.254.1"}]}}]
        unattached = [{"NetworkSettings": {"Networks": {"shared_internal": {"Aliases": ["shared_postgres_1"]}}}}]
        attached = [{"NetworkSettings": {"Networks": {"shared_internal": {"Aliases": ["shared_postgres_1"]},
                                                       "gpoint_eros_data": {"Aliases": ["shared_postgres_1", "gpoint-eros-db"]}}}}]
        responses = [
            SimpleNamespace(returncode=1, stdout='', stderr='Error: network gpoint_eros_data not found'),
            SimpleNamespace(returncode=0, stdout='network-id', stderr=''),
            SimpleNamespace(returncode=0, stdout=__import__('json').dumps(network), stderr=''),
            SimpleNamespace(returncode=0, stdout=__import__('json').dumps(unattached), stderr=''),
            SimpleNamespace(returncode=0, stdout='', stderr=''),
            SimpleNamespace(returncode=0, stdout=__import__('json').dumps(attached), stderr=''),
        ]
        calls = []
        def run(args, **kwargs):
            calls.append(args)
            return responses.pop(0)
        with patch.object(MODULE.subprocess, 'run', side_effect=run):
            self.assertEqual(MODULE.ensure_postgres_network(), 'EROS_POSTGRES_NETWORK=READY')
        self.assertEqual(calls[1][-1], 'gpoint_eros_data')
        self.assertIn('--subnet', calls[1])
        self.assertIn('--gateway', calls[1])
        self.assertEqual(calls[4][-5:], ['connect', '--alias', 'gpoint-eros-db', 'gpoint_eros_data', 'shared_postgres_1'])

    def test_existing_eros_data_network_outside_private_database_contract_fails_closed(self):
        wrong = [{"Driver": "bridge", "Internal": True,
                  "IPAM": {"Config": [{"Subnet": "172.31.0.0/16", "Gateway": "172.31.0.1"}]}}]
        with patch.object(MODULE.subprocess, 'run', return_value=SimpleNamespace(
                returncode=0, stdout=__import__('json').dumps(wrong), stderr='')) as run:
            with self.assertRaisesRegex(
                    RuntimeError, 'private database network contract'):
                MODULE.ensure_postgres_network()
        run.assert_called_once_with(
            ['docker', 'network', 'inspect', 'gpoint_eros_data'],
            text=True, capture_output=True, timeout=30)


if __name__ == '__main__':
    unittest.main()


class ErosWorldWriterSecretTests(unittest.TestCase):
    def test_read_only_narrow_world_writer_environment(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'world.env'
            self.assertEqual(MODULE.read_world_writer_env(path), {})
            raw = 'postgresql://eros_world_writer:' + 'a' * 64 + '@gpoint-eros-db:5432/eros'
            path.write_text('EROS_WORLD_ENROLLMENT_DATABASE_URL=' + raw + '\n')
            path.chmod(0o600)
            self.assertEqual(MODULE.read_world_writer_env(path), {'EROS_WORLD_ENROLLMENT_DATABASE_URL': raw, 'EROS_WORLD_ENROLLMENT_REQUIRED': 'true'})
            path.write_text('EROS_WORLD_ENROLLMENT_DATABASE_URL=' + raw.replace('eros_world_writer', 'eros_runtime') + '\n')
            with self.assertRaisesRegex(RuntimeError, 'connection is invalid'):
                MODULE.read_world_writer_env(path)
