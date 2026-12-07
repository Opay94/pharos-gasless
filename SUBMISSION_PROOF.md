# Atlantic Testnet — Deployment Record & Quota Proof

Network: **Pharos Atlantic Testnet** (chain ID 688689) · Explorer:
https://atlantic.pharosscan.xyz · Canonical EntryPoint v0.7:
`0x0000000071727De22E5E9d8BAf0edAc6f37da032`

## Deployment — DONE (2026-12-07)

Deployed with `contracts/script/Deploy.s.sol` from the project deployer
`0x1CFB00b3aCb2467836E4Db29835A8a1794829Ad3` (testnet-only wallet).
Machine-readable manifest: [`deployments/atlantic.json`](../deployments/atlantic.json).

| Contract | Address |
|---|---|
| SponsorshipPolicy (willPay policy) | `0x7f819A92f4440FB03Eb637004F55D4D9c6841149` |
| QuotaPaymaster | `0xEA32344412b4336Fc28Fa8a48012388630EA5324` |
| GaslessBoard | `0xe152fBD88A64C63076CdBeb05030Aa11bD0Bb1ef` |
| SimpleAccountFactory | `0x9DAeaDbb3745097AD8Dfa3DD80650d795751e7B0` |
| SimpleAccount implementation (by factory) | `0x9A9fb610261C792EaDE1A2146E407Dff24d4B9D6` |

Policy defaults: total budget **0.003276 PHRS** per user, per-op cap
**0.0078 PHRS**, window 0 (no expiry). Paymaster EntryPoint deposit:
**0.004 PHRS**. Wiring verified on-chain after deployment:
`policy.paymaster == QuotaPaymaster`, `paymaster.policy == SponsorshipPolicy`.

### Deployment transactions

| # | Tx | Gas used | Explorer |
|---|---|---|---|
| 1 | Create SponsorshipPolicy | 860,036 | https://atlantic.pharosscan.xyz/tx/0xdf49e2af142f530054a07841ce614a4350f339aa3adce5126cd6fbdf2f763c1e |
| 2 | Create QuotaPaymaster | 999,724 | https://atlantic.pharosscan.xyz/tx/0x55a366edc3dcd38b8c2c9ac45f18d28db8cec9ceabb31fabe80b28cbfdf83780 |
| 3 | Create GaslessBoard | 360,978 | https://atlantic.pharosscan.xyz/tx/0xd527b496a73b61d30b3e6c8c247f4676a7ced646f5ba5c3f461755b010a05e8e |
| 4 | Create SimpleAccountFactory | 1,804,805 | https://atlantic.pharosscan.xyz/tx/0x5c7a1c39b22c6467916f5d1b57e46af4fb050b3e2ef66dc494c0fc9c571f4fc8 |
| 5 | `policy.setPaymaster(paymaster)` | 47,292 | https://atlantic.pharosscan.xyz/tx/0x9c026eda7b4a014d41bfa1fb719f1394e56ba423b1b4b3414f054e97425c46e6 |
| 6 | `paymaster.deposit{value: 0.004 PHRS}()` | 54,990 | https://atlantic.pharosscan.xyz/tx/0xa42fd3154a28f2ca1823e3ae69bdc8034cdd6a2a45d35985f315f0759076c27a |

Total deployment gas: **4,127,825** (≈ 0.004128 PHRS at the chain's 1 gwei
base fee). Deployer balance: **0.01 PHRS → 0.001872 PHRS** after deployment
(0.004128 gas + 0.004 deposit). Note: pre-deployment estimates in
[FUNDING.md](../FUNDING.md) understated factory deployment — its constructor
also deploys the SimpleAccount implementation.

### RPC quirk (operational note)

The Atlantic portal RPC (`portal/1.0.0`) **rejects EIP-1898 object block
identifiers** (`{"blockHash": …}` → `PARAM_VERIFY_ERROR: failed to parse
block hash or number`), which Foundry's fork backend uses. Deployments were
therefore run through a local translating proxy that resolves
`{blockHash}` params to block numbers (script: `/tmp/rpc-proxy.mjs` in the
build environment; recreate if needed). The viem-based proof script uses
`latest` tags only and talks to the RPC directly. Also note
`eth_gasPrice` returns 10 gwei while the actual base fee is pinned at the
1 gwei floor — fee logic must not trust `eth_gasPrice` (see proof script).

## On-chain quota proof — DONE ✅ (2026-12-07)

Run with `scripts/proof-sequence.mjs` against the live Atlantic deployment
after the deployer was topped up to 0.031872 PHRS (faucet + a transfer from
the user's own wallet). Machine-readable record: `scripts/proof.json`.
An earlier full pass (same sequence, demo account
`0x0f7b41cD23D6548967058EcF2715A18df79B8872`, 8 posts, rejection tx
`0x2d007b62ff00fe6337b35ec94f8beb270ba64854890f3017c48994d0ed0b8348`)
produced the identical outcome; the canonical run below is the one whose
`proof.json` the script emitted with `rejected: true`.

**Demo smart account:** `0x7Ba55ee301b1854685AC9751d942a62058a7e0a7`
(owner `0xA8B6cD439F227Ca3f7F1B9d126Ccea23C193D8BA`, ephemeral testnet key;
account deployed by the activation op itself). **Final account balance:
0 PHRS** — it never held any PHRS at any point; every gas cost was paid by
the QuotaPaymaster and debited from the on-chain quota.

**Quota calibration for this account:** total budget **0.003276 PHRS**,
per-op maxCost **0.00156 PHRS** (780,000 total gas × 2 gwei session
max-fee). Quota before: spent 0 / remaining 0.003276. Quota after:
**spent 0.0019027712 / remaining 0.0013732288 PHRS** — remaining < one
op's maxCost, so the next op must be refused.

| # | Step | Tx | Result |
|---|---|---|---|
| 0 | Paymaster deposit top-up (0.00186 → 0.004 PHRS) | https://atlantic.pharosscan.xyz/tx/0x646111b444f58818f7f63811f571b1e0b8c2766b28e66e86b3a0f8f3dfac3e15 | ✅ |
| 1 | `setQuotaFor` (budget 0.003276, cap 0.00156/op) | https://atlantic.pharosscan.xyz/tx/0x4084958d69cbd6e6552bc59d7fb740dd4b3af113f7d4cf01d5739b550cb3c30f | ✅ |
| 2 | **Sponsored activation** (account deployed via initCode, 0 PHRS) | https://atlantic.pharosscan.xyz/tx/0xfe32ac4eff2c4971209bbf2165111889795ce513c4adea4bd644387b98278a85 | ✅ `activated = true`, balance 0 |
| 3 | Sponsored post #1 | https://atlantic.pharosscan.xyz/tx/0x1b82093da191eff7a30934c4b7dba316ba3b3d4045a5fe15b97413b161817915 | ✅ spent 0.0002378464 |
| 4 | Sponsored post #2 | https://atlantic.pharosscan.xyz/tx/0x77e25e4dcb2191ce8f598bd5f449a64e1bb198b90e450b09af553e0a2231f8b2 | ✅ spent 0.0004756928 |
| 5 | Sponsored post #3 | https://atlantic.pharosscan.xyz/tx/0x7977e65c5e696cb05a8a22bb918a7321b825ac9fc59f94518ebe318658966426 | ✅ spent 0.0007135392 |
| 6 | Sponsored post #4 | https://atlantic.pharosscan.xyz/tx/0xdba30d25b88004e40ad41ca23668ac614a18825c58596d0e5aaee6c96f645a1e | ✅ spent 0.0009513856 |
| 7 | Sponsored post #5 | https://atlantic.pharosscan.xyz/tx/0x4b68061a33951da92ed6ca442e7e98b3b73a8d0f03319f3379edad4f76dfb23f | ✅ spent 0.0011892320 |
| 8 | Sponsored post #6 | https://atlantic.pharosscan.xyz/tx/0xfede0347462ada6e10b3fced32959081cc4730313d06e32f3c2c34e93ef5f161 | ✅ spent 0.0014270784 |
| 9 | Sponsored post #7 | https://atlantic.pharosscan.xyz/tx/0x81312490a3807f2b6a9320f1dfb573c068d73cf0e941c5ae94e51f00c316d0b8 | ✅ spent 0.0016649248 |
| 10 | Sponsored post #8 | https://atlantic.pharosscan.xyz/tx/0x401fc70a19bf9b010575006f44f8739fcfc13df62b3fd97676d7848dece81313 | ✅ spent 0.0019027712, remaining 0.0013732288 |
| 11 | Paymaster deposit top-up (→ 0.00186 PHRS, so the rejection is quota-driven, not AA31) | https://atlantic.pharosscan.xyz/tx/0x7fe1afeb4b574f0419d05240f2f8c7bb2785079c374e7c5962a030244e1f1392 | ✅ |
| 12 | **Over-quota op — REJECTED at EntryPoint validation** | https://atlantic.pharosscan.xyz/tx/0x16ac6d2144e8bb0210134b86f44a6a521c2394a2ff654b72e5c85fa75eca6895 | ✅ tx reverted in validation (see evidence below) |

### Rejection evidence (step 12)

The rejection `handleOps` tx reverted (gasUsed 90,392, no logs — the op
never executed; GaslessBoard count unchanged by it). Replaying the exact
tx via `eth_call` at the parent block decodes the EntryPoint error:

```
FailedOpWithRevert(opIndex 0, "AA33 reverted",
  QuotaRejected(user 0x7Ba55ee301b1854685AC9751d942a62058a7e0a7,
                reason "exceeds total quota"))
```

i.e. the QuotaPaymaster's validation called `SponsorshipPolicy.willPay`,
got a refusal because the op's maxCost (0.00156 PHRS) exceeded the
remaining quota (0.0013732288 PHRS), and reverted with `QuotaRejected` —
quota protection enforced and proven on-chain, exactly as designed.

### Operational findings from the live runs (2026-12-07)

- **Relayer gas estimation:** viem's `eth_estimateGas` under-provisions
  `handleOps` (~400k); the EntryPoint's internal `gasleft()` checks
  against the op's declared gas budget (~980k) then fail with
  `FailedOp "AA95 out of gas"`. The identical op succeeds at ≥ 600k. The
  script now sends `handleOps` with an explicit 3,000,000 gas limit
  (`RELAY_GAS` env override).
- **Deposit adequacy:** a drained paymaster deposit fails activation with
  `FailedOp "AA31 paymaster deposit too low"` (deposit 0.00186 < activation
  prefund 0.00196). The script now tops the deposit back up to 0.004 PHRS
  before activation, in addition to the pre-rejection top-up.
- **Rejection detection:** a validation rejection is a *mined but
  reverted* `handleOps` tx — `writeContract` does not throw; the script
  checks the receipt status.
- **Beneficiary economics:** the relayer is also the `handleOps`
  beneficiary, so unused prefund refunds flow back to it; net deployer
  cost of the full canonical run was ≈ 0.00215 PHRS (mostly the deposit
  top-ups, which remain as paymaster deposit). Deployer balance after:
  **0.029075 PHRS**.
