import {
  createPublicClient,
  createWalletClient,
  fallback,
  http,
  defineChain,
  type PublicClient,
  type WalletClient,
  type Account,
  type Chain,
} from 'viem';
import { mainnet } from 'viem/chains';
import { getConfig } from './config.js';

let _publicClient: PublicClient | null = null;
let _chain: Chain | null = null;

function selectChain(): Chain {
  if (_chain) return _chain;
  const cfg = getConfig();
  if (cfg.chainId === 1) {
    _chain = mainnet;
  } else {
    _chain = defineChain({
      id: cfg.chainId,
      name: `chain-${cfg.chainId}`,
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: cfg.rpcUrls } },
    });
  }
  return _chain;
}

function buildTransport() {
  const cfg = getConfig();
  return fallback(cfg.rpcUrls.map((u) => http(u, { timeout: 15_000, retryCount: 2 })));
}

export function publicClient(): PublicClient {
  if (_publicClient) return _publicClient;
  _publicClient = createPublicClient({ chain: selectChain(), transport: buildTransport() });
  return _publicClient;
}

export function walletFor(account: Account): WalletClient {
  return createWalletClient({ chain: selectChain(), transport: buildTransport(), account });
}

export function chain(): Chain {
  return selectChain();
}
