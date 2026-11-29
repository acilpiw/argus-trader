// Ethers client for the ArgusVault contract + ERC20 helpers.
import { ethers } from "ethers";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VAULT_ABI = [
  "function agent() view returns (address)",
  "function owner() view returns (address)",
  "function paused() view returns (bool)",
  "function maxTradeSize() view returns (uint256)",
  "function maxDailyTrades() view returns (uint256)",
  "function maxDailyVolume() view returns (uint256)",
  "function executeSwap(address tokenIn, address tokenOut, uint256 amountIn, uint256 minAmountOut, uint24 fee, uint256 entryPrice) returns (uint256)",
  "function getPosition(address token) view returns (uint256 amount, uint256 entryPrice, uint256 openedAt)",
  "function vaultBalance(address token) view returns (uint256)",
  "function dailyStats() view returns (uint256 dayStart, uint256 tradesToday, uint256 volumeToday)",
  "function totalTrades() view returns (uint256)",
];
const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function decimals() view returns (uint8)",
];
const WHSK_ABI = [...ERC20_ABI, "function deposit() payable", "function withdraw(uint256)"];

export function loadEnv() {
  const env = {};
  const p = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".env");
  if (fs.existsSync(p)) {
    for (const line of fs.readFileSync(p, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) env[m[1]] = m[2];
    }
  }
  return env;
}

export class VaultClient {
  constructor(net, env) {
    this.net = net;
    this.provider = new ethers.JsonRpcProvider(net.rpc);
    this.wallet = new ethers.Wallet(env.AGENT_PRIVATE_KEY, this.provider);
    this.vaultAddress = env.VAULT_ADDRESS || null;
    this.vault = this.vaultAddress ? new ethers.Contract(this.vaultAddress, VAULT_ABI, this.wallet) : null;
  }

  attach(vaultAddress) {
    this.vaultAddress = vaultAddress;
    this.vault = new ethers.Contract(vaultAddress, VAULT_ABI, this.wallet);
  }

  get address() {
    return this.wallet.address;
  }

  async tokenBalance(symbol) {
    const t = this.net.tokens[symbol];
    const c = new ethers.Contract(t.address, ERC20_ABI, this.provider);
    return ethers.formatUnits(await c.balanceOf(this.wallet.address), t.decimals);
  }

  async vaultTokenBalance(symbol) {
    const t = this.net.tokens[symbol];
    return ethers.formatUnits(await this.vault.vaultBalance(t.address), t.decimals);
  }

  async wrapHsk(amountHsk) {
    const whsk = new ethers.Contract(this.net.tokens.WHSK.address, WHSK_ABI, this.wallet);
    const tx = await whsk.deposit({ value: ethers.parseEther(String(amountHsk)) });
    return tx.wait();
  }

  async approveVault(symbol, amount) {
    const t = this.net.tokens[symbol];
    const c = new ethers.Contract(t.address, ERC20_ABI, this.wallet);
    const tx = await c.approve(this.vaultAddress, ethers.parseUnits(String(amount), t.decimals));
    return tx.wait();
  }

  async depositToVault(symbol, amount) {
    const t = this.net.tokens[symbol];
    const vault = new ethers.Contract(this.vaultAddress, ["function deposit(address token, uint256 amount)"], this.wallet);
    const tx = await vault.deposit(t.address, ethers.parseUnits(String(amount), t.decimals));
    return tx.wait();
  }

  /** Execute a guarded swap through the vault. Returns the receipt + amountOut (parsed from event). */
  async executeSwap({ tokenIn, tokenOut, amountIn, minAmountOut, fee, entryPrice }) {
    const tIn = this.net.tokens[tokenIn];
    const tOut = this.net.tokens[tokenOut];
    const tx = await this.vault.executeSwap(
      tIn.address,
      tOut.address,
      ethers.parseUnits(String(amountIn), tIn.decimals),
      ethers.parseUnits(String(minAmountOut), tOut.decimals),
      fee,
      ethers.parseUnits(String(entryPrice), 18)
    );
    const receipt = await tx.wait();
    let amountOut = null;
    for (const log of receipt.logs) {
      try {
        const parsed = this.vault.interface.parseLog(log);
        if (parsed?.name === "TradeExecuted") amountOut = ethers.formatUnits(parsed.args.amountOut, tOut.decimals);
      } catch { /* not our event */ }
    }
    return { receipt, amountOut, txHash: receipt.hash };
  }

  async getPosition(symbol) {
    const t = this.net.tokens[symbol];
    const [amount, entryPrice, openedAt] = await this.vault.getPosition(t.address);
    return {
      amount: ethers.formatUnits(amount, t.decimals),
      entryPrice: Number(ethers.formatUnits(entryPrice, 18)),
      openedAt: Number(openedAt),
    };
  }

  async dailyStats() {
    const [dayStart, tradesToday, volumeToday] = await this.vault.dailyStats();
    return { dayStart: Number(dayStart), tradesToday: Number(tradesToday), volumeToday: ethers.formatEther(volumeToday) };
  }

  async limits() {
    const [maxTradeSize, maxDailyTrades, maxDailyVolume] = await Promise.all([
      this.vault.maxTradeSize(), this.vault.maxDailyTrades(), this.vault.maxDailyVolume(),
    ]);
    return { maxTradeSize: ethers.formatEther(maxTradeSize), maxDailyTrades: Number(maxDailyTrades), maxDailyVolume: ethers.formatEther(maxDailyVolume) };
  }
}
