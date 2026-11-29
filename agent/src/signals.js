// Signal engine: moving-average crossover + momentum filter + volatility guard.
// No black box: every decision is explainable (fast MA vs slow MA, with numbers).
export function sma(values, period) {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

export function priceRange(prices) {
  if (prices.length < 2) return 0;
  const hi = Math.max(...prices);
  const lo = Math.min(...prices);
  return lo > 0 ? (hi - lo) / lo : 0;
}

/**
 * Evaluate the market and return a decision.
 * @param {number[]} closes - price series, oldest -> newest (USDT per WHSK)
 * @param {object} cfg - { maFast, maSlow }
 * @returns {{signal: 'BUY'|'SELL'|'HOLD', fast, slow, cross, reason}}
 */
export function evaluate(closes, cfg) {
  const { maFast, maSlow } = cfg;
  if (closes.length < maSlow + 1) {
    return { signal: "HOLD", fast: null, slow: null, cross: null, reason: `need ${maSlow + 1} closes, have ${closes.length}` };
  }
  const fast = sma(closes, maFast);
  const slow = sma(closes, maSlow);
  const prevFast = sma(closes.slice(0, -1), maFast);
  const prevSlow = sma(closes.slice(0, -1), maSlow);
  const spread = (fast - slow) / slow;

  let cross = null;
  if (prevFast <= prevSlow && fast > slow) cross = "golden";
  if (prevFast >= prevSlow && fast < slow) cross = "death";

  // Momentum filter: ignore tiny crossovers (whipsaw guard).
  const MOMENTUM_MIN = 0.002; // 0.2%
  if (cross === "golden" && spread >= MOMENTUM_MIN) {
    return { signal: "BUY", fast, slow, cross, reason: `golden cross: MA${maFast} ${fast.toFixed(4)} > MA${maSlow} ${slow.toFixed(4)} (spread ${(spread * 100).toFixed(2)}%)` };
  }
  if (cross === "death" && spread <= -MOMENTUM_MIN) {
    return { signal: "SELL", fast, slow, cross, reason: `death cross: MA${maFast} ${fast.toFixed(4)} < MA${maSlow} ${slow.toFixed(4)} (spread ${(spread * 100).toFixed(2)}%)` };
  }
  return {
    signal: "HOLD", fast, slow, cross,
    reason: cross
      ? `${cross} cross but spread ${(spread * 100).toFixed(2)}% below momentum filter 0.20%`
      : `no cross: MA${maFast} ${fast.toFixed(4)} vs MA${maSlow} ${slow.toFixed(4)} (spread ${(spread * 100).toFixed(2)}%)`,
  };
}
