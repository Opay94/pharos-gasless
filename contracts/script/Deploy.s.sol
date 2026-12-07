// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import "forge-std/Script.sol";
import "../src/SponsorshipPolicy.sol";
import "../src/QuotaPaymaster.sol";
import "../src/GaslessBoard.sol";
import "@account-abstraction/contracts/interfaces/IEntryPoint.sol";
import "@account-abstraction/contracts/samples/SimpleAccountFactory.sol";

/// @notice Deploys the Pharos Gasless system on Atlantic Testnet.
///         Env vars:
///           DEPLOYER_PRIVATE_KEY  - deployer key (testnet only)
///           ENTRYPOINT            - EntryPoint v0.7 address (default: canonical Atlantic)
///           TOTAL_BUDGET_WEI      - default per-user total quota (default: 0.01 ether)
///           PER_OP_CAP_WEI        - default per-op cap (default: 0.002 ether)
///           WINDOW_SECONDS        - default quota window, 0 = no expiry (default: 0)
///           PAYMASTER_DEPOSIT_WEI - EntryPoint deposit for the paymaster (default: 0.05 ether)
///         Writes addresses to ../deployments/atlantic.json (create the dir first).
///         Local-demo overrides (defaults preserve the Atlantic behaviour):
///           DEPLOYMENTS_OUT       - output JSON path (default: ../deployments/atlantic.json)
///           NETWORK_NAME          - "network" field (default: Pharos Atlantic Testnet)
///           CHAIN_ID              - "chainId" field (default: 688689)
contract Deploy is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address entryPointAddr = vm.envOr(
            "ENTRYPOINT",
            address(0x0000000071727De22E5E9d8BAf0edAc6f37da032)
        );
        string memory deploymentsOut = vm.envOr("DEPLOYMENTS_OUT", string("../deployments/atlantic.json"));
        string memory networkName = vm.envOr("NETWORK_NAME", string("Pharos Atlantic Testnet"));
        uint256 chainId = vm.envOr("CHAIN_ID", uint256(688689));
        uint256 totalBudget = vm.envOr("TOTAL_BUDGET_WEI", uint256(0.01 ether));
        uint256 perOpCap = vm.envOr("PER_OP_CAP_WEI", uint256(0.002 ether));
        uint64 windowSeconds = uint64(vm.envOr("WINDOW_SECONDS", uint256(0)));
        uint256 paymasterDeposit = vm.envOr("PAYMASTER_DEPOSIT_WEI", uint256(0.05 ether));

        vm.startBroadcast(deployerKey);

        SponsorshipPolicy policy = new SponsorshipPolicy(totalBudget, perOpCap, windowSeconds);
        QuotaPaymaster paymaster = new QuotaPaymaster(IEntryPoint(entryPointAddr), policy);
        GaslessBoard board = new GaslessBoard();
        SimpleAccountFactory factory = new SimpleAccountFactory(IEntryPoint(entryPointAddr));
        policy.setPaymaster(address(paymaster));
        paymaster.deposit{value: paymasterDeposit}();

        vm.stopBroadcast();

        console.log("SponsorshipPolicy:    ", address(policy));
        console.log("QuotaPaymaster:      ", address(paymaster));
        console.log("GaslessBoard:        ", address(board));
        console.log("SimpleAccountFactory:", address(factory));
        console.log("Paymaster deposit (wei):", paymasterDeposit);

        // Built with vm.serialize* (a hand-rolled string.concat of this many
        // fields overflows the stack in this function).
        string memory json = vm.serializeString("deployment", "network", networkName);
        json = vm.serializeUint("deployment", "chainId", chainId);
        json = vm.serializeAddress("deployment", "entryPoint", entryPointAddr);
        json = vm.serializeAddress("deployment", "sponsorshipPolicy", address(policy));
        json = vm.serializeAddress("deployment", "quotaPaymaster", address(paymaster));
        json = vm.serializeAddress("deployment", "gaslessBoard", address(board));
        json = vm.serializeAddress("deployment", "simpleAccountFactory", address(factory));
        json = vm.serializeUint("deployment", "totalBudgetWei", totalBudget);
        json = vm.serializeUint("deployment", "perOpCapWei", perOpCap);
        json = vm.serializeUint("deployment", "windowSeconds", uint256(windowSeconds));
        json = vm.serializeUint("deployment", "paymasterDepositWei", paymasterDeposit);
        vm.writeJson(json, deploymentsOut);
    }
}
