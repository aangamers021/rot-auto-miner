import { getConfig, getMcpUrl } from './config.js';

export interface McpToolResult {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

export class McpError extends Error {
  constructor(
    message: string,
    public readonly raw: unknown,
    public readonly timedOut: boolean = false,
  ) {
    super(message);
    this.name = 'McpError';
  }
}

function parseSseEnvelope(body: string): unknown {
  const lines = body.split(/\r?\n/);
  for (const line of lines) {
    if (line.startsWith('data:')) {
      const payload = line.slice(5).trim();
      if (payload) return JSON.parse(payload);
    }
  }
  return JSON.parse(body);
}

async function rpc<T = unknown>(method: string, params: unknown, id: number, timeoutMs?: number): Promise<T> {
  const controller = new AbortController();
  const timeout = timeoutMs ?? getConfig().mcpTimeoutSec * 1000;
  const timer = setTimeout(() => controller.abort(), timeout);
  const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
  let res: Response;
  try {
    res = await fetch(getMcpUrl(), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'accept': 'application/json, text/event-stream',
      },
      body,
      signal: controller.signal,
    });
  } catch (e) {
    const err = e as Error & { name?: string };
    if (err.name === 'AbortError' || controller.signal.aborted) {
      throw new McpError(`MCP ${method} timed out after ${timeout}ms`, err, true);
    }
    throw new McpError(`MCP ${method} fetch failed: ${err.message}`, err);
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  if (!res.ok) throw new McpError(`MCP HTTP ${res.status}: ${text.slice(0, 200)}`, text);

  const parsed = parseSseEnvelope(text) as {
    result?: T;
    error?: { code: number; message: string; data?: unknown };
  };
  if (parsed.error) throw new McpError(`MCP error ${parsed.error.code}: ${parsed.error.message}`, parsed.error);
  if (parsed.result === undefined) throw new McpError('MCP response has neither result nor error', parsed);
  return parsed.result;
}

let reqId = 1;
function nextId(): number {
  return reqId++;
}

export async function listTools(): Promise<Array<{ name: string; description: string }>> {
  const r = await rpc<{ tools: Array<{ name: string; description: string }> }>(
    'tools/list',
    {},
    nextId(),
    30_000,
  );
  return r.tools;
}

async function callTool(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<string> {
  const r = await rpc<McpToolResult>('tools/call', { name, arguments: args }, nextId(), timeoutMs);
  const firstText = r.content?.find((c) => c.type === 'text')?.text ?? '';
  if (r.isError) throw new McpError(`tool ${name} returned error: ${firstText}`, r);
  return firstText;
}

export async function checkWallet(address: `0x${string}`): Promise<{
  raw: string;
  delegated: boolean;
  ethBalance: string;
  rotBalance: string;
  slotsUsed: number;
  slotsRemaining: number;
}> {
  const text = await callTool('check_wallet', { address }, 30_000);
  const delegated = /delegated:\s*true/i.test(text);
  const eth = /ETH balance:\s*([0-9.]+)/i.exec(text)?.[1] ?? '0';
  const rot = /\$ROT balance:\s*([0-9.]+)/i.exec(text)?.[1] ?? '0';
  const used = Number(/slots used:\s*(\d+)/i.exec(text)?.[1] ?? '0');
  const remaining = Number(/slots remaining:\s*(\d+)/i.exec(text)?.[1] ?? '0');
  return { raw: text, delegated, ethBalance: eth, rotBalance: rot, slotsUsed: used, slotsRemaining: remaining };
}

export async function getSupply(): Promise<{ remaining: number; max: number; raw: string }> {
  const text = await callTool('get_supply', {}, 30_000);
  const m = /(\d+)\s*\/\s*(\d+)/.exec(text);
  return {
    remaining: Number(m?.[1] ?? '0'),
    max: Number(m?.[2] ?? '0'),
    raw: text,
  };
}

export async function mintOne(address: `0x${string}`): Promise<string> {
  return callTool('mint', { address });
}

export async function batchMint(address: `0x${string}`, count: number): Promise<string> {
  if (!Number.isInteger(count) || count < 1 || count > 10) {
    throw new Error(`batch_mint count must be integer 1..10, got ${count}`);
  }
  return callTool('batch_mint', { address, count });
}
