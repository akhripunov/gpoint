import importlib.util
import unittest
from pathlib import Path
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('cache', Path(__file__).parents[1] / 'scripts/gpoint-image-cache-recovery.py')
cache = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(cache)


def image():
    repo = 'ghcr.io/akhripunov/gpoint-runtime'
    return {'Id': 'sha256:' + 'a' * 64, 'RepoTags': [repo + ':old'],
            'RepoDigests': [repo + '@sha256:' + 'b' * 64],
            'Config': {'Labels': {'org.opencontainers.image.source': 'https://github.com/akhripunov/gpoint',
                                  'org.opencontainers.image.revision': 'c' * 40}}}


class CacheBoundaryTest(unittest.TestCase):
    def test_only_exact_registry_backed_unused_gpoint(self):
        value = image()
        self.assertIsNotNone(cache.image_refs(value, set()))
        self.assertIsNone(cache.image_refs(value, {value['Id']}))
        self.assertIsNone(cache.image_refs(value, set(value['RepoDigests'])))
        value['RepoTags'].append('maxibot:latest')
        self.assertIsNone(cache.image_refs(value, set()))
        value = image(); value['RepoDigests'] = []
        self.assertIsNone(cache.image_refs(value, set()))
        value = image(); value['Config']['Labels'] = {}
        self.assertIsNone(cache.image_refs(value, set()))

    def test_no_deletion_with_adequate_capacity(self):
        with patch.object(cache, 'capacity', return_value=(cache.MIN_BYTES, cache.MIN_INODES)), patch.object(cache, 'docker') as docker:
            cache.recover(set())
            docker.assert_not_called()

    def test_missing_registry_artifact_never_removed(self):
        import json
        value = image()
        def fake(*args):
            if args[:2] == ('image', 'ls'):
                return value['Id']
            if args[:2] == ('image', 'inspect'):
                return json.dumps([value])
            if args[:2] == ('manifest', 'inspect'):
                raise RuntimeError('unavailable')
            self.fail(f'unexpected operation {args[:2]}')
        with patch.object(cache, 'capacity', return_value=(0, 0)), patch.object(cache, 'used_images', return_value=set()), patch.object(cache, 'docker', side_effect=fake):
            with self.assertRaisesRegex(RuntimeError, 'insufficient_space'):
                cache.recover(set())

    def test_removal_requires_registry_proof_and_is_never_forced(self):
        import json
        value = image()
        calls = []
        def fake(*args):
            calls.append(args)
            if args[:2] == ('image', 'ls'):
                return value['Id']
            if args[:2] == ('image', 'inspect'):
                return json.dumps([value])
            if args[:2] in {('manifest', 'inspect'), ('image', 'rm')}:
                return ''
            self.fail(f'unexpected operation {args[:2]}')
        with patch.object(cache, 'capacity', side_effect=[(0, 0), (cache.MIN_BYTES, cache.MIN_INODES)]), patch.object(cache, 'used_images', return_value=set()), patch.object(cache, 'docker', side_effect=fake):
            cache.recover(set())
        proof = calls.index(('manifest', 'inspect', value['RepoDigests'][0]))
        removals = [i for i, args in enumerate(calls) if args[:2] == ('image', 'rm')]
        self.assertTrue(removals)
        self.assertTrue(all(i > proof and calls[i][2] == '--no-prune' and '--force' not in calls[i] for i in removals))

    def test_release_helper_is_registered_without_widening_runtime_scope(self):
        root = Path(__file__).parents[1]
        spec = importlib.util.spec_from_file_location('release_intent', root / 'scripts/native_release_intent.py')
        intent = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(intent)
        path = 'scripts/gpoint-image-cache-recovery.py'
        self.assertEqual(intent._component_paths(path), set())
        self.assertTrue(intent._known_non_runtime_path(path))
        self.assertFalse(intent._known_non_runtime_path('scripts/gpoint-image-cache-recovery-other.py'))
        documentation = (root / 'docs/release/automation.md').read_text()
        audit = documentation.split('<!-- ME62_HELPER_AUDIT_START -->', 1)[1].split('<!-- ME62_HELPER_AUDIT_END -->', 1)[0]
        self.assertIn(f'| `{path}` |', audit)


def container(number, role, revision, created, running=False, image_id=None):
    service, label_role = role.rsplit('-', 1)
    return {'Id': f'{number:064x}', 'Name': f'/{role}-{revision}-123456-{number}',
            'Image': image_id or 'sha256:' + f'{number:064x}', 'Created': created,
            'Config': {'Labels': {'service': service, 'role': label_role}},
            'State': {'Status': 'running' if running else 'exited', 'Running': running,
                      'Restarting': False, 'Dead': False,
                      'FinishedAt': '0001-01-01T00:00:00Z' if running else '2026-12-26T00:00:00Z'}}


def inventory():
    rows = [container(i, role, 'f' * 40, '2026-12-27T00:00:00Z', True)
            for i, role in enumerate(cache.ROLE_REPOS, 1)]
    baseline = {cache.identity(r)[0]: {'name': r['Name'][1:], 'image_id': r['Image'],
                                       'source_sha': 'f' * 40} for r in rows}
    role = 'gpoint-core-api'
    old = container(10, role, 'c' * 40, '2026-12-20T00:00:00Z', image_id=image()['Id'])
    recent = [container(11, role, 'd' * 40, '2026-12-25T00:00:00Z'),
              container(12, role, 'e' * 40, '2026-12-26T00:00:00Z')]
    return rows + recent + [old], baseline, old


class RetirementBoundaryTest(unittest.TestCase):
    def test_only_old_exact_role_with_no_protected_references(self):
        rows, baseline, old = inventory()
        self.assertEqual(cache.retirement_plan(rows, baseline, set()), [[old]])
        self.assertEqual(cache.retirement_plan(rows, baseline, {'c' * 40}), [])
        foreign = container(13, 'maxibot-api', 'c' * 40, '2026-12-20T00:00:00Z', image_id=old['Image'])
        self.assertEqual(cache.retirement_plan(rows + [foreign], baseline, set()), [])
        old['Config']['Labels']['service'] = 'maxibot'
        self.assertEqual(cache.retirement_plan(rows, baseline, set()), [])

    def test_preserve_two_distinct_rollback_revisions_even_with_repeat_attempts(self):
        rows, baseline, old = inventory()
        newer = container(14, 'gpoint-core-api', 'e' * 40, '2026-12-26T01:00:00Z')
        self.assertEqual(cache.retirement_plan(rows + [newer], baseline, set()), [[old]])
        self.assertEqual(cache.retirement_plan(rows[:-1] + [newer], baseline, set()), [])

    def test_running_topology_drift_stops(self):
        rows, baseline, _ = inventory()
        rows[0]['Image'] = 'sha256:' + '8' * 64
        with self.assertRaisesRegex(RuntimeError, 'unexpected_live_topology'):
            cache.retirement_plan(rows, baseline, set())

    def test_image_identity_must_match_role_and_revision(self):
        _, _, old = inventory()
        value = image()
        self.assertTrue(cache.proves_retired_image(value, [old], set()))
        self.assertFalse(cache.proves_retired_image(value, [old], {value['Id']}))
        value['Config']['Labels']['org.opencontainers.image.revision'] = '0' * 40
        self.assertFalse(cache.proves_retired_image(value, [old], set()))

    def test_registry_proof_precedes_only_nonforced_container_removal(self):
        import json
        rows, baseline, old = inventory()
        value = image()
        calls = []
        def fake(*args):
            calls.append(args)
            if args[:2] == ('image', 'inspect'):
                return json.dumps([value])
            if args[:2] == ('manifest', 'inspect'):
                return ''
            if args[:2] == ('container', 'inspect'):
                return json.dumps([old])
            if args == ('container', 'rm', old['Id']):
                return ''
            self.fail(f'unexpected operation {args[:2]}')
        with patch.object(cache, 'all_containers', side_effect=[rows, rows, rows[:-1]]), patch.object(cache, 'capacity', return_value=(0, 0)), patch.object(cache, 'docker', side_effect=fake), patch.object(cache, 'remove_unused_image', return_value=True) as remove:
            cache.retire_containers(set(), baseline, set())
        self.assertLess(calls.index(('manifest', 'inspect', value['RepoDigests'][0])), calls.index(('container', 'rm', old['Id'])))
        remove.assert_called_once_with(value, set())
        self.assertEqual([x for x in calls if x[:2] == ('container', 'rm')], [('container', 'rm', old['Id'])])

    def test_unavailable_registry_never_deletes_container(self):
        import json
        rows, baseline, old = inventory()
        def fake(*args):
            if args[:2] == ('image', 'inspect'):
                return json.dumps([image()])
            if args[:2] == ('manifest', 'inspect'):
                raise RuntimeError('unavailable')
            self.fail('unexpected deletion')
        with patch.object(cache, 'all_containers', return_value=rows), patch.object(cache, 'capacity', return_value=(0, 0)), patch.object(cache, 'docker', side_effect=fake):
            cache.retire_containers(set(), baseline, set())

    def test_container_started_after_plan_is_not_removed(self):
        import json
        rows, baseline, old = inventory()
        def fake(*args):
            if args[:2] == ('image', 'inspect'):
                return json.dumps([image()])
            if args[:2] == ('manifest', 'inspect'):
                return ''
            if args[:2] == ('container', 'inspect'):
                return json.dumps([{**old, 'State': {**old['State'], 'Running': True, 'Status': 'running'}}])
            self.fail('unexpected deletion')
        with patch.object(cache, 'all_containers', return_value=rows), patch.object(cache, 'capacity', return_value=(0, 0)), patch.object(cache, 'docker', side_effect=fake):
            with self.assertRaisesRegex(RuntimeError, 'retired_container_identity_changed'):
                cache.retire_containers(set(), baseline, set())
