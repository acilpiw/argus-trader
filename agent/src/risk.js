// Risk manager: off-chain guards that run BEFORE any trade is sent.
// The on-chain vault enforces the same caps independently (defense in depth).
import { RISK_PROFILES } from "./config.js";

export class RiskManager {
  constructor(profileName = "balanced", overrides = {}) {
    this.profileName = profileName;
    this.cfg = { ...RISK_PROFILES[profileName], ...overrides };
    this.lastTradeAt = 0;
    this.tradesToday = 0;
    this.dayKey = new Date().toISOString().slice(0, 10);
  }

  setProfile(name) {
    if (!RISK_PROFILES[name]) throw new Error(`unknown risk profile: ${name}`);
    this.profileName = name;
    this.cfg = { ...RISK_PROFILES[name] };
    return this.cfg;
  }

  update(patch) {
    Object.assign(this.cfg, patch);
    return this.cfg;
  }

  _rollDay() {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.dayKey) {
      this.dayKey = today;
      this.tradesToday = 0;
    }
  }

  /** Cooldown + daily-count guard. Returns {ok, reason}. */
  canTrade(now = Date.now()) {
    this._rollDay();
    if (this.tradesToday >= this.cfg.maxTradesPerDay) {
      return { ok: false, reason: `daily trade cap reached (${this.tradesToday}/${this.cfg.maxTradesPerDay})` };
    }
    const sinceLast = (now - this.lastTradeAt) / 1000;
    if (this.lastTradeAt && sinceLast < this.cfg.cooldownSec) {
      return { ok: false, reason: `cooldown: ${Math.ceil(this.cfg.cooldownSec - sinceLast)}s remaining` };
    }
    return { ok: true };
  }

  /** Position size for a trade, in token units (float). */
  sizeFor(vaultBalance) {
    return (vaultBalance * this.cfg.sizePct) / 100;
  }

  /** Stop-loss / take-profit check for an open position. */
  checkExit(position, price) {
    if (!position || !position.amount || !position.entryPrice) return { action: "HOLD", reason: "no open position" };
    const pnlBps = Math.round(((price - position.entryPrice) / position.entryPrice) * 10000);
    if (pnlBps <= -this.cfg.stopLossBps) {
      return { action: "SELL", reason: `STOP-LOSS hit: ${pnlBps / 100}% (limit -${this.cfg.stopLossBps / 100}%)` };
    }
    if (pnlBps >= this.cfg.takeProfitBps) {
      return { action: "SELL", reason: `TAKE-PROFIT hit: +${pnlBps / 100}% (target +${this.cfg.takeProfitBps / 100}%)`, partial: true };
    }
    return { action: "HOLD", reason: `position PnL ${pnlBps / 100}% within limits` };
  }

  /** Volatility guard: refuse NEW entries when the 24h range is extreme. */
  volatilityGuard(prices24h) {
    if (prices24h.length < 2) return { ok: true };
    const hi = Math.max(...prices24h);
    const lo = Math.min(...prices24h);
    const range = lo > 0 ? (hi - lo) / lo : 0;
    if (range > 0.15) return { ok: false, reason: `24h range ${(range * 100).toFixed(1)}% > 15% guard — standing down` };
    return { ok: true, range };
  }

  recordTrade() {
    this._rollDay();
    this.tradesToday += 1;
    this.lastTradeAt = Date.now();
  }
}
