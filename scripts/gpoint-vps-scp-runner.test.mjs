import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./gpoint-vps-scp-runner.sh', import.meta.url));

test('SCP runner uses the Layer7 host with strict identity and host checks', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gpoint-scp-runner-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const key = path.join(root, 'key');
  const config = path.join(root, 'release-tools.env');
  const localFile = path.join(root, 'upload.bin');
  const argsFile = path.join(root, 'args');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(key, 'test identity');
  fs.writeFileSync(config, `GPOINT_SSH_IDENTITY_FILE=${key}\n`);
  fs.writeFileSync(localFile, 'local fixture');
  fs.writeFileSync(path.join(bin, 'scp'), `#!/bin/sh\nprintf '%s\\n' "$*" > "$GPOINT_TEST_ARGS"\n`, { mode: 0o700 });

  const result = spawnSync('sh', [script], { encoding: 'utf8', env: {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    GPOINT_RELEASE_CONFIG: config,
    GPOINT_SSH_IDENTITY_FILE: key,
    GPOINT_SCP_COMMAND_TIMEOUT_SECONDS: '10',
    GPOINT_TEST_ARGS: argsFile,
    LOCAL_FILE: localFile,
    REMOTE_FILE: '/tmp/gpoint-check.bin',
  }});

  assert.equal(result.status, 0, result.stderr);
  const scpArgs = fs.readFileSync(argsFile, 'utf8');
  assert.match(scpArgs, /root@95\.133\.236\.59:\/tmp\/gpoint-check\.bin/);
  assert.match(scpArgs, /IdentitiesOnly=yes/);
  assert.match(scpArgs, /StrictHostKeyChecking=yes/);
  assert.match(scpArgs, /BatchMode=yes/);
  assert.doesNotMatch(scpArgs, /38\.180\.110\.92/);
});

test('SCP runner rejects missing or unreadable identity before invoking scp', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gpoint-scp-runner-key-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = path.join(root, 'release-tools.env');
  const localFile = path.join(root, 'upload.bin');
  const marker = path.join(root, 'invoked');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(config, `GPOINT_SSH_IDENTITY_FILE=${path.join(root, 'missing-key')}\n`);
  fs.writeFileSync(localFile, 'local fixture');
  fs.writeFileSync(path.join(bin, 'scp'), `#!/bin/sh\ntouch "$GPOINT_TEST_MARKER"\n`, { mode: 0o700 });
  const result = spawnSync('sh', [script], { encoding: 'utf8', env: {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    GPOINT_RELEASE_CONFIG: config,
    GPOINT_TEST_MARKER: marker,
    LOCAL_FILE: localFile,
    REMOTE_FILE: '/tmp/gpoint-check.bin',
  }});

  assert.equal(result.status, 78);
  assert.match(result.stderr, /identity is missing or unreadable/);
  assert.equal(fs.existsSync(marker), false);
});
