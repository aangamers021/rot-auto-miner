import 'dotenv/config';
import { isAddress, type Address } from 'viem';

function req(key: string): string {
  const v = process.env[key];
  if (v === undefined || v === '') throw new Error(`Missing required env var: ${key}`);
  return v;
}
function reqOneOf(...keys: string[]): void {
  const found = keys.find((k) => process.env[k] !== undefined && process.env[k] !== '');
  if (!found) throw new Error(`Missing required env var: one of [${keys.join(', ')}]`);
}
function optStr(key: string, fallback: string): string {
  const v = process.env[key];
  return v === undefined || v === '' ? fallback : v;
}
function boolEnv(key: string, fallback: boolean): boolean {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  return /^(1|true|yes|on)$/i.test(v);
}
function numEnv(key: string, fallback: number): number {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`Env ${key} is not a number: ${v}`);
  return n;
}
function bigEnv(key: string, fallback: bigint): bigint {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  try {
    return BigInt(v);
  } catch {
    throw new Error(`Env ${key} is not a bigint: ${v}`);
  }
}
function addrEnv(key: string, fallback: Address): Address {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  if (!isAddress(v)) throw new Error(`Env ${key} is not a valid address: ${v}`);
  return v as Address;
}

const DEFAULTS = {
  tokenAddress: '0xedbFDb2854C329d003005B6b4385a5D3a35C5722' as Address,
  delegateAddress: '0x1D370cFCeD3c7F9101f5dCa5EE626447276d20be' as Address,
  mcpUrl: 'https://www.brainrot.dog/api/mcp',
  chainId: 1,
};

export interface Config {
  chainId: number;
  rpcUrls: string[];
  tokenAddress: Address;
  delegateAddress: Address;
  mcpUrl: string;
  mcpTimeoutSec: number;
  mnemonic: string;
  privateKey: string;
  numWallets: number;
  walletStartIndex: number;
  funderFromMnemonic: boolean;
  funderPrivateKey: string;
  sweepToAddress: string;
  ethPerChild: string;
  maxFunderSpendEth: string;
  expectedFeeWeiPerSlot: bigint;
  dryRun: boolean;
  concurrency: number;
  mintDelaySec: number;
}

let cached: Config | null = null;

export function getConfig(): Config {
  if (cached) return cached;
  reqOneOf('MNEMONIC', 'PRIVATE_KEY');
  cached = {
    chainId: numEnv('CHAIN_ID', DEFAULTS.chainId),
    rpcUrls: req('RPC_URL').split(',').map((s) => s.trim()).filter(Boolean),
    tokenAddress: addrEnv('TOKEN_ADDRESS', DEFAULTS.tokenAddress),
    delegateAddress: addrEnv('DELEGATE_ADDRESS', DEFAULTS.delegateAddress),
    mcpUrl: optStr('MCP_URL', DEFAULTS.mcpUrl),
    mcpTimeoutSec: numEnv('MCP_TIMEOUT_SEC', 180),
    mnemonic: optStr('MNEMONIC', ''),
    privateKey: optStr('PRIVATE_KEY', ''),
    numWallets: numEnv('NUM_WALLETS', 1),
    walletStartIndex: numEnv('WALLET_START_INDEX', 0),
    funderFromMnemonic: boolEnv('FUNDER_FROM_MNEMONIC', true),
    funderPrivateKey: optStr('FUNDER_PRIVATE_KEY', ''),
    sweepToAddress: optStr('SWEEP_TO_ADDRESS', ''),
    ethPerChild: optStr('ETH_PER_CHILD', '0.012'),
    maxFunderSpendEth: optStr('MAX_FUNDER_SPEND_ETH', '0.2'),
    expectedFeeWeiPerSlot: bigEnv('EXPECTED_FEE_WEI_PER_SLOT', 1_000_000_000_000_000n),
    dryRun: boolEnv('DRY_RUN', true),
    concurrency: numEnv('CONCURRENCY', 1),
    mintDelaySec: numEnv('MINT_DELAY_SEC', 2),
  };
  return cached;
}

export function getMcpUrl(): string {
  return optStr('MCP_URL', DEFAULTS.mcpUrl);
}
