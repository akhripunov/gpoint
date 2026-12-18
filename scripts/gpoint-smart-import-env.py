#!/usr/bin/env python3
"""Initialize the protected Smart Import environment without rotating existing secrets."""
import json
import os
from pathlib import Path
import re
import secrets
import stat
import tempfile
import urllib.request

ROOT = Path('/opt/gpoint/env')
MODEL = 'deepseek/deepseek-v4.1-flash-1214'
ZDR_CATALOG = 'https://openrouter.ai/api/v1/endpoints/zdr'


def verify_route(values, opener=urllib.request.urlopen):
    with opener(ZDR_CATALOG, timeout=15) as response:
        rows = json.load(response)['data']
    if not any(row.get('model_id') == MODEL and row.get('tag') == values.get('GPOINT_IMPORT_PROVIDER')
               and row.get('safety_retention') is False
               and 'response_format' in row.get('supported_parameters', []) for row in rows):
        raise ValueError('strict ZDR route unavailable')


def protected_file(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077 or info.st_nlink != 1:
        raise ValueError('unsafe protected file')
    return path.read_text()


def parse(text):
    values = {}
    for line in text.splitlines():
        if not line or line.startswith('#'):
            continue
        key, sep, value = line.partition('=')
        if not sep or not re.fullmatch(r'[A-Z][A-Z0-9_]*', key) or key in values:
            raise ValueError('invalid environment')
        values[key] = value
    return values


def validate(values):
    if not re.fullmatch(r'[A-Za-z0-9_-]{48,}', values.get('GPOINT_SMART_IMPORT_WORKER_SECRET', '')):
        raise ValueError('invalid worker secret')
    if values.get('GPOINT_IMPORT_MODEL') != MODEL or values.get('GPOINT_IMPORT_DAILY_BUDGET_USD') != '1' \
            or values.get('GPOINT_IMPORT_CONCURRENCY') != '1':
        raise ValueError('invalid pilot limits')
    try:
        maximum = float(values['GPOINT_IMPORT_MAX_CALL_USD'])
    except (KeyError, ValueError):
        raise ValueError('invalid request limit') from None
    if not 0 < maximum <= 0.05:
        raise ValueError('invalid request limit')
    for key in ('GPOINT_SMART_IMPORT_ENABLED', 'GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED'):
        if values.get(key) not in ('true', 'false'):
            raise ValueError('invalid feature flag')
    if values.get('GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED') == 'true':
        grant = json.loads(values.get('GPOINT_IMPORT_CHANNEL_GRANT') or values.get('GPOINT_IMPORT_ORDINARY_CHANNEL_GRANT') or 'null')
        ordinary = not values.get('GPOINT_IMPORT_CHANNEL_GRANT')
        if ordinary and (not isinstance(grant, dict) or grant.get('scope') != 'ordinary-images-only'
                         or any(grant.get(k) is not True for k in ('rights', 'aiProcessing', 'participantConsent', 'privacy', 'coversFuturePosts'))
                         or not isinstance(grant.get('evidenceReference'), str) or not grant['evidenceReference'].strip()):
            raise ValueError('ordinary grant prerequisites missing')
        if values.get('GPOINT_SMART_IMPORT_ENABLED') != 'true' or not isinstance(grant, dict) \
                or not values.get('GPOINT_IMPORT_PILOT_CREATOR_IDS') or not values.get('GPOINT_IMPORT_PROVIDER') \
                or values.get('GPOINT_IMPORT_STRICT_ZDR_CONFIRMED') != 'true' \
                or values.get('GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED') != 'true':
            raise ValueError('automatic pilot prerequisites missing')
        if grant.get('creatorId') != values.get('GPOINT_IMPORT_PILOT_CREATOR_IDS') \
                or grant.get('telegramChatId') != values.get('GPOINT_IMPORT_PILOT_CHAT_IDS'):
            raise ValueError('pilot scope differs from grant')
    if values.get('GPOINT_SMART_IMPORT_ENABLED') == 'true':
        if not values.get('GPOINT_IMPORT_PILOT_CREATOR_IDS') or not values.get('GPOINT_IMPORT_PILOT_CHAT_IDS') or values.get('GPOINT_IMPORT_STRICT_ZDR_CONFIRMED') != 'true':
            raise ValueError('pilot prerequisites missing')


def initialize(root=ROOT):
    info = root.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077:
        raise ValueError('unsafe environment directory')
    key = parse(protected_file(root / 'openrouter.env'))
    if set(key) != {'OPENROUTER_API_KEY'} or not key['OPENROUTER_API_KEY']:
        raise ValueError('OpenRouter credential missing')
    target = root / 'smart-import.env'
    if target.exists() or target.is_symlink():
        values = parse(protected_file(target))
        validate(values)
    else:
        values = {
        'GPOINT_SMART_IMPORT_ENABLED': 'false',
        'GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED': 'false',
        'GPOINT_SMART_IMPORT_WORKER_SECRET': secrets.token_urlsafe(48),
        'GPOINT_SMART_IMPORT_API_URL': 'http://api:3000/internal/smart-import/process',
        'GPOINT_IMPORT_PILOT_CREATOR_IDS': '',
        'GPOINT_IMPORT_PILOT_CHAT_IDS': '',
        'GPOINT_IMPORT_MODEL': MODEL,
        'GPOINT_IMPORT_PROVIDER': 'inferact-vllm/openrouter',
        'GPOINT_IMPORT_STRICT_ZDR_CONFIRMED': 'false',
        'GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED': 'false',
        'GPOINT_IMPORT_CHANNEL_GRANT': '',
        'GPOINT_IMPORT_ORDINARY_CHANNEL_GRANT': '',
        'GPOINT_IMPORT_MAX_CALL_USD': '0.05',
        'GPOINT_IMPORT_DAILY_BUDGET_USD': '1',
        'GPOINT_IMPORT_CONCURRENCY': '1',
        }
    validate(values)
    if values.get('GPOINT_SMART_IMPORT_ENABLED') == 'true':
        verify_route(values)
    if not target.exists():
        write_new(target, values)
    # Bot and Worker do not need the grant or the provider configuration.
    client = {k: values[k] for k in ('GPOINT_SMART_IMPORT_ENABLED', 'GPOINT_SMART_IMPORT_WORKER_SECRET',
              'GPOINT_SMART_IMPORT_API_URL', 'GPOINT_IMPORT_CONCURRENCY', 'GPOINT_IMPORT_PILOT_CHAT_IDS')}
    client_path = root / 'smart-import-client.env'
    if client_path.exists() or client_path.is_symlink():
        protected_file(client_path)
    write_new(client_path, client, replace=True)
    bot_path = root / 'smart-import-bot.env'
    if bot_path.exists() or bot_path.is_symlink():
        protected_file(bot_path)
    write_new(bot_path, {k: values[k] for k in ('GPOINT_SMART_IMPORT_ENABLED', 'GPOINT_IMPORT_PILOT_CHAT_IDS')}, replace=True)


def write_new(target, values, replace=False):
    fd, temporary = tempfile.mkstemp(prefix='.smart-import-', dir=target.parent)
    try:
        with os.fdopen(fd, 'w') as stream:
            os.fchmod(stream.fileno(), 0o600)
            stream.write(''.join(f'{k}={v}\n' for k, v in values.items()))
            stream.flush()
            os.fsync(stream.fileno())
        if replace:
            os.replace(temporary, target)
        else:
            # Never replace an operator-provisioned configuration.
            os.link(temporary, target)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


if __name__ == '__main__':
    try:
        initialize()
    except (OSError, ValueError, TypeError):
        raise SystemExit('SMART_IMPORT_ENV=FAIL') from None
    print('SMART_IMPORT_ENV=READY')
