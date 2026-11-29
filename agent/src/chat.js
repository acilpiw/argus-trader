// Conversational CLI: talk to Argus in plain Indonesian/English.
// Commands are parsed by intent (keywords), not by rigid syntax.
import readline from "node:readline";
import { ethers } from "ethers";
import { RISK_PROFILES } from "./config.js";
import { evaluate, sma } from "./signals.js";

const HELP = `
Perintah yang dimengerti Argus (Indonesia / English):
  status            — harga, posisi, PnL, saldo vault, limit harian
  harga / price     — harga WHSK/USDT saat ini dari pool HSKSwap
  pnl               — PnL terealisasi + posisi terbuka
  posisi            — detail posisi terbuka
  history / riwayat — 10 trade terakhir
  beli <jumlah> [WHSK|USDT]  — beli manual lewat vault (minta konfirmasi)
  jual [semua|setengah]      — jual posisi manual (minta konfirmasi)
  set risk <conservative|balanced|aggressive>
  set size <n>%     — ukuran trade per sinyal (1-25%)
  set stoploss <n>% — stop-loss (0.5-20%)
  set ma <fast> <slow>       — periode moving average
  start [detik]     — jalankan loop otomatis (default 60 detik)
  stop              — hentikan loop otomatis
  once              — satu siklus analisis sekarang
  pause / resume    — jeda / lanjutkan trading (loop tetap jalan, tidak eksekusi)
  help              — tampilkan bantuan ini
  exit / keluar     — tutup
`;

export class Chat {
  constructor(agent, vaultClient, log = console.log) {
    this.agent = agent;
    this.vault = vaultClient;
    this.log = log;
    this.pausedByUser = false;
    this.pending = 0;
    this.closed = false;
    this.rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "argus> " });
  }

  start() {
    this.log("Argus Trader — agen trading AI di HSKSwap (HSK Chain testnet).");
    this.log("Ketik 'help' untuk daftar perintah, 'status' untuk melihat posisi & PnL.");
    this.rl.prompt();
    this.rl.on("line", async (line) => {
      const cmd = line.trim();
      if (!cmd) return this.rl.prompt();
      this.pending++;
      try {
        await this.handle(cmd);
      } catch (e) {
        this.log(`error: ${e.shortMessage || e.message}`);
      } finally {
        this.pending--;
      }
      if (!this.closed) this.rl.prompt();
    });
    this.rl.on("close", async () => {
      this.closed = true;
      // Let in-flight async commands finish (e.g. piped input) before exit.
      const started = Date.now();
      while (this.pending > 0 && Date.now() - started < 10000) {
        await new Promise((r) => setTimeout(r, 50));
      }
      this.agent.stopLoop();
      this.log("Argus berhenti. Sampai jumpa.");
      process.exit(0);
    });
  }

  async ask(question) {
    return new Promise((resolve) => this.rl.question(question, (a) => resolve(a.trim())));
  }

  async handle(input) {
    const s = input.toLowerCase();

    if (/^(exit|keluar|quit)$/.test(s)) return this.rl.close();
    if (/^(help|bantuan|tolong)$/.test(s)) return this.log(HELP);

    if (/^(status|state|info)$/.test(s)) return this.cmdStatus();
    if (/^(harga|price|harga whsk)$/.test(s)) return this.cmdPrice();
    if (/^pnl$/.test(s)) return this.cmdPnl();
    if (/^(posisi|position|positions)$/.test(s)) return this.cmdPosition();
    if (/^(history|riwayat|trades)$/.test(s)) return this.cmdHistory();

    if (/^(pause|jeda|berhenti trading)$/.test(s)) { this.pausedByUser = true; return this.log("Trading dijeda. Loop tetap memantau harga, tapi tidak akan eksekusi."); }
    if (/^(resume|lanjut|lanjutkan)$/.test(s)) { this.pausedByUser = false; return this.log("Trading dilanjutkan."); }

    if (/^start(\s+\d+)?$/.test(s)) {
      const sec = Number((s.match(/\d+/) || ["60"])[0]);
      this.agent.startLoop(sec);
      return;
    }
    if (/^stop$/.test(s)) return this.agent.stopLoop();
    if (/^once$/.test(s)) {
      if (this.pausedByUser) return this.log("Masih dijeda — ketik 'resume' dulu.");
      await this.agent.cycle();
      return;
    }

    let m;
    if ((m = s.match(/^set risk\s+(conservative|balanced|aggressive)$/))) {
      this.agent.risk.setProfile(m[1]);
      this.agent.state.riskProfile = m[1];
      const { saveState } = await import("./state.js");
      saveState(this.agent.state);
      return this.log(`Risk profile: ${m[1]} — size ${this.agent.risk.cfg.sizePct}%/trade, stop-loss ${this.agent.risk.cfg.stopLossBps / 100}%, max ${this.agent.risk.cfg.maxTradesPerDay} trade/hari.`);
    }
    if ((m = s.match(/^set size\s+(\d+(?:\.\d+)?)\s*%?$/))) {
      const v = Number(m[1]);
      if (v < 1 || v > 25) return this.log("Ukuran trade harus 1–25% dari saldo vault.");
      this.agent.risk.update({ sizePct: v });
      return this.log(`Ukuran trade per sinyal: ${v}% dari saldo vault.`);
    }
    if ((m = s.match(/^set stoploss\s+(\d+(?:\.\d+)?)\s*%?$/))) {
      const v = Number(m[1]);
      if (v < 0.5 || v > 20) return this.log("Stop-loss harus 0,5–20%.");
      this.agent.risk.update({ stopLossBps: Math.round(v * 100) });
      return this.log(`Stop-loss: ${v}%.`);
    }
    if ((m = s.match(/^set ma\s+(\d+)\s+(\d+)$/))) {
      const fast = Number(m[1]), slow = Number(m[2]);
      if (fast >= slow || fast < 2 || slow > 100) return this.log("MA fast harus < MA slow (contoh: set ma 5 20).");
      this.agent.risk.update({ maFast: fast, maSlow: slow });
      return this.log(`Moving average: fast ${fast}, slow ${slow}.`);
    }

    if ((m = s.match(/^(beli|buy)\s+(\d+(?:\.\d+)?)\s*(whsk|usdt)?$/))) {
      return this.cmdManualBuy(Number(m[2]), (m[3] || "usdt").toUpperCase());
    }
    if ((m = s.match(/^(jual|sell)(\s+(semua|setengah|all|half))?$/))) {
      return this.cmdManualSell(m[3] === "setengah" || m[3] === "half" ? 0.5 : 1);
    }

    return this.log(`Tidak paham: "${input}". Ketik 'help' untuk daftar perintah.`);
  }

  async cmdPrice() {
    const spot = await this.agent.feed.spotPrice();
    const closes = this.agent.closes();
    const fast = sma(closes, this.agent.risk.cfg.maFast);
    const slow = sma(closes, this.agent.risk.cfg.maSlow);
    this.log(`WHSK = ${spot.price.toFixed(4)} USDT (tick ${spot.tick})`);
    if (fast && slow) this.log(`MA${this.agent.risk.cfg.maFast} ${fast.toFixed(4)} | MA${this.agent.risk.cfg.maSlow} ${slow.toFixed(4)} | sinyal: ${evaluate(closes, this.agent.risk.cfg).signal}`);
  }

  async cmdStatus() {
    const spot = await this.agent.feed.spotPrice();
    const st = this.agent.state;
    this.log(`— STATUS — pair ${st.pair} | network ${st.network} | risk ${this.agent.risk.profileName}`);
    this.log(`Harga WHSK: ${spot.price.toFixed(4)} USDT`);
    if (this.vault?.vault) {
      const [wu, ww, stats, limits] = await Promise.all([
        this.vault.vaultTokenBalance("USDT"), this.vault.vaultTokenBalance("WHSK"),
        this.vault.dailyStats(), this.vault.limits(),
      ]);
      this.log(`Vault: ${wu} USDT | ${ww} WHSK — trade hari ini ${stats.tradesToday}/${limits.maxDailyTrades}, volume ${stats.volumeToday}/${limits.maxDailyVolume}`);
    } else {
      this.log("Vault belum ter-deploy (VAULT_ADDRESS kosong di .env). Jalankan: npm run deploy");
    }
    if (st.position) {
      const pnl = ((spot.price - st.position.entryPrice) / st.position.entryPrice) * 100;
      this.log(`Posisi: ${st.position.amount.toFixed(4)} ${st.position.token} @ ${st.position.entryPrice.toFixed(4)} USDT → PnL ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}%`);
    } else this.log("Posisi: flat (tidak pegang WHSK)");
    this.log(`PnL terealisasi: ${st.realizedPnlUsdt.toFixed(2)} USDT | total trade: ${st.trades.length}`);
  }

  async cmdPnl() {
    const st = this.agent.state;
    const spot = await this.agent.feed.spotPrice();
    let unreal = 0;
    if (st.position) unreal = (spot.price - st.position.entryPrice) * st.position.amount;
    this.log(`PnL terealisasi: ${st.realizedPnlUsdt.toFixed(2)} USDT`);
    this.log(`PnL belum terealisasi: ${unreal.toFixed(2)} USDT`);
    this.log(`Total: ${(st.realizedPnlUsdt + unreal).toFixed(2)} USDT`);
  }

  async cmdPosition() {
    const st = this.agent.state;
    if (!st.position) return this.log("Tidak ada posisi terbuka.");
    const spot = await this.agent.feed.spotPrice();
    const pnlPct = ((spot.price - st.position.entryPrice) / st.position.entryPrice) * 100;
    this.log(`Posisi: ${st.position.amount.toFixed(4)} ${st.position.token}`);
    this.log(`Entry: ${st.position.entryPrice.toFixed(4)} USDT | harga kini: ${spot.price.toFixed(4)} USDT | PnL: ${pnlPct >= 0 ? "+" : ""}${pnlPct.toFixed(2)}%`);
    this.log(`Dibuka: ${new Date(st.position.openedAt).toISOString()} | tx: ${st.position.txHash || "-"}`);
  }

  async cmdHistory() {
    const trades = this.agent.state.trades.slice(-10).reverse();
    if (!trades.length) return this.log("Belum ada trade.");
    for (const t of trades) {
      this.log(`${t.ts.slice(0, 19)} ${t.side} ${t.amountIn} ${t.tokenIn} -> ${Number(t.amountOut).toFixed(4)} ${t.tokenOut} @ ${Number(t.price).toFixed(4)} | ${t.reason} | ${t.txHash || ""}`);
    }
  }

  async cmdManualBuy(amount, spendToken) {
    if (!this.vault?.vault) return this.log("Vault belum ter-deploy.");
    if (this.pausedByUser) return this.log("Masih dijeda — ketik 'resume' dulu.");
    const buyToken = spendToken === "USDT" ? "WHSK" : "USDT";
    const price = (await this.agent.feed.spotPrice()).price;
    const q = await this.agent.feed.quote(spendToken, buyToken, ethers.parseUnits(String(amount), 18));
    if (!q.ok) return this.log(`Quote gagal: ${q.error}`);
    const out = Number(ethers.formatUnits(q.amountOut, 18));
    const ok = await this.ask(`Beli ~${out.toFixed(4)} ${buyToken} dengan ${amount} ${spendToken} @ ~${price.toFixed(4)} USDT? (y/n) `);
    if (ok.toLowerCase() !== "y") return this.log("Dibatalkan.");
    const res = await this.vault.executeSwap({
      tokenIn: spendToken, tokenOut: buyToken,
      amountIn: String(amount), minAmountOut: (out * 0.99).toFixed(6),
      fee: 500, entryPrice: price.toFixed(6),
    });
    this.log(`Trade terkirim: ${res.txHash}`);
  }

  async cmdManualSell(frac) {
    if (!this.vault?.vault) return this.log("Vault belum ter-deploy.");
    const pos = this.agent.state.position;
    if (!pos) return this.log("Tidak ada posisi untuk dijual.");
    const amount = pos.amount * frac;
    const ok = await this.ask(`Jual ${amount.toFixed(4)} ${pos.token} (${frac * 100}%)? (y/n) `);
    if (ok.toLowerCase() !== "y") return this.log("Dibatalkan.");
    const price = (await this.agent.feed.spotPrice()).price;
    const res = await this.agent._sell({ ...pos, amount }, price, "manual sell via chat", { dryRun: false, partial: frac < 1 });
    if (res.acted) this.log(`Terjual: ${res.txHash}`);
  }
}
