// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;
import {AuditAnchor} from "../src/AuditAnchor.sol";

interface AuditVm {
    struct Log {
        bytes32[] topics;
        bytes data;
        address emitter;
    }
    function recordLogs() external;
    function getRecordedLogs() external returns (Log[] memory);
    function prank(address sender) external;
    function expectRevert(bytes4 selector) external;
}

contract AuditAnchorTest {
    AuditVm constant vm = AuditVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    AuditAnchor anchor = new AuditAnchor(address(this));

    function testOnlyRootIsLoggedAndReplayIsIdempotent() public {
        bytes32 root = keccak256("test batch");
        vm.recordLogs();
        anchor.anchor(root);
        anchor.anchor(root);
        AuditVm.Log[] memory logs = vm.getRecordedLogs();
        require(logs.length == 1 && logs[0].data.length == 0);
        require(logs[0].topics.length == 2 && logs[0].topics[1] == root);
        require(anchor.anchored(root));
    }

    function testRejectInvalidCalls() public {
        vm.expectRevert(AuditAnchor.InvalidRoot.selector);
        anchor.anchor(bytes32(0));
        bytes32 root = keccak256("example");
        vm.expectRevert(AuditAnchor.Unauthorized.selector);
        vm.prank(address(1));
        anchor.anchor(root);
        (bool ok,) = address(anchor).call(bytes.concat(abi.encodeCall(anchor.anchor, (root)), hex"01"));
        require(!ok && !anchor.anchored(root));
    }
}
