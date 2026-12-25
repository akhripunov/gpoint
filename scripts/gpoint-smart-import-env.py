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
ZDR_TRANSITION_BASELINE = 'a147dce942dc25a948c29587c85ccdebb4b50575'
OLD_PROVIDER = 'inferact-vllm/openrouter'
NEW_PROVIDER = 'fireworks'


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


def protected_root(root):
    info = root.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077:
        raise ValueError('unsafe environment directory')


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
        if values.get('GPOINT_SMART_IMPORT_ENABLED') != 'true' or not values.get('GPOINT_IMPORT_PROVIDER') \
                or values.get('GPOINT_IMPORT_STRICT_ZDR_CONFIRMED') != 'true' \
                or values.get('GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED') != 'true' \
                or values.get('GPOINT_IMPORT_SAFETY_MODE') != 'deepseek-policy-v1' \
                or values.get('GPOINT_IMPORT_SCOPE') != 'consented-channels-v1':
            raise ValueError('global import prerequisites missing')
    if values.get('GPOINT_SMART_IMPORT_ENABLED') == 'true' and values.get('GPOINT_IMPORT_STRICT_ZDR_CONFIRMED') != 'true':
        raise ValueError('strict ZDR required')


def snapshot(root, baseline):
    if not re.fullmatch(r'[0-9a-f]{40}', baseline):
        raise ValueError('invalid baseline')
    target = root / ('smart-import-before-' + baseline + '.json')
    if target.exists() or target.is_symlink():
        protected_file(target)
        return
    files = ('smart-import.env', 'smart-import-client.env', 'smart-import-bot.env')
    data = {name: protected_file(root / name) if (root / name).exists() else None for name in files}
    write_new(target, {'SNAPSHOT': json.dumps(data, separators=(',', ':'))})


def restore(root, baseline):
    if not re.fullmatch(r'[0-9a-f]{40}', baseline):
        raise ValueError('invalid baseline')
    data = json.loads(parse(protected_file(root / ('smart-import-before-' + baseline + '.json')))['SNAPSHOT'])
    names = ('smart-import.env', 'smart-import-client.env', 'smart-import-bot.env')
    if set(data) != set(names):
        raise ValueError('invalid snapshot')
    for name in names:
        path = root / name
        if path.exists() or path.is_symlink():
            protected_file(path)
        if data[name] is None:
            if path.exists(): path.unlink()
        else:
            write_new(path, parse(data[name]), replace=True)


def transition_provider(root, baseline, *, restore=False):
    """Switch only the approved provider, retaining an exact protected preimage."""
    if baseline != ZDR_TRANSITION_BASELINE:
        raise ValueError('unexpected provider transition baseline')
    protected_root(root)
    target = root / 'smart-import.env'
    backup = root / ('smart-import-zdr-before-' + baseline + '.json')
    current = parse(protected_file(target))
    if restore:
        if not backup.exists() and not backup.is_symlink():
            if current.get('GPOINT_IMPORT_PROVIDER') != OLD_PROVIDER:
                raise ValueError('provider snapshot missing')
            return
        original = parse(json.loads(parse(protected_file(backup))['SNAPSHOT']))
        if original.get('GPOINT_IMPORT_PROVIDER') != OLD_PROVIDER:
            raise ValueError('invalid provider snapshot')
        switched = {**original, 'GPOINT_IMPORT_PROVIDER': NEW_PROVIDER}
        if current == original:
            return
        if current != switched:
            raise ValueError('provider configuration changed since snapshot')
        write_new(target, original, replace=True)
        return
    if current.get('GPOINT_IMPORT_PROVIDER') == NEW_PROVIDER:
        if not backup.exists() or not backup.is_file():
            raise ValueError('provider snapshot missing')
        original = parse(json.loads(parse(protected_file(backup))['SNAPSHOT']))
        if original.get('GPOINT_IMPORT_PROVIDER') != OLD_PROVIDER or current != {
                **original, 'GPOINT_IMPORT_PROVIDER': NEW_PROVIDER}:
            raise ValueError('provider snapshot differs from current configuration')
        verify_route(current)
        return
    if current.get('GPOINT_IMPORT_PROVIDER') != OLD_PROVIDER:
        raise ValueError('unexpected prior provider')
    switched = {**current, 'GPOINT_IMPORT_PROVIDER': NEW_PROVIDER}
    validate(switched)
    verify_route(switched)
    if backup.exists() or backup.is_symlink():
        if parse(json.loads(parse(protected_file(backup))['SNAPSHOT'])) != current:
            raise ValueError('provider snapshot differs from current configuration')
    else:
        write_new(backup, {'SNAPSHOT': json.dumps(protected_file(target))})
    write_new(target, switched, replace=True)


def initialize(root=ROOT, activate_global=False, baseline=None):
    protected_root(root)
    key = parse(protected_file(root / 'openrouter.env'))
    if set(key) != {'OPENROUTER_API_KEY'} or not key['OPENROUTER_API_KEY']:
        raise ValueError('OpenRouter credential missing')
    target = root / 'smart-import.env'
    if target.exists() or target.is_symlink():
        values = parse(protected_file(target))
        if not activate_global:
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
        'GPOINT_IMPORT_PROVIDER': NEW_PROVIDER,
        'GPOINT_IMPORT_STRICT_ZDR_CONFIRMED': 'false',
        'GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED': 'false',
        'GPOINT_IMPORT_CHANNEL_GRANT': '',
        'GPOINT_IMPORT_ORDINARY_CHANNEL_GRANT': '',
        'GPOINT_IMPORT_MAX_CALL_USD': '0.05',
        'GPOINT_IMPORT_DAILY_BUDGET_USD': '1',
        'GPOINT_IMPORT_CONCURRENCY': '1',
        }
    if activate_global:
        # Explicit OWNER-authorized release only. Verify the pinned ZDR route
        # before committing the protected configuration. Existing keys survive.
        values.update({'GPOINT_SMART_IMPORT_ENABLED': 'true', 'GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED': 'true',
                       'GPOINT_IMPORT_SCOPE': 'consented-channels-v1', 'GPOINT_IMPORT_STRICT_ZDR_CONFIRMED': 'true',
                       'GPOINT_IMPORT_IMAGE_SAFETY_POLICY_APPROVED': 'true', 'GPOINT_IMPORT_SAFETY_MODE': 'deepseek-policy-v1', 'GPOINT_IMPORT_DAILY_BUDGET_USD': '1',
                       'GPOINT_IMPORT_CONCURRENCY': '1', 'GPOINT_SMART_IMPORT_API_URL': 'http://gpoint-core-api:3000/internal/smart-import/process'})
        verify_route(values)
        snapshot(root, baseline)
    validate(values)
    if values.get('GPOINT_SMART_IMPORT_ENABLED') == 'true':
        verify_route(values)
    if activate_global or not target.exists():
        write_new(target, values, replace=activate_global)
    # Bot and Worker do not need the grant or the provider configuration.
    client = {k: values[k] for k in ('GPOINT_SMART_IMPORT_ENABLED', 'GPOINT_SMART_IMPORT_WORKER_SECRET',
              'GPOINT_SMART_IMPORT_API_URL', 'GPOINT_IMPORT_CONCURRENCY', 'GPOINT_IMPORT_PILOT_CHAT_IDS')}
    client['GPOINT_IMPORT_SCOPE'] = values.get('GPOINT_IMPORT_SCOPE', '')
    client_path = root / 'smart-import-client.env'
    if client_path.exists() or client_path.is_symlink():
        protected_file(client_path)
    write_new(client_path, client, replace=True)
    bot_path = root / 'smart-import-bot.env'
    if bot_path.exists() or bot_path.is_symlink():
        protected_file(bot_path)
    write_new(bot_path, {'GPOINT_SMART_IMPORT_ENABLED': values['GPOINT_SMART_IMPORT_ENABLED'],
                         'GPOINT_IMPORT_SCOPE': values.get('GPOINT_IMPORT_SCOPE', '')}, replace=True)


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
        import sys
        args = sys.argv[1:]
        if not args: initialize()
        elif len(args) == 2 and args[0] == '--activate-global': initialize(activate_global=True, baseline=args[1])
        elif len(args) == 2 and args[0] == '--restore-global': restore(ROOT, args[1])
        elif len(args) == 2 and args[0] == '--switch-provider':
            transition_provider(ROOT, args[1])
            initialize()
        elif len(args) == 2 and args[0] == '--restore-provider':
            transition_provider(ROOT, args[1], restore=True)
        else: raise ValueError('invalid arguments')
    except (OSError, ValueError, TypeError):
        raise SystemExit('SMART_IMPORT_ENV=FAIL') from None
    print('SMART_IMPORT_ENV=READY')
