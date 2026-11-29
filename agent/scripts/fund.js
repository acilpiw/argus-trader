// Fund the vault on testnet: wrap HSK -> WHSK, swap some WHSK -> USDT on
// HSKSwap (real router, real pool), then deposit both into ArgusVault.
// Usage: node scripts/fund.js
// Env: FUND_HSK (default 0.05) — HSK to wrap; SWAP_HSK (default 0.02) — WHSK to swap for USDT.
import { ethers } from "ethers";
import { NETWORKS } from "../src/config.js";
import { VaultClient, loadEnv } from "../src/vault.js";

const ROUTER_ABI = [
  // HSKSwap router: 7-field struct, NO deadline (see contracts/src/ArgusVault.sol).
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) returns (uint256 amountOut)",
];
const ERC20_ABI = ["function approve(address spender, uint256 amount) returns (bool)", "function balanceOf(address) view returns (uint256)"];
const WHSK_ABI = [...ERC20_ABI, "function deposit() payable"];

const network = process.env.NETWORK || "testnet";
const net = { ...NETWORKS[network] };
if (process.env.HSK_TESTNET_RPC) net.rpc = process.env.HSK_TESTNET_RPC;
const env = loadEnv();

async function main() {
  const vault = new VaultClient(net, env);
  if (!vault.vaultAddress) throw new Error("VAULT_ADDRESS empty — run npm run deploy first");
  const provider = vault.provider;
  const wallet = vault.wallet;
  const fundHsk = process.env.FUND_HSK || "0.05";
  const swapHsk = process.env.SWAP_HSK || "0.02";

  console.log(`Funding vault ${vault.vaultAddress} from ${wallet.address}`);
  console.log(`HSK balance: ${ethers.formatEther(await provider.getBalance(wallet.address))}`);

  // 1) Wrap HSK -> WHSK
  const whsk = new ethers.Contract(net.tokens.WHSK.address, WHSK_ABI, wallet);
  let tx = await whsk.deposit({ value: ethers.parseEther(fundHsk) });
  let rc = await tx.wait();
  console.log(`Wrapped ${fundHsk} HSK -> WHSK | tx ${rc.hash}`);

  // 2) Swap WHSK -> USDT on HSKSwap (real router + real pool)
  const router = new ethers.Contract(net.contracts.swapRouter02, ROUTER_ABI, wallet);
  tx = await new ethers.Contract(net.tokens.WHSK.address, ERC20_ABI, wallet)
    .approve(net.contracts.swapRouter02, ethers.parseEther(swapHsk));
  await tx.wait();
  const fee = net.pools["WHSK/USDT"].fee;
  tx = await router.exactInputSingle({
    tokenIn: net.tokens.WHSK.address,
    tokenOut: net.tokens.USDT.address,
    fee,
    recipient: wallet.address,
    amountIn: ethers.parseEther(swapHsk),
    amountOutMinimum: 0, // testnet seed only; vault trades always use quoted minOut
    sqrtPriceLimitX96: 0,
  });
  rc = await tx.wait();
  console.log(`Swapped ${swapHsk} WHSK -> USDT on HSKSwap | tx ${rc.hash}`);

  // 3) Deposit both into the vault
  const whskBal = await new ethers.Contract(net.tokens.WHSK.address, ERC20_ABI, provider).balanceOf(wallet.address);
  const usdtBal = await new ethers.Contract(net.tokens.USDT.address, ERC20_ABI, provider).balanceOf(wallet.address);
  console.log(`Wallet now: ${ethers.formatEther(whskBal)} WHSK, ${ethers.formatEther(usdtBal)} USDT`);
  for (const [sym, bal] of [["WHSK", whskBal], ["USDT", usdtBal]]) {
    if (bal === 0n) continue;
    const t = net.tokens[sym];
    tx = await new ethers.Contract(t.address, ERC20_ABI, wallet).approve(vault.vaultAddress, bal);
    await tx.wait();
    rc = await vault.depositToVault(sym, ethers.formatUnits(bal, 18));
    console.log(`Deposited ${ethers.formatUnits(bal, 18)} ${sym} to vault | tx ${rc.hash}`);
  }
  console.log(`Vault balances: ${await vault.vaultTokenBalance("WHSK")} WHSK, ${await vault.vaultTokenBalance("USDT")} USDT`);
}

main().catch((e) => { console.error("fund failed:", e.shortMessage || e.message); process.exit(1); });
