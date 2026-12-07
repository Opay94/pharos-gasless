// Minimal ABIs used by the Preflight Guard (kept in sync with contracts/src).
export const policyAbi = [
  {
    type: "function",
    name: "willPay",
    stateMutability: "view",
    inputs: [
      { name: "user", type: "address" },
      { name: "gasCost", type: "uint256" },
    ],
    outputs: [
      { name: "ok", type: "bool" },
      { name: "reason", type: "string" },
    ],
  },
  {
    type: "function",
    name: "quotaOf",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "totalBudget", type: "uint256" },
          { name: "perOpCap", type: "uint256" },
          { name: "spent", type: "uint256" },
          { name: "remaining", type: "uint256" },
          { name: "windowSeconds", type: "uint64" },
          { name: "windowEndsAt", type: "uint64" },
          { name: "activated", type: "bool" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "activated",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "event",
    name: "Activated",
    inputs: [
      { name: "user", type: "address", indexed: true },
      { name: "timestamp", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "QuotaDebited",
    inputs: [
      { name: "user", type: "address", indexed: true },
      { name: "amount", type: "uint256" },
      { name: "remaining", type: "uint256" },
    ],
  },
  {
    type: "event",
    name: "QuotaExhausted",
    inputs: [
      { name: "user", type: "address", indexed: true },
      { name: "attempted", type: "uint256" },
      { name: "remaining", type: "uint256" },
    ],
  },
] as const;

export const paymasterAbi = [
  {
    type: "function",
    name: "getDeposit",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "policy",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "event",
    name: "Sponsored",
    inputs: [
      { name: "user", type: "address", indexed: true },
      { name: "actualGasCost", type: "uint256" },
      { name: "remaining", type: "uint256" },
    ],
  },
  {
    type: "event",
    name: "ActivationSponsored",
    inputs: [{ name: "user", type: "address", indexed: true }],
  },
] as const;

export const entryPointAbi = [
  {
    type: "function",
    name: "getUserOpHash",
    stateMutability: "view",
    inputs: [
      {
        name: "userOp",
        type: "tuple",
        components: [
          { name: "sender", type: "address" },
          { name: "nonce", type: "uint256" },
          { name: "initCode", type: "bytes" },
          { name: "callData", type: "bytes" },
          { name: "accountGasLimits", type: "bytes32" },
          { name: "preVerificationGas", type: "uint256" },
          { name: "gasFees", type: "bytes32" },
          { name: "paymasterAndData", type: "bytes" },
          { name: "signature", type: "bytes" },
        ],
      },
    ],
    outputs: [{ name: "", type: "bytes32" }],
  },
  {
    type: "function",
    name: "getNonce",
    stateMutability: "view",
    inputs: [
      { name: "sender", type: "address" },
      { name: "key", type: "uint192" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "handleOps",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "ops",
        type: "tuple[]",
        components: [
          { name: "sender", type: "address" },
          { name: "nonce", type: "uint256" },
          { name: "initCode", type: "bytes" },
          { name: "callData", type: "bytes" },
          { name: "accountGasLimits", type: "bytes32" },
          { name: "preVerificationGas", type: "uint256" },
          { name: "gasFees", type: "bytes32" },
          { name: "paymasterAndData", type: "bytes" },
          { name: "signature", type: "bytes" },
        ],
      },
      { name: "beneficiary", type: "address" },
    ],
    outputs: [],
  },
] as const;
