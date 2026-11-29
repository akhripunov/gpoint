import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import test from 'node:test';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(packageRoot, 'src', 'auth-agent.swift');

async function rpc(socketPath: string, payload: Record<string, unknown>) {
  return new Promise<{ ok: boolean; value?: string | null; error?: string }>((resolveReply, reject) => {
    const socket = connect(socketPath);
    let buffer = '';
    socket.once('error', reject);
    socket.once('connect', () => socket.write(`${JSON.stringify(payload)}\n`));
    socket.on('data', chunk => {
      buffer += chunk.toString();
      const newline = buffer.indexOf('\n');
      if (newline < 0) return;
      socket.end();
      try { resolveReply(JSON.parse(buffer.slice(0, newline))); } catch (error) { reject(error); }
    });
  });
}

async function startAgent(binary: string, socketPath: string): Promise<ChildProcess> {
  const agent = spawn(binary, [], { env: { ...process.env, GPOINT_DIALOGUE_AUTH_SOCKET: socketPath, GPOINT_DIALOGUE_MCP_EXECUTABLE: realpathSync(process.execPath) }, stdio: 'ignore' });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (agent.exitCode !== null) throw new Error(`Agent exited during startup (${agent.exitCode}).`);
    try { if ((await rpc(socketPath, { op: 'health', account: 'health' })).value === 'ready') return agent; } catch { /* wait for socket */ }
    await new Promise(resolveWait => setTimeout(resolveWait, 20));
  }
  agent.kill('SIGKILL');
  throw new Error('Agent failed to create its socket.');
}

test('memory auth agent keeps fake credentials only in RAM and clears them after restart', async t => {
  if (process.platform !== 'darwin') return t.skip('macOS-only Unix peer credential agent');
  const root = await mkdtemp(join(tmpdir(), 'gpoint-memory-agent-'));
  await chmod(root, 0o700);
  const binary = join(root, 'agent');
  const socketPath = join(root, 'auth.sock');
  const moduleCache = join(root, 'module-cache');
  await mkdir(moduleCache, { mode: 0o700 });
  const compiled = spawnSync('/usr/bin/swiftc', [source, '-module-cache-path', moduleCache, '-o', binary], { encoding: 'utf8' });
  assert.equal(compiled.status, 0, 'agent should compile with the installed macOS SDK');
  await chmod(binary, 0o700);
  let agent: ChildProcess | undefined;
  t.after(async () => { agent?.kill('SIGKILL'); await rm(root, { recursive: true, force: true }); });

  agent = await startAgent(binary, socketPath);
  assert.equal((await stat(socketPath)).mode & 0o777, 0o600);
  await rpc(socketPath, { op: 'set', account: 'access-token', value: 'fake-access-token-1' });
  assert.equal((await rpc(socketPath, { op: 'get', account: 'access-token' })).value, 'fake-access-token-1');
  await rpc(socketPath, { op: 'set', account: 'access-token', value: 'fake-access-token-2' });
  assert.equal((await rpc(socketPath, { op: 'get', account: 'access-token' })).value, 'fake-access-token-2');
  await rpc(socketPath, { op: 'delete', account: 'access-token' });
  assert.equal((await rpc(socketPath, { op: 'get', account: 'access-token' })).value ?? null, null);
  await rpc(socketPath, { op: 'set', account: 'refresh-token', value: 'fake-refresh-token' });
  agent.kill('SIGKILL');
  await new Promise<void>(resolveExit => agent?.once('exit', () => resolveExit()));
  agent = undefined;
  agent = await startAgent(binary, socketPath);
  assert.equal((await rpc(socketPath, { op: 'get', account: 'refresh-token' })).value ?? null, null);
  const persisted = await readdir(root);
  assert.deepEqual(persisted.sort(), ['agent', 'auth.sock', 'module-cache']);
});
