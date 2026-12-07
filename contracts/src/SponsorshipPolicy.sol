// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import "@openzeppelin/contracts/access/Ownable.sol";

/// @title SponsorshipPolicy — the "willPay Policy Contract" for the Build Gasless on Pharos challenge
/// @notice Single source of truth for gas sponsorship decisions on Pharos Atlantic.
///         A user calls `activate()` once; afterwards `willPay()` answers whether a
///         given operation (by its maximum gas cost) is sponsored under that user's
///         on-chain quota. The QuotaPaymaster defers to this contract in validation
///         and debits the *actual* gas cost in postOp. The Preflight Guard CLI reads
///         the same views off-chain, so on-chain and off-chain decisions can never
///         disagree.
contract SponsorshipPolicy is Ownable {
    struct QuotaConfig {
        uint256 totalBudget; // total sponsored gas budget for the user, in wei
        uint256 perOpCap; // max gas cost of a single sponsored op, in wei
        uint64 windowSeconds; // 0 = no expiry; otherwise quota valid for this long after activation
    }

    struct QuotaView {
        uint256 totalBudget;
        uint256 perOpCap;
        uint256 spent;
        uint256 remaining;
        uint64 windowSeconds;
        uint64 windowEndsAt;
        bool activated;
    }

    QuotaConfig public defaultQuota;

    mapping(address => bool) public activated;
    mapping(address => uint256) public activatedAt;
    mapping(address => uint256) public spent;
    mapping(address => QuotaConfig) public quotaOverride;
    mapping(address => bool) public hasOverride;

    /// @notice The paymaster allowed to debit quotas (set by owner after deployment).
    address public paymaster;

    event Activated(address indexed user, uint256 timestamp);
    event DefaultQuotaSet(uint256 totalBudget, uint256 perOpCap, uint64 windowSeconds);
    event QuotaConfigured(address indexed user, uint256 totalBudget, uint256 perOpCap, uint64 windowSeconds);
    event QuotaDebited(address indexed user, uint256 amount, uint256 remaining);
    event QuotaExhausted(address indexed user, uint256 attempted, uint256 remaining);
    event PaymasterSet(address indexed paymaster);

    error AlreadyActivated(address user);
    error NotPaymaster(address caller);

    constructor(uint256 _totalBudget, uint256 _perOpCap, uint64 _windowSeconds) Ownable(msg.sender) {
        defaultQuota = QuotaConfig(_totalBudget, _perOpCap, _windowSeconds);
    }

    // ---- admin ----

    function setPaymaster(address _paymaster) external onlyOwner {
        paymaster = _paymaster;
        emit PaymasterSet(_paymaster);
    }

    function setDefaultQuota(uint256 _totalBudget, uint256 _perOpCap, uint64 _windowSeconds) external onlyOwner {
        defaultQuota = QuotaConfig(_totalBudget, _perOpCap, _windowSeconds);
        emit DefaultQuotaSet(_totalBudget, _perOpCap, _windowSeconds);
    }

    function setQuotaFor(address user, uint256 _totalBudget, uint256 _perOpCap, uint64 _windowSeconds) external onlyOwner {
        quotaOverride[user] = QuotaConfig(_totalBudget, _perOpCap, _windowSeconds);
        hasOverride[user] = true;
        emit QuotaConfigured(user, _totalBudget, _perOpCap, _windowSeconds);
    }

    // ---- activation ----

    /// @notice One-time activation. Called by the user's smart account itself
    ///         (directly, or via the sponsored activation UserOp).
    function activate() external {
        if (activated[msg.sender]) revert AlreadyActivated(msg.sender);
        activated[msg.sender] = true;
        activatedAt[msg.sender] = block.timestamp;
        emit Activated(msg.sender, block.timestamp);
    }

    // ---- reads ----

    function quotaFor(address user) public view returns (QuotaConfig memory) {
        return hasOverride[user] ? quotaOverride[user] : defaultQuota;
    }

    function quotaOf(address user) external view returns (QuotaView memory v) {
        QuotaConfig memory q = quotaFor(user);
        v.totalBudget = q.totalBudget;
        v.perOpCap = q.perOpCap;
        v.spent = spent[user];
        v.remaining = q.totalBudget > spent[user] ? q.totalBudget - spent[user] : 0;
        v.windowSeconds = q.windowSeconds;
        v.windowEndsAt = activated[user] ? uint64(activatedAt[user] + q.windowSeconds) : 0;
        v.activated = activated[user];
    }

    /// @notice The challenge's sponsorship-decision hook.
    /// @param user The smart-account address the UserOp is from.
    /// @param gasCost The maximum gas cost of the op (maxFeePerGas * total gas limits).
    /// @return ok Whether the sponsor will pay.
    /// @return reason Empty when ok; otherwise a machine-readable refusal reason.
    function willPay(address user, uint256 gasCost) public view returns (bool ok, string memory reason) {
        if (!activated[user]) return (false, "not activated");
        QuotaConfig memory q = quotaFor(user);
        if (q.windowSeconds > 0 && block.timestamp > activatedAt[user] + q.windowSeconds) {
            return (false, "window expired");
        }
        if (gasCost > q.perOpCap) return (false, "exceeds per-op cap");
        if (spent[user] + gasCost > q.totalBudget) return (false, "exceeds total quota");
        return (true, "");
    }

    // ---- accounting (paymaster only) ----

    /// @notice Debit `amount` of actual gas cost from the user's quota.
    ///         Never reverts on over-budget: it clamps at the budget and emits
    ///         QuotaExhausted, so a postOp can never fail because of accounting.
    function debit(address user, uint256 amount) external returns (uint256 remaining) {
        if (msg.sender != paymaster) revert NotPaymaster(msg.sender);
        QuotaConfig memory q = quotaFor(user);
        uint256 s = spent[user];
        if (s + amount > q.totalBudget) {
            spent[user] = q.totalBudget;
            emit QuotaExhausted(user, amount, 0);
            return 0;
        }
        spent[user] = s + amount;
        remaining = q.totalBudget - spent[user];
        emit QuotaDebited(user, amount, remaining);
        return remaining;
    }
}
