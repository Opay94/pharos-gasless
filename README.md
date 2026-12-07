# Pharos Gasless — Quota-Protected Sponsorship Tool

A reusable gas sponsorship system for **Pharos Atlantic Testnet** (chain ID
688689), built for the "Build Gasless on Pharos" developer challenge
(@pharos_network, Dec 2026): **activate once, run gasless afterwards** — with
per-user quota protection enforced and proven on-chain.

Full on-chain proof: [SUBMISSION_PROOF.md](./SUBMISSION_PROOF.md)
(also in [docs/ATLANTIC-PROOF.md](./docs/ATLANTIC-PROOF.md)).

## Architecture

```
┌────────────────┐   willPay(sender, op)    ┌──────────────────────┐
│ Preflight      │ ───────────────────────▶ │ SponsorshipPolicy    │
│ Guard CLI      │   dry-run handleOps      │ (policy contract)    │
│ (cli/)         │                          │  · activate() once   │
└────────────────┘                          │  · per-user quota    │
                                            │  · willPay() view    │
┌────────────────┐   UserOps (0 PHRS       └─────────▲────────────┘
│ Gasless App    │   in wallet)                      │ consulted in
│ (app/)         │                                   │ validation
└───────┬────────┘                          ┌────────┴─────────────┐
        │  signed UserOp                    │ QuotaPaymaster       │
        ▼                                   │ (ERC-4337 v0.7)      │
┌────────────────┐   handleOps   ┌─────────▶│  · postOp charges    │
│ Bundler        │ ───────────── │          │    actual gas to     │
│ (self-hosted / │               │          │    user quota        │
│ relayer fallback)              │          └────────┬─────────────┘
└────────────────┘               │                   │
                                 │        ┌──────────▼─────────────┐
                                 └───────▶│ EntryPoint v0.7        │
                                          │ 0x0000000071727De22E…  │
                                          └──────────┬─────────────┘
                                                     │ executes
                                          ┌──────────▼─────────────┐
                                          │ GaslessBoard (demo app │
                                          │ contract — message     │
                                          │ board / counter)       │
                                          └────────────────────────┘
```

### Components

| Dir | Component | What it does |
|---|---|---|
| `contracts/` | **SponsorshipPolicy** | The "willPay Policy Contract": one-time `activate()` registry; per-user quota (total sponsored-gas budget, per-op cap, optional window); `willPay()` decision view; owner-managed config. Single source of truth. |
| `contracts/` | **QuotaPaymaster** | ERC-4337 v0.7 paymaster (eth-infinitism `BasePaymaster` base). Validation defers to `SponsorshipPolicy.willPay`; `postOp` debits actual gas cost from the user's quota and emits accounting events. Funded via EntryPoint deposit. |
| `contracts/` | **GaslessBoard** | Minimal demo target contract (post a message / bump a counter) so gasless actions are visible on the explorer. |
| `cli/` | **Preflight Guard / Monitor** | TypeScript CLI: for a user/draft UserOp, calls `willPay` + quota views, dry-runs `EntryPoint.handleOps` via `eth_call`, prints ALLOW/DENY + reason + remaining quota. Monitor mode streams quota-usage events. |
| `app/` | **Minimal Gasless App** | Small web app (or CLI agent): connect a fresh 0-PHRS wallet → one-time activation → repeated gasless GaslessBoard actions, balance stays 0. |
| `scripts/` | Deploy + proof scripts | Foundry deploy scripts; the scripted **quota-proof sequence** (see below); bundler/relayer runner. |

### Key design decisions

- **Canonical EntryPoint v0.7** on Atlantic:
  `0x0000000071727De22E5E9d8BAf0edAc6f37da032` (SenderCreator
  `0xEFC2c1444eBCC4Db75e7613d20C6a62fF67A167C`). No custom EntryPoint.
- **Quota lives on-chain, in the policy contract** — not in an off-chain
  paymaster service — so protection is provable from explorer data alone.
- **Charge actuals, not estimates:** quota is debited in `postOp` with the
  real gas cost reported by the EntryPoint.
- **All external addresses are config** (env / deploy config).
- **Bundler:** self-hosted open-source bundler (Skandha/Stackup) against the
  Atlantic RPC; documented fallback is direct `handleOps` submission from a
  relayer EOA (quota enforcement is identical — it happens in EntryPoint
  validation, not in the bundler). See [docs/bundler.md](./docs/bundler.md).

### The on-chain quota proof (centerpiece of the submission)

Scripted sequence with a fresh smart account holding **0 PHRS**:

1. `activate()` — one-time activation (sponsored; the account is deployed via
   initCode in the same op).
2. Several sponsored UserOps against GaslessBoard — all succeed, gas paid by
   QuotaPaymaster; account balance remains 0 PHRS; quota balance decreases by
   the actual gas cost each time (events on the explorer).
3. One more UserOp that would exceed the remaining quota — **rejected in
   EntryPoint validation** (`QuotaRejected "exceeds total quota"`); failure
   captured with tx/event evidence.
4. Every step linked on https://atlantic.pharosscan.xyz; the same assertions
   also run as Foundry tests.

Executed live on Atlantic on 2026-12-07: sponsored activation, **8 sponsored
posts** (quota spent 0.0019027712 of the 0.003276 PHRS budget), then the
over-quota rejection. Full record with every tx hash:
[SUBMISSION_PROOF.md](./SUBMISSION_PROOF.md); machine-readable record:
`scripts/proof.json`.

## Deployed contracts (Atlantic, 2026-12-07)

| Contract | Address |
|---|---|
| SponsorshipPolicy | `0x7f819A92f4440FB03Eb637004F55D4D9c6841149` |
| QuotaPaymaster | `0xEA32344412b4336Fc28Fa8a48012388630EA5324` |
| GaslessBoard | `0xe152fBD88A64C63076CdBeb05030Aa11bD0Bb1ef` |
| SimpleAccountFactory | `0x9DAeaDbb3745097AD8Dfa3DD80650d795751e7B0` |
| EntryPoint v0.7 (canonical) | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` |

Deployment manifest: `deployments/atlantic.json`.

## Setup

Prerequisites: [Foundry](https://book.getfoundry.sh/) (forge 1.x) and
Node.js 18+.

### Contracts

The Solidity dependencies are **not vendored** in this repo. Fetch them into
`contracts/lib/` with `forge install` (versions used for the Atlantic
deployment):

```bash
cd contracts
forge install foundry-rs/forge-std@v1.17.0
forge install OpenZeppelin/openzeppelin-contracts@v5.0.2
forge install eth-infinitism/account-abstraction@v0.7.0
forge build
forge test        # 8/8 passing
```

(Equivalently, add them as git submodules at the same tags — the directory
names under `lib/` must be `forge-std`, `openzeppelin-contracts`, and
`account-abstraction`, matching `contracts/remappings.txt`.)

### CLI, app, and scripts

```bash
cd cli && npm install     # Preflight Guard CLI (see cli/README.md)
cd ../app && npm install  # minimal gasless app demo (see app/README.md)
cd ../scripts && npm install
```

### Keys / environment

**This repo contains no private keys or `.env` files.** Scripts read keys
from environment variables at run time:

- `DEPLOYER_PRIVATE_KEY` — deploy/proof scripts (`contracts/script/*.s.sol`,
  `scripts/proof-sequence.mjs`)
- `RELAYER_PRIVATE_KEY` — relayer fallback (`scripts/relay-userop.mjs`,
  `app/demo.mjs`)

Local runs (`scripts/run-local.sh`, against anvil) use the well-known public
Anvil dev account #0 key — local only, never use it on a live network.

### Local end-to-end demo

```bash
scripts/run-local.sh
```

Spins up anvil + a local EntryPoint + the full system, then runs the Guard
checks and the app demo. Transcript: [docs/LOCAL-DEMO.md](./docs/LOCAL-DEMO.md).

## Network quick reference

| | |
|---|---|
| Network | Pharos Atlantic Testnet |
| Chain ID | 688689 |
| RPC | https://atlantic.dplabs-internal.com |
| Explorer | https://atlantic.pharosscan.xyz |
| Gas token | PHRS (testnet) |
| EntryPoint v0.7 | 0x0000000071727De22E5E9d8BAf0edAc6f37da032 |

Note: the Atlantic portal RPC rejects EIP-1898 `{blockHash}` block
identifiers used by Foundry's fork backend; the Atlantic deployment was run
through a small local translating proxy (details in
[docs/ATLANTIC-PROOF.md](./docs/ATLANTIC-PROOF.md)).

## Status

**Built, deployed, and proven on-chain (2026-12-07).** All three challenge
components are implemented and verified end-to-end locally, the contracts
are live on Atlantic, and the on-chain quota-proof sequence has been run
live:

- ✅ Contracts: `SponsorshipPolicy`, `QuotaPaymaster`, `GaslessBoard`
  (`contracts/src/`) — compile clean.
- ✅ Foundry tests: **8/8 passing** (`forge test`) — the full proof
  sequence as tests: sponsored activation of a 0-PHRS account, sponsored
  posts with on-chain quota debit, over-quota rejection at validation,
  per-op-cap rejection, quota depletion then rejection.
- ✅ Preflight Guard CLI (`cli/`, TypeScript + viem): `check`, `dry-run`,
  `monitor`, `hash`. The v0.7 UserOp-hash implementation is verified
  byte-for-byte against `EntryPoint.getUserOpHash`.
- ✅ Minimal gasless app (`app/`): script demo + static web page.
- ✅ Local end-to-end run — PASS (`scripts/run-local.sh`); transcript in
  [docs/LOCAL-DEMO.md](./docs/LOCAL-DEMO.md).
- ✅ Deployed to Atlantic (2026-12-07) with a 0.004 PHRS paymaster
  EntryPoint deposit; on-chain quota proof DONE (see above).
