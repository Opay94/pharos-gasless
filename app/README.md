# Minimal Gasless App

Two forms:

- **`demo.mjs`** — a script-driven demo (Node + viem, no browser needed)
  that runs the whole flow against a deployment: fresh 0-PHRS smart
  account → sponsored activation UserOp → sponsored GaslessBoard posts
  → one over-quota op that is rejected at EntryPoint validation, with a
  readable step-by-step transcript. UserOps are relayed via direct
  `EntryPoint.handleOps` (the documented fallback when no bundler is
  available; quota enforcement happens in EntryPoint validation either
  way). Defaults to a local anvil deployment
  (`../deployments/local.json`); point `DEPLOYMENTS` / `PHAROS_RPC` at
  Atlantic once deployed. It also writes `last-op.json` (the rejected
  op) for the Preflight Guard's `dry-run` / `hash` commands.

  ```sh
  npm install
  node demo.mjs        # or: bash ../scripts/run-local.sh for everything
  ```

- **`index.html` + `app.js`** — a static page (viem via esm.sh CDN) that
  demonstrates the sponsorship system end to end on Atlantic Testnet:

1. **Connect** an injected wallet (the EOA owns a counterfactual
   `SimpleAccount`; the page shows both addresses and both PHRS balances).
2. **Activate (gasless)** — one sponsored activation UserOp. The account
   deploys via `initCode` inside the same op; the wallet holds 0 PHRS.
3. **Post to GaslessBoard (gasless)** — sponsored posts through
   `QuotaPaymaster`; the account balance stays 0 PHRS and the quota
   decreases by the actual gas cost each time.

## Config

Edit the `CONFIG` object at the top of `app.js` with the deployed
addresses (or serve `../deployments/atlantic.json` and wire it in):
`factory`, `policy`, `paymaster`, `board`. The EntryPoint is the
canonical v0.7 address and needs no change.

## Submitting UserOps

No public bundler exists for Atlantic yet (see `../docs/bundler.md`).
The page accepts a bundler URL; without one it hands you the signed
UserOp JSON — relay it with:

```sh
RELAYER_PRIVATE_KEY=0x... node ../scripts/relay-userop.mjs <userop.json>
```

## Serve

```sh
# from this directory
python3 -m http.server 8000
# open http://localhost:8000
```
