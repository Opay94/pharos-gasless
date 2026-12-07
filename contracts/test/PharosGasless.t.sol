// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import "forge-std/Test.sol";
import "@account-abstraction/contracts/core/EntryPoint.sol";
import "@account-abstraction/contracts/interfaces/IEntryPoint.sol";
import "@account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import "@account-abstraction/contracts/core/UserOperationLib.sol";
import "@account-abstraction/contracts/samples/SimpleAccount.sol";
import "@account-abstraction/contracts/samples/SimpleAccountFactory.sol";
import "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import "../src/SponsorshipPolicy.sol";
import "../src/QuotaPaymaster.sol";
import "../src/GaslessBoard.sol";

/// @notice Proves the challenge's centerpiece on-chain:
///         activate once -> sponsored UserOps succeed from a 0-PHRS account
///         -> the op that would exceed the quota is rejected at validation.
contract PharosGaslessTest is Test {
    using UserOperationLib for PackedUserOperation;

    EntryPoint public entryPoint;
    SimpleAccountFactory public factory;
    SponsorshipPolicy public policy;
    QuotaPaymaster public paymaster;
    GaslessBoard public board;

    uint256 constant OWNER_PK = 0xA11CE;
    address public owner;
    uint256 constant MAX_FEE = 1 gwei;

    // Gas limits used for every test UserOp (total 1,000,000 gas -> maxCost 0.001 ether @ 1 gwei)
    uint256 constant CALL_GAS = 300_000;
    uint256 constant VERIFICATION_GAS = 400_000;
    uint256 constant PRE_VERIFICATION_GAS = 100_000;
    uint256 constant PAYMASTER_VERIFICATION_GAS = 100_000;
    uint256 constant PAYMASTER_POSTOP_GAS = 100_000;

    receive() external payable {}

    function setUp() public {
        vm.deal(address(this), 10 ether);
        entryPoint = new EntryPoint();
        factory = new SimpleAccountFactory(entryPoint);
        policy = new SponsorshipPolicy(0.01 ether, 0.005 ether, 0);
        paymaster = new QuotaPaymaster(entryPoint, policy);
        board = new GaslessBoard();
        policy.setPaymaster(address(paymaster));
        paymaster.deposit{value: 1 ether}();
        owner = vm.addr(OWNER_PK);
    }

    // ---- helpers ----

    function _account(uint256 salt) internal returns (SimpleAccount) {
        return factory.createAccount(owner, salt);
    }

    function _activateDirect(SimpleAccount account) internal {
        vm.prank(owner);
        account.execute(address(policy), 0, abi.encodeCall(SponsorshipPolicy.activate, ()));
    }

    function _buildOp(
        address sender,
        bytes memory initCode,
        bytes memory callData
    ) internal view returns (PackedUserOperation memory op) {
        op.sender = sender;
        op.nonce = entryPoint.getNonce(sender, 0);
        op.initCode = initCode;
        op.callData = callData;
        // v0.7 packing: high 128 bits = verificationGasLimit / maxPriorityFeePerGas,
        // low 128 bits = callGasLimit / maxFeePerGas.
        op.accountGasLimits = bytes32((VERIFICATION_GAS << 128) | CALL_GAS);
        op.preVerificationGas = PRE_VERIFICATION_GAS;
        op.gasFees = bytes32((MAX_FEE << 128) | MAX_FEE);
        op.paymasterAndData = abi.encodePacked(
            address(paymaster),
            uint128(PAYMASTER_VERIFICATION_GAS),
            uint128(PAYMASTER_POSTOP_GAS)
        );
    }

    function _signOp(PackedUserOperation memory op) internal view returns (PackedUserOperation memory) {
        bytes32 userOpHash = entryPoint.getUserOpHash(op);
        bytes32 ethHash = MessageHashUtils.toEthSignedMessageHash(userOpHash);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, ethHash);
        op.signature = abi.encodePacked(r, s, v);
        return op;
    }

    function _sendOp(PackedUserOperation memory op) internal returns (bool ok, bytes memory ret) {
        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = op;
        (ok, ret) = address(entryPoint).call(
            abi.encodeWithSelector(IEntryPoint.handleOps.selector, ops, payable(address(this)))
        );
    }

    function _postOp(address sender, bytes memory initCode, string memory message) internal returns (PackedUserOperation memory) {
        bytes memory callData = abi.encodeCall(
            SimpleAccount.execute,
            (address(board), 0, abi.encodeCall(GaslessBoard.post, (message)))
        );
        return _buildOp(sender, initCode, callData);
    }

    function _activationOp(address sender, bytes memory initCode) internal returns (PackedUserOperation memory) {
        bytes memory callData = abi.encodeCall(
            SimpleAccount.execute,
            (address(policy), 0, abi.encodeCall(SponsorshipPolicy.activate, ()))
        );
        return _buildOp(sender, initCode, callData);
    }

    // ---- policy unit tests ----

    function testActivateOnceAndWillPay() public {
        SimpleAccount account = _account(1);
        (bool ok, string memory reason) = policy.willPay(address(account), 0.001 ether);
        assertFalse(ok);
        assertEq(reason, "not activated");

        _activateDirect(account);
        assertTrue(policy.activated(address(account)));

        (ok, reason) = policy.willPay(address(account), 0.001 ether);
        assertTrue(ok);
        assertEq(reason, "");

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SponsorshipPolicy.AlreadyActivated.selector, address(account)));
        account.execute(address(policy), 0, abi.encodeCall(SponsorshipPolicy.activate, ()));
    }

    function testWillPayReasons() public {
        SimpleAccount account = _account(2);
        _activateDirect(account);

        (bool ok, string memory reason) = policy.willPay(address(account), 0.006 ether);
        assertFalse(ok);
        assertEq(reason, "exceeds per-op cap");

        // Total-budget check: cost under the per-op cap but over the total budget.
        policy.setQuotaFor(address(account), 0.004 ether, 0.005 ether, 0);
        (ok, reason) = policy.willPay(address(account), 0.0045 ether);
        assertFalse(ok);
        assertEq(reason, "exceeds total quota");

        // window expiry
        policy.setQuotaFor(address(account), 0.01 ether, 0.005 ether, 3600);
        vm.warp(block.timestamp + 3601);
        (ok, reason) = policy.willPay(address(account), 0.001 ether);
        assertFalse(ok);
        assertEq(reason, "window expired");
    }

    // ---- the on-chain proof sequence ----

    function testSponsoredActivationUserOp() public {
        address accountAddr = factory.getAddress(owner, 3);
        assertEq(accountAddr.balance, 0);
        assertEq(accountAddr.code.length, 0);

        bytes memory initCode = abi.encodePacked(
            address(factory),
            abi.encodeCall(SimpleAccountFactory.createAccount, (owner, 3))
        );
        PackedUserOperation memory op = _signOp(_activationOp(accountAddr, initCode));
        (bool ok,) = _sendOp(op);
        assertTrue(ok, "sponsored activation UserOp must succeed");

        assertTrue(policy.activated(accountAddr));
        assertGt(accountAddr.code.length, 0);
        assertEq(accountAddr.balance, 0);
        // Activation is sponsored for free: no quota was debited.
        assertEq(policy.spent(accountAddr), 0);
    }

    function testSponsoredPostSucceedsFromZeroBalanceAccount() public {
        SimpleAccount account = _account(4);
        _activateDirect(account);
        assertEq(address(account).balance, 0);

        PackedUserOperation memory op = _signOp(_postOp(address(account), "", "hello pharos"));
        (bool ok,) = _sendOp(op);
        assertTrue(ok, "sponsored post UserOp must succeed");

        assertEq(board.count(), 1);
        (address poster, string memory message,) = board.getPost(0);
        assertEq(poster, address(account));
        assertEq(message, "hello pharos");
        assertEq(address(account).balance, 0);
        uint256 spent = policy.spent(address(account));
        assertGt(spent, 0, "postOp must debit actual gas cost");
        assertLe(spent, 0.001 ether, "spent must not exceed the op maxCost");
    }

    function testQuotaExceededRejectedAtValidation() public {
        SimpleAccount account = _account(5);
        _activateDirect(account);
        // Budget below a single op's maxCost (0.001 ether): the op must be refused.
        policy.setQuotaFor(address(account), 0.0005 ether, 0.005 ether, 0);

        PackedUserOperation memory op = _signOp(_postOp(address(account), "", "should fail"));
        (bool ok,) = _sendOp(op);
        assertFalse(ok, "over-quota UserOp must be rejected at validation");

        assertEq(board.count(), 0);
        assertEq(policy.spent(address(account)), 0);
    }

    function testPerOpCapRejectedAtValidation() public {
        SimpleAccount account = _account(6);
        _activateDirect(account);
        policy.setQuotaFor(address(account), 0.01 ether, 0.0005 ether, 0);

        PackedUserOperation memory op = _signOp(_postOp(address(account), "", "should fail"));
        (bool ok,) = _sendOp(op);
        assertFalse(ok, "op above the per-op cap must be rejected at validation");
        assertEq(board.count(), 0);
    }

    function testQuotaDepletesThenRejects() public {
        SimpleAccount account = _account(7);
        _activateDirect(account);
        // Enough for exactly one op's maxCost (0.001 ether) plus a small margin.
        policy.setQuotaFor(address(account), 0.0011 ether, 0.005 ether, 0);

        PackedUserOperation memory op1 = _signOp(_postOp(address(account), "", "first"));
        (bool ok1,) = _sendOp(op1);
        assertTrue(ok1, "first sponsored op must succeed");
        assertEq(board.count(), 1);
        uint256 spentAfterFirst = policy.spent(address(account));
        assertGt(spentAfterFirst, 0);

        // The remaining quota can no longer cover another op's maxCost.
        (bool willPayNow,) = policy.willPay(address(account), 0.001 ether);
        assertFalse(willPayNow, "remaining quota must be below one more op's maxCost");

        PackedUserOperation memory op2 = _signOp(_postOp(address(account), "", "second"));
        (bool ok2,) = _sendOp(op2);
        assertFalse(ok2, "second op must be rejected once the quota is depleted");
        assertEq(board.count(), 1);
        assertEq(policy.spent(address(account)), spentAfterFirst);
    }
}
