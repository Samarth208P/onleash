'use client';

import { useState } from 'react';

export type CustomRole = {
  id: string;
  revision: string;
  name: string;
  manage_events: boolean;
  read_activity: boolean;
  revoke_connections: boolean;
};

type Controls = { busy: boolean; update: (body: object) => Promise<void> };

export function describeRole(role: CustomRole | null) {
  if (!role) return 'No custom role';
  const permissions = [
    role.manage_events && 'manage events',
    role.read_activity && 'view activity',
    role.revoke_connections && 'revoke connections',
  ].filter(Boolean);
  return role.name + ' (' + (permissions.join(', ') || 'no extra permissions') + ')';
}

export function RoleEditor({
  role,
  assigned = 0,
  busy,
  update,
}: Controls & { role?: CustomRole; assigned?: number }) {
  const [activity, setActivity] = useState(role?.read_activity ?? false);
  return (
    <details className="role-editor">
      <summary>{role ? describeRole(role) : 'Create a custom role'}</summary>
      {role && <p>Assigned members affected by changes: {assigned}</p>}
      <form
        className="platform-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const fields = new FormData(form);
          if (
            assigned &&
            !window.confirm('Change access for all ' + assigned + ' assigned members?')
          )
            return;
          await update({
            ...(role
              ? { action: 'edit_role', id: role.id, revision: role.revision }
              : { action: 'create_role' }),
            name: String(fields.get('name')).trim(),
            manage_events: fields.has('events'),
            read_activity: activity,
            revoke_connections: activity && fields.has('revoke'),
          });
          if (!role) {
            form.reset();
            setActivity(false);
          }
        }}
      >
        <label>
          Role name
          <input
            name="name"
            required
            maxLength={40}
            defaultValue={role?.name}
            pattern="[a-zA-Z0-9][a-zA-Z0-9 _\-]*"
            title="Start with a letter or number. Use letters, numbers, spaces, underscores or hyphens."
          />
        </label>
        <label>
          <input type="checkbox" name="events" defaultChecked={role?.manage_events} />
          Create and close events
        </label>
        <label>
          <input
            type="checkbox"
            checked={activity}
            onChange={(e) => setActivity(e.target.checked)}
          />
          View connections, jobs, actions and activity
        </label>
        {activity && (
          <label>
            <input type="checkbox" name="revoke" defaultChecked={role?.revoke_connections} />
            Permanently revoke workspace connections
          </label>
        )}
        <div className="platform-actions">
          <button disabled={busy} className="btn black" type="submit">
            {role ? 'Save role' : 'Create role'}
          </button>
          {role && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm('Delete ' + role.name + '? Assigned members lose its permissions.')
                )
                  void update({ action: 'delete_role', id: role.id, revision: role.revision });
              }}
            >
              Delete role
            </button>
          )}
        </div>
      </form>
    </details>
  );
}

export function RoleAssignment({
  account,
  roles,
  current,
  busy,
  update,
}: Controls & { account: string; roles: CustomRole[]; current: string | null }) {
  const [selected, setSelected] = useState(current ?? '');
  const choice = roles.find((role) => role.id === selected);
  return (
    <div className="platform-actions">
      <label>
        Custom role
        <select value={selected} disabled={busy} onChange={(e) => setSelected(e.target.value)}>
          <option value="">No custom role</option>
          {roles.map((role) => (
            <option value={role.id} key={role.id}>
              {role.name}
            </option>
          ))}
        </select>
      </label>
      <button
        className="btn small"
        type="button"
        disabled={busy || selected === (current ?? '') || (!!selected && !choice)}
        onClick={() => {
          if (window.confirm('Apply ' + describeRole(choice ?? null) + ' to ' + account + '?'))
            void update({
              action: 'assign_role',
              account,
              previous: current,
              id: choice?.id ?? null,
              revision: choice?.revision ?? null,
            });
        }}
      >
        Apply role
      </button>
    </div>
  );
}
