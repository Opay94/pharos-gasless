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

## 0. Local chain

anvil started on http://127.0.0.1:8545 (chain 31337). Deployer/relayer: anvil account #0.


## 1. Deploy EntryPoint v0.7 (local stand-in for the canonical Atlantic one)

`forge script script/DeployEntryPoint.s.sol --rpc-url http://127.0.0.1:8545 --broadcast`

```text
EntryPoint deployed at: 0x5fbdb2315678afecb367f032d93f642f64180aa3
  EntryPoint: 0x5FbDB2315678afecb367f032d93F642f64180aa3
forge exit code: 0
```

Exit code: 0

## 2. Deploy SponsorshipPolicy + QuotaPaymaster + GaslessBoard + SimpleAccountFactory

`ENTRYPOINT=0x5fbdb2315678afecb367f032d93f642f64180aa3 DEPLOYMENTS_OUT=../deployments/local.json CHAIN_ID=31337 forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast`

```text
  SponsorshipPolicy:     0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512
  QuotaPaymaster:       0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0
  GaslessBoard:         0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9
  SimpleAccountFactory: 0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9
  Paymaster deposit (wei): 1000000000000000000
```

Exit code: 0
Addresses written to `deployments/local.json`:

```json
{
  "chainId": 31337,
  "entryPoint": "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  "gaslessBoard": "0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9",
  "network": "Local Anvil (demo)",
  "paymasterDepositWei": 1000000000000000000,
  "perOpCapWei": 2000000000000000,
  "quotaPaymaster": "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0",
  "simpleAccountFactory": "0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9",
  "sponsorshipPolicy": "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
  "totalBudgetWei": 10000000000000000,
  "windowSeconds": 0
}```

## 3. Preflight Guard — check a fresh, never-activated user (expect DENY)

`guard check --user 0x000000000000000000000000000000000000dEaD`

```text
user        : 0x000000000000000000000000000000000000dEaD
activated   : false
quota       : 0.01 PHRS total, 0.002 PHRS/op
spent       : 0 PHRS
remaining   : 0.01 PHRS
gas cost    : 0.001 PHRS
verdict     : DENY (not activated)
paymaster   : 0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0 (deposit 1 PHRS)
```

Exit code: 1

## 4. Minimal Gasless App — full flow (activate once → gasless posts → over-quota rejection)

`node app/demo.mjs   (relayer fallback: direct EntryPoint.handleOps)`

```text

── Step 0 — Setup: a fresh smart account that owns nothing
   network           : Local Anvil (demo) (chain 31337), RPC http://127.0.0.1:8545
   EntryPoint        : 0x5FbDB2315678afecb367f032d93F642f64180aa3
   SponsorshipPolicy : 0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512
   QuotaPaymaster    : 0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0
   GaslessBoard      : 0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9
   relayer (gas payer): 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
   demo account owner: 0x868Acb0E25Ac63321bE6f89BD37904b8dFd761BA (ephemeral, unfunded)
   demo smart account: 0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411
   account balance   : 0 PHRS
   account deployed  : no (counterfactual)

── Step 1 — Calibrate quota (policy owner = deployer/relayer, local only)
   op maxCost        : 0.00268003439184 PHRS (780000 gas x 0.000000003435941528 PHRS)
   total budget      : 0.005628072222864 PHRS
   per-op cap        : 0.0134001719592 PHRS
   setQuotaFor tx    : 0x45fd0dde9f995722a5385da5205aef726070a40745a03e5327e952d90213320b

── Step 2 — Sponsored activation UserOp ("activate once")
   handleOps tx      : 0x215863e7e5e28e2272a53e72d48621e29b8f0568f935eacc2ca3a4a2d230aeaa
   tx status         : success
   activated         : true
   quota spent       : 0 PHRS (activation is sponsored for free)
   account balance   : 0 PHRS

── Step 3 — Sponsored GaslessBoard posts ("run gasless afterwards")
   preflight willPay(0.00268003439184 PHRS): ALLOW — spent 0, remaining 0.005628072222864 PHRS
   post #1 tx        : 0x91f2ec1f2959db0f45fd448eb1358c8414db3e7c65e2bb030081fa94c6144d56 (success)
   quota debited     : spent 0.0009638674971422 PHRS, remaining 0.0046642047257218 PHRS
   account balance   : 0 PHRS
   preflight willPay(0.00268003439184 PHRS): ALLOW — spent 0.0009638674971422, remaining 0.0046642047257218 PHRS
   post #2 tx        : 0x1edb37871a52bb375ade8c97b5a7238d3b8c448d9d2b3d32a6cdb541d1b579ec (success)
   quota debited     : spent 0.0018689803941556 PHRS, remaining 0.0037590918287084 PHRS
   account balance   : 0 PHRS
   preflight willPay(0.00268003439184 PHRS): ALLOW — spent 0.0018689803941556, remaining 0.0037590918287084 PHRS
   post #3 tx        : 0x1f4ccc707bc3534d3b4002bb84659e3fd77fb8b320aaf07054cd8211f3fa0baa (success)
   quota debited     : spent 0.002774093291169 PHRS, remaining 0.002853978931695 PHRS
   account balance   : 0 PHRS
   preflight willPay(0.00268003439184 PHRS): ALLOW — spent 0.002774093291169, remaining 0.002853978931695 PHRS
   post #4 tx        : 0xccff4e8e31da61f1c34c5298a3c4c1301b59ecf81c8196a5acf3be4d5d89d990 (success)
   quota debited     : spent 0.0036792061881824 PHRS, remaining 0.0019488660346816 PHRS
   account balance   : 0 PHRS
   preflight willPay(0.00268003439184 PHRS): DENY (exceeds total quota) — spent 0.0036792061881824, remaining 0.0019488660346816 PHRS

── Step 4 — Over-quota op: on-chain rejection (quota protection proof)
   op saved          : app/last-op.json (try: guard dry-run --userop app/last-op.json)
   preflight verdict : DENY (exceeds total quota)
   handleOps result  : REVERTED at validation — The contract function "handleOps" reverted. | Error: FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)

── Summary
   sponsored posts   : 4
   board post count  : 4
   quota spent       : 0.0036792061881824 PHRS of 0.005628072222864 PHRS budget
   quota remaining   : 0.0019488660346816 PHRS (< one op's maxCost 0.00268003439184 PHRS)
   account balance   : 0 PHRS (never funded, start to finish)
   over-quota op     : REJECTED at EntryPoint validation ✓

DEMO RESULT: PASS — activate once, run gasless, quota enforced on-chain.
```

Exit code: 0

## 5. Preflight Guard — check the demo account for one more full-price op (expect DENY)

`guard check --user 0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411 --gas-cost 2680034391840000`

```text
user        : 0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411
activated   : true
quota       : 0.005628072222864 PHRS total, 0.0134001719592 PHRS/op
spent       : 0.0036792061881824 PHRS
remaining   : 0.0019488660346816 PHRS
gas cost    : 0.00268003439184 PHRS
verdict     : DENY (exceeds total quota)
paymaster   : 0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0 (deposit 0.9946196591613048 PHRS)
```

Exit code: 1

## 6. Preflight Guard — dry-run the rejected op through EntryPoint.handleOps (expect DENY)

`guard dry-run --userop ../app/last-op.json`

```text
userOpHash  : 0x052b8995fbc8cad1bb8d75cf314e41ad5f2c3349da0d3a7719e63911e294c6e1
sender      : 0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411
verdict     : DENY — simulation reverted: The contract function "handleOps" reverted with the following signature:
```

Exit code: 1

## 7. Preflight Guard — UserOp hash, cross-checked against the EntryPoint

`guard hash --userop ../app/last-op.json`

```text
userOpHash  : 0x052b8995fbc8cad1bb8d75cf314e41ad5f2c3349da0d3a7719e63911e294c6e1
on-chain    : 0x052b8995fbc8cad1bb8d75cf314e41ad5f2c3349da0d3a7719e63911e294c6e1
match       : YES
```

Exit code: 0

## 8. Preflight Guard — monitor log (events streamed during the demo)

```text
Monitoring quota events (policy 0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512, paymaster 0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0) from block 3 for 300s.
[2026-12-07T00:50:45.193Z] block=5 Activated user=0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411
[2026-12-07T00:50:45.198Z] block=5 ActivationSponsored user=0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411 (paymaster)
[2026-12-07T00:50:45.193Z] block=6 QuotaDebited user=0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411 amount=0.0009638674971422 PHRS remaining=0.0046642047257218 PHRS
[2026-12-07T00:50:45.198Z] block=6 Sponsored user=0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411 actualGas=0.0009638674971422 PHRS remaining=0.0046642047257218 PHRS (paymaster)
[2026-12-07T00:50:45.194Z] block=7 QuotaDebited user=0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411 amount=0.0009051128970134 PHRS remaining=0.0037590918287084 PHRS
[2026-12-07T00:50:45.198Z] block=7 Sponsored user=0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411 actualGas=0.0009051128970134 PHRS remaining=0.0037590918287084 PHRS (paymaster)
[2026-12-07T00:50:45.194Z] block=8 QuotaDebited user=0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411 amount=0.0009051128970134 PHRS remaining=0.002853978931695 PHRS
[2026-12-07T00:50:45.198Z] block=8 Sponsored user=0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411 actualGas=0.0009051128970134 PHRS remaining=0.002853978931695 PHRS (paymaster)
[2026-12-07T00:50:45.194Z] block=9 QuotaDebited user=0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411 amount=0.0009051128970134 PHRS remaining=0.0019488660346816 PHRS
[2026-12-07T00:50:45.198Z] block=9 Sponsored user=0x3BFCd1704a0308bE4ECa5CDcE5FAF8fe1d8f8411 actualGas=0.0009051128970134 PHRS remaining=0.0019488660346816 PHRS (paymaster)
```

Exit code: 0

## Result

**Local end-to-end run: PASS.** Sponsored activation of a 0-PHRS account, sponsored posts with on-chain quota debit, and an over-quota op rejected at EntryPoint validation — with the Preflight Guard agreeing at every step (DENY before activation, DENY after depletion, dry-run DENY, hash match).

