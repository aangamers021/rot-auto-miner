import { parseEther, formatEther, type Account, type Address, type Hex } from 'viem';
import { publicClient, walletFor } from './chain.js';
import { getConfig } from './config.js';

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
