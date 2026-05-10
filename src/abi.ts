/**
 * Minimal ABIs for on-chain reads we do without the brainrot relayer.
 *
 * We deliberately DO NOT include mint/batchMint in ABIs we attempt to call
 * directly — the token contract requires tx.origin == RELAYER, so only the
 * brainrot relayer can submit successful mint txs. Any direct call would
 * revert and burn gas. Mint goes through the MCP client.
 */
import { erc20Abi, parseAbi } from 'viem';

export const TOKEN_ABI = [
  ...erc20Abi,
  ...parseAbi([
    'function MAX_PER_WALLET() view returns (uint256)',
    'function mintsOf(address) view returns (uint256)',
    'function totalMints() view returns (uint256)',
    'function MAX_TOTAL_MINTS() view returns (uint256)',
    'function MINT_AMOUNT() view returns (uint256)',
    'function FEE_WEI() view returns (uint256)',
    'function RELAYER() view returns (address)',
  ]),
] as const;
