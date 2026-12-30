import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';

const SERVICE = 'com.gpoint.codex-chat';
const accounts = { pending: 'pending-device-code', access: 'access-token', refresh: 'refresh-token', expiry: 'access-expiry', creator: 'creator-id', testPending: 'test-pending-device-code', testAccess: 'test-management-access-token', testRefresh: 'test-management-refresh-token', testExpiry: 'test-management-access-expiry' } as const;
type Keychain = { get: (account: string) => Promise<string | null>; set: (account: string, value: string) => Promise<void>; delete: (account: string) => Promise<void> };
type Api = { request: <T>(path: string, init?: RequestInit) => Promise<T> };

let keychainBinary: Promise<string> | null = null;
function compileKeychainHelper() {
  if (!keychainBinary) keychainBinary = new Promise((resolve, reject) => {
    const source = join(dirname(fileURLToPath(import.meta.url)), 'keychain-helper.swift');
    const digest = createHash('sha256').update(readFileSync(source)).digest('hex').slice(0, 20);
    const binary = join(tmpdir(), `gpoint-codex-keychain-${digest}`);
    if (existsSync(binary)) { resolve(binary); return; }
    const temporary = `${binary}-${randomUUID()}`;
    const child = spawn('/usr/bin/swiftc', [source, '-o', temporary], { stdio: ['ignore', 'ignore', 'ignore'] });
    child.on('error', reject);
    child.on('close', status => {
      if (status !== 0) { if (existsSync(temporary)) unlinkSync(temporary); return reject(new Error('macOS Keychain helper could not be compiled.')); }
      try { renameSync(temporary, binary); chmodSync(binary, 0o700); }
      catch (error) { if (existsSync(temporary)) unlinkSync(temporary); if (!existsSync(binary)) return reject(error); }
      resolve(binary);
    });
  });
  return keychainBinary;
}

async function keychainCommand(operation: 'get' | 'set' | 'delete', account: string, input?: string) {
  const binary = await compileKeychainHelper();
  return new Promise<string>((resolve, reject) => {
    const child = spawn(binary, [operation, SERVICE, account], { stdio: ['pipe', 'pipe', 'ignore'] });
    const output: Buffer[] = [];
    child.stdout.on('data', chunk => output.push(Buffer.from(chunk)));
    child.on('error', reject);
    child.on('close', status => status === 4 && operation === 'get' ? resolve('') : status === 0 ? resolve(Buffer.concat(output).toString('utf8')) : reject(new Error('macOS Keychain operation failed')));
    if (input !== undefined) child.stdin.end(input, 'utf8'); else child.stdin.end();
  });
}

export const macKeychain: Keychain = {
  async get(account) {
    return (await keychainCommand('get', account)) || null;
  },
  async set(account, value) {
    await keychainCommand('set', account, value);
  },
  async delete(account) {
    await keychainCommand('delete', account);
  },
};

export function createApi(baseUrl: string | undefined): Api {
  if (!baseUrl) throw new Error('Set GPOINT_API_URL to the existing GPoint API base URL.');
  const base = new URL(baseUrl);
  const loopback = ['localhost', '127.0.0.1', '::1'].includes(base.hostname);
  if (base.protocol !== 'https:' && !(loopback && base.protocol === 'http:')) throw new Error('GPOINT_API_URL must use HTTPS (HTTP is allowed only for localhost).');
  if (base.username || base.password || base.search || base.hash) throw new Error('GPOINT_API_URL must not contain credentials, query parameters or a fragment.');
  return {
    async request<T>(path: string, init: RequestInit = {}) {
      const response = await fetch(new URL(path.replace(/^\//, ''), base.toString().endsWith('/') ? base : new URL(`${base}/`)), { ...init, headers: { 'content-type': 'application/json', ...init.headers }, signal: AbortSignal.timeout(45_000), cache: 'no-store' });
      const data = await response.json().catch(() => null) as T | { code?: string } | null;
      if (!response.ok) throw new Error(`GPoint API request failed (${response.status}${data && typeof data === 'object' && 'code' in data && data.code ? `: ${data.code}` : ''}).`);
      return data as T;
    },
  };
}

function authorization(token: string): HeadersInit { return { authorization: `Bearer ${token}` }; }
type Tokens = { accessToken: string; refreshToken: string; accessExpiresAt: string; refreshExpiresAt: string; creatorId: string };

export function createCodexTools(api: Api, keychain: Keychain) {
  let sendTail: Promise<void> = Promise.resolve();
  let refreshInFlight: Promise<{ access: string; creatorId: string }> | null = null;
  let testRefreshInFlight: Promise<string> | null = null;
  const enqueueSend = <T,>(operation: () => Promise<T>): Promise<T> => {
    const current = sendTail.then(operation, operation);
    sendTail = current.then(() => undefined, () => undefined);
    return current;
  };
  const readCredential = async (account: string) => {
    const value = await keychain.get(account);
    if (!value) throw new Error('Codex is not connected. Run connect_gpoint first.');
    return value;
  };
  const saveTokens = async (tokens: Tokens) => {
    await Promise.all([
      keychain.set(accounts.access, tokens.accessToken), keychain.set(accounts.refresh, tokens.refreshToken),
      keychain.set(accounts.expiry, tokens.accessExpiresAt), keychain.set(accounts.creator, tokens.creatorId),
      keychain.delete(accounts.pending),
    ]);
  };
  const getAccess = async () => {
    const [access, expiry, creatorId] = await Promise.all([readCredential(accounts.access), readCredential(accounts.expiry), readCredential(accounts.creator)]);
    if (Date.parse(expiry) - 30_000 > Date.now()) return { access, creatorId };
    if (!refreshInFlight) refreshInFlight = (async () => {
      const refreshToken = await readCredential(accounts.refresh);
      const refreshed = await api.request<Omit<Tokens, 'refreshExpiresAt'>>('/auth/codex/device/refresh', { method: 'POST', body: JSON.stringify({ refreshToken }) });
      await Promise.all([keychain.set(accounts.access, refreshed.accessToken), keychain.set(accounts.refresh, refreshed.refreshToken), keychain.set(accounts.expiry, refreshed.accessExpiresAt)]);
      return { access: refreshed.accessToken, creatorId: refreshed.creatorId };
    })().finally(() => { refreshInFlight = null; });
    return refreshInFlight;
  };
  return {
    async connect(creatorSlug: string) {
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(creatorSlug)) throw new Error('Use the existing GPoint creator slug for your conversation.');
      const started = await api.request<{ deviceCode: string; telegramLink: string; expiresIn: number }>('/auth/codex/device/start', { method: 'POST', body: JSON.stringify({ creatorSlug }) });
      await keychain.set(accounts.pending, started.deviceCode);
      return `Confirm this one-time connection in the existing GPoint bot chat: ${started.telegramLink}\nThe link expires in ${Math.round(started.expiresIn / 60)} minutes. After confirming, run finish_gpoint_connection.`;
    },
    async finish() {
      const deviceCode = await readCredential(accounts.pending);
      const result = await api.request<{ status: string } & Partial<Tokens>>('/auth/codex/device/exchange', { method: 'POST', body: JSON.stringify({ deviceCode }) });
      if (result.status !== 'connected' || !result.accessToken || !result.refreshToken || !result.accessExpiresAt || !result.creatorId) return `Connection status: ${result.status}. Approve the code in the selected GPoint conversation, then retry finish_gpoint_connection.`;
      await saveTokens(result as Tokens);
      return `Connected to the approved GPoint conversation (creator ${result.creatorId}). Access is stored in macOS Keychain.`;
    },
    async history(limit = 50) {
      const { access, creatorId } = await getAccess();
      const result = await api.request<{ items: Array<{ role: string; text: string; occurredAt: string }>; nextCursor: string | null }>(`/messages/creator/${encodeURIComponent(creatorId)}?limit=${limit}`, { headers: authorization(access) });
      return result.items.map(message => `${message.role === 'assistant' ? 'AGATA' : 'OWNER'} [${message.occurredAt}]: ${message.text}`).join('\n');
    },
    send(text: string) {
      return enqueueSend(async () => {
      if (!text.trim() || text.length > 4000) throw new Error('Message must contain 1–4000 characters.');
      const { access, creatorId } = await getAccess();
      const id = randomUUID();
      const result = await api.request<{ status: string; userMessageId?: string; response?: { text: string } }>(`/messages/creator/${encodeURIComponent(creatorId)}`, { method: 'POST', headers: authorization(access), body: JSON.stringify({ clientMessageId: id, text }) });
      if (result.status === 'ghosted' && result.userMessageId === id) return `Message ${id} completed without a reply.`;
      if (result.status === 'completed' && result.response) return result.response.text;
      return `AGATA accepted message ${id}; its reply is still pending and was not correlated to this request. Run read_gpoint_history to see new messages.`;
      });
    },
    sendContentAwarenessPreview(text: string) {
      return enqueueSend(async () => {
        if (!text.trim() || text.length > 4000) throw new Error('Message must contain 1–4000 characters.');
        const { access, creatorId } = await getAccess();
        return api.request(`/auth/codex/connection/${encodeURIComponent(creatorId)}/content-awareness-preview`, {
          method: 'POST', headers: authorization(access), body: JSON.stringify({ clientMessageId: randomUUID(), text }),
        });
      });
    },
    async disconnect() {
      const { access, creatorId } = await getAccess();
      await api.request(`/auth/codex/connection/${encodeURIComponent(creatorId)}/revoke`, { method: 'POST', headers: authorization(access) });
      await Promise.all(Object.values(accounts).map(account => keychain.delete(account)));
      return 'Codex access to this GPoint conversation was revoked and local credentials were removed.';
    },
    async connectTestPersonaManagement() {
      const started = await api.request<{ deviceCode: string; telegramLink: string; expiresIn: number; scope: string }>('/auth/codex/test-personas/device/start', { method: 'POST', body: '{}' });
      if (started.scope !== 'TEST_PERSONA_MANAGEMENT') throw new Error('GPoint returned an unexpected authorization scope.');
      await keychain.set(accounts.testPending, started.deviceCode);
      return `Confirm this one-time test-persona management link in Telegram: ${started.telegramLink}\nThis grant can manage hidden test personas only and expires in ${Math.round(started.expiresIn / 60)} minutes. Then run finish_test_persona_management.`;
    },
    async finishTestPersonaManagement() {
      const deviceCode = await readCredential(accounts.testPending);
      const result = await api.request<{ status: string; scope?: string; accessToken?: string; refreshToken?: string; accessExpiresAt?: string }>('/auth/codex/device/exchange', { method: 'POST', body: JSON.stringify({ deviceCode }) });
      if (result.status !== 'connected' || result.scope !== 'TEST_PERSONA_MANAGEMENT' || !result.accessToken || !result.refreshToken || !result.accessExpiresAt) return `Test-persona management authorization status: ${result.status}. Approve its one-time Telegram link, then retry finish_test_persona_management.`;
      await Promise.all([keychain.set(accounts.testAccess, result.accessToken), keychain.set(accounts.testRefresh, result.refreshToken), keychain.set(accounts.testExpiry, result.accessExpiresAt), keychain.delete(accounts.testPending)]);
      return 'Connected to the OWNER-approved hidden test-persona management scope. Credentials are stored in macOS Keychain.';
    },
    async listTestPersonas() {
      const { access } = await getTestManagementAccess();
      const result = await api.request<{ items: Array<{ id: string; displayName: string; slug: string; profile: { status: string; isTestPersona: boolean; erosGenomeId: string | null } | null }> }>('/auth/codex/test-personas', { headers: authorization(access) });
      return result.items;
    },
    async createTestPersona(input: { displayName: string; slug: string; card: unknown }) {
      const { access } = await getTestManagementAccess();
      return api.request('/auth/codex/test-personas', { method: 'POST', headers: authorization(access), body: JSON.stringify(input) });
    },
    async ensureTestPersonaSubscribers(creatorId: string) {
      const { access } = await getTestManagementAccess();
      return api.request<{ items: Array<{ id: string; slot: 'A' | 'B'; instanceId: string | null }> }>(`/auth/codex/test-personas/${encodeURIComponent(creatorId)}/subscribers`, { method: 'POST', headers: authorization(access), body: '{}' });
    },
    async startTestPersonaSession(creatorId: string, subscriberId: string, forceNew = false) {
      const { access } = await getTestManagementAccess();
      return api.request<{ subscriberId: string; slot: 'A' | 'B'; erosUserId: string; genomeId: string; instanceId: string; sessionId: string; isNew: boolean }>(`/auth/codex/test-personas/${encodeURIComponent(creatorId)}/subscribers/${encodeURIComponent(subscriberId)}/sessions`, { method: 'POST', headers: authorization(access), body: JSON.stringify({ forceNew }) });
    },
    async sendTestPersonaMessage(creatorId: string, subscriberId: string, text: string, memoryScope?: string) {
      if (!text.trim() || text.length > 4000) throw new Error('Message must contain 1–4000 characters.');
      const { access } = await getTestManagementAccess();
      return api.request(`/auth/codex/test-personas/${encodeURIComponent(creatorId)}/subscribers/${encodeURIComponent(subscriberId)}/messages`, { method: 'POST', headers: authorization(access), body: JSON.stringify({ clientMessageId: randomUUID(), text, ...(memoryScope === undefined ? {} : { memoryScope }) }) });
    },
    async readTestPersonaHistory(creatorId: string, subscriberId: string) {
      const { access } = await getTestManagementAccess();
      return api.request(`/auth/codex/test-personas/${encodeURIComponent(creatorId)}/subscribers/${encodeURIComponent(subscriberId)}/history`, { headers: authorization(access) });
    },
    async disconnectTestPersonaManagement() {
      const { access } = await getTestManagementAccess();
      await api.request('/auth/codex/test-personas/grant/revoke', { method: 'POST', headers: authorization(access), body: '{}' });
      await Promise.all([accounts.testAccess, accounts.testRefresh, accounts.testExpiry, accounts.testPending].map(account => keychain.delete(account)));
      return 'OWNER test-persona management access was revoked and its local Keychain credentials were removed.';
    },
  };

  async function getTestManagementAccess() {
    const [access, expiry] = await Promise.all([readCredential(accounts.testAccess), readCredential(accounts.testExpiry)]);
    if (Date.parse(expiry) - 30_000 > Date.now()) return { access };
    if (!testRefreshInFlight) testRefreshInFlight = (async () => {
      const refreshToken = await readCredential(accounts.testRefresh);
      const refreshed = await api.request<{ accessToken: string; refreshToken: string; accessExpiresAt: string; scope?: string }>('/auth/codex/device/refresh', { method: 'POST', body: JSON.stringify({ refreshToken }) });
      if (refreshed.scope !== 'TEST_PERSONA_MANAGEMENT') throw new Error('GPoint returned an unexpected authorization scope.');
      await Promise.all([keychain.set(accounts.testAccess, refreshed.accessToken), keychain.set(accounts.testRefresh, refreshed.refreshToken), keychain.set(accounts.testExpiry, refreshed.accessExpiresAt)]);
      return refreshed.accessToken;
    })().finally(() => { testRefreshInFlight = null; });
    return { access: await testRefreshInFlight };
  }
}

export function buildServer() {
  const api: Api = { request: (path, init) => createApi(process.env.GPOINT_API_URL).request(path, init) };
  const tools = createCodexTools(api, macKeychain);
  const server = new McpServer({ name: 'gpoint-agata', version: '0.1.0' });
  server.registerTool('connect_gpoint', { description: 'Begin owner-authorized connection to one existing GPoint conversation using its GPoint creator slug and a one-time link to the existing Telegram bot.', inputSchema: z.object({ creatorSlug: z.string().min(1).max(64) }) }, async ({ creatorSlug }) => ({ content: [{ type: 'text', text: await tools.connect(creatorSlug) }] }));
  server.registerTool('send_content_awareness_preview', { description: 'Send one private synthetic owner-preview turn for Kristina using the existing owner-authorized GPoint connection. Returns search IDs and native trait injection evidence. Does not send to subscriber chats.', inputSchema: z.object({ text: z.string().min(1).max(4000) }) }, async ({ text }) => ({ content: [{ type: 'text', text: JSON.stringify(await tools.sendContentAwarenessPreview(text)) }] }));
  server.registerTool('finish_gpoint_connection', { description: 'Complete the approved one-time GPoint connection and store capability tokens in macOS Keychain.', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: await tools.finish() }] }));
  server.registerTool('read_gpoint_history', { description: 'Read the latest messages from the one owner-approved GPoint conversation.', inputSchema: z.object({ limit: z.number().int().min(1).max(100).default(50) }) }, async ({ limit }) => ({ content: [{ type: 'text', text: await tools.history(limit) }] }));
  server.registerTool('send_gpoint_message', { description: 'Send the owner’s exact text to AGATA through the existing GPoint message pipeline and return the exact AGATA response.', inputSchema: z.object({ text: z.string().min(1).max(4000) }) }, async ({ text }) => ({ content: [{ type: 'text', text: await tools.send(text) }] }));
  server.registerTool('disconnect_gpoint', { description: 'Revoke this Codex connection and remove local Keychain credentials.', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: await tools.disconnect() }] }));
  server.registerTool('connect_test_persona_management', { description: 'Request a separate OWNER-approved Telegram grant limited to hidden synthetic test personas.', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: await tools.connectTestPersonaManagement() }] }));
  server.registerTool('finish_test_persona_management', { description: 'Finish the approved hidden test-persona management connection.', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: await tools.finishTestPersonaManagement() }] }));
  server.registerTool('list_test_personas', { description: 'List hidden draft synthetic personas owned by the connected OWNER.', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: JSON.stringify(await tools.listTestPersonas()) }] }));
  server.registerTool('create_test_persona', { description: 'Create a hidden synthetic DRAFT persona with an official Eros Character Genome (versions 1 through 1.7.3) under the separate OWNER grant.', inputSchema: z.object({ displayName: z.string().min(1).max(160), slug: z.string().regex(/^eros-test-[a-z0-9](?:[a-z0-9-]{0,45}[a-z0-9])?$/), card: z.unknown() }) }, async (input) => ({ content: [{ type: 'text', text: JSON.stringify(await tools.createTestPersona(input)) }] }));
  server.registerTool('ensure_test_persona_subscribers', { description: 'Ensure the two durable isolated synthetic subscriber identities A and B for one hidden test persona.', inputSchema: z.object({ creatorId: z.string().min(1).max(64) }) }, async ({ creatorId }) => ({ content: [{ type: 'text', text: JSON.stringify(await tools.ensureTestPersonaSubscribers(creatorId)) }] }));
  server.registerTool('start_test_persona_session', { description: 'Start or resume one synthetic subscriber session; forceNew starts a new session on its existing Eros instance without clearing its memory or relationship.', inputSchema: z.object({ creatorId: z.string().min(1).max(64), subscriberId: z.string().min(1).max(64), forceNew: z.boolean().default(false) }) }, async ({ creatorId, subscriberId, forceNew }) => ({ content: [{ type: 'text', text: JSON.stringify(await tools.startTestPersonaSession(creatorId, subscriberId, forceNew)) }] }));
  server.registerTool('send_test_persona_message', { description: 'Send a message as one of the two isolated synthetic subscribers to an OWNER-owned hidden draft test persona. Optional memoryScope is Eros-native and only affects this test request.', inputSchema: z.object({ creatorId: z.string().min(1).max(64), subscriberId: z.string().min(1).max(64), text: z.string().min(1).max(4000), memoryScope: z.enum(['full', 'neutral_and_relationship', 'relationship_only', 'neutral_only', 'insights_only', 'none']).optional() }) }, async ({ creatorId, subscriberId, text, memoryScope }) => ({ content: [{ type: 'text', text: JSON.stringify(await tools.sendTestPersonaMessage(creatorId, subscriberId, text, memoryScope)) }] }));
  server.registerTool('read_test_persona_history', { description: 'Read only the selected isolated synthetic subscriber’s Eros history for the selected hidden test persona.', inputSchema: z.object({ creatorId: z.string().min(1).max(64), subscriberId: z.string().min(1).max(64) }) }, async ({ creatorId, subscriberId }) => ({ content: [{ type: 'text', text: JSON.stringify(await tools.readTestPersonaHistory(creatorId, subscriberId)) }] }));
  server.registerTool('disconnect_test_persona_management', { description: 'Revoke the OWNER-only hidden test-persona management grant and remove its Keychain credentials.', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: await tools.disconnectTestPersonaManagement() }] }));
  return server;
}
