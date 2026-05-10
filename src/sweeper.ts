import { formatEther, type Account, type Address, type Hex } from 'viem';
import { publicClient, walletFor } from './chain.js';
import { getConfig } from './config.js';
import { TOKEN_ABI } from './abi.js';

export async function sweepRot(
  child: Account,
  to: Address,
): Promise<{ skipped: boolean; reason: string; txHash?: Hex; amountWei: bigint }> {
  const balance = await publicClient().readContract({
    address: getConfig().tokenAddress,
    abi: TOKEN_ABI,
    functionName: 'balanceOf',
    args: [child.address as Address],
  });
  if (balance === 0n) return { skipped: true, reason: '0 $ROT balance', amountWei: 0n };

  const ethBal = await publicClient().getBalance({ address: child.address as Address });
  if (ethBal < 300000n * 2_000_000_000n) {
    return {
      skipped: true,
      reason: `child has ${formatEther(ethBal)} ETH — too low to pay for ERC20 transfer gas`,
      amountWei: balance,
    };
  }

  if (getConfig().dryRun) {
    return { skipped: true, reason: `DRY_RUN=true — would sweep ${formatEther(balance)} $ROT`, amountWei: balance };
  }

  const wallet = walletFor(child);
  const hash = await wallet.writeContract({
    account: child,
    chain: null,
    address: getConfig().tokenAddress,
    abi: TOKEN_ABI,
    functionName: 'transfer',
    args: [to, balance],
  });
  const receipt = await publicClient().waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== 'success') throw new Error(`sweep tx reverted: ${hash}`);

  return { skipped: false, reason: `swept ${formatEther(balance)} $ROT`, txHash: hash, amountWei: balance };
}
