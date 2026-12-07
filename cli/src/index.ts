#!/usr/bin/env tsx
/**
 * Preflight Guard — off-chain twin of SponsorshipPolicy.willPay for the
 * Pharos Gasless sponsorship system (Atlantic Testnet, chain 688689).
 *
 *   guard check   --user 0x... [--gas-cost <wei>]
 *   guard dry-run --userop ./userop.json [--from 0x...]
 *   guard monitor [--from-block <n>] [--timeout <sec>]
 *   guard hash    --userop ./userop.json
 *
 * Env: PHAROS_RPC (default https://atlantic.dplabs-internal.com),
 *      PHAROS_CHAIN_ID, DEPLOYMENTS (path to a deployments JSON,
 *      e.g. ../deployments/local.json for an anvil demo),
 *      POLICY / PAYMASTER / BOARD (or a deployments file).
 */
import { readFileSync } from "node:fs";
import {
  createPublicClient,
  http,
  defineChain,
  formatEther,
  parseEther,
  type Hex,
  type Address,
} from "viem";
import {
  CHAIN_ID,
  ATLANTIC_RPC,
  ATLANTIC_EXPLORER,
  ENTRYPOINT_ADDRESS,
  POLICY_ADDRESS,
  PAYMASTER_ADDRESS,
} from "./config.js";
import { policyAbi, paymasterAbi, entryPointAbi } from "./abi.js";
import { getUserOperationHash, type PackedUserOperation } from "./hash.js";

const chain = defineChain({
  id: CHAIN_ID,
  name: CHAIN_ID === 688689 ? "Pharos Atlantic Testnet" : `Pharos Gasless local (chain ${CHAIN_ID})`,
  nativeCurrency: { name: "PHRS", symbol: "PHRS", decimals: 18 },
  rpcUrls: { default: { http: [ATLANTIC_RPC] } },
  blockExplorers: { default: { name: "PharosScan", url: ATLANTIC_EXPLORER } },
});

const client = createPublicClient({ chain, transport: http(ATLANTIC_RPC) });

function arg(name: string, fallback = ""): string {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function requirePolicy(): Address {
  if (!POLICY_ADDRESS) {
    console.error("No policy address: deploy first (see ../deployments/atlantic.json) or set POLICY env.");
    process.exit(2);
  }
  return POLICY_ADDRESS as Address;
}

function loadUserOp(path: string): PackedUserOperation {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  return {
    sender: raw.sender as Hex,
    nonce: BigInt(raw.nonce),
    initCode: (raw.initCode ?? "0x") as Hex,
    callData: (raw.callData ?? "0x") as Hex,
    accountGasLimits: raw.accountGasLimits as Hex,
    preVerificationGas: BigInt(raw.preVerificationGas),
    gasFees: raw.gasFees as Hex,
    paymasterAndData: (raw.paymasterAndData ?? "0x") as Hex,
    signature: (raw.signature ?? "0x") as Hex,
  };
}

async function cmdCheck() {
  const user = arg("--user");
  if (!user) {
    console.error("Usage: guard check --user 0x... [--gas-cost <wei>]");
    process.exit(2);
  }
  const gasCost = BigInt(arg("--gas-cost", parseEther("0.001").toString()));
  const policy = requirePolicy();

  const [ok, reason] = (await client.readContract({
    address: policy,
    abi: policyAbi,
    functionName: "willPay",
    args: [user as Address, gasCost],
  })) as [boolean, string];

  const q = (await client.readContract({
    address: policy,
    abi: policyAbi,
    functionName: "quotaOf",
    args: [user as Address],
  })) as {
    totalBudget: bigint;
    perOpCap: bigint;
    spent: bigint;
    remaining: bigint;
    windowSeconds: bigint;
    windowEndsAt: bigint;
    activated: boolean;
  };

  console.log(`user        : ${user}`);
  console.log(`activated   : ${q.activated}`);
  console.log(`quota       : ${formatEther(q.totalBudget)} PHRS total, ${formatEther(q.perOpCap)} PHRS/op`);
  console.log(`spent       : ${formatEther(q.spent)} PHRS`);
  console.log(`remaining   : ${formatEther(q.remaining)} PHRS`);
  if (q.windowSeconds > 0n) {
    console.log(
      `window      : ${q.windowSeconds}s${q.activated ? ` (ends at unix ${q.windowEndsAt})` : ""}`,
    );
  }
  console.log(`gas cost    : ${formatEther(gasCost)} PHRS`);
  console.log(ok ? `verdict     : ALLOW` : `verdict     : DENY (${reason})`);
  if (PAYMASTER_ADDRESS) {
    const deposit = (await client.readContract({
      address: PAYMASTER_ADDRESS as Address,
      abi: paymasterAbi,
      functionName: "getDeposit",
    })) as bigint;
    console.log(`paymaster   : ${PAYMASTER_ADDRESS} (deposit ${formatEther(deposit)} PHRS)`);
  }
  process.exit(ok ? 0 : 1);
}

async function cmdHash() {
  const op = loadUserOp(arg("--userop"));
  const hash = getUserOperationHash(op, ENTRYPOINT_ADDRESS as Hex, CHAIN_ID);
  console.log(`userOpHash  : ${hash}`);
  // Cross-check against the EntryPoint itself when reachable.
  try {
    const onChain = (await client.readContract({
      address: ENTRYPOINT_ADDRESS as Address,
      abi: entryPointAbi,
      functionName: "getUserOpHash",
      args: [op as never],
    })) as Hex;
    console.log(`on-chain    : ${onChain}`);
    console.log(`match       : ${onChain.toLowerCase() === hash.toLowerCase() ? "YES" : "NO"}`);
  } catch (e) {
    console.log(`on-chain    : (unreachable: ${(e as Error).message.split("\n")[0]})`);
  }
}

async function cmdDryRun() {
  const op = loadUserOp(arg("--userop"));
  const from = (arg("--from", "0x0000000000000000000000000000000000000001") as Address) as Address;
  const hash = getUserOperationHash(op, ENTRYPOINT_ADDRESS as Hex, CHAIN_ID);
  console.log(`userOpHash  : ${hash}`);
  console.log(`sender      : ${op.sender}`);
  try {
    await client.simulateContract({
      address: ENTRYPOINT_ADDRESS as Address,
      abi: entryPointAbi,
      functionName: "handleOps",
      args: [[op as never], from],
      account: from,
    });
    console.log(`verdict     : ALLOW — handleOps simulation succeeded`);
    process.exit(0);
  } catch (e) {
    const msg = (e as Error).message.split("\n")[0];
    console.log(`verdict     : DENY — simulation reverted: ${msg}`);
    process.exit(1);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fmtLog(source: string, l: { blockNumber?: bigint | null; eventName?: string; args?: Record<string, unknown> }) {
  const ts = new Date().toISOString();
  const a = l.args ?? {};
  const block = l.blockNumber != null ? ` block=${l.blockNumber}` : "";
  switch (l.eventName) {
    case "Activated":
      return `[${ts}]${block} Activated user=${a.user}`;
    case "QuotaDebited":
      return `[${ts}]${block} QuotaDebited user=${a.user} amount=${formatEther((a.amount as bigint) ?? 0n)} PHRS remaining=${formatEther((a.remaining as bigint) ?? 0n)} PHRS`;
    case "QuotaExhausted":
      return `[${ts}]${block} QuotaExhausted user=${a.user} attempted=${formatEther((a.attempted as bigint) ?? 0n)} PHRS remaining=${formatEther((a.remaining as bigint) ?? 0n)} PHRS`;
    case "Sponsored":
      return `[${ts}]${block} Sponsored user=${a.user} actualGas=${formatEther((a.actualGasCost as bigint) ?? 0n)} PHRS remaining=${formatEther((a.remaining as bigint) ?? 0n)} PHRS (${source})`;
    default:
      return `[${ts}]${block} ${l.eventName} (${source})`;
  }
}

async function cmdMonitor() {
  const policy = requirePolicy();
  const timeoutSec = Number(arg("--timeout", "0"));
  const fromArg = arg("--from-block", "");
  const startBlock = fromArg ? BigInt(fromArg) : await client.getBlockNumber();
  console.log(
    `Monitoring quota events (policy ${policy}${PAYMASTER_ADDRESS ? `, paymaster ${PAYMASTER_ADDRESS}` : ""}) from block ${startBlock}` +
      (timeoutSec > 0 ? ` for ${timeoutSec}s.` : " — Ctrl+C to stop."),
  );
  let last = startBlock - 1n;
  const deadline = timeoutSec > 0 ? Date.now() + timeoutSec * 1000 : Number.POSITIVE_INFINITY;
  for (;;) {
    const head = await client.getBlockNumber();
    if (head > last) {
      const from = last + 1n;
      const policyLogs = await client.getContractEvents({
        address: policy,
        abi: policyAbi,
        fromBlock: from,
        toBlock: head,
      });
      const lines: { block: bigint; idx: number; text: string }[] = policyLogs.map((l) => ({
        block: l.blockNumber ?? 0n,
        idx: l.logIndex ?? 0,
        text: fmtLog("policy", l as never),
      }));
      if (PAYMASTER_ADDRESS) {
        const pmLogs = await client.getContractEvents({
          address: PAYMASTER_ADDRESS as Address,
          abi: paymasterAbi,
          fromBlock: from,
          toBlock: head,
        });
        pmLogs
          .filter((l) => l.eventName === "Sponsored" || l.eventName === "ActivationSponsored")
          .forEach((l) =>
            lines.push({
              block: l.blockNumber ?? 0n,
              idx: l.logIndex ?? 0,
              text:
                l.eventName === "ActivationSponsored"
                  ? `[${new Date().toISOString()}] block=${l.blockNumber} ActivationSponsored user=${(l.args as { user?: string }).user} (paymaster)`
                  : fmtLog("paymaster", l as never),
            }),
          );
      }
      lines
        .sort((x, y) => (x.block === y.block ? x.idx - y.idx : x.block < y.block ? -1 : 1))
        .forEach((l) => console.log(l.text));
      last = head;
    }
    if (Date.now() >= deadline) break;
    await sleep(1000);
  }
  console.log("Monitor stopped.");
}

async function main() {
  const cmd = process.argv[2];
  switch (cmd) {
    case "check":
      await cmdCheck();
      break;
    case "hash":
      await cmdHash();
      break;
    case "dry-run":
      await cmdDryRun();
      break;
    case "monitor":
      await cmdMonitor();
      break;
    default:
      console.log(
        "Pharos Gasless — Preflight Guard\n\n" +
          "  guard check   --user 0x... [--gas-cost <wei>]        willPay + quota verdict\n" +
          "  guard dry-run --userop ./userop.json                 simulate handleOps (eth_call)\n" +
          "  guard monitor [--from-block <n>] [--timeout <sec>]   stream quota events\n" +
          "  guard hash    --userop ./userop.json                 compute + verify userOpHash\n",
      );
      process.exit(cmd ? 2 : 0);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
