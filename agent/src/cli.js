// Argus Trader CLI.
//   node src/cli.js            -> interactive chat (Indonesian/English)
//   node src/cli.js --once     -> one analysis cycle, exit
//   node src/cli.js --demo     -> force ONE small trade through the vault (proves execution)
//   node src/cli.js --dry-run  -> combine with --once/--demo: analyze, never send tx
import { NETWORKS } from "./config.js";
import { VaultClient, loadEnv } from "./vault.js";
import { ArgusAgent } from "./agent.js";
import { Chat } from "./chat.js";

const env = loadEnv();
const network = process.env.NETWORK || "testnet";
const net = NETWORKS[network];
// Allow pointing at a local Anvil fork of testnet (used by scripts/fork-test.js).
if (process.env.HSK_TESTNET_RPC) {
  NETWORKS[network].rpc = process.env.HSK_TESTNET_RPC;
}
const args = new Set(process.argv.slice(2));

async function main() {
  const vault = new VaultClient(net, env);
  const agent = new ArgusAgent({ network, vaultClient: vault });
  console.log(`Argus Trader — ${net.name} (chain ${net.chainId}) | agent wallet ${vault.address}`);
  if (!env.VAULT_ADDRESS) {
    console.log("! VAULT_ADDRESS kosong di .env — jalankan dulu: npm run deploy");
  }

  if (args.has("--demo")) {
    console.log("[demo] forcing ONE small BUY through the vault (all risk gates still apply)");
    await agent.backfillHistory();
    const res = await agent.cycle({ force: "BUY", dryRun: args.has("--dry-run") });
    console.log(JSON.stringify(res, null, 2));
    process.exit(0);
  }
  if (args.has("--once")) {
    await agent.backfillHistory();
    const res = await agent.cycle({ dryRun: args.has("--dry-run") });
    console.log(JSON.stringify(res, null, 2));
    process.exit(0);
  }

  // Interactive chat.
  await agent.backfillHistory();
  const chat = new Chat(agent, vault);
  chat.start();
}

main().catch((e) => {
  console.error("fatal:", e.shortMessage || e.message);
  process.exit(1);
});
