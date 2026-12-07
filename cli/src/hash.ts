import { keccak256, encodeAbiParameters, type Hex } from "viem";

export interface PackedUserOperation {
  sender: Hex;
  nonce: bigint;
  initCode: Hex;
  callData: Hex;
  accountGasLimits: Hex;
  preVerificationGas: bigint;
  gasFees: Hex;
  paymasterAndData: Hex;
  signature: Hex;
}

/**
 * ERC-4337 v0.7 UserOperation hash — mirrors EntryPoint.getUserOpHash:
 *   inner = keccak256(abi.encode(sender, nonce, keccak256(initCode),
 *                     keccak256(callData), accountGasLimits, preVerificationGas,
 *                     gasFees, keccak256(paymasterAndData)))
 *   userOpHash = keccak256(abi.encode(inner, entryPoint, chainId))
 * (v0.7 has no typehash prefix in the inner encoding.)
 */
export function getUserOperationHash(
  userOp: PackedUserOperation,
  entryPoint: Hex,
  chainId: number,
): Hex {
  const inner = keccak256(
    encodeAbiParameters(
      [
        { type: "address" },
        { type: "uint256" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "bytes32" },
        { type: "bytes32" },
      ],
      [
        userOp.sender,
        userOp.nonce,
        keccak256(userOp.initCode),
        keccak256(userOp.callData),
        userOp.accountGasLimits,
        userOp.preVerificationGas,
        userOp.gasFees,
        keccak256(userOp.paymasterAndData),
      ],
    ),
  );
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "address" }, { type: "uint256" }],
      [inner, entryPoint, BigInt(chainId)],
    ),
  );
}

/** Pack v0.7 accountGasLimits: high 128 = verificationGasLimit, low 128 = callGasLimit. */
export function packAccountGasLimits(verificationGasLimit: bigint, callGasLimit: bigint): Hex {
  return ("0x" + ((verificationGasLimit << 128n) | callGasLimit).toString(16).padStart(64, "0")) as Hex;
}

/** Pack v0.7 gasFees: high 128 = maxPriorityFeePerGas, low 128 = maxFeePerGas. */
export function packGasFees(maxPriorityFeePerGas: bigint, maxFeePerGas: bigint): Hex {
  return ("0x" + ((maxPriorityFeePerGas << 128n) | maxFeePerGas).toString(16).padStart(64, "0")) as Hex;
}

/** Pack v0.7 paymasterAndData: paymaster address + verification (16B) + postOp (16B). */
export function packPaymasterAndData(
  paymaster: Hex,
  verificationGasLimit: bigint,
  postOpGasLimit: bigint,
): Hex {
  const ver = verificationGasLimit.toString(16).padStart(32, "0");
  const post = postOpGasLimit.toString(16).padStart(32, "0");
  return `${paymaster}${ver}${post}` as Hex;
}
