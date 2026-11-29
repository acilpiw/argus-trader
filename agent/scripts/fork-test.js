// End-to-end test on a LOCAL Anvil fork of HSK Chain testnet state.
// Prerequisite: anvil --fork-url https://testnet.hsk.xyz --chain-id 133 --port 8545
// This script: funds the agent wallet (anvil cheatcode), deploys ArgusVault,
// funds the vault (wrap + real HSKSwap swap on forked state), then runs the
// agent demo cycle (one forced BUY through the vault) and prints all evidence.
import { spawnSync } from "node:child_process";
import { ethers } from "ethers";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const FORK_RPC = "http://127.0.0.1:8545";

function run(cmd, args, env = {}) {
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, HSK_TESTNET_RPC: FORK_RPC, ...env },
    encoding: "utf8",
  });
  process.stdout.write(r.stdout || "");
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} exited ${r.status}`);
  return r.stdout;
}

async function main() {
  const provider = new ethers.JsonRpcProvider(FORK_RPC);
  const chainId = Number((await provider.getNetwork()).chainId);
  console.log(`Fork chain id: ${chainId}, block: ${await provider.getBlockNumber()}`);
  if (chainId !== 133) throw new Error("fork is not chain 133");

  // Load agent wallet from .env
  const envText = fs.readFileSync(path.join(ROOT, ".env"), "utf8");
  const addr = envText.match(/^AGENT_ADDRESS=(.*)$/m)[1].trim();
  console.log(`Agent wallet: ${addr}`);

  // Fund with 10 HSK via anvil_setBalance (fork cheatcode — test only)
  await provider.send("anvil_setBalance", [addr, ethers.toBeHex(ethers.parseEther("10"))]);
  console.log(`Funded ${addr} with 10 HSK (anvil_setBalance) | balance now ${ethers.formatEther(await provider.getBalance(addr))} HSK`);

  console.log("\n=== 1) DEPLOY VAULT ===");
  run("node", ["scripts/deploy.js"]);

  console.log("\n=== 2) FUND VAULT (wrap + HSKSwap swap) ===");
  run("node", ["scripts/fund.js"]);

  console.log("\n=== 3) AGENT DEMO CYCLE (forced BUY via vault) ===");
  run("node", ["src/cli.js", "--demo"]);

  console.log("\n=== 4) VERIFY ON-CHAIN STATE ===");
  const dep = JSON.parse(fs.readFileSync(path.join(ROOT, "deployments", "testnet.json"), "utf8"));
  const vaultAbi = JSON.parse(fs.readFileSync(path.join(ROOT, "..", "contracts", "out", "ArgusVault.sol", "ArgusVault.json"), "utf8")).abi;
  const vault = new ethers.Contract(dep.vault, vaultAbi, provider);
  const net = (await import("../src/config.js")).NETWORKS.testnet;
  const erc20 = new ethers.Contract(net.tokens.WHSK.address, ["function balanceOf(address) view returns (uint256)"], provider);
  const usdt = new ethers.Contract(net.tokens.USDT.address, ["function balanceOf(address) view returns (uint256)"], provider);
  console.log(`Vault: ${dep.vault}`);
  console.log(`Vault WHSK: ${ethers.formatEther(await vault.vaultBalance(net.tokens.WHSK.address))}`);
  console.log(`Vault USDT: ${ethers.formatEther(await vault.vaultBalance(net.tokens.USDT.address))}`);
  console.log(`Total trades: ${await vault.totalTrades()}`);
  const [amt, entry] = await vault.getPosition(net.tokens.WHSK.address);
  console.log(`Position WHSK: amount=${ethers.formatEther(amt)} entryPrice=${ethers.formatEther(entry)} USDT`);
  const state = JSON.parse(fs.readFileSync(path.join(ROOT, "state.json"), "utf8"));
  console.log(`\nAgent state: ${state.trades.length} trade(s) recorded, realized PnL ${state.realizedPnlUsdt} USDT`);
  for (const t of state.trades) console.log(` - ${t.side} ${t.amountIn} ${t.tokenIn} -> ${t.amountOut} ${t.tokenOut} | tx ${t.txHash}`);
  console.log("\n=== FORK TEST COMPLETE ===");
  console.log("All evidence is fork-local (Anvil). Real-testnet deploy needs faucet HSK — see README.");
}

main().catch((e) => { console.error("fork-test failed:", e.message); process.exit(1); });
