// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import "forge-std/Test.sol";
import "@account-abstraction/contracts/core/EntryPoint.sol";
import "@account-abstraction/contracts/interfaces/PackedUserOperation.sol";

/// @notice Prints a reference userOpHash for a fixed UserOp so the TypeScript
///         implementation in cli/src/hash.ts can be verified offline.
contract HashCheckTest is Test {
    function testPrintReferenceHash() public {
        EntryPoint entryPoint = new EntryPoint();
        PackedUserOperation memory op;
        op.sender = address(0x1111111111111111111111111111111111111111);
        op.nonce = 5;
        op.initCode = hex"1234";
        op.callData = hex"5678";
        op.accountGasLimits = bytes32((uint256(400000) << 128) | uint256(300000));
        op.preVerificationGas = 100000;
        op.gasFees = bytes32((uint256(1 gwei) << 128) | uint256(1 gwei));
        op.paymasterAndData = abi.encodePacked(
            address(0x2222222222222222222222222222222222222222),
            uint128(100000),
            uint128(100000)
        );
        bytes32 h = entryPoint.getUserOpHash(op);
        emit log_named_address("entryPoint", address(entryPoint));
        emit log_named_uint("chainId", block.chainid);
        emit log_named_bytes32("userOpHash", h);
    }
}
