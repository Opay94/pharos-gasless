// Minimal gasless app — Pharos Atlantic Testnet (chain 688689).
// Builds ERC-4337 v0.7 UserOps for a SimpleAccount, signs them with the
// connected EOA (the account owner), and submits them to a bundler URL.
// No PHRS is ever needed in the smart account: activation and posts are
// sponsored by QuotaPaymaster under the on-chain quota in SponsorshipPolicy.
import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  defineChain,
  keccak256,
  encodeAbiParameters,
  encodeFunctionData,
  formatEther,
  parseEther,
} from "viem";

// ---- config: replace with deployed addresses (or load from deployments/atlantic.json) ----
const CONFIG = {
  rpc: "https://atlantic.dplabs-internal.com",
  explorer: "https://atlantic.pharosscan.xyz",
  chainId: 688689,
  entryPoint: "0x0000000071727De22E5E9d8BAf0edAc6f37da032",
  factory: "0x0000000000000000000000000000000000000000", // TODO: set after deploy
  policy: "0x0000000000000000000000000000000000000000", // TODO: set after deploy
  paymaster: "0x0000000000000000000000000000000000000000", // TODO: set after deploy
  board: "0x0000000000000000000000000000000000000000", // TODO: set after deploy
};

const atlantic = defineChain({
  id: CONFIG.chainId,
  name: "Pharos Atlantic Testnet",
  nativeCurrency: { name: "PHRS", symbol: "PHRS", decimals: 18 },
  rpcUrls: { default: { http: [CONFIG.rpc] } },
  blockExplorers: { default: { name: "PharosScan", url: CONFIG.explorer } },
});

const publicClient = createPublicClient({ chain: atlantic, transport: http(CONFIG.rpc) });

const entryPointAbi = [
  { type: "function", name: "getNonce", stateMutability: "view",
    inputs: [{ name: "sender", type: "address" }, { name: "key", type: "uint192" }],
    outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "getUserOpHash", stateMutability: "view",
    inputs: [{ name: "userOp", type: "tuple", components: [
      { name: "sender", type: "address" }, { name: "nonce", type: "uint256" },
      { name: "initCode", type: "bytes" }, { name: "callData", type: "bytes" },
      { name: "accountGasLimits", type: "bytes32" }, { name: "preVerificationGas", type: "uint256" },
      { name: "gasFees", type: "bytes32" }, { name: "paymasterAndData", type: "bytes" },
      { name: "signature", type: "bytes" } ] }],
    outputs: [{ name: "", type: "bytes32" }] },
];
const factoryAbi = [
  { type: "function", name: "getAddress", stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }, { name: "salt", type: "uint256" }],
    outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "createAccount", stateMutability: "nonpayable",
    inputs: [{ name: "owner", type: "address" }, { name: "salt", type: "uint256" }],
    outputs: [{ name: "", type: "address" }] },
];
const policyAbi = [
  { type: "function", name: "activate", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "function", name: "activated", stateMutability: "view",
    inputs: [{ name: "user", type: "address" }], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "quotaOf", stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "", type: "tuple", components: [
      { name: "totalBudget", type: "uint256" }, { name: "perOpCap", type: "uint256" },
      { name: "spent", type: "uint256" }, { name: "remaining", type: "uint256" },
      { name: "windowSeconds", type: "uint64" }, { name: "windowEndsAt", type: "uint64" },
      { name: "activated", type: "bool" } ] }] },
];
const boardAbi = [
  { type: "function", name: "post", stateMutability: "nonpayable",
    inputs: [{ name: "message", type: "string" }], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "count", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
];

const $ = (id) => document.getElementById(id);
const logEl = $("log");
function log(msg) { logEl.textContent += msg + "\n"; logEl.scrollTop = logEl.scrollHeight; }

let walletClient, eoa, account, deployed = false;
let lastUserOp = null;

// v0.7 packing helpers
const packAccountGasLimits = (v, c) => `0x${((v << 128n) | c).toString(16).padStart(64, "0")}`;
const packGasFees = (p, f) => `0x${((p << 128n) | f).toString(16).padStart(64, "0")}`;
const packPaymasterAndData = (pm, v, p) =>
  `${pm}${v.toString(16).padStart(32, "0")}${p.toString(16).padStart(32, "0")}`;

async function buildUserOp(callData, initCode = "0x") {
  const nonce = await publicClient.readContract({
    address: CONFIG.entryPoint, abi: entryPointAbi, functionName: "getNonce", args: [account, 0n],
  });
  const maxFee = 1000000000n; // 1 gwei
  const op = {
    sender: account,
    nonce,
    initCode,
    callData,
    accountGasLimits: packAccountGasLimits(400000n, 300000n),
    preVerificationGas: 100000n,
    gasFees: packGasFees(maxFee, maxFee),
    paymasterAndData: packPaymasterAndData(CONFIG.paymaster, 100000n, 100000n),
    signature: "0x",
  };
  const userOpHash = await publicClient.readContract({
    address: CONFIG.entryPoint, abi: entryPointAbi, functionName: "getUserOpHash", args: [op],
  });
  // SimpleAccount (v0.7) validates ECDSA over the EIP-191 signed-message hash.
  const signature = await walletClient.signMessage({ account: eoa, message: { raw: userOpHash } });
  return { ...op, signature, userOpHash };
}

async function submitUserOp(op) {
  lastUserOp = op;
  $("copyOp").disabled = false;
  const bundler = $("bundlerUrl").value.trim();
  if (!bundler) {
    log("No bundler URL set. Signed UserOp ready — copy it and run:");
    log("  npx tsx scripts/relay-userop.mjs <userop.json>");
    return null;
  }
  const res = await fetch(bundler, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "eth_sendUserOperation",
      params: [op, CONFIG.entryPoint],
    }),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message);
  log(`UserOp submitted: ${json.result}`);
  return json.result;
}

async function refresh() {
  const [eoaBal, acctBal, quota, count, isActivated] = await Promise.all([
    publicClient.getBalance({ address: eoa }),
    publicClient.getBalance({ address: account }),
    publicClient.readContract({ address: CONFIG.policy, abi: policyAbi, functionName: "quotaOf", args: [account] }),
    publicClient.readContract({ address: CONFIG.board, abi: boardAbi, functionName: "count" }),
    publicClient.readContract({ address: CONFIG.policy, abi: policyAbi, functionName: "activated", args: [account] }),
  ]);
  $("eoaBal").textContent = `${formatEther(eoaBal)} PHRS`;
  $("acctBal").textContent = `${formatEther(acctBal)} PHRS`;
  $("quota").textContent = `activated=${isActivated} spent=${formatEther(quota.spent)} / ${formatEther(quota.totalBudget)} PHRS, remaining=${formatEther(quota.remaining)} PHRS`;
  $("boardCount").textContent = String(count);
  $("activate").disabled = isActivated;
  $("post").disabled = !isActivated;
  $("activateStatus").textContent = isActivated ? "Activated ✓ — account is gasless now." : "";
}

$("connect").onclick = async () => {
  try {
    if (!window.ethereum) { log("No injected wallet found."); return; }
    walletClient = createWalletClient({ chain: atlantic, transport: custom(window.ethereum) });
    [eoa] = await walletClient.requestAddresses();
    account = await publicClient.readContract({
      address: CONFIG.factory, abi: factoryAbi, functionName: "getAddress", args: [eoa, 0n],
    });
    deployed = (await publicClient.getCode({ address: account })) !== undefined &&
      (await publicClient.getCode({ address: account })) !== "0x";
    $("eoa").textContent = eoa;
    $("account").textContent = account;
    log(`Connected. Account ${deployed ? "already deployed" : "counterfactual (not deployed yet)"}.`);
    await refresh();
  } catch (e) { log(`Connect failed: ${e.message}`); }
};

$("activate").onclick = async () => {
  try {
    const initCode = deployed ? "0x" : CONFIG.factory + encodeFunctionData({
      abi: factoryAbi, functionName: "createAccount", args: [eoa, 0n],
    }).slice(2);
    const callData = encodeFunctionData({
      abi: [{ type: "function", name: "execute", stateMutability: "nonpayable",
        inputs: [{ name: "dest", type: "address" }, { name: "value", type: "uint256" }, { name: "func", type: "bytes" }],
        outputs: [] }],
      functionName: "execute",
      args: [CONFIG.policy, 0n, encodeFunctionData({ abi: policyAbi, functionName: "activate" })],
    });
    const op = await buildUserOp(callData, initCode);
    log(`Activation UserOp hash: ${op.userOpHash}`);
    const id = await submitUserOp(op);
    if (id) log(`Activation submitted via bundler: ${id}`);
    await refresh();
  } catch (e) { log(`Activate failed: ${e.message}`); }
};

$("post").onclick = async () => {
  try {
    const message = $("message").value || "hello";
    const callData = encodeFunctionData({
      abi: [{ type: "function", name: "execute", stateMutability: "nonpayable",
        inputs: [{ name: "dest", type: "address" }, { name: "value", type: "uint256" }, { name: "func", type: "bytes" }],
        outputs: [] }],
      functionName: "execute",
      args: [CONFIG.board, 0n, encodeFunctionData({ abi: boardAbi, functionName: "post", args: [message] })],
    });
    const op = await buildUserOp(callData);
    log(`Post UserOp hash: ${op.userOpHash}`);
    const id = await submitUserOp(op);
    if (id) log(`Post submitted via bundler: ${id}`);
    await refresh();
  } catch (e) { log(`Post failed: ${e.message}`); }
};

$("copyOp").onclick = async () => {
  if (!lastUserOp) return;
  await navigator.clipboard.writeText(JSON.stringify(lastUserOp, (k, v) => typeof v === "bigint" ? v.toString() : v, 2));
  log("Signed UserOp JSON copied to clipboard.");
};
