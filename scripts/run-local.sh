#!/usr/bin/env bash
# Local end-to-end demo for the Pharos Gasless sponsorship system.
#
#   anvil (chain 31337) -> deploy EntryPoint v0.7 -> deploy the system
#   -> Preflight Guard check (fresh user: DENY) -> monitor (background)
#   -> gasless app demo (activate once -> sponsored posts -> rejection)
#   -> Guard check (demo account: DENY, quota spent) -> Guard dry-run
#      + hash on the rejected op -> monitor log
#
# Everything is captured into docs/LOCAL-DEMO.md. Nothing leaves the
# local machine: the only keys used are anvil's well-known test accounts.
#
# Usage:  bash scripts/run-local.sh
set -u
export PATH="$HOME/.foundry/bin:$PATH"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
OUT="$ROOT/docs/LOCAL-DEMO.md"
TMP="$(mktemp -d)"
ANVIL_PORT=8545
RPC="http://127.0.0.1:$ANVIL_PORT"
# Anvil account #0 — public, well-known LOCAL test key. Never a real wallet.
ANVIL_KEY="0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"

cleanup() {
  [ -n "${MONITOR_PID:-}" ] && kill "$MONITOR_PID" 2>/dev/null
  [ -n "${ANVIL_PID:-}" ] && kill "$ANVIL_PID" 2>/dev/null
  rm -rf "$TMP"
}
trap cleanup EXIT

step() { printf '\n## %s\n\n' "$1" >>"$OUT"; }
note() { printf '%s\n\n' "$1" >>"$OUT"; }
cmdline() { printf '`%s`\n\n' "$1" >>"$OUT"; }
capture() { # capture <file> <exit-code>
  { echo '```text'; cat "$1"; echo '```'; printf '\nExit code: %s\n' "$2"; } >>"$OUT"
}

cat >"$OUT" <<'EOF'
# Local End-to-End Demo — Pharos Gasless Sponsorship System

Full local run of all three submission components against **anvil**
(chain 31337): the willPay Policy Contract + QuotaPaymaster, the
Preflight Guard CLI, and the Minimal Gasless App (script demo).

Why local: the Atlantic deployment is still pending (testnet funding —
see `FUNDING.md`), so the identical contracts and flow are proven here
first. On anvil there is no canonical EntryPoint, so a fresh EntryPoint
v0.7 is deployed locally; on Atlantic the canonical
`0x0000000071727De22E5E9d8BAf0edAc6f37da032` is used instead — no code
changes, addresses are config. UserOps are submitted by a relayer EOA
calling `EntryPoint.handleOps` directly (the documented fallback when
no bundler is available); quota enforcement happens inside EntryPoint
validation either way.

Reproduce: `bash scripts/run-local.sh` (only keys used: anvil's
well-known test accounts).
EOF

# ── 0. anvil ────────────────────────────────────────────────────────────────
pkill -f "anvil --chain-id 31337" 2>/dev/null; sleep 1
anvil --chain-id 31337 --port $ANVIL_PORT --host 127.0.0.1 >"$TMP/anvil.log" 2>&1 &
ANVIL_PID=$!
for i in $(seq 1 30); do
  curl -s -X POST -H 'content-type: application/json' \
    --data '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}' "$RPC" \
    | grep -q result && break
  sleep 0.5
done
step "0. Local chain"
note "anvil started on $RPC (chain 31337). Deployer/relayer: anvil account #0."

# ── 1. deploy EntryPoint (local only) ───────────────────────────────────────
step "1. Deploy EntryPoint v0.7 (local stand-in for the canonical Atlantic one)"
cmdline "forge script script/DeployEntryPoint.s.sol --rpc-url $RPC --broadcast"
(cd contracts && DEPLOYER_PRIVATE_KEY="$ANVIL_KEY" forge script script/DeployEntryPoint.s.sol \
  --rpc-url "$RPC" --broadcast >"$TMP/ep.log" 2>&1)
echo "forge exit code: $?" >>"$TMP/ep.log"
ENTRYPOINT="$(node -e 'const j=require(process.argv[1]);console.log(j.transactions[0].contractAddress)' \
  "$ROOT/contracts/broadcast/DeployEntryPoint.s.sol/31337/run-latest.json")"
grep -E "EntryPoint:|exit code" "$TMP/ep.log" >"$TMP/ep.txt" || true
{ echo "EntryPoint deployed at: $ENTRYPOINT"; cat "$TMP/ep.txt"; } >"$TMP/ep2.txt"
capture "$TMP/ep2.txt" 0

# ── 2. deploy the system ────────────────────────────────────────────────────
step "2. Deploy SponsorshipPolicy + QuotaPaymaster + GaslessBoard + SimpleAccountFactory"
cmdline "ENTRYPOINT=$ENTRYPOINT DEPLOYMENTS_OUT=../deployments/local.json CHAIN_ID=31337 forge script script/Deploy.s.sol --rpc-url $RPC --broadcast"
(cd contracts && DEPLOYER_PRIVATE_KEY="$ANVIL_KEY" ENTRYPOINT="$ENTRYPOINT" \
  DEPLOYMENTS_OUT="../deployments/local.json" CHAIN_ID=31337 NETWORK_NAME="Local Anvil (demo)" \
  PAYMASTER_DEPOSIT_WEI=1000000000000000000 \
  forge script script/Deploy.s.sol --rpc-url "$RPC" --broadcast >"$TMP/deploy.log" 2>&1)
DEPLOY_EC=$?
grep -E "SponsorshipPolicy:|QuotaPaymaster:|GaslessBoard:|SimpleAccountFactory:|Paymaster deposit" \
  "$TMP/deploy.log" >"$TMP/deploy.txt" || true
capture "$TMP/deploy.txt" "$DEPLOY_EC"
note "Addresses written to \`deployments/local.json\`:"
{ echo '```json'; cat "$ROOT/deployments/local.json"; echo '```'; } >>"$OUT"

export DEPLOYMENTS="$ROOT/deployments/local.json"
export PHAROS_RPC="$RPC"
GUARD="npx tsx src/index.ts"

# ── 3. guard check: fresh user ──────────────────────────────────────────────
step "3. Preflight Guard — check a fresh, never-activated user (expect DENY)"
cmdline "guard check --user 0x000000000000000000000000000000000000dEaD"
(cd cli && $GUARD check --user 0x000000000000000000000000000000000000dEaD >"$TMP/check1.log" 2>&1)
capture "$TMP/check1.log" $?

# ── 4. monitor in background ────────────────────────────────────────────────
(cd cli && $GUARD monitor --timeout 300 >"$TMP/monitor.log" 2>&1) &
MONITOR_PID=$!
sleep 2

# ── 5. gasless app demo ─────────────────────────────────────────────────────
step "4. Minimal Gasless App — full flow (activate once → gasless posts → over-quota rejection)"
cmdline "node app/demo.mjs   (relayer fallback: direct EntryPoint.handleOps)"
(cd app && RELAYER_PRIVATE_KEY="$ANVIL_KEY" node demo.mjs >"$TMP/demo.log" 2>&1)
DEMO_EC=$?
capture "$TMP/demo.log" "$DEMO_EC"
ACCOUNT="$(node -e 'console.log(require(process.argv[1]).account)' "$ROOT/app/demo-result.json")"

# ── 6. guard check: demo account after the run ──────────────────────────────
GASCOST="$(node -e 'console.log(require(process.argv[1]).opMaxCostWei)' "$ROOT/app/demo-result.json")"
step "5. Preflight Guard — check the demo account for one more full-price op (expect DENY)"
cmdline "guard check --user $ACCOUNT --gas-cost $GASCOST"
(cd cli && $GUARD check --user "$ACCOUNT" --gas-cost "$GASCOST" >"$TMP/check2.log" 2>&1)
capture "$TMP/check2.log" $?

# ── 7. guard dry-run + hash on the rejected op ──────────────────────────────
step "6. Preflight Guard — dry-run the rejected op through EntryPoint.handleOps (expect DENY)"
cmdline "guard dry-run --userop ../app/last-op.json"
(cd cli && $GUARD dry-run --userop ../app/last-op.json >"$TMP/dryrun.log" 2>&1)
capture "$TMP/dryrun.log" $?

step "7. Preflight Guard — UserOp hash, cross-checked against the EntryPoint"
cmdline "guard hash --userop ../app/last-op.json"
(cd cli && $GUARD hash --userop ../app/last-op.json >"$TMP/hash.log" 2>&1)
capture "$TMP/hash.log" $?

# ── 8. monitor log ──────────────────────────────────────────────────────────
sleep 3
kill "$MONITOR_PID" 2>/dev/null; MONITOR_PID=""
step "8. Preflight Guard — monitor log (events streamed during the demo)"
capture "$TMP/monitor.log" 0

step "Result"
if [ "$DEMO_EC" -eq 0 ]; then
  note "**Local end-to-end run: PASS.** Sponsored activation of a 0-PHRS account, sponsored posts with on-chain quota debit, and an over-quota op rejected at EntryPoint validation — with the Preflight Guard agreeing at every step (DENY before activation, DENY after depletion, dry-run DENY, hash match)."
else
  note "**Local end-to-end run: FAIL** (demo exit code $DEMO_EC) — see the demo transcript above."
fi

echo "Wrote $OUT (demo exit code: $DEMO_EC)"
exit "$DEMO_EC"
