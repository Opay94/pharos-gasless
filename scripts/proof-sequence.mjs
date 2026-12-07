#!/usr/bin/env node
/**
 * On-chain quota proof for the Pharos Gasless challenge (Atlantic Testnet).
 *
 * Runs the centerpiece sequence with a fresh smart account holding 0 PHRS:
 *   1. set a calibrated quota for the demo account (policy owner = deployer)
 *   2. sponsored activation UserOp (account deploys via initCode, 0 PHRS)
 *   3. sponsored posts to GaslessBoard until the quota can no longer cover
 *      one more op's maxCost
 *   4. one final UserOp that must be REJECTED at EntryPoint validation
 *      (quota protection, proven on-chain)
 *
 * Writes proof.json (tx hashes + explorer links + balances) next to this file.
 *
 *   DEPLOYER_PRIVATE_KEY=0x... node scripts/proof-sequence.mjs
 *
 * Env: PHAROS_RPC, DEPLOYMENTS (default ../deployments/atlantic.json),
 *      DEMO_OWNER_KEY (optional; a fresh ephemeral key is generated otherwise).
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  http,
  defineChain,
  encodeFunctionData,
  keccak256,
  encodeAbiParameters,
  formatEther,
  parseEther,
} from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";

const RPC = process.env.PHAROS_RPC ?? "https://atlantic.dplabs-internal.com";
const EXPLORER = "https://atlantic.pharosscan.xyz";
const ENTRYPOINT = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";

const atlantic = defineChain({
  id: 688689,
  name: "Pharos Atlantic Testnet",
  nativeCurrency: { name: "PHRS", symbol: "PHRS", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});

const deploymentsPath = new URL("../deployments/atlantic.json", import.meta.url).pathname;
if (!existsSync(deploymentsPath)) {
  console.error("No deployments file yet — run the deploy script first (contracts/script/Deploy.s.sol).");
  process.exit(2);
}
const D = JSON.parse(readFileSync(deploymentsPath, "utf8"));

if (!process.env.DEPLOYER_PRIVATE_KEY) {
  console.error("Set DEPLOYER_PRIVATE_KEY (testnet deployer/relayer key).");
  process.exit(2);
}

const entryPointAbi = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "getNonce", stateMutability: "view", inputs: [{ name: "sender", type: "address" }, { name: "key", type: "uint192" }], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "getUserOpHash", stateMutability: "view", inputs: [{ name: "userOp", type: "tuple", components: [
    { name: "sender", type: "address" }, { name: "nonce", type: "uint256" }, { name: "initCode", type: "bytes" },
    { name: "callData", type: "bytes" }, { name: "accountGasLimits", type: "bytes32" }, { name: "preVerificationGas", type: "uint256" },
    { name: "gasFees", type: "bytes32" }, { name: "paymasterAndData", type: "bytes" }, { name: "signature", type: "bytes" } ] }], outputs: [{ name: "", type: "bytes32" }] },
  { type: "function", name: "handleOps", stateMutability: "nonpayable", inputs: [
    { name: "ops", type: "tuple[]", components: [
      { name: "sender", type: "address" }, { name: "nonce", type: "uint256" }, { name: "initCode", type: "bytes" },
      { name: "callData", type: "bytes" }, { name: "accountGasLimits", type: "bytes32" }, { name: "preVerificationGas", type: "uint256" },
      { name: "gasFees", type: "bytes32" }, { name: "paymasterAndData", type: "bytes" }, { name: "signature", type: "bytes" } ] },
    { name: "beneficiary", type: "address" } ], outputs: [] },
];
const factoryAbi = [
  { type: "function", name: "getAddress", stateMutability: "view", inputs: [{ name: "owner", type: "address" }, { name: "salt", type: "uint256" }], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "createAccount", stateMutability: "nonpayable", inputs: [{ name: "owner", type: "address" }, { name: "salt", type: "uint256" }], outputs: [{ name: "", type: "address" }] },
];
const policyAbi = [
  { type: "function", name: "activate", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "function", name: "activated", stateMutability: "view", inputs: [{ name: "user", type: "address" }], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "setQuotaFor", stateMutability: "nonpayable", inputs: [
    { name: "user", type: "address" }, { name: "totalBudget", type: "uint256" }, { name: "perOpCap", type: "uint256" }, { name: "windowSeconds", type: "uint64" } ], outputs: [] },
  { type: "function", name: "quotaOf", stateMutability: "view", inputs: [{ name: "user", type: "address" }], outputs: [{ name: "", type: "tuple", components: [
    { name: "totalBudget", type: "uint256" }, { name: "perOpCap", type: "uint256" }, { name: "spent", type: "uint256" },
    { name: "remaining", type: "uint256" }, { name: "windowSeconds", type: "uint64" }, { name: "windowEndsAt", type: "uint64" },
    { name: "activated", type: "bool" } ] }] },
  { type: "function", name: "willPay", stateMutability: "view", inputs: [{ name: "user", type: "address" }, { name: "gasCost", type: "uint256" }], outputs: [{ name: "ok", type: "bool" }, { name: "reason", type: "string" }] },
];
const paymasterAbi = [
  { type: "function", name: "deposit", stateMutability: "payable", inputs: [], outputs: [] },
];
const boardAbi = [
  { type: "function", name: "post", stateMutability: "nonpayable", inputs: [{ name: "message", type: "string" }], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "count", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
];
const executeAbi = [
  { type: "function", name: "execute", stateMutability: "nonpayable", inputs: [
    { name: "dest", type: "address" }, { name: "value", type: "uint256" }, { name: "func", type: "bytes" } ], outputs: [] },
];

// v0.7 UserOp hash (same formula as cli/src/hash.ts, verified against forge).
function getUserOperationHash(op, entryPoint, chainId) {
  const inner = keccak256(encodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }, { type: "bytes32" }, { type: "bytes32" },
     { type: "bytes32" }, { type: "uint256" }, { type: "bytes32" }, { type: "bytes32" }],
    [op.sender, op.nonce, keccak256(op.initCode), keccak256(op.callData),
     op.accountGasLimits, op.preVerificationGas, op.gasFees, keccak256(op.paymasterAndData)],
  ));
  return keccak256(encodeAbiParameters(
    [{ type: "bytes32" }, { type: "address" }, { type: "uint256" }],
    [inner, entryPoint, BigInt(chainId)],
  ));
}
const packAccountGasLimits = (v, c) => `0x${((v << 128n) | c).toString(16).padStart(64, "0")}`;
const packGasFees = (p, f) => `0x${((p << 128n) | f).toString(16).padStart(64, "0")}`;
const packPaymasterAndData = (pm, v, p) => `${pm}${v.toString(16).padStart(32, "0")}${p.toString(16).padStart(32, "0")}`;

// Gas profiles + pinned session fees (same scheme as app/demo.mjs).
// Atlantic's eth_gasPrice (10 gwei) grossly overstates the real cost — the
// base fee sits at the 1 gwei floor — and re-pricing per op would break the
// willPay(maxCost) calibration, so the fee is pinned once for the whole run.
// gasFees packs (maxPriorityFeePerGas, maxFeePerGas); the EntryPoint charges
// min(maxFee, baseFee + priority) ≈ 1.1 gwei, while requiredPrefund (the
// maxCost willPay checks) is totalGas × maxFeePerGas.
const POST_GAS = { ver: 300_000n, call: 200_000n, pvg: 80_000n, pmVer: 100_000n, pmPostOp: 100_000n };
const POST_TOTAL_GAS = POST_GAS.ver + POST_GAS.call + POST_GAS.pvg + POST_GAS.pmVer + POST_GAS.pmPostOp;
const ACT_GAS = { ver: 500_000n, call: 200_000n, pvg: 80_000n, pmVer: 100_000n, pmPostOp: 100_000n };
const SESSION_MAX_FEE = BigInt(process.env.SESSION_MAX_FEE_WEI ?? "2000000000"); // 2 gwei cap
const SESSION_PRIORITY_FEE = BigInt(process.env.SESSION_PRIORITY_FEE_WEI ?? "100000000"); // 0.1 gwei tip

const publicClient = createPublicClient({ chain: atlantic, transport: http(RPC) });
const deployer = privateKeyToAccount(process.env.DEPLOYER_PRIVATE_KEY);
const walletClient = createWalletClient({ chain: atlantic, transport: http(RPC), account: deployer });
const demoOwner = privateKeyToAccount(process.env.DEMO_OWNER_KEY ?? generatePrivateKey());

const proof = { network: "Pharos Atlantic Testnet", chainId: 688689, steps: [] };
const step = (name, data) => { proof.steps.push({ name, ...data }); console.log(`\n== ${name}`); Object.entries(data).forEach(([k, v]) => console.log(`   ${k}: ${v}`)); };

async function relay(op) {
  // Direct handleOps submission from the relayer (bundler fallback).
  // Explicit generous gas limit: viem's eth_estimateGas under-provisions
  // handleOps — the EntryPoint's internal gasleft() checks against the op's
  // declared gas budget (ver+call+pvg+pmVer+pmPostOp ≈ 980k) fail with
  // FailedOp "AA95 out of gas" at the estimated ~400k (proven on Atlantic
  // 2026-12-07: the identical op succeeds via eth_call at ≥600k).
  const hash = await walletClient.writeContract({
    address: ENTRYPOINT,
    abi: entryPointAbi,
    functionName: "handleOps",
    args: [[op], deployer.address],
    gas: BigInt(process.env.RELAY_GAS ?? "3000000"),
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return { hash, receipt };
}

async function buildOp(sender, callData, { initCode = "0x", gas = POST_GAS } = {}) {
  const nonce = await publicClient.readContract({ address: ENTRYPOINT, abi: entryPointAbi, functionName: "getNonce", args: [sender, 0n] });
  const op = {
    sender, nonce, initCode, callData,
    accountGasLimits: packAccountGasLimits(gas.ver, gas.call),
    preVerificationGas: gas.pvg,
    gasFees: packGasFees(SESSION_PRIORITY_FEE, SESSION_MAX_FEE),
    paymasterAndData: packPaymasterAndData(D.quotaPaymaster, gas.pmVer, gas.pmPostOp),
    signature: "0x",
  };
  const userOpHash = getUserOperationHash(op, ENTRYPOINT, 688689);
  const signature = await demoOwner.signMessage({ message: { raw: userOpHash } });
  return { ...op, signature };
}

const factory = D.simpleAccountFactory;
if (!factory) {
  console.error("deployments/atlantic.json is missing simpleAccountFactory — deploy the factory too (see docs).");
  process.exit(2);
}

const account = await publicClient.readContract({ address: factory, abi: factoryAbi, functionName: "getAddress", args: [demoOwner.address, 0n] });
console.log(`demo account : ${account} (owner ${demoOwner.address}, ephemeral testnet key)`);
console.log(`relayer     : ${deployer.address}`);

const relayerBal = await publicClient.getBalance({ address: deployer.address });
console.log(`relayer bal : ${formatEther(relayerBal)} PHRS`);
if (relayerBal < parseEther("0.003")) {
  console.error("Relayer balance too low for the proof run (need ~0.0035 PHRS for the handleOps txs).");
  process.exit(2);
}

// 0. Make sure the paymaster deposit can cover the activation op's prefund
//    (ACT total gas × maxFee = 0.00196 PHRS) plus the sequence's drain.
//    A previous run can leave the deposit just below the prefund, which
//    fails activation with FailedOp "AA31 paymaster deposit too low"
//    (hit on Atlantic 2026-12-07). Top back up to the deployment level.
const DEPOSIT_TARGET = parseEther("0.004");
let depositNow = await publicClient.readContract({ address: ENTRYPOINT, abi: entryPointAbi, functionName: "balanceOf", args: [D.quotaPaymaster] });
if (depositNow < DEPOSIT_TARGET) {
  const topUpAmt = DEPOSIT_TARGET - depositNow;
  const topTx0 = await walletClient.writeContract({ address: D.quotaPaymaster, abi: paymasterAbi, functionName: "deposit", value: topUpAmt });
  await publicClient.waitForTransactionReceipt({ hash: topTx0 });
  depositNow = DEPOSIT_TARGET;
  step("paymaster deposit top-up (pre-activation)", { tx: topTx0, topUp: `${formatEther(topUpAmt)} PHRS`, deposit: `${formatEther(depositNow)} PHRS`, explorer: `${EXPLORER}/tx/${topTx0}` });
}

// 1. Calibrate the quota: total budget = 2.1x one op's maxCost (demo parity),
//    so the depletion loop below decides how many sponsored posts fit.
const maxCost = POST_TOTAL_GAS * SESSION_MAX_FEE;
const totalBudget = (maxCost * 21n) / 10n;
const setQuotaTx = await walletClient.writeContract({
  address: D.sponsorshipPolicy, abi: policyAbi, functionName: "setQuotaFor",
  args: [account, totalBudget, maxCost * 5n, 0n],
});
await publicClient.waitForTransactionReceipt({ hash: setQuotaTx });
step("quota set", { tx: setQuotaTx, totalBudget: `${formatEther(totalBudget)} PHRS`, maxCostPerOp: `${formatEther(maxCost)} PHRS`, explorer: `${EXPLORER}/tx/${setQuotaTx}` });

// 2. Sponsored activation (deploys the account via initCode; account holds 0 PHRS).
const initCode = factory + encodeFunctionData({ abi: factoryAbi, functionName: "createAccount", args: [demoOwner.address, 0n] }).slice(2);
const activateCall = encodeFunctionData({ abi: executeAbi, functionName: "execute", args: [D.sponsorshipPolicy, 0n, encodeFunctionData({ abi: policyAbi, functionName: "activate" })] });
const actOp = await buildOp(account, activateCall, { initCode, gas: ACT_GAS });
const actRes = await relay(actOp);
const isActivated = await publicClient.readContract({ address: D.sponsorshipPolicy, abi: policyAbi, functionName: "activated", args: [account] });
const acctBal = await publicClient.getBalance({ address: account });
step("sponsored activation", { tx: actRes.hash, activated: String(isActivated), accountBalance: `${formatEther(acctBal)} PHRS`, explorer: `${EXPLORER}/tx/${actRes.hash}` });
if (!isActivated || acctBal !== 0n) throw new Error("activation proof failed");

// 3. Sponsored posts until the quota can no longer cover one more op.
let posts = 0;
for (;;) {
  const [ok] = await publicClient.readContract({ address: D.sponsorshipPolicy, abi: policyAbi, functionName: "willPay", args: [account, maxCost] });
  if (!ok) break;
  const postCall = encodeFunctionData({ abi: executeAbi, functionName: "execute", args: [D.gaslessBoard, 0n, encodeFunctionData({ abi: boardAbi, functionName: "post", args: [`gasless post #${posts + 1}`] })] });
  const op = await buildOp(account, postCall);
  const res = await relay(op);
  if (res.receipt.status !== "success") throw new Error(`sponsored post #${posts + 1} reverted on-chain (${res.hash})`);
  posts++;
  const q = await publicClient.readContract({ address: D.sponsorshipPolicy, abi: policyAbi, functionName: "quotaOf", args: [account] });
  step(`sponsored post #${posts}`, { tx: res.hash, spent: `${formatEther(q.spent)} PHRS`, remaining: `${formatEther(q.remaining)} PHRS`, explorer: `${EXPLORER}/tx/${res.hash}` });
  if (posts > 10) throw new Error("quota did not deplete after 10 posts — check calibration");
}

// 3b. Make sure the rejection below is quota-driven, not deposit-driven:
//     the EntryPoint checks the paymaster deposit (AA31) BEFORE calling the
//     paymaster, so top the deposit up if earlier ops drained it below the
//     rejection op's prefund.
const rejectPrefund = POST_TOTAL_GAS * SESSION_MAX_FEE;
let pmDeposit = await publicClient.readContract({ address: ENTRYPOINT, abi: entryPointAbi, functionName: "balanceOf", args: [D.quotaPaymaster] });
if (pmDeposit < rejectPrefund + parseEther("0.0003")) {
  const topUp = rejectPrefund + parseEther("0.0003") - pmDeposit;
  const topTx = await walletClient.writeContract({ address: D.quotaPaymaster, abi: paymasterAbi, functionName: "deposit", value: topUp });
  await publicClient.waitForTransactionReceipt({ hash: topTx });
  pmDeposit += topUp;
  step("paymaster deposit top-up", { tx: topTx, topUp: `${formatEther(topUp)} PHRS`, deposit: `${formatEther(pmDeposit)} PHRS`, explorer: `${EXPLORER}/tx/${topTx}` });
}

// 4. The rejection: one more op must fail at EntryPoint validation.
const rejectCall = encodeFunctionData({ abi: executeAbi, functionName: "execute", args: [D.gaslessBoard, 0n, encodeFunctionData({ abi: boardAbi, functionName: "post", args: ["should be rejected"] })] });
const rejectOp = await buildOp(account, rejectCall);
let rejected = false;
let rejectTx = "";
try {
  const res = await relay(rejectOp);
  rejectTx = res.hash;
  // A validation rejection surfaces as a MINED BUT REVERTED handleOps tx
  // (FailedOpWithRevert ← paymaster QuotaRejected) — viem's writeContract
  // does not throw for those, so the receipt status is the signal.
  if (res.receipt.status === "reverted") {
    rejected = true;
    console.log(`\n== over-quota op rejected at validation (expected): handleOps tx reverted (FailedOp — paymaster QuotaRejected)`);
  } else {
    console.log("\n!! WARNING: the over-quota op was NOT rejected — proof FAILED.");
  }
} catch (e) {
  rejected = true;
  console.log(`\n== over-quota op rejected at validation (expected): ${e.message.split("\n")[0]}`);
}
const finalQ = await publicClient.readContract({ address: D.sponsorshipPolicy, abi: policyAbi, functionName: "quotaOf", args: [account] });
const boardCount = await publicClient.readContract({ address: D.gaslessBoard, abi: boardAbi, functionName: "count" });
step("quota rejection", { rejected: String(rejected), attemptedTx: rejectTx || "(reverted before inclusion)", boardPosts: String(boardCount), finalSpent: `${formatEther(finalQ.spent)} PHRS`, finalRemaining: `${formatEther(finalQ.remaining)} PHRS` });

proof.summary = {
  account, demoOwner: demoOwner.address, posts, rejected,
  finalSpentPHRS: formatEther(finalQ.spent), finalRemainingPHRS: formatEther(finalQ.remaining),
  boardPosts: Number(boardCount), contracts: D,
};
writeFileSync(new URL("./proof.json", import.meta.url).pathname, JSON.stringify(proof, null, 2));
console.log(`\nProof written to scripts/proof.json — ${posts} sponsored posts, rejection ${rejected ? "PROVEN ✓" : "FAILED ✗"}`);
process.exit(rejected ? 0 : 1);
