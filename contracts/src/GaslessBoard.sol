// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

/// @title GaslessBoard — trivial demo target for the gasless app
/// @notice A public message board. The gasless app posts here through sponsored
///         UserOps, so every gasless action is visible on the explorer.
contract GaslessBoard {
    uint256 public count;

    struct Post {
        address poster;
        string message;
        uint256 timestamp;
    }

    mapping(uint256 => Post) public posts;

    event Posted(uint256 indexed id, address indexed poster, string message);

    function post(string calldata message) external returns (uint256 id) {
        id = count;
        posts[id] = Post(msg.sender, message, block.timestamp);
        unchecked {
            ++count;
        }
        emit Posted(id, msg.sender, message);
    }

    function getPost(uint256 id) external view returns (address poster, string memory message, uint256 timestamp) {
        Post storage p = posts[id];
        return (p.poster, p.message, p.timestamp);
    }
}
