import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { memoryAgentStore } from './memory-agent-runtime.js';

const accounts = {
  pending: 'pending-device-code', pendingKind: 'pending-device-kind', credentials: 'connection-credentials',
  pendingMessage: 'pending-message', scenario: 'active-dialogue-scenario',
} as const;
type MemoryStore = { get: (account: string) => Promise<string | null>; set: (account: string, value: string) => Promise<void>; delete: (account: string) => Promise<void> };
type Api = { request: <T>(path: string, init?: RequestInit) => Promise<T> };
type PendingMessage = { clientMessageId: string; creatorId: string; text: string };
type DialogueScenario = { scenarioId: string; creatorId?: string; maxTurns: number; turnsUsed: number; active: boolean };
type MessageResult =
  | { status: 'completed'; text: string; clientMessageId: string; userMessageId: string; responseId: string }
  | { status: 'pending'; clientMessageId: string; creatorId: string };

const MAX_AUTOMATIC_SCENARIO_TURNS = 20;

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
type Tokens = { accessToken: string; refreshToken: string; accessExpiresAt: string; refreshExpiresAt: string; creatorId: string; testPersona?: boolean };

export function createCodexTools(api: Api, stateStore: MemoryStore) {
  let sendTail: Promise<void> = Promise.resolve();
  let refreshInFlight: Promise<{ access: string; creatorId: string; testPersona?: boolean }> | null = null;
  const enqueueSend = <T,>(operation: () => Promise<T>): Promise<T> => {
    const current = sendTail.then(operation, operation);
    sendTail = current.then(() => undefined, () => undefined);
    return current;
  };
  const readCredential = async (account: string) => {
    const value = await stateStore.get(account);
    if (!value) throw new Error('Codex is not connected. Run connect_gpoint first.');
    return value;
  };
  const saveTokens = async (tokens: Tokens) => {
    await stateStore.set(accounts.credentials, JSON.stringify(tokens));
    await stateStore.delete(accounts.pending);
    await stateStore.delete(accounts.pendingKind);
  };
  const readTokens = async () => {
    const raw = await readCredential(accounts.credentials);
    try {
      const value = JSON.parse(raw) as Partial<Tokens>;
      if (typeof value.accessToken === 'string' && value.accessToken.length > 0 &&
          typeof value.refreshToken === 'string' && value.refreshToken.length > 0 &&
          typeof value.accessExpiresAt === 'string' && Number.isFinite(Date.parse(value.accessExpiresAt)) &&
          typeof value.refreshExpiresAt === 'string' && Number.isFinite(Date.parse(value.refreshExpiresAt)) &&
          typeof value.creatorId === 'string' && value.creatorId.length > 0) return value as Tokens;
    } catch { /* fail closed below */ }
    throw new Error('GPoint credential state in the memory auth agent is invalid. Reconnect only after confirming the server-side connection.');
  };
  const readPendingMessage = async (): Promise<PendingMessage | null> => {
    const raw = await stateStore.get(accounts.pendingMessage);
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as Partial<PendingMessage>;
      if (typeof value.clientMessageId === 'string' && /^[0-9a-f-]{36}$/i.test(value.clientMessageId) &&
          typeof value.creatorId === 'string' && value.creatorId.length > 0 && value.creatorId.length <= 128 &&
          typeof value.text === 'string' && value.text.trim().length > 0 && value.text.length <= 4_000) {
        return value as PendingMessage;
      }
    } catch { /* fail closed below */ }
    throw new Error('Pending message state in the memory auth agent is invalid; do not send a replacement message.');
  };
  const readScenario = async (): Promise<DialogueScenario | null> => {
    const raw = await stateStore.get(accounts.scenario);
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as Partial<DialogueScenario>;
      if (typeof value.scenarioId === 'string' && Number.isInteger(value.maxTurns) && value.maxTurns! >= 1 && value.maxTurns! <= MAX_AUTOMATIC_SCENARIO_TURNS &&
          Number.isInteger(value.turnsUsed) && value.turnsUsed! >= 0 && value.turnsUsed! <= value.maxTurns! && typeof value.active === 'boolean') {
        return value as DialogueScenario;
      }
    } catch { /* fail closed below */ }
    throw new Error('Automatic scenario state in the memory auth agent is invalid; stop before sending more messages.');
  };
  const getAccess = async () => {
    const current = await readTokens();
    if (Date.parse(current.accessExpiresAt) - 30_000 > Date.now()) return { access: current.accessToken, creatorId: current.creatorId, testPersona: current.testPersona === true };
    if (Date.parse(current.refreshExpiresAt) <= Date.now()) throw new Error('The GPoint refresh credential has expired. Reconnect through Telegram before reading or sending messages.');
    if (!refreshInFlight) refreshInFlight = (async () => {
      const refreshed = await api.request<Omit<Tokens, 'refreshExpiresAt'>>('/auth/codex/device/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: current.refreshToken }) });
      if (refreshed.creatorId !== current.creatorId || (current.testPersona === true) !== (refreshed.testPersona === true) || !refreshed.accessToken || !refreshed.refreshToken || !Number.isFinite(Date.parse(refreshed.accessExpiresAt))) {
        throw new Error('GPoint returned an invalid credential rotation. Existing local credentials were preserved.');
      }
      const updated: Tokens = { ...current, ...refreshed };
      await stateStore.set(accounts.credentials, JSON.stringify(updated));
      return { access: updated.accessToken, creatorId: updated.creatorId, testPersona: updated.testPersona === true };
    })().finally(() => { refreshInFlight = null; });
    return refreshInFlight;
  };
  return {
    async connect(creatorSlug: string) {
      return enqueueSend(async () => {
        if (creatorSlug !== 'models-hub') throw new Error('Connect only to the existing Models Hub creator (models-hub).');
        if (await readPendingMessage() || (await readScenario())?.active) throw new Error('Resolve pending Models Hub messages and stop the scenario before reconnecting.');
        const started = await api.request<{ deviceCode: string; telegramLink: string; expiresIn: number }>('/auth/codex/device/start', { method: 'POST', body: JSON.stringify({ creatorSlug }) });
        await stateStore.set(accounts.pending, started.deviceCode);
        await stateStore.set(accounts.pendingKind, 'normal');
        return `Confirm this one-time connection to your existing Models Hub conversation in the GPoint Telegram bot: ${started.telegramLink}\nThe link expires in ${Math.round(started.expiresIn / 60)} minutes. After confirming, run finish_gpoint_connection.`;
      });
    },
    async connectTestPersona(creatorSlug: string) {
      if (!/^eros-test-[a-z0-9](?:[a-z0-9-]{0,45}[a-z0-9])?$/.test(creatorSlug)) throw new Error('Use an allowlisted eros-test-* creator slug.');
      return enqueueSend(async () => {
        if (await readPendingMessage() || (await readScenario())?.active) throw new Error('Finish or stop the current scenario and resolve pending messages before switching.');
        const started = await api.request<{ deviceCode: string; telegramLink: string; expiresIn: number }>('/auth/codex/device/start', { method: 'POST', body: JSON.stringify({ creatorSlug, testPersona: true }) });
        await stateStore.set(accounts.pending, started.deviceCode);
        await stateStore.set(accounts.pendingKind, 'test');
        return `Confirm the isolated test persona connection in the existing Telegram bot: ${started.telegramLink}\nThen run finish_gpoint_connection.`;
      });
    },
    async finish() {
      return enqueueSend(async () => {
        if (await readPendingMessage() || (await readScenario())?.active) throw new Error('Resolve pending messages and stop the active scenario before switching.');
        const deviceCode = await readCredential(accounts.pending);
        const result = await api.request<{ status: string } & Partial<Tokens>>('/auth/codex/device/exchange', { method: 'POST', body: JSON.stringify({ deviceCode }) });
        if (result.status !== 'connected' || !result.accessToken || !result.refreshToken || !result.accessExpiresAt || !result.creatorId) return `Connection status: ${result.status}. Approve the code in the selected GPoint conversation, then retry finish_gpoint_connection.`;
        const expectedTest = (await stateStore.get(accounts.pendingKind)) === 'test';
        if (expectedTest !== (result.testPersona === true)) throw new Error('Server-approved creator scope does not match the requested connection; existing credentials preserved.');
        await saveTokens(result as Tokens);
        return `Connected to the approved ${expectedTest ? 'isolated test persona' : 'Models Hub conversation'}. Credentials remain only in the running GPoint memory auth agent.`;
      });
    },
    async createTestPersona(displayName: string, slug: string, card: unknown) {
      if (!displayName.trim() || displayName.length > 160 || !/^eros-test-[a-z0-9](?:[a-z0-9-]{0,45}[a-z0-9])?$/.test(slug)) throw new Error('Provide a test name and an eros-test-* slug.');
      return enqueueSend(async () => {
        if (await readPendingMessage() || (await readScenario())?.active) throw new Error('Resolve pending messages and stop the current scenario before creating a test persona.');
        const { access, creatorId, testPersona } = await getAccess();
        if (!testPersona) throw new Error('A server-approved test persona connection is required; ordinary Models Hub grants cannot create personas.');
        return api.request<{ id: string; slug: string; displayName: string; profile: { status: string; isTestPersona: boolean } }>(`/auth/codex/connection/${encodeURIComponent(creatorId)}/test-personas`, {
          method: 'POST', headers: authorization(access), body: JSON.stringify({ displayName, slug, card }),
        });
      });
    },
    async connectionStatus() {
      const [rawTokens, pending, scenario] = await Promise.all([
        stateStore.get(accounts.credentials),
        readPendingMessage(), readScenario(),
      ]);
      if (!rawTokens) {
        return { status: 'disconnected' as const, serverValidation: 'not_checked' as const, pendingMessage: Boolean(pending), automaticScenarioActive: Boolean(scenario?.active) };
      }
      let tokens: Tokens;
      try {
        const candidate = JSON.parse(rawTokens) as Partial<Tokens>;
        if (typeof candidate.accessToken !== 'string' || typeof candidate.refreshToken !== 'string' || typeof candidate.accessExpiresAt !== 'string' || typeof candidate.refreshExpiresAt !== 'string' || typeof candidate.creatorId !== 'string') throw new Error('invalid');
        tokens = candidate as Tokens;
      } catch { throw new Error('GPoint credential state in the memory auth agent is invalid. Reconnect only after confirming the server-side connection.'); }
      const accessCurrent = Date.parse(tokens.accessExpiresAt) > Date.now();
      return {
        status: accessCurrent ? 'local_token_present' as const : 'refresh_required' as const,
        creatorId: tokens.creatorId,
        testPersona: tokens.testPersona === true,
        accessExpiresAt: tokens.accessExpiresAt,
        serverValidation: 'not_checked' as const,
        pendingMessage: Boolean(pending),
        automaticScenarioActive: Boolean(scenario?.active),
      };
    },
    async history(limit = 50) {
      const { access, creatorId } = await getAccess();
      const result = await api.request<{ items: Array<{ id?: string; role: string; text: string; clientMessageId?: string; occurredAt: string }>; nextCursor: string | null }>(`/messages/creator/${encodeURIComponent(creatorId)}?limit=${limit}`, { headers: authorization(access) });
      return result.items.map(message => {
        const speaker = message.role === 'assistant' ? 'MODELS HUB' : message.role === 'user' ? 'YOU' : 'SYSTEM';
        const ids = [message.id ? `id=${message.id}` : '', message.clientMessageId ? `clientMessageId=${message.clientMessageId}` : ''].filter(Boolean).join('; ');
        return `${speaker}${ids ? ` [${ids}; ${message.occurredAt}]` : ` [${message.occurredAt}]`}: ${message.text}`;
      }).join('\n');
    },
    send(text: string) {
      return enqueueSend(async () => {
        if ((await readScenario())?.active) throw new Error('An automatic scenario is active; use send_models_hub_scenario_turn or stop it first.');
        return sendNewMessage(text);
      });
    },
    async beginScenario(description: string, maxTurns: number, requireTestPersona = false) {
      if (!description.trim() || description.length > 4_000) throw new Error('Scenario must contain 1–4000 characters.');
      if (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > MAX_AUTOMATIC_SCENARIO_TURNS) throw new Error('Automatic scenario turn limit must be 1–20.');
      return enqueueSend(async () => {
        if (await readPendingMessage()) throw new Error('A Models Hub message is unresolved; resume it before starting a scenario.');
        if ((await readScenario())?.active) throw new Error('An automatic scenario is already active; finish it before starting another.');
        const { creatorId, testPersona } = await getAccess();
        if (requireTestPersona && !testPersona) throw new Error('Connect an approved test persona before beginning the isolated scenario.');
        const state: DialogueScenario = { scenarioId: randomUUID(), creatorId, maxTurns, turnsUsed: 0, active: true };
        await stateStore.set(accounts.scenario, JSON.stringify(state));
        return { scenarioId: state.scenarioId, maxTurns: state.maxTurns, turnsUsed: 0 };
      });
    },
    sendScenarioTurn(text: string) {
      return enqueueSend(async () => {
        const state = await readScenario();
        if (!state?.active) throw new Error('No automatic Models Hub scenario is active. Start one first.');
        if (await readPendingMessage()) throw new Error('The previous Models Hub turn is unresolved; call resume_pending_gpoint_message before continuing.');
        if (state.turnsUsed >= state.maxTurns) throw new Error(`Automatic scenario turn limit reached (${state.maxTurns}); stop the scenario.`);
        if (!text.trim() || text.length > 4_000) throw new Error('Message must contain 1–4000 characters.');
        const { access, creatorId } = await getAccess();
        if (state.creatorId !== creatorId) throw new Error('Scenario belongs to a different connection; stop before continuing.');
        state.turnsUsed += 1;
        await stateStore.set(accounts.scenario, JSON.stringify(state));
        return createAndSubmitMessage(text, creatorId, access);
      });
    },
    async stopScenario() {
      return enqueueSend(async () => {
        await stateStore.delete(accounts.scenario);
        return 'Automatic Models Hub scenario stopped.';
      });
    },
    resumePendingMessage() {
      return enqueueSend(async () => {
        const pending = await readPendingMessage();
        if (!pending) throw new Error('There is no pending Models Hub message to resume.');
        const { access, creatorId } = await getAccess();
        if (creatorId !== pending.creatorId) throw new Error('Pending message belongs to another creator; reconnect only to the approved Models Hub conversation before resuming.');
        return submitPendingMessage(pending, access);
      });
    },
    async disconnect() {
      return enqueueSend(async () => {
        if (await readPendingMessage()) throw new Error('A Models Hub send is unresolved; resume it before disconnecting so delivery is not lost.');
        const { access, creatorId } = await getAccess();
        await api.request(`/auth/codex/connection/${encodeURIComponent(creatorId)}/revoke`, { method: 'POST', headers: authorization(access) });
        await Promise.all(Object.values(accounts).map(account => stateStore.delete(account)));
        return 'Codex access to the existing Models Hub conversation was revoked and local credentials were removed.';
      });
    },
  };

  async function sendNewMessage(text: string): Promise<MessageResult> {
    if (!text.trim() || text.length > 4_000) throw new Error('Message must contain 1–4000 characters.');
    if (await readPendingMessage()) throw new Error('A previous Models Hub send is unresolved; call resume_pending_gpoint_message before sending another.');
    const { access, creatorId } = await getAccess();
    return createAndSubmitMessage(text, creatorId, access);
  }

  async function createAndSubmitMessage(text: string, creatorId: string, access: string): Promise<MessageResult> {
    const pending: PendingMessage = { clientMessageId: randomUUID(), creatorId, text: text.trim() };
    await stateStore.set(accounts.pendingMessage, JSON.stringify(pending));
    return submitPendingMessage(pending, access);
  }

  async function submitPendingMessage(pending: PendingMessage, access: string): Promise<MessageResult> {
    let result: { status?: string; userMessageId?: string; response?: { id?: string; text?: string } };
    try {
      result = await api.request<typeof result>(`/messages/creator/${encodeURIComponent(pending.creatorId)}`, {
        method: 'POST', headers: authorization(access),
        body: JSON.stringify({ clientMessageId: pending.clientMessageId, text: pending.text }),
      });
    } catch {
      throw new Error(`Models Hub delivery is unresolved. The exact message and id remain in the running memory auth agent; do not send a replacement. Call resume_pending_gpoint_message to retry with the same id.`);
    }
    if (result.status === 'pending') {
      if (result.userMessageId && result.userMessageId !== pending.clientMessageId) {
        throw new Error('GPoint returned a mismatched pending message id. The original remains pending; call resume_pending_gpoint_message.');
      }
      return { status: 'pending', clientMessageId: pending.clientMessageId, creatorId: pending.creatorId };
    }
    if (result.status !== 'completed' || result.userMessageId !== pending.clientMessageId || typeof result.response?.id !== 'string' || typeof result.response.text !== 'string') {
      throw new Error('GPoint returned an uncorrelated Models Hub result. The original message remains pending; call resume_pending_gpoint_message.');
    }
    await stateStore.delete(accounts.pendingMessage);
    return { status: 'completed', text: result.response.text, clientMessageId: pending.clientMessageId, userMessageId: result.userMessageId, responseId: result.response.id };
  }
}

export function buildServer() {
  const api: Api = { request: (path, init) => createApi(process.env.GPOINT_API_URL).request(path, init) };
  const tools = createCodexTools(api, memoryAgentStore);
  const server = new McpServer({ name: 'gpoint-dialogue-lab', version: '0.1.0' });
  const sendResult = (result: MessageResult) => result.status === 'completed'
    ? { content: [
      { type: 'text' as const, text: result.text },
      { type: 'text' as const, text: `[GPoint correlation: user=${result.userMessageId}; Models Hub=${result.responseId}; clientMessageId=${result.clientMessageId}]` },
    ] }
    : { content: [
      { type: 'text' as const, text: `Message ${result.clientMessageId} was accepted but its reply is still pending. Do not send a replacement; call resume_pending_gpoint_message.` },
    ] };
  server.registerTool('connect_gpoint', { description: 'Begin a one-time owner-authorized link to the owner’s existing Models Hub conversation (creator slug models-hub) through the existing GPoint Telegram bot. No test account or new conversation is created.', inputSchema: z.object({ creatorSlug: z.literal('models-hub') }) }, async ({ creatorSlug }) => ({ content: [{ type: 'text', text: await tools.connect(creatorSlug) }] }));
  server.registerTool('connect_test_persona', { description: 'Begin a Telegram-approved connection to an allowlisted hidden test persona. The server validates owner, DRAFT and the exact allowlist.', inputSchema: z.object({ creatorSlug: z.string().regex(/^eros-test-[a-z0-9](?:[a-z0-9-]{0,45}[a-z0-9])?$/) }) }, async ({ creatorSlug }) => ({ content: [{ type: 'text', text: await tools.connectTestPersona(creatorSlug) }] }));
  server.registerTool('create_test_persona', { description: 'Create a hidden DRAFT persona with a native Eros card via a freshly approved allowlisted test grant. The new ID is not automatically allowlisted and cannot be chatted with until explicitly configured. Never retry uncertain creation blindly.', inputSchema: z.object({ displayName: z.string().min(1).max(160), slug: z.string().regex(/^eros-test-[a-z0-9](?:[a-z0-9-]{0,45}[a-z0-9])?$/), card: z.record(z.string(), z.unknown()) }) }, async ({ displayName, slug, card }) => ({ content: [{ type: 'text', text: JSON.stringify(await tools.createTestPersona(displayName, slug, card)) }] }));
  server.registerTool('finish_gpoint_connection', { description: 'Complete the approved one-time GPoint connection and keep capability tokens only in the running local memory agent.', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: await tools.finish() }] }));
  server.registerTool('get_gpoint_connection_status', { description: 'Inspect local memory-agent credential and pending-operation state. Clearly reports that server-side grant validity is not checked by this local status tool.', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: JSON.stringify(await tools.connectionStatus()) }] }));
  server.registerTool('read_gpoint_history', { description: 'Read the existing owner-approved Models Hub conversation from the same GPoint/Eros transcript used by Telegram Mini App. Returns exact text, speaker, message ids and clientMessageId for correlation.', inputSchema: z.object({ limit: z.number().int().min(1).max(100).default(50) }) }, async ({ limit }) => ({ content: [{ type: 'text', text: await tools.history(limit) }] }));
  server.registerTool('send_gpoint_message', { description: 'Manual mode: send one exact owner-authored message to the existing Models Hub conversation through the shared GPoint message API/Eros session. Returns the exact Models Hub reply and correlated message ids. Timed-out sends are kept pending and must be resumed, never replaced.', inputSchema: z.object({ text: z.string().min(1).max(4000) }) }, async ({ text }) => sendResult(await tools.send(text)));
  server.registerTool('resume_pending_gpoint_message', { description: 'Resolve the last uncertain Models Hub send by reusing its exact text and clientMessageId from the running memory auth agent; the existing GPoint/Eros endpoint deduplicates by that id. Never use a new id to retry.', inputSchema: z.object({}) }, async () => sendResult(await tools.resumePendingMessage()));
  server.registerTool('begin_models_hub_scenario', { description: 'Begin a Codex-orchestrated automatic dialogue scenario against the existing Models Hub thread. Specify the scenario and a hard limit of 1–20 total outgoing turns. The scenario text is not persisted; each following tool call sends exactly one turn so Codex can display its reply before continuing.', inputSchema: z.object({ scenario: z.string().min(1).max(4000), maxTurns: z.number().int().min(1).max(MAX_AUTOMATIC_SCENARIO_TURNS) }) }, async ({ scenario, maxTurns }) => ({ content: [{ type: 'text', text: JSON.stringify(await tools.beginScenario(scenario, maxTurns)) }] }));
  server.registerTool('begin_test_persona_scenario', { description: 'Begin an isolated 1–20 turn scenario only after a server-approved test persona connection. Preserves native Eros history.', inputSchema: z.object({ scenario: z.string().min(1).max(4000), maxTurns: z.number().int().min(1).max(MAX_AUTOMATIC_SCENARIO_TURNS) }) }, async ({ scenario, maxTurns }) => ({ content: [{ type: 'text', text: JSON.stringify(await tools.beginScenario(scenario, maxTurns, true)) }] }));
  server.registerTool('send_models_hub_scenario_turn', { description: 'Send exactly one Codex-authored turn in the active bounded scenario and return that exact Models Hub reply before the next turn. Call sequentially and show each reply in the Codex chat. The server enforces the scenario cap.', inputSchema: z.object({ text: z.string().min(1).max(4000) }) }, async ({ text }) => sendResult(await tools.sendScenarioTurn(text)));
  server.registerTool('stop_models_hub_scenario', { description: 'Stop the active automatic Models Hub scenario. Does not send a message or inference request.', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: await tools.stopScenario() }] }));
  server.registerTool('disconnect_gpoint', { description: 'Revoke this Codex connection and remove local in-memory credentials.', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: await tools.disconnect() }] }));
  return server;
}
