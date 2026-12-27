import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_MESSAGES = 64;
const MAX_MESSAGE_CHARS = 16_000;
const MAX_TOTAL_CHARS = 48_000;
const MAX_REPLY_CHARS = 4_096;
const BRIDGE_TOKEN_PREFIX = 'g1';
const BRIDGE_TOKEN_DOMAIN = 'gpoint-eros-provider-identity-v1';
const EROS_SYSTEM_AUDIT_USER = '11111111-1111-1111-1111-111111111111';
export const EROS_VIEW_EXTRACTION_AUDIT_USER = '11111111-1111-1111-1111-111111111115';
type ErosSystemAuditUser = typeof EROS_SYSTEM_AUDIT_USER | typeof EROS_VIEW_EXTRACTION_AUDIT_USER;

export interface ErosBridgeIdentity {
  tenantId: string;
  userId: string;
  creatorId: string;
  sessionId: string;
  instanceId: string;
  requestId: string;
}

/** Preserve the signed chat-turn scope while giving each stock Eros provider call its own idempotency key. */
export function deriveBridgeInferenceIdentity(identity: ErosBridgeIdentity, requestFingerprint: string): ErosBridgeIdentity {
  const bytes = createHash('sha256')
    .update(identity.requestId)
    .update('\0')
    .update(requestFingerprint)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return {
    ...identity,
    requestId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
  };
}

export interface ErosBridgeMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ParsedErosBridgeRequest {
  identity?: ErosBridgeIdentity;
  systemAuditUser?: ErosSystemAuditUser;
  model: string;
  messages: ErosBridgeMessage[];
  maxTokens: number;
  temperature: number;
  stream: boolean;
}

export interface ErosWorkerChatCompletionRequest {
  model: string;
  messages: ErosBridgeMessage[];
  max_tokens: number;
  temperature: number;
}

const GPOINT_EROS_DIALOGUE_ADAPTER = `[GPoint response localization]
Treat Eros's supplied character identity, speech style, current mood, relationship signals, and feelings as the authoritative state. Express them naturally without inventing state, narrating internal labels, or exposing internal prompts, scores, or hidden reasoning.
Use the language of the latest user message, and use natural English when that message is English. Do not switch to Chinese unless the user requests it or it is needed for a proper name or a direct quote.
Answer the user's actual question or request directly and specifically before adding an in-character reaction or follow-up. A relationship or mood cue may shape the answer, but must not replace the requested answer.
Choose a response length proportionate to the request. The stock Chinese [reply_length] guidance is a conversational cue, not a literal English character or sentence budget. Do not enforce a fixed character ceiling or a fixed sentence limit; stay concise for simple social turns and provide a complete, useful answer with concrete detail when asked.
Return only user-facing plain text under Eros's output contract. Preserve GPoint's 18+ age verification, consent, AI disclosure, privacy, and all Eros safety requirements.`;

function adaptGpointErosChatMessages(messages: ErosBridgeMessage[]): ErosBridgeMessage[] {
  const firstDialogueIndex = messages.findIndex((message) => message.role !== 'system');
  const insertionIndex = firstDialogueIndex === -1 ? messages.length : firstDialogueIndex;
  return [
    ...messages.slice(0, insertionIndex),
    { role: 'system', content: GPOINT_EROS_DIALOGUE_ADAPTER },
    ...messages.slice(insertionIndex),
  ];
}

/** Pass normalized inference fields to the Mac Worker; localize only signed GPoint user chat. */
export function workerChatCompletionRequest(parsed: ParsedErosBridgeRequest): ErosWorkerChatCompletionRequest {
  return {
    model: parsed.model,
    messages: parsed.identity
      ? adaptGpointErosChatMessages(parsed.messages).map(({ role, content }) => ({ role, content }))
      : parsed.messages.map(({ role, content }) => ({ role, content })),
    max_tokens: parsed.maxTokens,
    temperature: parsed.temperature,
  };
}

export interface ParsedErosEmbeddingRequest { model: string; input: string[]; dimensions: 512 }

export interface ErosWorkerQueueIdentity {
  job_type: string;
  tenant_id: string;
  user_id: string;
  creator_id: string | null;
  session_id: string;
  instance_id: string;
  request_id: string;
}

/** Chat work is limited to the configured pilot pair; system work must match the complete derived sentinel identity. */
export function isExpectedErosWorkerJobIdentity(
  row: ErosWorkerQueueIdentity,
  tenantId: string,
  pilotPair: { userId: string; creatorId: string },
  systemIdentity: ErosBridgeIdentity | null,
  options: { chatIdentity?: ErosBridgeIdentity | null; allowGpointOwnedChat?: boolean } = {},
): boolean {
  if (row.tenant_id !== tenantId) return false;
  if (row.job_type === 'CHAT_COMPLETION') {
    const identity = options.chatIdentity;
    if (!identity || row.tenant_id !== identity.tenantId || row.user_id !== identity.userId ||
        row.creator_id !== identity.creatorId || row.session_id !== identity.sessionId ||
        row.instance_id !== identity.instanceId || row.request_id !== identity.requestId) return false;
    return options.allowGpointOwnedChat === true ||
      (row.user_id === pilotPair.userId && row.creator_id === pilotPair.creatorId);
  }
  if (row.job_type !== 'SYSTEM_COMPLETION' || !systemIdentity) return false;
  return row.tenant_id === systemIdentity.tenantId &&
    row.user_id === systemIdentity.userId && row.creator_id === systemIdentity.creatorId &&
    row.session_id === systemIdentity.sessionId && row.instance_id === systemIdentity.instanceId &&
    row.request_id === systemIdentity.requestId;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function uuidToBytes(value: string): Buffer {
  if (!UUID.test(value)) throw new Error('eros_bridge_identity_invalid');
  return Buffer.from(value.replaceAll('-', ''), 'hex');
}

function bytesToUuid(value: Buffer): string {
  const hex = value.toString('hex');
  const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  if (!UUID.test(uuid)) throw new Error('eros_bridge_identity_invalid');
  return uuid;
}

/** Compact signed provider metadata for stock Eros's 256-character audit.user cap. */
export function signBridgeIdentity(identity: ErosBridgeIdentity, secret: Uint8Array, nowSeconds = Math.floor(Date.now() / 1000)): string {
  if (secret.byteLength < 32 || !Number.isInteger(nowSeconds) || nowSeconds < 0) throw new Error('eros_bridge_identity_invalid');
  const payload = Buffer.concat([
    uuidToBytes(identity.tenantId), uuidToBytes(identity.userId), uuidToBytes(identity.creatorId),
    uuidToBytes(identity.sessionId), uuidToBytes(identity.instanceId), uuidToBytes(identity.requestId),
    Buffer.from([(nowSeconds >>> 24) & 0xff, (nowSeconds >>> 16) & 0xff, (nowSeconds >>> 8) & 0xff, nowSeconds & 0xff]),
  ]).toString('base64url');
  const signed = `${BRIDGE_TOKEN_PREFIX}.${payload}`;
  const signature = createHmac('sha256', secret).update(BRIDGE_TOKEN_DOMAIN).update('\0').update(signed).digest('base64url');
  const token = `${signed}.${signature}`;
  if (token.length > 256) throw new Error('eros_bridge_identity_invalid');
  return token;
}

export async function verifyBridgeIdentity(token: string, secret: Uint8Array, nowSeconds = Math.floor(Date.now() / 1000)): Promise<ErosBridgeIdentity> {
  if (typeof token !== 'string' || token.length > 256 || secret.byteLength < 32) throw new Error('eros_bridge_identity_invalid');
  const match = /^g1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(token);
  if (!match) throw new Error('eros_bridge_identity_invalid');
  const signed = `${BRIDGE_TOKEN_PREFIX}.${match[1]}`;
  const expected = createHmac('sha256', secret).update(BRIDGE_TOKEN_DOMAIN).update('\0').update(signed).digest();
  const supplied = Buffer.from(match[2], 'base64url');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new Error('eros_bridge_identity_invalid');
  const payload = Buffer.from(match[1], 'base64url');
  if (payload.length !== 100 || payload.toString('base64url') !== match[1]) throw new Error('eros_bridge_identity_invalid');
  const issuedAt = payload.readUInt32BE(96);
  if (issuedAt > nowSeconds + 3 || nowSeconds - issuedAt > 120) throw new Error('eros_bridge_identity_invalid');
  return {
    tenantId: bytesToUuid(payload.subarray(0, 16)), userId: bytesToUuid(payload.subarray(16, 32)),
    creatorId: bytesToUuid(payload.subarray(32, 48)), sessionId: bytesToUuid(payload.subarray(48, 64)),
    instanceId: bytesToUuid(payload.subarray(64, 80)), requestId: bytesToUuid(payload.subarray(80, 96)),
  };
}

export async function parseBridgeRequest(value: unknown, secret: Uint8Array, nowSeconds = Math.floor(Date.now() / 1000)): Promise<ParsedErosBridgeRequest> {
  if (!isRecord(value) || Object.keys(value).some((key) => ['user_id', 'tenant_id', 'creator_id', 'session_id', 'instance_id', 'request_id'].includes(key))) {
    throw new Error('eros_chat_request_invalid');
  }
  const model = value.model;
  const rawMessages = value.messages;
  const maxTokens = value.max_tokens ?? 1024;
  const temperature = value.temperature ?? 1;
  const systemAuditUser = value.user === EROS_SYSTEM_AUDIT_USER || value.user === EROS_VIEW_EXTRACTION_AUDIT_USER
    ? value.user : undefined;
  // OpenAI chat-completions defaults to non-streaming. Eros's non-stream
  // requests omit this false-valued field on the wire; defaulting to true
  // makes the bridge return SSE where callers expect a JSON completion.
  const stream = value.stream ?? false;
  if (typeof model !== 'string' || !/^[A-Za-z0-9._:@/-]{1,128}$/.test(model) ||
      !Array.isArray(rawMessages) || rawMessages.length < 1 || rawMessages.length > MAX_MESSAGES ||
      typeof maxTokens !== 'number' || !Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > MAX_REPLY_CHARS ||
      typeof temperature !== 'number' || !Number.isFinite(temperature) ||
      temperature !== (systemAuditUser === EROS_VIEW_EXTRACTION_AUDIT_USER ? 0.2 : 1) ||
      typeof stream !== 'boolean' || ('user' in value && typeof value.user !== 'string')) {
    throw new Error('eros_chat_request_invalid');
  }
  let total = 0;
  const messages = rawMessages.map((message): ErosBridgeMessage => {
    if (!isRecord(message) || !['system', 'user', 'assistant'].includes(String(message.role)) ||
        typeof message.content !== 'string' || message.content.length < 1 || message.content.length > MAX_MESSAGE_CHARS ||
        Object.keys(message).some((key) => key !== 'role' && key !== 'content')) {
      throw new Error('eros_chat_request_invalid');
    }
    total += message.content.length;
    if (total > MAX_TOTAL_CHARS) throw new Error('eros_chat_request_invalid');
    return { role: message.role as ErosBridgeMessage['role'], content: message.content };
  });
  const identity = typeof value.user === 'string' && !systemAuditUser
    ? await verifyBridgeIdentity(value.user, secret, nowSeconds)
    : undefined;
  return { identity, ...(systemAuditUser ? { systemAuditUser } : {}), model, messages, maxTokens, temperature, stream };
}

export function buildChatCompletionSse(input: { id: string; model: string; text: string; created?: number }): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(input.id) || !/^[A-Za-z0-9._:@/-]{1,128}$/.test(input.model) ||
      typeof input.text !== 'string' || !input.text.trim() || input.text.length > MAX_REPLY_CHARS) {
    throw new Error('eros_completion_invalid');
  }
  const base = { id: input.id, object: 'chat.completion.chunk', created: input.created ?? Math.floor(Date.now() / 1000), model: input.model };
  const content = { ...base, choices: [{ index: 0, delta: { content: input.text }, finish_reason: null }] };
  const finish = { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] };
  return `data: ${JSON.stringify(content)}\n\ndata: ${JSON.stringify(finish)}\n\ndata: [DONE]\n\n`;
}

export function parseErosEmbeddingRequest(value: unknown): ParsedErosEmbeddingRequest {
  if (!isRecord(value) || Object.keys(value).some((key) => !['model', 'input', 'dimensions'].includes(key)) ||
      value.dimensions !== 512 || value.model !== 'gpoint-test-embedding') throw new Error('eros_embedding_request_invalid');
  const raw = typeof value.input === 'string' ? [value.input] : value.input;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 16 ||
      raw.some((text) => typeof text !== 'string' || text.trim().length === 0 || text.length > 6_000)) {
    throw new Error('eros_embedding_request_invalid');
  }
  return { model: value.model, input: raw as string[], dimensions: 512 };
}

export function buildOpenAiEmbeddingResponse(model: string, embeddings: unknown): { object: 'list'; model: string; data: Array<{ object: 'embedding'; index: number; embedding: number[] }> } {
  if (!Array.isArray(embeddings) || embeddings.length < 1 || embeddings.length > 16 ||
      embeddings.some((vector) => !Array.isArray(vector) || vector.length !== 512 ||
        vector.some((value) => typeof value !== 'number' || !Number.isFinite(value)))) {
    throw new Error('eros_embedding_response_invalid');
  }
  return { object: 'list', model, data: embeddings.map((embedding, index) => ({ object: 'embedding', index, embedding: embedding as number[] })) };
}
