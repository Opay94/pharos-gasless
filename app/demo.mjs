#!/usr/bin/env node
/**
 * Minimal Gasless App — script-driven demo (Node + viem).
 *
 * Runs the full challenge flow against a deployment (local anvil by
 * default; Atlantic once deployments/atlantic.json exists):
 *
 *   1. a fresh SimpleAccount is computed counterfactually — it holds 0 PHRS
 *      and has no code yet; its owner key is ephemeral and unfunded too
 *   2. a SPONSORED activation UserOp deploys the account and calls
 *      SponsorshipPolicy.activate() — the paymaster sponsors it for free
 *      ("activate once")
 *   3. SPONSORED posts to GaslessBoard — gas paid by QuotaPaymaster, the
 *      account balance stays 0 PHRS, quota is debited by actual gas cost
 *      ("run gasless afterwards")
 *   4. one more post once the quota can no longer cover an op — the
 *      Preflight verdict is DENY and EntryPoint.handleOps REVERTS at
 *      validation: quota protection, proven on-chain
 *
 * UserOps are submitted by a relayer EOA calling EntryPoint.handleOps
 * directly — the documented local fallback when no bundler is available.
 * Quota enforcement is unaffected: it happens inside EntryPoint
 * validation (QuotaPaymaster -> SponsorshipPolicy.willPay), not in the
 * bundler/relayer.
 *
 * Env:
 *   PHAROS_RPC          default http://127.0.0.1:8545 (anvil)
 *   DEPLOYMENTS         default ../deployments/local.json
 *   RELAYER_PRIVATE_KEY default anvil account #0 (LOCAL ONLY — a public,
 *                       well-known test key; on Atlantic use a funded
 *                       testnet relayer key). Locally the relayer is also
 *                       the policy owner, so it can calibrate the demo
 *                       quota with setQuotaFor.
 *   DEMO_OWNER_KEY      optional; a fresh ephemeral key is generated
 *                       otherwise.
 *
 * Outputs: transcript on stdout, ./demo-result.json, ./last-op.json
 * (the rejected op, for the Preflight Guard: `guard dry-run` / `guard hash`).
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
} from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";

// Anvil account #0 — a public, well-known LOCAL test key. Never a real wallet.
const ANVIL_KEY_0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const RPC = process.env.PHAROS_RPC ?? "http://127.0.0.1:8545";
const deploymentsPath = new URL(
  process.env.DEPLOYMENTS ?? "../deployments/local.json",
  import.meta.url,
).pathname;
if (!existsSync(deploymentsPath)) {
  console.error(`No deployments file at ${deploymentsPath} — deploy first (see scripts/run-local.sh).`);
  process.exit(2);
}
const D = JSON.parse(readFileSync(deploymentsPath, "utf8"));
const CHAIN_ID = Number(process.env.PHAROS_CHAIN_ID ?? D.chainId ?? 31337);
const ENTRYPOINT = D.entryPoint;

const chain = defineChain({
  id: CHAIN_ID,
  name: `Pharos Gasless (chain ${CHAIN_ID})`,
  nativeCurrency: { name: "PHRS", symbol: "PHRS", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});

const entryPointAbi = [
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
  { type: "error", name: "FailedOp", inputs: [{ name: "opIndex", type: "uint256" }, { name: "reason", type: "string" }] },
  { type: "error", name: "FailedOpWithRevert", inputs: [{ name: "opIndex", type: "uint256" }, { name: "reason", type: "string" }, { name: "inner", type: "bytes" }] },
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
const boardAbi = [
  { type: "function", name: "post", stateMutability: "nonpayable", inputs: [{ name: "message", type: "string" }], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "count", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "getPost", stateMutability: "view", inputs: [{ name: "id", type: "uint256" }], outputs: [{ name: "poster", type: "address" }, { name: "message", type: "string" }, { name: "timestamp", type: "uint256" }] },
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

// Gas profile for post ops. maxCost = total gas x maxFeePerGas (EntryPoint formula).
const POST_GAS = { ver: 300_000n, call: 200_000n, pvg: 80_000n, pmVer: 100_000n, pmPostOp: 100_000n };
const POST_TOTAL_GAS = POST_GAS.ver + POST_GAS.call + POST_GAS.pvg + POST_GAS.pmVer + POST_GAS.pmPostOp;

const publicClient = createPublicClient({ chain, transport: http(RPC) });
const relayer = privateKeyToAccount(process.env.RELAYER_PRIVATE_KEY ?? ANVIL_KEY_0);
const walletClient = createWalletClient({ chain, transport: http(RPC), account: relayer });
const demoOwner = privateKeyToAccount(process.env.DEMO_OWNER_KEY ?? generatePrivateKey());

const hr = (t) => console.log(`\n── ${t}`);
const kv = (k, v) => console.log(`   ${k.padEnd(18)}: ${v}`);

async function relay(op) {
  const hash = await walletClient.writeContract({
    address: ENTRYPOINT,
    abi: entryPointAbi,
    functionName: "handleOps",
    args: [[op], relayer.address],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return { hash, receipt };
}

// The fee is pinned for the whole demo run: every op then has the SAME
// maxCost, so the policy's willPay(maxCost) verdict exactly predicts
// EntryPoint validation. (Re-pricing each op would let a falling base fee
// smuggle a "denied" op under the quota — observed on anvil, whose base
// fee decays per block.)
const fee0 = await publicClient.getGasPrice();
const SESSION_FEE = fee0 * 2n > 1_000_000_000n ? fee0 * 2n : 1_000_000_000n;

async function buildOp(sender, callData, { initCode = "0x", gas = POST_GAS } = {}) {
  const nonce = await publicClient.readContract({ address: ENTRYPOINT, abi: entryPointAbi, functionName: "getNonce", args: [sender, 0n] });
  const maxFee = SESSION_FEE;
  const op = {
    sender, nonce, initCode, callData,
    accountGasLimits: packAccountGasLimits(gas.ver, gas.call),
    preVerificationGas: gas.pvg,
    gasFees: packGasFees(maxFee, maxFee),
    paymasterAndData: packPaymasterAndData(D.quotaPaymaster, gas.pmVer, gas.pmPostOp),
    signature: "0x",
  };
  const userOpHash = getUserOperationHash(op, ENTRYPOINT, CHAIN_ID);
  op.signature = await demoOwner.signMessage({ message: { raw: userOpHash } });
  return { op, maxFee };
}

const quotaOf = (user) => publicClient.readContract({ address: D.sponsorshipPolicy, abi: policyAbi, functionName: "quotaOf", args: [user] });
const execCall = (dest, funcData) => encodeFunctionData({ abi: executeAbi, functionName: "execute", args: [dest, 0n, funcData] });

// ── Step 0: setup ────────────────────────────────────────────────────────────
hr("Step 0 — Setup: a fresh smart account that owns nothing");
const factory = D.simpleAccountFactory;
if (!factory) { console.error("deployments file is missing simpleAccountFactory."); process.exit(2); }
const account = await publicClient.readContract({ address: factory, abi: factoryAbi, functionName: "getAddress", args: [demoOwner.address, 0n] });
const acctBal0 = await publicClient.getBalance({ address: account });
const acctCode = await publicClient.getCode({ address: account });
kv("network", `${D.network ?? "local"} (chain ${CHAIN_ID}), RPC ${RPC}`);
kv("EntryPoint", ENTRYPOINT);
kv("SponsorshipPolicy", D.sponsorshipPolicy);
kv("QuotaPaymaster", D.quotaPaymaster);
kv("GaslessBoard", D.gaslessBoard);
kv("relayer (gas payer)", relayer.address);
kv("demo account owner", `${demoOwner.address} (ephemeral, unfunded)`);
kv("demo smart account", account);
kv("account balance", `${formatEther(acctBal0)} PHRS`);
kv("account deployed", acctCode && acctCode !== "0x" ? "yes" : "no (counterfactual)");

// ── Step 1: calibrate the demo quota ─────────────────────────────────────────
hr("Step 1 — Calibrate quota (policy owner = deployer/relayer, local only)");
const maxFee0 = SESSION_FEE;
const maxCost = POST_TOTAL_GAS * maxFee0;
const totalBudget = (maxCost * 21n) / 10n; // 2.1 ops' worth of maxCost
const perOpCap = maxCost * 5n;
const setTx = await walletClient.writeContract({
  address: D.sponsorshipPolicy, abi: policyAbi, functionName: "setQuotaFor",
  args: [account, totalBudget, perOpCap, 0n],
});
await publicClient.waitForTransactionReceipt({ hash: setTx });
kv("op maxCost", `${formatEther(maxCost)} PHRS (${POST_TOTAL_GAS} gas x ${formatEther(maxFee0)} PHRS)`);
kv("total budget", `${formatEther(totalBudget)} PHRS`);
kv("per-op cap", `${formatEther(perOpCap)} PHRS`);
kv("setQuotaFor tx", setTx);

// ── Step 2: sponsored activation ─────────────────────────────────────────────
hr("Step 2 — Sponsored activation UserOp (\"activate once\")");
const initCode = factory + encodeFunctionData({ abi: factoryAbi, functionName: "createAccount", args: [demoOwner.address, 0n] }).slice(2);
const activateCall = execCall(D.sponsorshipPolicy, encodeFunctionData({ abi: policyAbi, functionName: "activate" }));
const { op: actOp } = await buildOp(account, activateCall, { initCode, gas: { ver: 500_000n, call: 200_000n, pvg: 80_000n, pmVer: 100_000n, pmPostOp: 100_000n } });
const actRes = await relay(actOp);
const isActivated = await publicClient.readContract({ address: D.sponsorshipPolicy, abi: policyAbi, functionName: "activated", args: [account] });
const qAfterAct = await quotaOf(account);
kv("handleOps tx", actRes.hash);
kv("tx status", actRes.receipt.status);
kv("activated", String(isActivated));
kv("quota spent", `${formatEther(qAfterAct.spent)} PHRS (activation is sponsored for free)`);
kv("account balance", `${formatEther(await publicClient.getBalance({ address: account }))} PHRS`);
if (!isActivated) { console.error("Activation failed — aborting."); process.exit(1); }

// ── Step 3: sponsored posts until the quota runs out ────────────────────────
hr("Step 3 — Sponsored GaslessBoard posts (\"run gasless afterwards\")");
let posts = 0;
for (;;) {
  const q = await quotaOf(account);
  const [ok, reason] = await publicClient.readContract({ address: D.sponsorshipPolicy, abi: policyAbi, functionName: "willPay", args: [account, maxCost] });
  console.log(`   preflight willPay(${formatEther(maxCost)} PHRS): ${ok ? "ALLOW" : `DENY (${reason})`} — spent ${formatEther(q.spent)}, remaining ${formatEther(q.remaining)} PHRS`);
  if (!ok) break;
  const postCall = execCall(D.gaslessBoard, encodeFunctionData({ abi: boardAbi, functionName: "post", args: [`gasless post #${posts + 1} from the demo app`] }));
  const { op } = await buildOp(account, postCall);
  const res = await relay(op);
  posts++;
  const q2 = await quotaOf(account);
  kv(`post #${posts} tx`, `${res.hash} (${res.receipt.status})`);
  kv("quota debited", `spent ${formatEther(q2.spent)} PHRS, remaining ${formatEther(q2.remaining)} PHRS`);
  kv("account balance", `${formatEther(await publicClient.getBalance({ address: account }))} PHRS`);
  if (posts > 10) { console.error("Quota did not deplete after 10 posts — calibration problem."); process.exit(1); }
}
if (posts === 0) { console.error("No sponsored post succeeded — demo failed."); process.exit(1); }

// ── Step 4: the over-quota op must be rejected at validation ─────────────────
hr("Step 4 — Over-quota op: on-chain rejection (quota protection proof)");
const rejectCall = execCall(D.gaslessBoard, encodeFunctionData({ abi: boardAbi, functionName: "post", args: ["this post must be rejected"] }));
const { op: rejectOp } = await buildOp(account, rejectCall);
const opJson = {
  sender: rejectOp.sender,
  nonce: rejectOp.nonce.toString(),
  initCode: rejectOp.initCode,
  callData: rejectOp.callData,
  accountGasLimits: rejectOp.accountGasLimits,
  preVerificationGas: rejectOp.preVerificationGas.toString(),
  gasFees: rejectOp.gasFees,
  paymasterAndData: rejectOp.paymasterAndData,
  signature: rejectOp.signature,
};
writeFileSync(new URL("./last-op.json", import.meta.url).pathname, JSON.stringify(opJson, null, 2));
kv("op saved", "app/last-op.json (try: guard dry-run --userop app/last-op.json)");
const [okFinal, reasonFinal] = await publicClient.readContract({ address: D.sponsorshipPolicy, abi: policyAbi, functionName: "willPay", args: [account, maxCost] });
kv("preflight verdict", okFinal ? "ALLOW (unexpected!)" : `DENY (${reasonFinal})`);
let rejected = false;
let rejectNote = "";
try {
  const res = await relay(rejectOp);
  rejectNote = `handleOps tx ${res.hash} status ${res.receipt.status}`;
} catch (e) {
  rejected = true;
  const lines = [e.shortMessage, e.details, ...(e.message ?? "").split("\n")].filter(Boolean);
  rejectNote = String(lines[0]).slice(0, 300);
  const detail = lines.find((l) => /FailedOp|AA33|QuotaRejected/i.test(String(l)));
  if (detail && detail !== lines[0]) rejectNote += ` | ${String(detail).slice(0, 300)}`;
}
kv("handleOps result", rejected ? `REVERTED at validation — ${rejectNote}` : `NOT rejected — ${rejectNote}`);

// ── Summary ──────────────────────────────────────────────────────────────────
hr("Summary");
const qFinal = await quotaOf(account);
const boardCount = await publicClient.readContract({ address: D.gaslessBoard, abi: boardAbi, functionName: "count" });
const finalBal = await publicClient.getBalance({ address: account });
kv("sponsored posts", String(posts));
kv("board post count", String(boardCount));
kv("quota spent", `${formatEther(qFinal.spent)} PHRS of ${formatEther(qFinal.totalBudget)} PHRS budget`);
kv("quota remaining", `${formatEther(qFinal.remaining)} PHRS (< one op's maxCost ${formatEther(maxCost)} PHRS)`);
kv("account balance", `${formatEther(finalBal)} PHRS (never funded, start to finish)`);
kv("over-quota op", rejected ? "REJECTED at EntryPoint validation ✓" : "NOT REJECTED ✗");
writeFileSync(
  new URL("./demo-result.json", import.meta.url).pathname,
  JSON.stringify({ account, owner: demoOwner.address, posts, rejected, boardPosts: Number(boardCount), opMaxCostWei: maxCost.toString(), lastOp: "last-op.json" }, null, 2),
);
console.log(rejected ? "\nDEMO RESULT: PASS — activate once, run gasless, quota enforced on-chain." : "\nDEMO RESULT: FAIL — over-quota op was not rejected.");
process.exit(rejected ? 0 : 1);
