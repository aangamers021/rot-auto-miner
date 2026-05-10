import type { Account, Address, Hex } from 'viem';
import { publicClient, walletFor } from './chain.js';
import { getConfig } from './config.js';
import { getDelegationStatus } from './delegation.js';

export interface ActivationResult {
  skipped: boolean;
  reason: string;
  txHash?: Hex;
  blockNumber?: bigint;
  gasUsed?: bigint;
}

export async function activate7702(account: Account): Promise<ActivationResult> {
  const status = await getDelegationStatus(account.address as Address);
  if (status.isOurs) {
    return { skipped: true, reason: 'already delegated to FeedDelegate' };
  }
  if (status.delegated && !status.isOurs) {
    return {
      skipped: true,
      reason: `delegated elsewhere (${status.target}) — manual revoke required before re-delegation`,
    };
  }

  if (getConfig().dryRun) {
    return { skipped: true, reason: 'DRY_RUN=true' };
  }

  const wallet = walletFor(account);

  const authorization = await wallet.signAuthorization({
    account,
    contractAddress: getConfig().delegateAddress,
    executor: 'self',
  });

  const hash = await wallet.sendTransaction({
    account,
    authorizationList: [authorization],
    to: account.address,
    value: 0n,
    data: '0x',
    chain: null,
  });

  const receipt = await publicClient().waitForTransactionReceipt({
    hash,
    timeout: 180_000,
    pollingInterval: 2_000,
  });

  if (receipt.status !== 'success') {
    throw new Error(`activation tx reverted: ${hash}`);
  }

  const post = await getDelegationStatus(account.address as Address);
  if (!post.isOurs) {
    throw new Error(
      `activation tx mined but delegation target mismatch: got ${post.target}, want ${getConfig().delegateAddress}`,
    );
  }

  return {
    skipped: false,
    reason: 'activated',
    txHash: hash,
    blockNumber: receipt.blockNumber,
    gasUsed: receipt.gasUsed,
  };
}
