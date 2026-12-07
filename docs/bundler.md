# Bundler options for Atlantic Testnet

No public bundler endpoint is published for Pharos Atlantic (checked
2026-12-07, see RESEARCH.md). UserOps in this project therefore have two
submission paths. Quota enforcement is identical in both: it happens in
`EntryPoint` validation (`QuotaPaymaster`), not in the bundler.

## Option A — self-hosted bundler (recommended for the demo)

Run an open-source ERC-4337 bundler against the Atlantic RPC. The two
mainstream choices that support EntryPoint v0.7:

- **Skandha** (eth-infinitism): `https://github.com/eth-infinitism/skandha`
  - Needs: Node 18+, a funded signer for `handleOps` txs, and the Atlantic
    RPC URL. Point the bundler's `entryPoint` at the canonical v0.7 address
    `0x0000000071727De22E5E9d8BAf0edAc6f37da032` and `chainId` 688689.
  - The bundler's signer pays the `handleOps` transaction gas and is
    reimbursed from the paymaster deposit — fund it with a small amount of
    PHRS (0.01–0.05 is plenty for a demo).
- **Stackup bundler**: similar setup; supports v0.7 via its `entryPoint`
  config.

Point the app (`app/index.html`, bundler URL field) and any client at the
bundler's `eth_sendUserOperation` endpoint. The Preflight Guard CLI
(`cli/`) can also target it: set `PHAROS_RPC` for reads and pass the
bundler URL to `guard dry-run` flows that need submission.

## Option B — direct `handleOps` relayer (fallback, used by our scripts)

`scripts/relay-userop.mjs` submits a signed UserOp straight to
`EntryPoint.handleOps` from a funded relayer EOA:

```sh
RELAYER_PRIVATE_KEY=0x... node scripts/relay-userop.mjs <userop.json>
```

This is a genuine 4337 flow (the EntryPoint still runs account validation,
paymaster validation, execution and postOp). It is the path the
`proof-sequence.mjs` runner uses, and the path the app falls back to when
no bundler URL is set (copy the signed UserOp JSON from the app and relay
it with the script).

Trade-off: no mempool / no `eth_getUserOperationReceipt` polling — the
relayer waits for the `handleOps` transaction receipt itself. For a demo
and for the challenge's on-chain proof, that is sufficient.
