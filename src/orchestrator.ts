import { formatEther, parseEther, type Address } from 'viem';
import { getConfig } from './config.js';
import { deriveChildren } from './hd.js';
import { publicClient } from './chain.js';
import { resolveFunderAccount, fundChild } from './funder.js';
import { activate7702 } from './activator.js';
import { mineWallet } from './miner.js';
import { sweepRot } from './sweeper.js';
import { loadState, saveState, upsertWallet } from './state.js';
import { checkWallet, getSupply } from './mcp.js';

type Phase = 'fund' | 'delegate' | 'mine' | 'sweep';

export interface RunOptions {
  phases: Phase[];
  sweepTo?: Address;
  maxSlotsPerWallet?: number;
  spam?: boolean;
}

function log(...args: unknown[]): void {
  console.log(...args);
}

export async function runPipeline(opts: RunOptions): Promise<void> {
  const funder = resolveFunderAccount();
  const funderBalance = await publicClient().getBalance({ address: funder.address as Address });
  const supply = await getSupply();

  log('── rot-miner ──────────────────────────────────');
  log(`chain id        : ${getConfig().chainId}`);
  log(`token           : ${getConfig().tokenAddress}`);
  log(`delegate        : ${getConfig().delegateAddress}`);
  log(`mcp             : ${getConfig().mcpUrl}`);
  log(`funder          : ${funder.address}  (${formatEther(funderBalance)} ETH)`);
  log(`num wallets     : ${getConfig().numWallets} (start index ${getConfig().walletStartIndex})`);
  log(`dry run         : ${getConfig().dryRun}`);
  log(`phases          : ${opts.phases.join(', ')}`);
  log(`global supply   : ${supply.remaining}/${supply.max} slots remaining`);
  log('');

  const children = deriveChildren(getConfig().mnemonic, {
    count: getConfig().numWallets,
    startIndex: getConfig().walletStartIndex,
  });

  const wantPerChildWei = parseEther(getConfig().ethPerChild);
  const maxSpendWei = parseEther(getConfig().maxFunderSpendEth);
  let projectedSpend = 0n;
  for (const c of children) {
    const have = await publicClient().getBalance({ address: c.account.address as Address });
    if (have < wantPerChildWei) projectedSpend += wantPerChildWei - have;
  }
  if (projectedSpend > maxSpendWei) {
    throw new Error(
      `refusing to run: projected funder spend ${formatEther(projectedSpend)} ETH exceeds MAX_FUNDER_SPEND_ETH=${getConfig().maxFunderSpendEth}`,
    );
  }
  log(`projected funder spend: ${formatEther(projectedSpend)} ETH (cap ${getConfig().maxFunderSpendEth})`);
  log('');

  const state = loadState();

  for (const child of children) {
    const addr = child.account.address as Address;
    log(`── wallet #${child.index} (${addr}) ────────────────────`);
    upsertWallet(state, addr, { index: child.index });

    try {
      if (opts.phases.includes('fund')) {
        if (addr.toLowerCase() === funder.address.toLowerCase()) {
          log(`  fund     : skip — child is funder (self-fund would burn gas)`);
        } else {
          const r = await fundChild(funder, addr, getConfig().ethPerChild);
          log(`  fund     : ${r.skipped ? 'skip' : 'sent'} — ${r.reason}${r.txHash ? ` (tx ${r.txHash})` : ''}`);
          if (r.txHash) upsertWallet(state, addr, { index: child.index, fundedTx: r.txHash });
        }
      }

      if (opts.phases.includes('delegate')) {
        const r = await activate7702(child.account);
        log(`  delegate : ${r.skipped ? 'skip' : 'sent'} — ${r.reason}${r.txHash ? ` (tx ${r.txHash}, gas ${r.gasUsed})` : ''}`);
        if (r.txHash) upsertWallet(state, addr, { index: child.index, delegatedTx: r.txHash });
      }

      if (opts.phases.includes('mine')) {
        const r = await mineWallet(addr, {
          ...(opts.maxSlotsPerWallet !== undefined ? { maxSlots: opts.maxSlotsPerWallet } : {}),
          ...(opts.spam ? { spam: true } : {}),
        });
        log(`  mine     : ${r.skipped ? 'skip' : 'done'} — ${r.reason}`);
        for (const m of r.mcpMessages) log(`     └─ ${m.replace(/\n/g, ' | ')}`);
        const walletState = state.wallets[addr.toLowerCase()]!;
        const nextSlots = walletState.slotsMinted + r.slotsMinted;
        upsertWallet(state, addr, { index: child.index, slotsMinted: nextSlots });
      }

      if (opts.phases.includes('sweep')) {
        const dest = (opts.sweepTo ?? getConfig().sweepToAddress ?? funder.address) as Address;
        if (!dest) throw new Error('no sweep destination');
        const r = await sweepRot(child.account, dest);
        log(`  sweep    : ${r.skipped ? 'skip' : 'sent'} — ${r.reason}${r.txHash ? ` (tx ${r.txHash})` : ''}`);
        if (r.txHash) upsertWallet(state, addr, { index: child.index, sweepTx: r.txHash });
      }

      upsertWallet(state, addr, { index: child.index, lastError: null });
    } catch (e) {
      const msg = (e as Error).message;
      log(`  ERROR    : ${msg}`);
      upsertWallet(state, addr, { index: child.index, lastError: msg });
    }

    saveState(state);
  }

  log('');
  log('── summary ───────────────────────────────────');
  for (const child of children) {
    const w = state.wallets[(child.account.address as Address).toLowerCase()];
    if (!w) continue;
    log(
      `  #${w.index} ${w.address}  minted=${w.slotsMinted}/10  delegated=${w.delegatedTx ? 'yes' : 'no'}  sweep=${w.sweepTx ? 'yes' : 'no'}${w.lastError ? `  err=${w.lastError}` : ''}`,
    );
  }
}

export async function showStatus(): Promise<void> {
  const children = deriveChildren(getConfig().mnemonic, {
    count: getConfig().numWallets,
    startIndex: getConfig().walletStartIndex,
  });
  const supply = await getSupply();
  const funder = resolveFunderAccount();
  const funderBalance = await publicClient().getBalance({ address: funder.address as Address });

  log(`funder          : ${funder.address}  (${formatEther(funderBalance)} ETH)`);
  log(`global supply   : ${supply.remaining}/${supply.max} slots remaining`);
  log('');

  for (const c of children) {
    const s = await checkWallet(c.account.address as Address);
    log(
      `#${c.index.toString().padStart(3, ' ')} ${c.account.address}  eth=${s.ethBalance.padEnd(12, ' ')} rot=${s.rotBalance.padEnd(14, ' ')} delegated=${s.delegated ? 'yes' : 'no '}  slots=${s.slotsUsed}/10`,
    );
  }
}
