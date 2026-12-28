// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

/// @notice Optional batch integrity evidence. Never accepts a report, identity or proof path.
contract AuditAnchor {
    address public immutable publisher;
    mapping(bytes32 root => bool recorded) public anchored;

    error Unauthorized();
    error InvalidRoot();
    event Anchored(bytes32 indexed root);

    constructor(address publisher_) {
        if (publisher_ == address(0)) revert Unauthorized();
        publisher = publisher_;
    }

    function anchor(bytes32 root) external {
        if (msg.sender != publisher) revert Unauthorized();
        if (root == bytes32(0) || msg.data.length != 36) revert InvalidRoot();
        if (anchored[root]) return;
        anchored[root] = true;
        emit Anchored(root);
    }
}
