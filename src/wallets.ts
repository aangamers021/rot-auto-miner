import type { Account, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { deriveChildren, type DerivedChild } from './hd.js';
import { getConfig } from './config.js';

function normalizePk(pk: string): Hex {
  const v = pk.trim();
  return (v.startsWith('0x') ? v : `0x${v}`) as Hex;
}

export function privateKeyAccount(pk: string): Account {
  return privateKeyToAccount(normalizePk(pk));
}

export function isPrivateKeyMode(): boolean {
  return getConfig().privateKey !== '';
}

export function resolveChildren(): DerivedChild[] {
  const cfg = getConfig();
  if (cfg.privateKey) {
    const account = privateKeyAccount(cfg.privateKey);
    return [{
      index: 0,
      account,
      privateKey: normalizePk(cfg.privateKey),
      path: 'imported-private-key',
    }];
  }
  return deriveChildren(cfg.mnemonic, {
    count: cfg.numWallets,
    startIndex: cfg.walletStartIndex,
  });
}

export function resolveFunderAccount(): Account {
  const cfg = getConfig();
  if (cfg.privateKey) {
    return privateKeyAccount(cfg.privateKey);
  }
  if (cfg.funderFromMnemonic) {
    const [first] = deriveChildren(cfg.mnemonic, { count: 1, startIndex: 0 });
    if (!first) throw new Error('could not derive funder from mnemonic');
    return first.account;
  }
  if (!cfg.funderPrivateKey) {
    throw new Error('FUNDER_FROM_MNEMONIC=false but FUNDER_PRIVATE_KEY is empty');
  }
  return privateKeyAccount(cfg.funderPrivateKey);
}
