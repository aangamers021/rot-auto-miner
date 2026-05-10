import { publicClient } from './chain.js';
import { getConfig } from './config.js';
import type { Address } from 'viem';

const DESIGNATOR_PREFIX = '0xef0100';

function normalize(hex: string): string {
  return hex.toLowerCase().replace(/^0x/, '');
}

export async function getDelegationStatus(eoa: Address): Promise<{
  delegated: boolean;
  target: Address | null;
  isOurs: boolean;
  rawCode: `0x${string}`;
}> {
  const code = await publicClient().getCode({ address: eoa });
  if (!code || code === '0x') {
    return { delegated: false, target: null, isOurs: false, rawCode: '0x' };
  }
  const lower = code.toLowerCase();
  if (!lower.startsWith(DESIGNATOR_PREFIX) || lower.length !== DESIGNATOR_PREFIX.length + 40) {
    return { delegated: false, target: null, isOurs: false, rawCode: code };
  }
  const targetHex = `0x${lower.slice(DESIGNATOR_PREFIX.length)}` as Address;
  const expected = normalize(getConfig().delegateAddress);
  const isOurs = normalize(targetHex) === expected;
  return { delegated: true, target: targetHex, isOurs, rawCode: code };
}
