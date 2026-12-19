import { describe, expect, it } from 'vitest';
import { permits, type WorkspacePermission } from '../src/workspace-policy.js';

describe('workspace permissions', () => {
  const matrix: [WorkspacePermission, boolean, boolean, boolean, boolean][] = [
    ['events.read', true, true, true, true],
    ['events.manage', true, true, false, true],
    ['activity.read', true, true, false, true],
    ['connections.revoke', true, true, false, true],
    ['qualification.manage', true, true, false, true],
    ['members.manage', true, true, false, false],
    ['installation.manage', true, true, false, false],
    ['admins.manage', true, false, false, false],
    ['ownership.transfer', true, false, false, false],
    ['keys.rotate', true, false, false, false],
    ['workspace.archive', true, false, false, false],
    ['workspace.delete', true, false, false, false],
  ];
  it.each(matrix)(
    '%s checks human roles and service authority',
    (permission, owner, admin, member, integration) => {
      expect(permits('owner', permission)).toBe(owner);
      expect(permits('admin', permission)).toBe(admin);
      expect(permits('member', permission)).toBe(member);
      expect(permits('integration', permission)).toBe(integration);
    },
  );
});
