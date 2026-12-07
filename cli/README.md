# Preflight Guard — off-chain twin of `SponsorshipPolicy.willPay`

TypeScript + viem CLI (Atlantic Testnet, chain 688689). It reads the same
on-chain policy the paymaster enforces, so its verdict can never disagree
with the chain.

## Install

```sh
cd cli && npm install
```

## Usage

```sh
# Will the sponsor pay for this user's next op? (default gas cost: 0.001 PHRS)
npx tsx src/index.ts check --user 0x... [--gas-cost <wei>]

# Simulate a full UserOp through EntryPoint.handleOps (eth_call)
npx tsx src/index.ts dry-run --userop ./examples/sample-userop.json

# Compute a UserOp hash and cross-check it against the EntryPoint
npx tsx src/index.ts hash --userop ./examples/sample-userop.json

# Stream quota events live (Activated, QuotaDebited, QuotaExhausted,
# plus the paymaster's Sponsored / ActivationSponsored)
npx tsx src/index.ts monitor [--from-block <n>] [--timeout <sec>]
```

Env: `PHAROS_RPC` (default `https://atlantic.dplabs-internal.com`),
`PHAROS_CHAIN_ID`, `DEPLOYMENTS` (path to a deployments JSON),
`POLICY` / `PAYMASTER` / `BOARD`, or `../deployments/atlantic.json`
(written by the deploy script).

## Local demo (anvil)

The same commands run against a local deployment — no code changes,
addresses and chain are config:

```sh
DEPLOYMENTS=../deployments/local.json PHAROS_RPC=http://127.0.0.1:8545 \
  npx tsx src/index.ts check --user 0x...
```

See `../docs/LOCAL-DEMO.md` for a full captured run
(`bash ../scripts/run-local.sh` reproduces it).

## Exit codes

`check` and `dry-run` exit 0 on ALLOW, 1 on DENY — so they can gate a
CI step or an agent loop.

## Verified

The v0.7 `getUserOperationHash` implementation in `src/hash.ts` was
verified byte-for-byte against `EntryPoint.getUserOpHash` in forge
(`contracts/test/HashCheck.t.sol`): identical hash for the same UserOp.
