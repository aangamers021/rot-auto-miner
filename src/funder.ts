import { parseEther, formatEther, type Account, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { publicClient, walletFor } from './chain.js';
import { getConfig } from './config.js';
import { deriveChildren } from './hd.js';

export function resolveFunderAccount(): Account {
  if (getConfig().funderFromMnemonic) {
    const [first] = deriveChildren(getConfig().mnemonic, { count: 1, startIndex: 0 });
    if (!first) throw new Error('could not derive funder from mnemonic');
    return first.account;
  }
  if (!getConfig().funderPrivateKey) {
    throw new Error('FUNDER_FROM_MNEMONIC=false but FUNDER_PRIVATE_KEY is empty');
  }
  const pk = getConfig().funderPrivateKey.startsWith('0x')
    ? (getConfig().funderPrivateKey as Hex)
    : (`0x${getConfig().funderPrivateKey}` as Hex);
  return privateKeyToAccount(pk);
}

export async function fundChild(
  funder: Account,
  child: Address,
  amountEth: string,
): Promise<{ skipped: boolean; reason: string; txHash?: Hex; amountWei: bigint }> {
  const want = parseEther(amountEth);
  const have = await publicClient().getBalance({ address: child });
  if (have >= want) {
    return {
      skipped: true,
      reason: `child already has ${formatEther(have)} ETH (>= target ${amountEth})`,
      amountWei: 0n,
    };
  }
  const delta = want - have;

  if (getConfig().dryRun) {
    return { skipped: true, reason: 'DRY_RUN=true', amountWei: delta };
  }

  const wallet = walletFor(funder);
  const hash = await wallet.sendTransaction({
    account: funder,
    to: child,
    value: delta,
    chain: null,
  });
  const receipt = await publicClient().waitForTransactionReceipt({
    hash,
    timeout: 180_000,
    pollingInterval: 2_000,
  });
  if (receipt.status !== 'success') throw new Error(`funding tx reverted: ${hash}`);
  return { skipped: false, reason: 'sent', txHash: hash, amountWei: delta };
}
