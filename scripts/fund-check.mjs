#!/usr/bin/env node
/**
 * Funding check for the Pharos Gasless deployment on Atlantic Testnet.
 * Prints deployer balance, paymaster deposit (when deployed), and the
 * estimated funding gap against the budget in FUNDING.md.
 *
 *   node scripts/fund-check.mjs [deployer-address]
 *
 * Env: PHAROS_RPC (default https://atlantic.dplabs-internal.com),
 *      DEPLOYER_ADDRESS (or argv[2]), DEPLOYMENTS (default ../deployments/atlantic.json)
 */
import { readFileSync, existsSync } from "node:fs";
import { createPublicClient, http, defineChain, formatEther } from "viem";

const RPC = process.env.PHAROS_RPC ?? "https://atlantic.dplabs-internal.com";
const atlantic = defineChain({
  id: 688689,
  name: "Pharos Atlantic Testnet",
  nativeCurrency: { name: "PHRS", symbol: "PHRS", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});

const publicClient = createPublicClient({ chain: atlantic, transport: http(RPC) });

const deployer = process.argv[2] ?? process.env.DEPLOYER_ADDRESS;
let paymaster = process.env.PAYMASTER;
try {
  const p = new URL("../deployments/atlantic.json", import.meta.url).pathname;
  if (existsSync(p)) {
    const d = JSON.parse(readFileSync(p, "utf8"));
    paymaster = paymaster ?? d.quotaPaymaster;
  }
} catch { /* no deployments file yet */ }

// Estimated budget (see FUNDING.md): deployments ~2.2M gas + paymaster deposit
// 0.05 PHRS + demo UserOps ~0.005 PHRS, at a conservative 10 gwei gas price.
const EST_DEPLOY_GAS = 2_200_000n;
const EST_GAS_PRICE = 10_000_000_000n; // 10 gwei
const EST_DEPOSIT = 50_000_000_000_000_000n; // 0.05 PHRS
const EST_DEMO_OPS = 5_000_000_000_000_000n; // 0.005 PHRS
const EST_TOTAL = (EST_DEPLOY_GAS * EST_GAS_PRICE) + EST_DEPOSIT + EST_DEMO_OPS;

if (deployer) {
  const bal = await publicClient.getBalance({ address: deployer });
  console.log(`deployer    : ${deployer}`);
  console.log(`balance     : ${formatEther(bal)} PHRS`);
  console.log(`needed (est): ${formatEther(EST_TOTAL)} PHRS (deploy ~${formatEther(EST_DEPLOY_GAS * EST_GAS_PRICE)} + deposit ${formatEther(EST_DEPOSIT)} + demo ${formatEther(EST_DEMO_OPS)})`);
  console.log(bal >= EST_TOTAL ? "status      : FUNDED ✓" : `status      : SHORT by ${formatEther(EST_TOTAL - bal)} PHRS`);
} else {
  console.log("No deployer address given. Usage: node scripts/fund-check.mjs <address>");
  console.log(`estimated total needed: ${formatEther(EST_TOTAL)} PHRS`);
}

if (paymaster) {
  const entryPointBalance = await publicClient.readContract({
    address: "0x0000000071727De22E5E9d8BAf0edAc6f37da032",
    abi: [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ name: "", type: "uint256" }] }],
    functionName: "balanceOf",
    args: [paymaster],
  });
  console.log(`paymaster   : ${paymaster}`);
  console.log(`deposit     : ${formatEther(entryPointBalance)} PHRS`);
}
