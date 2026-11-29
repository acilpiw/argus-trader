// On-chain + subgraph price feeds for the WHSK/USDT market on HSKSwap testnet.
import { ethers } from "ethers";
import { NETWORKS } from "./config.js";

const POOL_ABI = [
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function liquidity() view returns (uint128)",
];
const QUOTER_ABI = [
  // HSKSwap QuoterV2 takes ONE struct param (verified from the official
  // @hskswap/smart-order-router package ABI): (tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96).
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
];
const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
];

const Q96 = 2n ** 96n;

export class PriceFeed {
  constructor(network = "testnet") {
    this.net = NETWORKS[network];
    this.provider = new ethers.JsonRpcProvider(this.net.rpc);
    const poolCfg = this.net.pools["WHSK/USDT"];
    this.pool = new ethers.Contract(poolCfg.pool, POOL_ABI, this.provider);
    this.quoter = new ethers.Contract(this.net.contracts.quoterV2, QUOTER_ABI, this.provider);
    this.poolCfg = poolCfg;
  }

  /** WHSK price in USDT from pool slot0.
   *  V3: sqrtPriceX96^2 = token1/token0 = WHSK per USDT, so USDT per WHSK
   *  is the reciprocal. Verified against real swaps on this pool
   *  (~75 USDT per WHSK, e.g. 0.0133 WHSK -> ~1 USDT). */
  async spotPrice() {
    const s0 = await this.pool.slot0();
    const sqrt = BigInt(s0.sqrtPriceX96);
    const ratio = Number(sqrt) / Number(Q96);
    const price = 1 / (ratio * ratio); // USDT per WHSK
    return { price, sqrtPriceX96: sqrt.toString(), tick: Number(s0.tick) };
  }

  /** Exact-output quote for swapping `amountIn` of tokenIn -> tokenOut. */
  async quote(tokenInSym, tokenOutSym, amountIn) {
    const tIn = this.net.tokens[tokenInSym];
    const tOut = this.net.tokens[tokenOutSym];
    try {
      const r = await this.quoter.quoteExactInputSingle.staticCall({
        tokenIn: tIn.address, tokenOut: tOut.address,
        amountIn, fee: this.poolCfg.fee, sqrtPriceLimitX96: 0,
      });
      return { amountOut: r[0], ok: true };
    } catch (e) {
      // QuoterV2 reverts with the ABI-encoded result; decode it manually.
      const data = e?.revert?.args?.[0] ?? e?.data ?? null;
      if (data && typeof data === "string" && data.startsWith("0x")) {
        try {
          const decoded = ethers.AbiCoder.defaultAbiCoder().decode(
            ["uint256", "uint160", "uint32", "uint256"], data
          );
          return { amountOut: decoded[0], ok: true };
        } catch { /* fall through */ }
      }
      return { amountOut: 0n, ok: false, error: String(e?.shortMessage || e?.message || e) };
    }
  }

  /** Pool reserves (token0/token1 balances held by the pool contract). */
  async reserves() {
    const t0 = new ethers.Contract(this.net.tokens.USDT.address, ERC20_ABI, this.provider);
    const t1 = new ethers.Contract(this.net.tokens.WHSK.address, ERC20_ABI, this.provider);
    const [r0, r1, liq] = await Promise.all([
      t0.balanceOf(this.poolCfg.pool),
      t1.balanceOf(this.poolCfg.pool),
      this.pool.liquidity(),
    ]);
    return { usdt: ethers.formatUnits(r0, 18), whsk: ethers.formatUnits(r1, 18), liquidity: liq.toString() };
  }

  /** Backfill hourly closes from the HSKSwap testnet subgraph. */
  async hourlyHistory(hours = 48) {
    const query = `{ poolHourDatas(first: ${hours}, orderBy: periodStartUnix, orderDirection: desc, where: { pool: "${this.poolCfg.pool.toLowerCase()}" }) { periodStartUnix close token0Price token1Price } }`;
    const res = await fetch(this.net.subgraph, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    });
    const json = await res.json();
    const rows = (json?.data?.poolHourDatas ?? []).reverse();
    // Subgraph token1Price = WHSK per USDT (token1/token0); invert to USDT per WHSK.
    return rows
      .filter((r) => Number(r.token1Price) > 0)
      .map((r) => ({ t: Number(r.periodStartUnix) * 1000, price: 1 / Number(r.token1Price) }));
  }

  /** Recent swaps (for the activity view). */
  async recentSwaps(n = 10) {
    const query = `{ swaps(first: ${n}, orderBy: timestamp, orderDirection: desc, where: { pool: "${this.poolCfg.pool.toLowerCase()}" }) { timestamp amount0 amount1 amountUSD sender } }`;
    const res = await fetch(this.net.subgraph, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    });
    const json = await res.json();
    return json?.data?.swaps ?? [];
  }
}
