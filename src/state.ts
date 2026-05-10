/**
 * Persistent per-wallet state. JSON file at .data/state.json.
 *
 * Tracks each child's progress across runs so `mine` is idempotent:
 * if a wallet already delegated + minted its 10 slots, skip it.
 *
 * State is coarse-grained on purpose — we re-check on-chain truth
 * (`isDelegated`, `mintsOf`) before acting, so the JSON is an
 * optimization, never a substitute for on-chain state.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Address, Hex } from 'viem';

const STATE_PATH = resolve(process.cwd(), '.data/state.json');

export interface WalletState {
  index: number;
  address: Address;
  fundedTx?: Hex | null;
  delegatedTx?: Hex | null;
  mintTxs: Hex[];
  slotsMinted: number;
  sweepTx?: Hex | null;
  lastError?: string | null;
  updatedAt: number;
}

export interface RunState {
  version: 1;
  createdAt: number;
  wallets: Record<string, WalletState>; // keyed by lowercased address
}

function empty(): RunState {
  return { version: 1, createdAt: Date.now(), wallets: {} };
}

export function loadState(): RunState {
  if (!existsSync(STATE_PATH)) return empty();
  try {
    const raw = readFileSync(STATE_PATH, 'utf-8');
    const obj = JSON.parse(raw) as RunState;
    if (obj.version !== 1) throw new Error(`Unknown state version: ${(obj as { version: unknown }).version}`);
    return obj;
  } catch (e) {
    throw new Error(`State file ${STATE_PATH} is corrupt: ${(e as Error).message}`);
  }
}

export function saveState(state: RunState): void {
  mkdirSync(dirname(STATE_PATH), { recursive: true });
  // Atomic-ish: write to tmp then rename.
  const tmp = `${STATE_PATH}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, STATE_PATH);
}

export function upsertWallet(
  state: RunState,
  address: Address,
  patch: Partial<WalletState> & { index: number },
): WalletState {
  const key = address.toLowerCase();
  const prev = state.wallets[key];
  const merged: WalletState = {
    ...(prev ?? {
      fundedTx: null,
      delegatedTx: null,
      mintTxs: [],
      slotsMinted: 0,
      sweepTx: null,
      lastError: null,
    }),
    address,
    updatedAt: Date.now(),
    ...patch,
  };
  state.wallets[key] = merged;
  return merged;
}

export const STATE_FILE = STATE_PATH;
