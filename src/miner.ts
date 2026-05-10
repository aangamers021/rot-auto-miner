import type { Address } from 'viem';
import { batchMint, checkWallet, McpError } from './mcp.js';
import { getConfig } from './config.js';
import { publicClient } from './chain.js';
import { TOKEN_ABI } from './abi.js';

export interface MineResult {
  skipped: boolean;
  reason: string;
  slotsMinted: number;
  mcpMessages: string[];
}

async function readSlotsUsed(address: Address): Promise<number> {
  const used = await publicClient().readContract({
    address: getConfig().tokenAddress,
    abi: TOKEN_ABI,
    functionName: 'mintsOf',
    args: [address],
  });
  return Number(used);
}

function startHeartbeat(label: string): () => void {
  const started = Date.now();
  const timer = setInterval(() => {
    const secs = Math.floor((Date.now() - started) / 1000);
    process.stdout.write(`\r     ... ${label} waiting (${secs}s elapsed)   `);
  }, 5000);
  return () => {
    clearInterval(timer);
    process.stdout.write('\r                                                          \r');
  };
}

async function callWithHeartbeat<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const stop = startHeartbeat(label);
  try {
    return await fn();
  } finally {
    stop();
  }
}

const MAX_SERIAL_ATTEMPTS = 5;

async function mineSerial(
  address: Address,
  want: number,
  statusSlotsUsed: number,
): Promise<string[]> {
  const messages: string[] = [];
  let attempt = 0;
  let preUsed = await readSlotsUsed(address);

  while (attempt < MAX_SERIAL_ATTEMPTS) {
    attempt++;
    const remaining = want - (preUsed - statusSlotsUsed);
    if (remaining <= 0) break;

    console.log(`     → batch_mint(${address.slice(0, 10)}…, ${remaining}) [attempt ${attempt}/${MAX_SERIAL_ATTEMPTS}, timeout ${getConfig().mcpTimeoutSec}s]`);
    try {
      const txt = await callWithHeartbeat('batch_mint', () => batchMint(address, remaining));
      messages.push(`[attempt ${attempt}] ${txt}`);
      break;
    } catch (e) {
      if (e instanceof McpError && e.timedOut) {
        const postUsed = await readSlotsUsed(address);
        const landed = postUsed - preUsed;
        messages.push(`[attempt ${attempt}] mcp timed out. on-chain: ${preUsed} → ${postUsed} (${landed > 0 ? `+${landed} landed` : 'no change'})`);
        console.log(`     ! attempt ${attempt} timed out. on-chain slots: ${preUsed} → ${postUsed}`);
        if (landed > 0) {
          preUsed = postUsed;
          if (postUsed - statusSlotsUsed >= want) break;
          const backoff = Math.min(30_000, 5_000 * attempt);
          console.log(`     ↻ partial success, backing off ${backoff}ms`);
          await sleep(backoff);
          continue;
        }
        if (attempt >= MAX_SERIAL_ATTEMPTS) break;
        const backoff = Math.min(60_000, 10_000 * attempt);
        console.log(`     ↻ nothing landed, backing off ${backoff}ms`);
        await sleep(backoff);
        continue;
      }
      throw e;
    }
  }

  return messages;
}

async function mineSpam(address: Address, want: number): Promise<string[]> {
  const messages: string[] = [];
  const counts: number[] = [];
  for (let c = want; c >= Math.max(1, want - 4); c--) counts.push(c);
  console.log(`     → SPAM mode: firing ${counts.length} parallel batch_mint with counts [${counts.join(', ')}]`);
  console.log(`       safety: contract caps wallet at 10 lifetime slots AND debits FEE_WEI per mint.`);
  console.log(`       worst case: one request lands, others revert. no double-mint possible.`);

  const results = await Promise.allSettled(
    counts.map(async (count, i) => {
      await sleep(i * 250);
      const label = `batch_mint(${count})[${i}]`;
      try {
        const txt = await callWithHeartbeat(label, () => batchMint(address, count));
        return { count, ok: true as const, txt };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const timedOut = e instanceof McpError && e.timedOut;
        return { count, ok: false as const, msg, timedOut };
      }
    }),
  );

  for (const r of results) {
    if (r.status === 'fulfilled') {
      const v = r.value;
      if (v.ok) {
        console.log(`     ✓ count=${v.count}: ${v.txt.split('\n')[0]}`);
        messages.push(`[count=${v.count}] ${v.txt}`);
      } else {
        console.log(`     ✗ count=${v.count}: ${v.timedOut ? 'timeout' : v.msg.slice(0, 80)}`);
        messages.push(`[count=${v.count}] ERR: ${v.msg}`);
      }
    } else {
      console.log(`     ✗ parallel task crashed: ${String(r.reason).slice(0, 80)}`);
    }
  }
  return messages;
}

export async function mineWallet(
  address: Address,
  opts: { maxSlots?: number; spam?: boolean } = {},
): Promise<MineResult> {
  const status = await checkWallet(address);
  if (!status.delegated) {
    return { skipped: true, reason: 'not delegated to FeedDelegate', slotsMinted: 0, mcpMessages: [status.raw] };
  }
  if (status.slotsRemaining <= 0) {
    return {
      skipped: true,
      reason: `no slots remaining (used ${status.slotsUsed}/10)`,
      slotsMinted: 0,
      mcpMessages: [status.raw],
    };
  }

  const want = opts.maxSlots === undefined
    ? status.slotsRemaining
    : Math.min(opts.maxSlots, status.slotsRemaining);

  if (getConfig().dryRun) {
    return {
      skipped: true,
      reason: `DRY_RUN=true — would ${opts.spam ? 'SPAM' : 'batch_mint'} ${want} slots`,
      slotsMinted: 0,
      mcpMessages: [status.raw],
    };
  }

  const accumulated: string[] = [status.raw];
  const msgs = opts.spam
    ? await mineSpam(address, want)
    : await mineSerial(address, want, status.slotsUsed);
  accumulated.push(...msgs);

  await sleep(getConfig().mintDelaySec * 1000);
  const post = await checkWallet(address);
  accumulated.push(post.raw);
  const minted = post.slotsUsed - status.slotsUsed;
  return {
    skipped: minted === 0,
    reason:
      minted > 0
        ? `minted ${minted} slots via brainrot relayer${opts.spam ? ' (spam mode)' : ''}`
        : `no slots minted — relayer backlog or rate limit. re-run 'mine' later.`,
    slotsMinted: minted,
    mcpMessages: accumulated,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
