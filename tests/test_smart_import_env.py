import importlib.util
import io
import json
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location('smart_import_env', Path(__file__).resolve().parents[1] / 'scripts/gpoint-smart-import-env.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def fixture():
    return {
        'GPOINT_SMART_IMPORT_WORKER_SECRET': 'a' * 64,
        'GPOINT_IMPORT_MODEL': module.MODEL,
        'GPOINT_IMPORT_DAILY_BUDGET_USD': '1',
        'GPOINT_IMPORT_MAX_CALL_USD': '0.05',
        'GPOINT_IMPORT_CONCURRENCY': '1',
        'GPOINT_SMART_IMPORT_ENABLED': 'false',
        'GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED': 'false',
    }


def test_pilot_limits_and_fail_closed():
    values = fixture()
    module.validate(values)
    for key, value in [('GPOINT_IMPORT_MAX_CALL_USD', 'nan'), ('GPOINT_IMPORT_MAX_CALL_USD', '2'),
                       ('GPOINT_IMPORT_CONCURRENCY', '2'), ('GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED', 'true')]:
        with pytest.raises(ValueError):
            module.validate({**values, key: value})
    with pytest.raises(ValueError):
        module.parse('A=one\nA=two')


def test_atomic_write_does_not_replace_existing_configuration(tmp_path):
    path = tmp_path / 'smart-import.env'
    module.write_new(path, fixture())
    assert path.stat().st_mode & 0o077 == 0
    with pytest.raises(FileExistsError):
        module.write_new(path, {'A': 'replacement'})
    assert module.parse(path.read_text()) == fixture()


def test_route_requires_exact_model_provider_and_no_safety_retention():
    row = {'model_id': module.MODEL, 'tag': 'fixture', 'safety_retention': False, 'supported_parameters': ['response_format']}
    def catalog(_url, timeout):
        return io.BytesIO(json.dumps({'data': [row]}).encode())
    module.verify_route({'GPOINT_IMPORT_PROVIDER': 'fixture'}, catalog)
    row['safety_retention'] = True
    with pytest.raises(ValueError):
        module.verify_route({'GPOINT_IMPORT_PROVIDER': 'fixture'}, catalog)
    row['safety_retention'] = False
    with pytest.raises(ValueError):
        module.verify_route({'GPOINT_IMPORT_PROVIDER': 'other'}, catalog)

def test_global_scope_requires_zdr_and_image_policy():
    values = {**fixture(), 'GPOINT_SMART_IMPORT_ENABLED': 'true', 'GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED': 'true',
              'GPOINT_IMPORT_SCOPE': 'consented-channels-v1', 'GPOINT_IMPORT_PROVIDER': 'fixture',
              'GPOINT_IMPORT_STRICT_ZDR_CONFIRMED': 'true', 'GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED': 'true',
              'GPOINT_IMPORT_SAFETY_MODE': 'deepseek-policy-v1'}
    module.validate(values)
    for key in ('GPOINT_IMPORT_SCOPE', 'GPOINT_IMPORT_PROVIDER', 'GPOINT_IMPORT_STRICT_ZDR_CONFIRMED', 'GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED', 'GPOINT_IMPORT_SAFETY_MODE'):
        with pytest.raises(ValueError):
            module.validate({**values, key: ''})

def test_global_configuration_snapshot_and_restore(tmp_path, monkeypatch):
    # The production reader requires root; this isolated fixture is owned by
    # the current test user. Preserve all other file safety checks.
    import os, stat
    def fixture_read(path):
        info = path.lstat()
        assert stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and not info.st_mode & 0o077 and info.st_nlink == 1
        return path.read_text()
    monkeypatch.setattr(module, 'protected_file', fixture_read)
    baseline = 'a' * 40
    path = tmp_path / 'smart-import.env'
    module.write_new(path, fixture())
    module.snapshot(tmp_path, baseline)
    module.write_new(path, {'GPOINT_SMART_IMPORT_ENABLED': 'true'}, replace=True)
    module.write_new(tmp_path / 'smart-import-bot.env', {'A': 'new'})
    module.restore(tmp_path, baseline)
    assert module.parse(path.read_text()) == fixture()
    assert not (tmp_path / 'smart-import-bot.env').exists()
