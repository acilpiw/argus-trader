// Verified network + contract addresses for Argus Trader.
// Sources:
//  - HSK Chain docs (docs.hskchain.net): testnet chain 133, RPC https://testnet.hsk.xyz,
//    mainnet chain 177, RPC https://mainnet.hsk.xyz
//  - @hskswap/smart-order-router@1.0.5 npm package -> @uniswap/sdk-core
//    CHAIN_TO_ADDRESSES_MAP[133] (cross-checked: mainnet values match the
//    independent sentinel/Avow research: factory 0x972c..., router 0x2c16...)
//  - HSKSwap testnet subgraph: https://graphnode-testnet.hashkeychain.net/subgraphs/name/uniswap-v3/hsk-test
//  - Testnet token identities verified via Blockscout API
//    https://testnet-explorer.hskchain.net/api/v2/tokens/<address>
//    (USDT 18 dec, 74 holders; WHSK 18 dec, 2123 holders)
//  - All four testnet core contracts verified to hold code via eth_getCode on
//    https://testnet.hsk.xyz (2026-11-29).
export const NETWORKS = {
  testnet: {
    chainId: 133,
    name: "HSK Chain Testnet",
    rpc: "https://testnet.hsk.xyz",
    explorer: "https://testnet-explorer.hskchain.net",
    faucet: "https://faucet.hsk.xyz",
    subgraph: "https://graphnode-testnet.hashkeychain.net/subgraphs/name/uniswap-v3/hsk-test",
    contracts: {
      factory: "0x2dC2c21D1049F786C535bF9d45F999dB5474f3A0",
      swapRouter02: "0xa6914E66690c6794244B5f66a09eAEbf66254237",
      quoterV2: "0x73820d9eE5Bf1BfcD429580320FC7A374E8fa1cC",
      nonfungiblePositionManager: "0x73dEc6bfa6751509b08480bd97f54b874E3b20e8",
      multicall: "0x47F625Ec29637445AA1570d7008Cf78692CdA096",
    },
    tokens: {
      WHSK: { address: "0xCA8aAceEC5Db1e91B9Ed3a344bA026c4a2B3ebF6", symbol: "WHSK", decimals: 18 },
      USDT: { address: "0x98B6173A8B7DFc52ce8bc88f1184a918A1CCaa4F", symbol: "USDT", decimals: 18 },
    },
    // Most liquid WHSK/USDT pool on testnet (fee tier 500 = 0.05%).
    // Pool id 0xff2b7e501c870980bf5641b4a70d0f9fb0f6f6ab, ~2043 USDT / ~500 WHSK.
    pools: {
      "WHSK/USDT": {
        pool: "0xff2b7e501c870980bf5641b4a70d0f9fb0f6f6ab",
        token0: "USDT",
        token1: "WHSK",
        fee: 500,
      },
    },
  },
  mainnet: {
    chainId: 177,
    name: "HSK Chain Mainnet",
    rpc: "https://mainnet.hsk.xyz",
    explorer: "https://hsk.blockscout.com",
    contracts: {
      factory: "0x972cA9D1662F5e029cD18327D29026532E84c742",
      swapRouter02: "0x2c16f75b95Cf1390c328aB70e2CEE7f4b80bD8F3",
      quoterV2: "0x603f70466fDdbE3F238220B9a74FFF419a2BbFDD",
      nonfungiblePositionManager: "0xDF0A9b833Db0E4CeEa103A4408f3B68e7FC0cad5",
      multicall: "0x7D0CBa43EbDD69ec2CE3B5AeAD3b0FbC796c565B",
    },
    tokens: {
      WHSK: { address: "0xB210D2120d57b758EE163cFfb43e73728c471Cf1", symbol: "WHSK", decimals: 18 },
      USDT: { address: "0xf1b50ed67a9e2cc94ad3c477779e2d4cbfff9029", symbol: "USDT", decimals: 18 },
      WETH: { address: "0xefd4bC9afD210517803f293ABABd701CaeeCdfd0", symbol: "WETH", decimals: 18 },
      WBTC: { address: "0x6119ca49a79f5825c8b345f8d7ac36b272565b14", symbol: "WBTC", decimals: 8 },
    },
  },
};

export const DEFAULT_NETWORK = "testnet";

// Risk profiles: position size is % of vault balance per trade.
export const RISK_PROFILES = {
  conservative: { sizePct: 2, stopLossBps: 200, takeProfitBps: 500, maxTradesPerDay: 3, slippageBps: 50, maFast: 5, maSlow: 20, cooldownSec: 900 },
  balanced: { sizePct: 5, stopLossBps: 500, takeProfitBps: 1000, maxTradesPerDay: 6, slippageBps: 100, maFast: 5, maSlow: 20, cooldownSec: 600 },
  aggressive: { sizePct: 10, stopLossBps: 800, takeProfitBps: 1500, maxTradesPerDay: 10, slippageBps: 200, maFast: 3, maSlow: 12, cooldownSec: 300 },
};

// On-chain vault limits deployed by default (balanced). These are HARD caps:
// the agent can never exceed them even if its off-chain config is changed.
export const VAULT_LIMITS = {
  maxTradeSize: "50", // token units (18 dec) per trade
  maxDailyTrades: 10,
  maxDailyVolume: "200",
  maxSlippageBps: 500,
};
