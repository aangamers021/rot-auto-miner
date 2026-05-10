# rot-auto-miner

Multi-wallet auto-miner for **$ROT** (brainrot.dog) on Ethereum mainnet.

Flow per child wallet:

1. Fund with ~0.012 ETH from a funder wallet
2. Sign + broadcast an **EIP-7702 self-delegation** to `FeedDelegate` (~30k gas, one-time)
3. Call brainrot MCP **`batch_mint`** to claim the full 10-slot lifetime cap (255,000 $ROT)
4. (optional) Sweep $ROT back to a collector address

Derives children from a BIP-39 mnemonic at `m/44'/60'/0'/0/{i}` so one seed runs the whole fleet. All progress is persisted in `.data/state.json` so `mine` is idempotent across restarts.

---

## Contract pinning

| Thing | Address |
|---|---|
| $ROT token | `0xedbFDb2854C329d003005B6b4385a5D3a35C5722` |
| FeedDelegate (EIP-7702 target) | `0x1D370cFCeD3c7F9101f5dCa5EE626447276d20be` |
| Brainrot MCP | `https://www.brainrot.dog/api/mcp` |
| Chain | Ethereum mainnet (id 1) |

Per-wallet cap is **10 slots (lifetime)** × 25,500 $ROT × 0.001 ETH fee = **0.01 ETH per wallet** for a full claim. Add ~0.002 ETH headroom for the 7702 self-tx.

Brainrot MCP tools (`tools/list` is anonymous — no OAuth required):

```
check_wallet  { address }              → delegation, ETH, $ROT, slots used/remaining
get_supply    { }                      → remaining global slots (out of 20,000)
mint          { address }              → mint 1 slot to a delegated EOA
batch_mint    { address, count: 1..10 }→ mint N slots in one tx
```

---

## Quick start

```sh
# 1. install
npm install

# 2. scaffold a fresh mnemonic (or paste an existing one)
npm run start -- init --words 12 --count 5

# 3. copy .env.example to .env and fill in
cp .env.example .env
# - MNEMONIC:        the 12/24 words printed above
# - RPC_URL:         Ethereum mainnet (NOT Base/L2) — CHAIN_ID=1 is pinned
# - NUM_WALLETS:     how many children to run (child[0] is the funder by default)
# - DRY_RUN:         start with true to see the plan without spending gas

# 4. check status (free, no tx)
npm run start -- status

# 5. flip DRY_RUN=false in .env, then run the full pipeline
npm run start -- run
```

Add `--sweep --to 0xCollector` to the `run` command to also transfer the minted $ROT out of each child after minting.

### Commands

```sh
npm run start -- tools                  # list brainrot MCP tools
npm run start -- status                 # on-chain + MCP status for every child
npm run start -- fund                   # fund only
npm run start -- delegate               # 7702 activation only
npm run start -- mine                   # mint (serial, auto-retry on timeout)
npm run start -- mine --slots 1         # cap this run to 1 slot per wallet
npm run start -- mine --spam            # spam 5 parallel batch_mint (race past backlog)
npm run start -- sweep --to 0x...       # sweep $ROT out
npm run start -- run --sweep --to 0x... # everything in one go
```

### Mine modes

**Serial (default)** — one `batch_mint` at a time. If the brainrot relayer times out (`MCP_TIMEOUT_SEC`, default 180s), the miner reads `mintsOf()` on-chain to reconcile: if slots landed anyway, it continues; if nothing landed, it backs off and retries up to 5 times.

**Spam (`--spam`)** — fires 5 parallel `batch_mint` requests with *different* counts (10, 9, 8, 7, 6…) to bypass the relayer's 60s idempotency cache. Safe by construction:
- Contract caps the wallet at 10 slots **lifetime** — can't overmint.
- Contract debits `FEE_WEI` from the caller per mint — can't mint more than balance allows.
- Relayer per-caller queue serializes to at most 1 in-flight tx.

Worst case: one request wins the race, ≤10 slots minted, others revert. No double-mint possible.

---

## Economics (per wallet)

| Item | Cost (ETH) | Notes |
|---|---|---|
| 7702 activation | ~0.0001 | self-broadcast, ~30k gas |
| 10 × 0.001 mint fee | 0.01 | fee charged from child EOA by `FeedDelegate` |
| Buffer | ~0.002 | gas spikes, failed retry |
| **Total per wallet** | **~0.012** | configured as `ETH_PER_CHILD` |
| Yield | 255,000 $ROT | 10 slots × 25,500 |

Funder pays gas for each funding transfer (~21k per child). For N children, budget **N × 0.012 ETH** plus funder gas. `MAX_FUNDER_SPEND_ETH` hard-caps total funder spend.

---

## Risk notes

- The 7702 self-tx makes the child EOA *run `FeedDelegate` bytecode*. `FeedDelegate` has no storage and no admin keys, but inspect the deployment anyway: [etherscan source](https://etherscan.io/address/0x1D370cFCeD3c7F9101f5dCa5EE626447276d20be#code).
- Mint **only** lands through the brainrot relayer (contract enforces `tx.origin == RELAYER`). If the relayer goes down, nothing mints — this tool cannot substitute.
- Per-wallet cap is enforced *on-chain* (10 slots lifetime). Spamming more than that wastes gas on reverts.
- Global pool is capped at 20,000 slots total. Check `get_supply` before running a large fleet; when it hits 0, `batch_mint` starts reverting.
- Public mempool: your 7702 activation tx is visible. Not exploitable (the delegation only routes to `FeedDelegate`), but expect scrapers.
- `.env` holds your mnemonic. **Never commit it** (the included `.gitignore` covers it). Use a **fresh seed**, not a wallet with other funds.
- `RPC_URL` must point at **Ethereum mainnet** (chain id 1). If it points at Base or another L2, your child balances will all read as 0 and txs will either fail or land on the wrong chain.

---

## Revoking delegation

Once the 10 slots are minted, you may want to revert the EOA back to a normal address so future txs don't run delegate bytecode. Sign a type-4 authorization with target = `0x0000...0000`. The brainrot.dog dashboard exposes a "revoke delegation" button; most EIP-7702-aware wallets (Dogeshit, Rabby) do too.

---

## Architecture

```
src/
  config.ts        lazy env validation with safe defaults
  abi.ts           ERC20 + token-specific reads (no mint — relayer-gated)
  chain.ts         viem public/wallet clients (fallback RPC)
  hd.ts            BIP-39/32/44 derivation
  delegation.ts    on-chain 7702 codehash check
  activator.ts     signAuthorization + type-4 self-tx
  funder.ts        ETH distribution + MAX_FUNDER_SPEND cap
  mcp.ts           JSON-RPC over HTTP client (AbortController + SSE parse)
  miner.ts         serial+retry and spam modes, on-chain reconciliation
  sweeper.ts       ERC20 transfer $ROT → collector
  state.ts         atomic JSON state persistence (.data/state.json)
  orchestrator.ts  per-wallet pipeline + summary
  cli.ts           yargs entrypoint
```

### Verification

```sh
npm run typecheck
npm run build
```

---

## Disclaimer

Tooling for interacting with a permissionless on-chain token. Use at your own risk. The author is not affiliated with brainrot.dog or dogeshit.meme. Study the source contracts before committing funds.

MIT license.
