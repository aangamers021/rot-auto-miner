/**
 * HD wallet derivation (BIP-39 + BIP-32 + BIP-44 Ethereum path).
 *
 * Given a mnemonic, derive N children at m/44'/60'/0'/0/{index} starting
 * from startIndex. Each returns a viem Account.
 *
 * We use @scure/bip32 + @scure/bip39 (audited, pure-JS, no native deps)
 * instead of viem's HDKey wrapper so we can derive without constructing
 * a full HDKey tree every call — cheaper and more explicit.
 */
import { mnemonicToSeedSync, validateMnemonic, generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import { HDKey } from '@scure/bip32';
import { privateKeyToAccount } from 'viem/accounts';
import type { Account, Hex } from 'viem';

export interface DerivedChild {
  index: number;
  account: Account;
  privateKey: Hex;
  path: string;
}

export function ethPath(index: number): string {
  if (!Number.isInteger(index) || index < 0) throw new Error(`Bad HD index: ${index}`);
  return `m/44'/60'/0'/0/${index}`;
}

export function deriveChildren(
  mnemonic: string,
  opts: { count: number; startIndex?: number },
): DerivedChild[] {
  const start = opts.startIndex ?? 0;
  if (!Number.isInteger(opts.count) || opts.count < 1) {
    throw new Error(`Bad count: ${opts.count}`);
  }
  if (!validateMnemonic(mnemonic.trim(), wordlist)) {
    throw new Error('Mnemonic failed BIP-39 validation (wrong words or checksum)');
  }

  const seed = mnemonicToSeedSync(mnemonic.trim());
  const master = HDKey.fromMasterSeed(seed);

  const out: DerivedChild[] = [];
  for (let i = 0; i < opts.count; i++) {
    const index = start + i;
    const path = ethPath(index);
    const node = master.derive(path);
    if (!node.privateKey) throw new Error(`Derivation gave no private key at ${path}`);
    const pk = `0x${Buffer.from(node.privateKey).toString('hex')}` as Hex;
    const account = privateKeyToAccount(pk);
    out.push({ index, account, privateKey: pk, path });
  }
  return out;
}

export function newMnemonic(words: 12 | 15 | 18 | 21 | 24 = 12): string {
  // @scure/bip39 takes entropy strength in bits; map from word count.
  const strength = { 12: 128, 15: 160, 18: 192, 21: 224, 24: 256 }[words];
  return generateMnemonic(wordlist, strength);
}
