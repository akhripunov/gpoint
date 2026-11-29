import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';

type Op = 'get' | 'set' | 'delete' | 'health';
type AgentReply = { ok: boolean; value?: string | null; error?: string };

export const AUTH_AGENT_SOCKET = process.env.GPOINT_DIALOGUE_AUTH_SOCKET ?? join(homedir(), 'Library', 'Application Support', 'GPoint', 'DialogueLab', 'auth.sock');

async function request(op: Op, account: string, value?: string): Promise<AgentReply> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(AUTH_AGENT_SOCKET);
    let buffer = '';
    let settled = false;
    const fail = () => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error('GPoint memory auth agent is unavailable. Start the Dialogue Lab agent, then retry. Tokens are lost when the agent exits.'));
    };
    socket.setTimeout(5_000, fail);
    socket.once('error', fail);
    socket.once('connect', () => socket.write(`${JSON.stringify({ op, account, ...(value === undefined ? {} : { value }) })}\n`));
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8');
      const newline = buffer.indexOf('\n');
      if (newline < 0) return;
      settled = true;
      socket.end();
      try {
        const reply = JSON.parse(buffer.slice(0, newline)) as AgentReply;
        if (!reply.ok) reject(new Error(`GPoint memory auth agent rejected the operation (${reply.error ?? 'unknown'}).`));
        else resolve(reply);
      } catch { reject(new Error('GPoint memory auth agent returned an invalid response.')); }
    });
    socket.once('end', () => { if (!settled) fail(); });
  });
}

export const memoryAgentStore = {
  async get(account: string) { return (await request('get', account)).value ?? null; },
  async set(account: string, value: string) { await request('set', account, value); },
  async delete(account: string) { await request('delete', account); },
  async health() { return (await request('health', 'health')).value === 'ready'; },
};
