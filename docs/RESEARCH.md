# Research notes — verified HSK Chain testnet facts (2026-11-29)
# Every address below was verified from a primary source, not guessed.

## Network
- HSK Chain Testnet: chain ID 133, RPC https://testnet.hsk.xyz
  (verified live: eth_chainId 0x85, eth_blockNumber advancing).
  Source: docs.hskchain.net/docs/Developer-QuickStart
- HSK Chain Mainnet: chain ID 177, RPC https://mainnet.hsk.xyz
- Explorer testnet: https://testnet-explorer.hskchain.net (Blockscout)
- Faucet: https://faucet.hsk.xyz (docs: "HSKChain Testnet Faucet
  (faucet.hsk.xyz)"). NOTE: the faucet is a browser SPA gated by
  reCAPTCHA — it cannot be claimed from a script. 0.1 HSK is enough
  for deploy + funding + several trades (per the Horizon Trader write-up).
  faucet.hashkeychain.net currently redirects to the home page.

## HSKSwap (Uniswap V3 fork) — testnet addresses
Source: @hskswap/smart-order-router@1.0.5 npm package ->
@uniswap/sdk-core CHAIN_TO_ADDRESSES_MAP[133]. Cross-check: the same
package's mainnet values match independent research (sentinel/Avow):
factory 0x972cA9D1662F5e029cD18327D29026532E84c742,
router 0x2c16f75b95Cf1390c328aB70e2CEE7f4b80bD8F3.
- Factory:      0x2dC2c21D1049F786C535bF9d45F999dB5474f3A0
- SwapRouter02: 0xa6914E66690c6794244B5f66a09eAEbf66254237
- QuoterV2:     0x73820d9eE5Bf1BfcD429580320FC7A374E8fa1cC
- NFPM:         0x73dEc6bfa6751509b08480bd97f54b874E3b20e8
- Multicall:    0x47F625Ec29637445AA1570d7008Cf78692CdA096
All four verified to hold code via eth_getCode on testnet.hsk.xyz.

## HSKSwap ABIs are NOT stock Uniswap V3 (found by debugging reverts)
1. Router exactInputSingle takes a 7-field struct WITHOUT deadline:
   (tokenIn, tokenOut, fee, recipient, amountIn, amountOutMinimum,
   sqrtPriceLimitX96). Proof: successful swap 0xde19fdcd... has exactly
   7 calldata words; cast sig confirms
   exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))
   == 0x04e45aaf. The standard 8-field encoding REVERTS.
2. QuoterV2 quoteExactInputSingle takes ONE struct param:
   (tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96).
   Proof: IQuoterV2 ABI inside the official smart-order-router package.
   Separate-arg calls REVERT.
3. Price orientation: V3 sqrtPriceX96^2 = token1/token0 = WHSK per USDT,
   so USDT per WHSK = (2^96/sqrtPriceX96)^2. Proof: real swaps on the
   pool trade at ~75 USDT/WHSK (0.0133 WHSK -> ~1 USDT), matching the
   reciprocal, not the direct square.

## Testnet tokens (verified via Blockscout token API)
- WHSK: 0xCA8aAceEC5Db1e91B9Ed3a344bA026c4a2B3ebF6, 18 dec, 2123 holders
- USDT: 0x98B6173A8B7DFc52ce8bc88f1184a918A1CCaa4F, 18 dec, 74 holders,
  total supply 1,000,000,000

## Market: WHSK/USDT pool
- Pool: 0xff2b7e501c870980bf5641b4a70d0f9fb0f6f6ab, fee tier 500 (0.05%)
- Liquidity at check: ~2043 USDT / ~500 WHSK; price ~74.94 USDT/WHSK
  (drifting down: 76.13 -> 74.79 over the last 5 hourly closes)
- Subgraph: https://graphnode-testnet.hashkeychain.net/subgraphs/name/uniswap-v3/hsk-test
  (pools, poolHourDatas, swaps all respond)

## What did NOT work (recorded so nobody repeats it)
- faucet.hashkeychain.net -> 301 to home page (dead end).
- Standard Uniswap V3 router/quoter ABIs -> every call reverts with
  empty data (see "ABIs are NOT stock" above).
- Subgraph token1Price is WHSK-per-USDT, not USDT-per-WHSK — must invert.
- DoraHacks testnet-faucet page fetch returned HTTP 405 via text fetch.
