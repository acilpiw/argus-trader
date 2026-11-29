# Argus Trader — AI Trading Agent on HSKSwap

**HSK Chain Horizon Hackathon · Seoul — Track 1: AI Agent Trading**
(DoraHacks — submission deadline 3 Dec 2026, 11:00 WIB)

Argus is an autonomous trading agent that trades the **WHSK/USDT** market on
**HSKSwap** (HSK Chain testnet, chain 133). It watches the pool on-chain,
decides with an explainable moving-average-crossover signal, and executes
through an on-chain **risk vault** that hard-caps what the agent can do —
so a bad signal (or a stolen agent key) can never drain the funds.

> Profit is **not** the point of this build — the hackathon Q&A states
> profitability is not a judging criterion. What is judged is functionality:
> real market monitoring, real signal analysis, real autonomous execution,
> and real risk control. Argus does all four, on-chain, with receipts.

## How it works

```
HSKSwap pool (WHSK/USDT) ──slot0 / QuoterV2──> PriceFeed
        │                                        │
        └─ subgraph (hourly closes) ─────────────┤
                                                 ▼
                                          Signal engine
                                     MA-fast x MA-slow crossover
                                     + momentum filter (0.2%)
                                     + 24h volatility guard (15%)
                                                 │
                                                 ▼
                                          RiskManager (off-chain)
                                  stop-loss / take-profit, position
                                  sizing by risk profile, cooldown,
                                  daily trade cap, volatility stand-down
                                                 │
                                                 ▼
                              ArgusVault (on-chain, Foundry)
                       allowlist: router + WHSK/USDT only
                       max trade size · max daily trades · max daily
                       volume · slippage (minAmountOut) · pause
                       agent key CANNOT withdraw — owner only
                                                 │
                                                 ▼
                              HSKSwap SwapRouter02 (real DEX)
```

### The one thing that makes this build different

HSKSwap is a Uniswap V3 fork with **modified ABIs** — the standard V3
encoding reverts on it. We found this the hard way (every quote and swap
reverted) and proved the real interfaces from on-chain evidence:

- `SwapRouter02.exactInputSingle` takes a **7-field struct with no
  `deadline`**: `(tokenIn, tokenOut, fee, recipient, amountIn,
  amountOutMinimum, sqrtPriceLimitX96)` — selector `0x04e45aaf`,
  verified from successful swap `0xde19fdcd…` and `cast sig`.
- `QuoterV2.quoteExactInputSingle` takes a **single struct param**:
  `(tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96)` — verified from
  the official `@hskswap/smart-order-router@1.0.5` package ABI.
- Pool price orientation: V3 `sqrtPriceX96² = WHSK per USDT`, so
  **USDT per WHSK = (2⁹⁶ / sqrtPriceX96)²** — verified against real
  swaps on the pool (~75 USDT per WHSK, not 0.0134).

Any agent built on HSKSwap with stock Uniswap V3 ABIs silently fails.
Argus is built on the verified interfaces — see
[`docs/RESEARCH.md`](docs/RESEARCH.md).

## Project layout

```
contracts/               Foundry — ArgusVault.sol + 10 unit tests
  src/ArgusVault.sol
  test/ArgusVault.t.sol
agent/                   Node.js (ethers v6) — the agent
  src/
    config.js            verified network/contract addresses + risk profiles
    price.js             slot0 spot price, QuoterV2 quotes, subgraph history
    signals.js           MA crossover + momentum filter
    risk.js              stop-loss / take-profit / sizing / cooldown / guard
    state.js             JSON state: price series, position, trades, PnL
    vault.js             ethers client for ArgusVault
    agent.js             decision loop (market -> signal -> risk -> execute)
    chat.js              conversational CLI (Indonesian/English)
    cli.js               entry: chat | --once | --demo
  scripts/
    deploy.js            deploy ArgusVault
    fund.js              wrap HSK -> WHSK, swap WHSK -> USDT on HSKSwap, fund vault
    fork-test.js         full end-to-end test on an Anvil fork of testnet
  deployments/           deployment records (fork evidence)
docs/
  RESEARCH.md            verified addresses + how each was verified
  EVIDENCE-FORK.md       fork end-to-end test transcript + tx hashes
DEMO-SCRIPT.md           60–90s demo video shot list
```

## Quickstart (testnet)

```bash
# 1. Contracts
cd contracts && forge test                 # 10 unit tests

# 2. Agent
cd ../agent && npm install
cp .env.example .env                        # fill AGENT_PRIVATE_KEY (fresh wallet!)

# 3. Fund the agent wallet with testnet HSK (free, no real value)
#    https://faucet.hsk.xyz  (needs browser + reCAPTCHA)
#    0.1 HSK is enough for deploy + funding + several trades.

# 4. Deploy the vault + fund it
npm run deploy                              # writes VAULT_ADDRESS to .env
npm run fund                                # wrap HSK, swap WHSK->USDT on HSKSwap, deposit

# 5. Run the agent
npm start                                   # interactive chat (see below)
npm run once                                # one analysis cycle (no loop)
npm run demo                                # force ONE small BUY through the vault
```

### Talking to Argus (interactive chat)

```
argus> status          — price, position, PnL, vault balances, daily limits
argus> harga            — live WHSK/USDT price + MAs + current signal
argus> pnl              — realized + unrealized PnL
argus> posisi           — open position detail
argus> history          — last 10 trades
argus> beli 5 USDT      — manual buy (asks confirmation first)
argus> jual semua       — manual sell (asks confirmation first)
argus> set risk aggressive
argus> set size 3%      — trade size per signal (1–25% of vault balance)
argus> set stoploss 2%  — stop-loss (0.5–20%)
argus> set ma 5 20      — MA periods
argus> start 60         — auto-trade loop every 60s
argus> stop             — halt the loop
argus> pause / resume   — pause trading (keeps watching prices)
argus> exit
```

## Risk profiles

| Profile | Size/trade | Stop-loss | Take-profit | Max trades/day | Slippage |
|---|---|---|---|---|---|
| conservative | 2% | 2% | 5% | 3 | 0.5% |
| balanced (default) | 5% | 5% | 10% | 6 | 1% |
| aggressive | 10% | 8% | 15% | 10 | 2% |

On-chain vault caps (deployed defaults, owner-adjustable, **independent** of
the off-chain config): max 50 units per trade, max 10 trades/day, max 200
units volume/day, max slippage 500 bps. The agent can never exceed these
even if its off-chain config is changed or its key is compromised.

## Verified testnet addresses (chain 133)

| What | Address |
|---|---|
| HSKSwap V3 Factory | `0x2dC2c21D1049F786C535bF9d45F999dB5474f3A0` |
| HSKSwap SwapRouter02 | `0xa6914E66690c6794244B5f66a09eAEbf66254237` |
| HSKSwap QuoterV2 | `0x73820d9eE5Bf1BfcD429580320FC7A374E8fa1cC` |
| HSKSwap NonfungiblePositionManager | `0x73dEc6bfa6751509b08480bd97f54b874E3b20e8` |
| WHSK (testnet) | `0xCA8aAceEC5Db1e91B9Ed3a344bA026c4a2B3ebF6` |
| USDT (testnet) | `0x98B6173A8B7DFc52ce8bc88f1184a918A1CCaa4F` |
| WHSK/USDT pool (fee 500) | `0xff2b7e501c870980bf5641b4a70d0f9fb0f6f6ab` |
| RPC | `https://testnet.hsk.xyz` |
| Explorer | `https://testnet-explorer.hskchain.net` |
| Subgraph | `https://graphnode-testnet.hashkeychain.net/subgraphs/name/uniswap-v3/hsk-test` |

All four core contracts verified to hold code via `eth_getCode` on
2026-11-29; token identities verified via the Blockscout token API.

## Test evidence

**Unit tests:** `forge test` — 10/10 pass (caps, allowlist, pause,
daily limits, day rollover, position bookkeeping).

**End-to-end (Anvil fork of real testnet state, 2026-11-29):**
full transcript in [`docs/EVIDENCE-FORK.md`](docs/EVIDENCE-FORK.md).

- Vault deployed: `0xc352918183d2974881974AB8d458B03c178dd778`
  (deploy tx `0x46998deaa5e962e002157f198ecf59128649c78bdf2ea67db68f80ec742f9158`)
- Wrap 0.05 HSK → WHSK: `0x5fdaf8de…`
- Real HSKSwap swap 0.02 WHSK → 1.498 USDT:
  `0x38cd5c60a97db2c9b4a30e508ba8b9a65b8dc5d58222050f67161b18a2c46784`
- Agent BUY via vault 0.0749 USDT → 0.000999 WHSK:
  `0x7dbf1e47594ef5c19dbf529d5d18e5e748cea664f1f4960b244ef6613556c1fc`
- Agent SELL via vault 0.0010 WHSK → 0.07 USDT:
  `0x5d96b1f391750c41f7a0697791523454bbb003d9f5f6cbafb93ef0d77523afb4`
- Signal check (`--once`): HOLD, MA5 75.17 vs MA20 76.90 (downtrend, no cross)
  — the agent correctly refused to buy into a downtrend.

**Live testnet run (2026-11-29, after the faucet claim):** the fork was only
a rehearsal — the same commands then ran against the real HSK Chain
testnet, funded by a 0.1 HSK faucet claim
(faucet tx `0x637d48300ef35e12ab67d05f7e046a8fdec9d1ee3268f449d46dc8d9e11ba519`).

- Vault deployed: `0x499F67Cf9d33312fbf4A1748Aec76bA21f50Effd`
  (deploy tx `0x47e406e072ac3368cc3100bab5f70bfe9fbed18b31a4b72050f15d85b951e1af`;
  same address as the fork vault — same deployer + same nonce = same
  CREATE address)
- Wrap 0.05 HSK → WHSK: `0xf2164a4fd5e2442010dc08d5a167f80120e479f194e3369cc1eb389194340679`
- Swap 0.02 WHSK → 1.4949 USDT: `0x201d7df619d03d9fcca0251815c2ff557cb33640c245b4702ba4e577b9ffe96f`
- Deposits to vault: WHSK `0x4a743da3aa0d7d308d2a3b618e892152399cd4d6035ca6ecf0702f95312eaa1e`,
  USDT `0x8205323e2b1cf324fc873117da727e39ef663198440d440377937d86f2fbe92d`
- Agent BUY via vault 0.07 USDT → 0.0010 WHSK:
  `0xa4d8da91adfce146912df3416c098bbba4cb583fea259e76c3cca2ae74ddb54e`

**Demo video:** [`demo.mp4`](demo.mp4) (70 s, terminal recording of the
live deploy → fund → trade above)
— also at https://muse.ai/files/1453565234501650/4436660673251427/hn49t656x292z7ttqdqxepw1/argus-trader-demo.mp4
(link expires 2026-12-01; the copy in this repo is permanent).

## Security notes

- Testnet only. The agent wallet key in `agent/.env` is a fresh,
  testnet-only key. Never put real funds or a mainnet key here.
- `.env`, `state.json`, `node_modules/`, `contracts/out/` are gitignored.
- The agent key can trade **only** through the vault, **only** WHSK/USDT,
  **only** within the caps — it cannot withdraw. The owner key can pause
  the vault and withdraw at any time.
- In the testnet deployment the owner and agent are the same wallet for
  demo simplicity; for production use separate keys.

## License

MIT — see [LICENSE](LICENSE).
