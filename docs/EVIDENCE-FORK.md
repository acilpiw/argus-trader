# End-to-end evidence — Anvil fork of HSK Chain testnet (2026-11-29)

Why a fork: the official faucet (faucet.hsk.xyz) is a browser flow gated
by reCAPTCHA and cannot be claimed from a script. The fork below runs the
exact same code against a byte-for-byte copy of live testnet state at
block 36383773 (real HSKSwap pool, router, tokens). The only step not
yet done on the live testnet is funding the agent wallet with faucet HSK.

Command:
```
anvil --fork-url https://testnet.hsk.xyz --chain-id 133 --port 8545
node scripts/fork-test.js
```

## Results

| Step | Result |
|---|---|
| Fork chain id / block | 133 / 36383773 |
| Agent wallet | `0xF068fBC91416AE176FAA50c5d0d90F0Aaa19341F` (fresh, testnet-only) |
| Vault deployed | `0xc352918183d2974881974AB8d458B03c178dd778` |
| Deploy tx | `0x46998deaa5e962e002157f198ecf59128649c78bdf2ea67db68f80ec742f9158` |
| Wrap 0.05 HSK → WHSK | `0x5fdaf8de9cb0ef2b84c40a1f7298602778c9f80f6b439ae2bc0db33fe2eddea7` |
| Swap 0.02 WHSK → 1.498 USDT on HSKSwap (real router + pool) | `0x38cd5c60a97db2c9b4a30e508ba8b9a65b8dc5d58222050f67161b18a2c46784` |
| Deposit 0.08 WHSK to vault | `0xe1b9bbca7ae19dea6072da99cbcec6402040f0dac8354e92273f5a61ed474145` |
| Deposit 1.498 USDT to vault | `0x308981b54051840b5d40d11c1cd8a4b08507ca1c67c1f62c0f9838dd0d8ff008` |
| Agent BUY via vault: 0.0749 USDT → 0.000999 WHSK | `0x7dbf1e47594ef5c19dbf529d5d18e5e748cea664f1f4960b244ef6613556c1fc` |
| Agent SELL via vault: 0.0010 WHSK → 0.07 USDT | `0x5d96b1f391750c41f7a0697791523454bbb003d9f5f6cbafb93ef0d77523afb4` |
| Vault totalTrades after round-trip | 2 |
| Vault balances after round-trip | 1.4979 USDT / 0.08 WHSK |
| Position after round-trip | flat (closed), realized PnL ≈ 0.00 USDT |

Signal check (`node src/cli.js --once`, real 48h history):
```
[market] WHSK = 74.9361 USDT
[signal] HOLD — no cross: MA5 75.1669 vs MA20 76.9034 (spread -2.26%)
```
Correct behavior: downtrend, no crossover, no trade.

Chat check (`status` / `pnl` / `posisi` / `history` / `set risk` /
`set size` / `help`): all render with live data; manual `jual semua`
asks confirmation, then executes through the vault.

Unit tests (`forge test`): 10/10 pass.

## Note on these hashes
Fork-local transactions do not exist on the public testnet explorer —
they are reproducible by re-running `fork-test.js` against a fresh fork.
Once the agent wallet is funded from the faucet, the same commands
(`npm run deploy`, `npm run fund`, `npm run demo`) produce real
testnet hashes with no code changes.
