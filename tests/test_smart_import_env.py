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

def test_ordinary_grant_is_separate_and_requires_scoped_evidence():
    values = {**fixture(), 'GPOINT_SMART_IMPORT_ENABLED': 'true', 'GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED': 'true',
              'GPOINT_IMPORT_PILOT_CREATOR_IDS': 'creator', 'GPOINT_IMPORT_PILOT_CHAT_IDS': '-1',
              'GPOINT_IMPORT_PROVIDER': 'fixture', 'GPOINT_IMPORT_STRICT_ZDR_CONFIRMED': 'true',
              'GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED': 'true'}
    grant = {'scope': 'ordinary-images-only', 'creatorId': 'creator', 'telegramChatId': '-1',
             'evidenceReference': 'fixture', 'rights': True, 'aiProcessing': True,
             'participantConsent': True, 'privacy': True, 'coversFuturePosts': True}
    module.validate({**values, 'GPOINT_IMPORT_ORDINARY_CHANNEL_GRANT': json.dumps(grant)})
    for change in ({'scope': 'all-media'}, {'aiProcessing': False}, {'evidenceReference': ''}, {'telegramChatId': '-2'}):
        with pytest.raises(ValueError):
            module.validate({**values, 'GPOINT_IMPORT_ORDINARY_CHANNEL_GRANT': json.dumps({**grant, **change})})
