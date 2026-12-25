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


def test_provider_transition_preserves_configuration_and_restores(tmp_path, monkeypatch):
    import os, stat
    monkeypatch.setattr(module, 'protected_root', lambda root: None)
    def fixture_read(path):
        info = path.lstat()
        assert stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and not info.st_mode & 0o077 and info.st_nlink == 1
        return path.read_text()
    monkeypatch.setattr(module, 'protected_file', fixture_read)
    checked = []
    monkeypatch.setattr(module, 'verify_route', lambda values: checked.append(values['GPOINT_IMPORT_PROVIDER']))
    original = {**fixture(), 'GPOINT_IMPORT_PROVIDER': module.OLD_PROVIDER}
    target = tmp_path / 'smart-import.env'
    module.write_new(target, original)
    module.transition_provider(tmp_path, module.ZDR_TRANSITION_BASELINE)
    assert module.parse(target.read_text()) == {**original, 'GPOINT_IMPORT_PROVIDER': module.NEW_PROVIDER}
    assert checked == [module.NEW_PROVIDER]
    module.transition_provider(tmp_path, module.ZDR_TRANSITION_BASELINE)
    module.transition_provider(tmp_path, module.ZDR_TRANSITION_BASELINE, restore=True)
    assert module.parse(target.read_text()) == original
    module.transition_provider(tmp_path, module.ZDR_TRANSITION_BASELINE, restore=True)


def test_provider_transition_fails_closed(tmp_path, monkeypatch):
    monkeypatch.setattr(module, 'protected_root', lambda root: None)
    monkeypatch.setattr(module, 'protected_file', lambda path: path.read_text())
    target = tmp_path / 'smart-import.env'
    original = {**fixture(), 'GPOINT_IMPORT_PROVIDER': module.OLD_PROVIDER}
    module.write_new(target, original)
    def unavailable(_values):
        raise ValueError('strict ZDR route unavailable')
    monkeypatch.setattr(module, 'verify_route', unavailable)
    with pytest.raises(ValueError):
        module.transition_provider(tmp_path, module.ZDR_TRANSITION_BASELINE)
    assert module.parse(target.read_text()) == original
    assert not list(tmp_path.glob('smart-import-zdr-before-*'))
    with pytest.raises(ValueError):
        module.transition_provider(tmp_path, 'b' * 40)
    monkeypatch.setattr(module, 'verify_route', lambda _values: None)
    module.transition_provider(tmp_path, module.ZDR_TRANSITION_BASELINE)
    changed = {**module.parse(target.read_text()), 'GPOINT_IMPORT_DAILY_BUDGET_USD': '2'}
    module.write_new(target, changed, replace=True)
    with pytest.raises(ValueError):
        module.transition_provider(tmp_path, module.ZDR_TRANSITION_BASELINE, restore=True)
    assert module.parse(target.read_text()) == changed


@pytest.mark.parametrize(('event', 'baseline', 'expected'), [
    ('push', module.ZDR_TRANSITION_BASELINE, '--switch-provider'),
    ('push', 'b' * 40, 'normal'),
    ('workflow_dispatch', module.ZDR_TRANSITION_BASELINE, 'normal'),
])
def test_workflow_selects_only_approved_provider_transition(event, baseline, expected):
    import os
    import re
    import subprocess
    import textwrap
    workflow = (Path(__file__).resolve().parents[1] / '.github/workflows/gpoint-release.yml').read_text()
    step = workflow.split('      - name: Initialize protected Smart Import configuration', 1)[1]
    script = textwrap.dedent(step.split('          set -euo pipefail', 1)[1].split('      - name:', 1)[0])
    script = 'set -euo pipefail\n' + re.sub(r'\$\{\{\s*github\.event_name\s*\}\}', event,
        re.sub(r'\$\{\{\s*github\.event\.before\s*\}\}', 'c' * 40, script))
    # Stub both commands. No SSH, GitHub or production access occurs.
    prefix = """
git() { case "${*: -1}" in scripts/gpoint-smart-import-env.py) echo changed;; esac; }
ssh() { printf 'SSH_ARGS=%s\\n' "$*"; cat >/dev/null; }
"""
    env = {**os.environ, 'GITHUB_EVENT_NAME': event, 'CORE_BASELINE': baseline,
           'CANDIDATE_SHA': 'd' * 40, 'GPOINT_PRODUCTION_HOST': 'test.invalid'}
    result = subprocess.run(['bash', '-c', prefix + script], cwd=Path(__file__).resolve().parents[1],
                            env=env, text=True, capture_output=True, check=True)
    if expected == 'normal':
        assert '--switch-provider' not in result.stdout
    else:
        assert expected in result.stdout and baseline in result.stdout
