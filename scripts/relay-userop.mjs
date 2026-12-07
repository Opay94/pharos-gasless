#!/usr/bin/env node
/**
 * Relayer fallback for Atlantic Testnet.
 * No public bundler exists for Atlantic yet, so this script submits a signed
 * UserOp directly to EntryPoint.handleOps from a funded relayer EOA.
 * Quota enforcement is identical — it happens in EntryPoint validation
 * (QuotaPaymaster), not in the bundler.
 *
 *   RELAYER_PRIVATE_KEY=0x... node scripts/relay-userop.mjs <userop.json>
 *
 * Env: PHAROS_RPC (default https://atlantic.dplabs-internal.com),
 *      ENTRYPOINT (default canonical v0.7), DEPLOYMENTS (default ../deployments/atlantic.json)
 */
import { readFileSync, existsSync } from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  http,
  defineChain,
  parseAbi,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const RPC = process.env.PHAROS_RPC ?? "https://atlantic.dplabs-internal.com";
const ENTRYPOINT =
  process.env.ENTRYPOINT ?? "0x0000000071727De22E5E9d8BAf0edAc6f37da032";

const atlantic = defineChain({
  id: 688689,
  name: "Pharos Atlantic Testnet",
  nativeCurrency: { name: "PHRS", symbol: "PHRS", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
  blockExplorers: { default: { name: "PharosScan", url: "https://atlantic.pharosscan.xyz" } },
});

const handleOpsAbi = parseAbi([
  "function handleOps((address sender,uint256 nonce,bytes initCode,bytes callData,bytes32 accountGasLimits,uint256 preVerificationGas,bytes32 gasFees,bytes paymasterAndData,bytes signature)[] ops, address payable beneficiary)",
]);

const file = process.argv[2];
if (!file || !process.env.RELAYER_PRIVATE_KEY) {
  console.error("Usage: RELAYER_PRIVATE_KEY=0x... node scripts/relay-userop.mjs <userop.json>");
  process.exit(2);
}

const raw = JSON.parse(readFileSync(file, "utf8"));
const op = {
  sender: raw.sender,
  nonce: BigInt(raw.nonce),
  initCode: raw.initCode ?? "0x",
  callData: raw.callData ?? "0x",
  accountGasLimits: raw.accountGasLimits,
  preVerificationGas: BigInt(raw.preVerificationGas),
  gasFees: raw.gasFees,
  paymasterAndData: raw.paymasterAndData ?? "0x",
  signature: raw.signature ?? "0x",
};

const account = privateKeyToAccount(process.env.RELAYER_PRIVATE_KEY);
const publicClient = createPublicClient({ chain: atlantic, transport: http(RPC) });
const walletClient = createWalletClient({ chain: atlantic, transport: http(RPC), account });

const balance = await publicClient.getBalance({ address: account.address });
console.log(`relayer     : ${account.address} (balance ${balance} wei)`);

try {
  const hash = await walletClient.writeContract({
    address: ENTRYPOINT,
    abi: handleOpsAbi,
    functionName: "handleOps",
    args: [[op], account.address],
  });
  console.log(`handleOps tx: ${hash}`);
  console.log(`explorer    : https://atlantic.pharosscan.xyz/tx/${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`status      : ${receipt.status} (block ${receipt.blockNumber})`);
  process.exit(receipt.status === "success" ? 0 : 1);
} catch (e) {
  // EntryPoint reverts the whole tx when a UserOp fails validation
  // (FailedOp) — that IS the quota-rejection proof for over-quota ops.
  console.error(`handleOps reverted (expected for over-quota ops): ${e.message.split("\n")[0]}`);
  process.exit(3);
}
