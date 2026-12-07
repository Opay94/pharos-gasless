import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

export const ATLANTIC_CHAIN_ID = 688689;
export const ATLANTIC_RPC = process.env.PHAROS_RPC ?? "https://atlantic.dplabs-internal.com";
export const ATLANTIC_EXPLORER = "https://atlantic.pharosscan.xyz";
export const ENTRYPOINT_V07 = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";

export interface Deployment {
  network?: string;
  chainId?: number;
  entryPoint?: string;
  sponsorshipPolicy?: string;
  quotaPaymaster?: string;
  gaslessBoard?: string;
  simpleAccountFactory?: string;
}

/**
 * Load deployed addresses. Resolution order:
 *   1. $DEPLOYMENTS (explicit path, e.g. ../deployments/local.json)
 *   2. ../deployments/atlantic.json, then ../deployments/local.json
 *   3. env vars (POLICY / PAYMASTER / BOARD / ENTRYPOINT)
 */
export function loadDeployment(): Deployment {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates: string[] = [];
  if (process.env.DEPLOYMENTS) candidates.push(resolve(process.env.DEPLOYMENTS));
  candidates.push(
    join(here, "..", "..", "deployments", "atlantic.json"),
    join(here, "..", "..", "deployments", "local.json"),
    join(here, "..", "deployments", "atlantic.json"),
    join(here, "..", "deployments", "local.json"),
  );
  for (const p of candidates) {
    if (existsSync(p)) {
      try {
        return JSON.parse(readFileSync(p, "utf8")) as Deployment;
      } catch {
        /* fall through */
      }
    }
  }
  return {
    entryPoint: process.env.ENTRYPOINT,
    sponsorshipPolicy: process.env.POLICY,
    quotaPaymaster: process.env.PAYMASTER,
    gaslessBoard: process.env.BOARD,
  };
}

export const deployment = loadDeployment();
export const POLICY_ADDRESS = deployment.sponsorshipPolicy ?? process.env.POLICY ?? "";
export const PAYMASTER_ADDRESS = deployment.quotaPaymaster ?? process.env.PAYMASTER ?? "";
export const BOARD_ADDRESS = deployment.gaslessBoard ?? process.env.BOARD ?? "";
export const ENTRYPOINT_ADDRESS = deployment.entryPoint ?? ENTRYPOINT_V07;
/** Chain the RPC/deployment lives on: $PHAROS_CHAIN_ID > deployments file > Atlantic. */
export const CHAIN_ID = Number(
  process.env.PHAROS_CHAIN_ID ?? deployment.chainId ?? ATLANTIC_CHAIN_ID,
);
