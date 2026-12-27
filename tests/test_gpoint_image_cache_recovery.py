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
