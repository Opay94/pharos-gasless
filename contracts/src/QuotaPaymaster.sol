// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.23;

import "@account-abstraction/contracts/core/BasePaymaster.sol";
import "@account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import "./SponsorshipPolicy.sol";

/// @title QuotaPaymaster — ERC-4337 v0.7 paymaster with on-chain quota protection
/// @notice Validation defers to SponsorshipPolicy.willPay(); postOp debits the
///         *actual* gas cost from the user's on-chain quota.
///         Special case — sponsored activation: a UserOp whose call is
///         `SimpleAccount.execute(policy, 0, activate())` from a not-yet-activated
///         account is sponsored for free (the sponsor absorbs the one-time cost),
///         so a wallet can go from 0 PHRS to fully gasless with a single sponsored
///         activation. This is what "activate once, run gasless afterwards" means.
/// @dev Minimal interface used only to recognise the SimpleAccount.execute call
///      inside a UserOp's callData.
interface ISimpleAccountExecute {
    function execute(address dest, uint256 value, bytes calldata func) external;
}

contract QuotaPaymaster is BasePaymaster {
    SponsorshipPolicy public policy;

    error QuotaRejected(address user, string reason);

    event Sponsored(address indexed user, uint256 actualGasCost, uint256 remaining);
    event ActivationSponsored(address indexed user);
    event PolicySet(address indexed policy);

    constructor(IEntryPoint _entryPoint, SponsorshipPolicy _policy) BasePaymaster(_entryPoint) {
        policy = _policy;
    }

    function setPolicy(SponsorshipPolicy _policy) external onlyOwner {
        policy = _policy;
        emit PolicySet(address(_policy));
    }

    function _validatePaymasterUserOp(
        PackedUserOperation calldata userOp,
        bytes32 /* userOpHash */,
        uint256 maxCost
    ) internal override returns (bytes memory context, uint256 validationData) {
        address sender = userOp.sender;

        // One-time sponsored activation: no quota check, no debit.
        if (_isActivationOp(userOp)) {
            return (abi.encode(sender, true), 0);
        }

        (bool ok, string memory reason) = policy.willPay(sender, maxCost);
        if (!ok) revert QuotaRejected(sender, reason);
        return (abi.encode(sender, false), 0);
    }

    function _postOp(
        PostOpMode /* mode */,
        bytes calldata context,
        uint256 actualGasCost,
        uint256 /* actualUserOpFeePerGas */
    ) internal override {
        (address sender, bool isActivation) = abi.decode(context, (address, bool));
        if (isActivation) {
            emit ActivationSponsored(sender);
            return;
        }
        // Debit actuals. `debit` clamps instead of reverting, so postOp cannot fail.
        uint256 remaining = policy.debit(sender, actualGasCost);
        emit Sponsored(sender, actualGasCost, remaining);
    }

    /// @notice True when the UserOp is `account.execute(policy, 0, activate())`
    ///         from an account that has not activated yet.
    function _isActivationOp(PackedUserOperation calldata userOp) internal view returns (bool) {
        if (policy.activated(userOp.sender)) return false;
        bytes calldata callData = userOp.callData;
        if (callData.length < 4) return false;
        if (bytes4(callData[:4]) != ISimpleAccountExecute.execute.selector) return false;
        // execute(address dest, uint256 value, bytes func)
        (address dest, uint256 value, bytes memory func) = abi.decode(callData[4:], (address, uint256, bytes));
        if (dest != address(policy)) return false;
        if (value != 0) return false;
        if (func.length < 4) return false;
        if (bytes4(func) != SponsorshipPolicy.activate.selector) return false;
        return true;
    }
}
