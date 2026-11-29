// Tiny JSON state store: price series, position, trade log, PnL.
// Everything the chat UI shows comes from here; it survives restarts.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_PATH = path.join(__dirname, "..", "state.json");
const MAX_SERIES = 500;

export function defaultState() {
  return {
    version: 1,
    network: "testnet",
    pair: "WHSK/USDT",
    riskProfile: "balanced",
    priceSeries: [], // { t, price }
    position: null, // { token, amount, entryPrice, openedAt, txHash }
    trades: [], // { ts, side, tokenIn, tokenOut, amountIn, amountOut, price, txHash, reason }
    realizedPnlUsdt: 0,
    createdAt: new Date().toISOString(),
  };
}

export function loadState() {
  try {
    const raw = fs.readFileSync(STATE_PATH, "utf8");
    return { ...defaultState(), ...JSON.parse(raw) };
  } catch {
    return defaultState();
  }
}

export function saveState(state) {
  state.priceSeries = state.priceSeries.slice(-MAX_SERIES);
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
  return state;
}

export function pushPrice(state, price) {
  const t = Date.now();
  const last = state.priceSeries[state.priceSeries.length - 1];
  if (last && t - last.t < 30_000) {
    last.price = price; // update current bucket
  } else {
    state.priceSeries.push({ t, price });
  }
  return state;
}

export function recordTrade(state, trade) {
  state.trades.push({ ts: new Date().toISOString(), ...trade });
  if (trade.realizedPnlUsdt) state.realizedPnlUsdt += trade.realizedPnlUsdt;
  return state;
}
