// Deploy ArgusVault to HSK Chain testnet (or a local Anvil fork).
// Usage: NETWORK=testnet node scripts/deploy.js
//        HSK_TESTNET_RPC=http://127.0.0.1:8545 node scripts/deploy.js   (fork)
import { ethers } from "ethers";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NETWORKS, VAULT_LIMITS } from "../src/config.js";
import { loadEnv } from "../src/vault.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");

const network = process.env.NETWORK || "testnet";
const net = { ...NETWORKS[network] };
if (process.env.HSK_TESTNET_RPC) net.rpc = process.env.HSK_TESTNET_RPC;
const env = loadEnv();

const artifactPath = path.join(ROOT, "..", "contracts", "out", "ArgusVault.sol", "ArgusVault.json");
if (!fs.existsSync(artifactPath)) {
  console.error("Artifact not found — run `forge build` in contracts/ first.");
  process.exit(1);
}
const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));

async function main() {
  const provider = new ethers.JsonRpcProvider(net.rpc);
  const wallet = new ethers.Wallet(env.AGENT_PRIVATE_KEY, provider);
  console.log(`Deploying ArgusVault to ${net.name} (chain ${net.chainId}) from ${wallet.address}`);
  console.log(`Balance: ${ethers.formatEther(await provider.getBalance(wallet.address))} HSK`);

  const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, wallet);
  const vault = await factory.deploy(
    wallet.address, // owner = agent wallet (testnet demo; use a separate owner key in production)
    wallet.address, // agent
    net.contracts.swapRouter02,
    net.tokens.WHSK.address,
    net.tokens.USDT.address,
    ethers.parseUnits(VAULT_LIMITS.maxTradeSize, 18),
    VAULT_LIMITS.maxDailyTrades,
    ethers.parseUnits(VAULT_LIMITS.maxDailyVolume, 18),
    VAULT_LIMITS.maxSlippageBps
  );
  console.log(`Deploy tx: ${vault.deploymentTransaction().hash}`);
  await vault.waitForDeployment();
  const address = await vault.getAddress();
  console.log(`ArgusVault deployed: ${address}`);
  console.log(`Explorer: ${net.explorer}/address/${address}`);

  // Save deployment record
  const dir = path.join(ROOT, "deployments");
  fs.mkdirSync(dir, { recursive: true });
  const record = {
    network, chainId: net.chainId, vault: address,
    owner: wallet.address, agent: wallet.address,
    router: net.contracts.swapRouter02, whsk: net.tokens.WHSK.address, usdt: net.tokens.USDT.address,
    limits: VAULT_LIMITS,
    deployTx: vault.deploymentTransaction().hash,
    deployedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(dir, `${network}.json`), JSON.stringify(record, null, 2));

  // Update .env VAULT_ADDRESS
  const envPath = path.join(ROOT, ".env");
  let envText = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  if (/^VAULT_ADDRESS=/m.test(envText)) {
    envText = envText.replace(/^VAULT_ADDRESS=.*$/m, `VAULT_ADDRESS=${address}`);
  } else {
    envText += `\nVAULT_ADDRESS=${address}\n`;
  }
  fs.writeFileSync(envPath, envText);
  console.log("VAULT_ADDRESS written to .env + deployments/testnet.json");
}

main().catch((e) => { console.error("deploy failed:", e.shortMessage || e.message); process.exit(1); });
