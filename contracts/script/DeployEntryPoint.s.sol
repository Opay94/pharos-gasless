// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import "forge-std/Script.sol";
import "@account-abstraction/contracts/core/EntryPoint.sol";

/// @notice LOCAL DEMO ONLY — deploys a fresh ERC-4337 v0.7 EntryPoint on a
///         local chain (anvil). On Atlantic the canonical EntryPoint already
///         exists at 0x0000000071727De22E5E9d8BAf0edAc6f37da032 and this
///         script is never used.
///         Env vars:
///           DEPLOYER_PRIVATE_KEY - deployer key (anvil test account locally)
contract DeployEntryPoint is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        vm.startBroadcast(deployerKey);
        EntryPoint entryPoint = new EntryPoint();
        vm.stopBroadcast();
        console.log("EntryPoint:", address(entryPoint));
    }
}
