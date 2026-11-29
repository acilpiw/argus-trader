// Argus decision loop: price -> signal -> risk gates -> vault execution.
// One cycle = one market read + at most one trade. Profit is NOT the goal;
// clean, explainable, risk-capped execution is.
import { ethers } from "ethers";
import { NETWORKS, RISK_PROFILES } from "./config.js";
import { PriceFeed } from "./price.js";
import { evaluate } from "./signals.js";
import { RiskManager } from "./risk.js";
import { loadState, saveState, pushPrice, recordTrade } from "./state.js";

export class ArgusAgent {
  constructor({ network = "testnet", vaultClient, log = console.log } = {}) {
    this.net = NETWORKS[network];
    this.network = network;
    this.vault = vaultClient;
    this.feed = new PriceFeed(network);
    this.log = log;
    this.state = loadState();
    this.state.network = network;
    this.risk = new RiskManager(this.state.riskProfile || "balanced");
    this.running = false;
    this.timer = null;
  }

  async backfillHistory() {
    try {
      const rows = await this.feed.hourlyHistory(48);
      const seen = new Set(this.state.priceSeries.map((p) => p.t));
      for (const r of rows) {
        if (!seen.has(r.t)) this.state.priceSeries.push(r);
      }
      this.state.priceSeries.sort((a, b) => a.t - b.t);
      this.log(`[history] backfilled ${rows.length} hourly closes from subgraph`);
    } catch (e) {
      this.log(`[history] subgraph backfill failed (${e.message}), using live polls only`);
    }
    saveState(this.state);
  }

  async readMarket() {
    const [spot, reserves] = await Promise.all([this.feed.spotPrice(), this.feed.reserves()]);
    pushPrice(this.state, spot.price);
    saveState(this.state);
    return { ...spot, reserves };
  }

  closes() {
    return this.state.priceSeries.map((p) => p.price);
  }

  /**
   * Run ONE decision cycle. If `force` is 'BUY'/'SELL', skip the signal and
   * execute that side (demo mode — still passes every risk gate).
   */
  async cycle({ force = null, dryRun = false } = {}) {
    const out = { acted: false };
    const market = await this.readMarket();
    const price = market.price;
    out.price = price;
    this.log(`[market] WHSK = ${price.toFixed(4)} USDT  (pool ${market.reserves.usdt} USDT / ${market.reserves.whsk} WHSK)`);

    // 1) Stop-loss / take-profit on the open position always wins.
    const pos = this.state.position;
    if (pos) {
      const exit = this.risk.checkExit(pos, price);
      this.log(`[risk] ${exit.reason}`);
      if (exit.action === "SELL") {
        return this._sell(pos, price, exit.reason, { dryRun, partial: exit.partial });
      }
    }

    // 2) Volatility guard blocks NEW entries only.
    const guard = this.risk.volatilityGuard(this.closes().slice(-24));
    if (!guard.ok) {
      this.log(`[risk] ${guard.reason}`);
      return { ...out, decision: "HOLD", reason: guard.reason };
    }

    // 3) Signal.
    const decision = force
      ? { signal: force, reason: `forced ${force} (demo mode)` }
      : evaluate(this.closes(), this.risk.cfg);
    this.log(`[signal] ${decision.signal} — ${decision.reason}`);
    out.decision = decision.signal;
    out.reason = decision.reason;
    if (decision.signal === "HOLD") return out;

    // 4) Risk gates.
    const gate = this.risk.canTrade();
    if (!gate.ok) {
      this.log(`[risk] trade blocked: ${gate.reason}`);
      return { ...out, blocked: gate.reason };
    }

    // 5) Execute.
    if (decision.signal === "BUY") return this._buy(price, decision.reason, { dryRun });
    if (decision.signal === "SELL") {
      if (!pos) {
        this.log("[agent] SELL signal but no open position — nothing to sell");
        return { ...out, decision: "HOLD", reason: "SELL signal, flat" };
      }
      return this._sell(pos, price, decision.reason, { dryRun });
    }
    return out;
  }

  async _buy(price, reason, { dryRun }) {
    const vaultUsdt = this.vault ? Number(await this.vault.vaultTokenBalance("USDT")) : 0;
    const size = this.risk.sizeFor(vaultUsdt);
    if (size <= 0.01) {
      this.log(`[agent] BUY skipped: vault USDT balance ${vaultUsdt} too small for size ${size.toFixed(2)}`);
      return { acted: false, decision: "HOLD", reason: "insufficient vault USDT" };
    }
    // Quote WHSK out for `size` USDT, apply slippage tolerance.
    const q = await this.feed.quote("USDT", "WHSK", ethers.parseUnits(size.toFixed(6), 18));
    if (!q.ok) {
      this.log(`[agent] BUY skipped: quote failed (${q.error})`);
      return { acted: false, decision: "HOLD", reason: "quote failed" };
    }
    const amountOut = Number(ethers.formatUnits(q.amountOut, 18));
    const minOut = amountOut * (1 - this.risk.cfg.slippageBps / 10000);
    this.log(`[agent] BUY ${size.toFixed(2)} USDT -> ~${amountOut.toFixed(4)} WHSK (min ${minOut.toFixed(4)} @ ${this.risk.cfg.slippageBps}bps slip)`);
    if (dryRun) {
      this.log("[dry-run] trade NOT sent");
      return { acted: false, decision: "BUY", dryRun: true };
    }
    const res = await this.vault.executeSwap({
      tokenIn: "USDT", tokenOut: "WHSK",
      amountIn: size.toFixed(6), minAmountOut: minOut.toFixed(6),
      fee: this.net.pools["WHSK/USDT"].fee, entryPrice: price.toFixed(6),
    });
    this.risk.recordTrade();
    const got = Number(res.amountOut ?? amountOut);
    this.state.position = { token: "WHSK", amount: got, entryPrice: price, openedAt: Date.now(), txHash: res.txHash };
    recordTrade(this.state, { side: "BUY", tokenIn: "USDT", tokenOut: "WHSK", amountIn: size, amountOut: got, price, txHash: res.txHash, reason });
    saveState(this.state);
    this.log(`[trade] BUY executed: ${size.toFixed(2)} USDT -> ${got.toFixed(4)} WHSK | tx ${res.txHash}`);
    return { acted: true, decision: "BUY", txHash: res.txHash, amountOut: got };
  }

  async _sell(pos, price, reason, { dryRun, partial = false }) {
    const amount = partial ? pos.amount / 2 : pos.amount;
    const q = await this.feed.quote("WHSK", "USDT", ethers.parseUnits(amount.toFixed(6), 18));
    if (!q.ok) {
      this.log(`[agent] SELL skipped: quote failed (${q.error})`);
      return { acted: false, decision: "HOLD", reason: "quote failed" };
    }
    const amountOut = Number(ethers.formatUnits(q.amountOut, 18));
    const minOut = amountOut * (1 - this.risk.cfg.slippageBps / 10000);
    const realized = (price - pos.entryPrice) * amount;
    this.log(`[agent] SELL ${amount.toFixed(4)} WHSK -> ~${amountOut.toFixed(2)} USDT (min ${minOut.toFixed(2)}), realized PnL ~${realized.toFixed(2)} USDT`);
    if (dryRun) {
      this.log("[dry-run] trade NOT sent");
      return { acted: false, decision: "SELL", dryRun: true };
    }
    const res = await this.vault.executeSwap({
      tokenIn: "WHSK", tokenOut: "USDT",
      amountIn: amount.toFixed(6), minAmountOut: minOut.toFixed(2),
      fee: this.net.pools["WHSK/USDT"].fee, entryPrice: 0,
    });
    this.risk.recordTrade();
    const got = Number(res.amountOut ?? amountOut);
    recordTrade(this.state, { side: "SELL", tokenIn: "WHSK", tokenOut: "USDT", amountIn: amount, amountOut: got, price, txHash: res.txHash, reason, realizedPnlUsdt: realized, partial });
    if (partial) {
      this.state.position = { ...pos, amount: pos.amount - amount };
    } else {
      this.state.position = null;
    }
    saveState(this.state);
    this.log(`[trade] SELL executed: ${amount.toFixed(4)} WHSK -> ${got.toFixed(2)} USDT | tx ${res.txHash}`);
    return { acted: true, decision: "SELL", txHash: res.txHash, amountOut: got, realizedPnlUsdt: realized };
  }

  async startLoop(intervalSec = 60) {
    if (this.running) return;
    this.running = true;
    await this.backfillHistory();
    this.log(`[agent] live loop started (every ${intervalSec}s). Type 'stop' in chat to halt, 'status' anytime.`);
    const tick = async () => {
      if (!this.running) return;
      try {
        await this.cycle();
      } catch (e) {
        this.log(`[agent] cycle error: ${e.shortMessage || e.message}`);
      }
      if (this.running) this.timer = setTimeout(tick, intervalSec * 1000);
    };
    await tick();
  }

  stopLoop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.log("[agent] live loop stopped");
  }
}
