'use client';
import { describeRole, RoleAssignment, RoleEditor, type CustomRole } from './custom-roles';
import { useEffect, useState } from 'react';
import { platformRead, platformWrite, startGithubSetup } from './actions';

type Role = 'member' | 'admin' | 'owner';
type Entry = {
  id: string;
  actor: string;
  target: string;
  operation: string;
  role_change?: { before: CustomRole | null; after: CustomRole | null } | null;
  allowed: boolean;
  created_at: string;
};
const operations: Record<string, string> = {
  create_role: 'Create custom role',
  edit_role: 'Edit custom role',
  delete_role: 'Delete custom role',
  assign_role: 'Change custom role assignment',
  disconnect_github: 'Disconnect GitHub repository',
  invite_member: 'Invite member',
  invite_admin: 'Invite admin',
  cancel: 'Cancel invitation',
  accept: 'Accept invitation',
  change_member: 'Change role to member',
  change_admin: 'Change role to admin',
  remove: 'Remove member',
  account_deleted: 'Account deleted',
  workspace_rename: 'Rename workspace',
  workspace_archive: 'Archive workspace',
  transfer_offer: 'Offer ownership',
  transfer_accept: 'Accept ownership',
  transfer_decline: 'Decline ownership',
  transfer_cancel: 'Cancel ownership transfer',
  key_revoke: 'Revoke integration key',
  key_rotate: 'Rotate integration key',
};
type Roster = {
  github_setup?: boolean;
  installation_limit?: number;
  github_bindings?: {
    id: string;
    repository: string;
    allow_issues: boolean;
    allow_comments: boolean;
    available: boolean;
  }[];
  archived: boolean;
  history: { items: Entry[]; next_cursor: string | null };
  limit: number;
  role: Role;
  custom_roles?: CustomRole[];
  members: { account: string; role: Role; custom_role_id: string | null }[];
  invitations: { id: string; recipient: string; role: Role; expires_at: string }[];
};
const path = (id: string) => '/organizations/' + id + '/team';
export function JoinTeam({ account, reload }: { account: string; reload: () => Promise<void> }) {
  const [invite, setInvite] = useState<{
    id: string;
    token: string;
    name: string;
    role: string;
  } | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const preview = () => {
      const match = /^#invite=([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/.exec(location.hash);
      if (!match) return;
      const id = match[1]!,
        token = match[2]!;
      const hash = location.hash;
      setInvite(null);
      setMessage('Checking invitation…');
      void platformWrite(path(id), 'owner', { action: 'preview', token }).then((r) => {
        if (!active || location.hash !== hash) return;
        setMessage(r.ok ? '' : r.error);
        if (r.ok) setInvite({ id, token, ...(r.data as { name: string; role: string }) });
      });
    };
    preview();
    window.addEventListener('hashchange', preview);
    return () => {
      active = false;
      window.removeEventListener('hashchange', preview);
    };
  }, []);
  return (
    <>
      <p>
        Your account ID for invitations <code style={{ overflowWrap: 'anywhere' }}>{account}</code>
      </p>
      {invite && (
        <div className="platform-note">
          <p>
            Join <strong>{invite.name}</strong> as {invite.role}?
          </p>
          <button
            className="btn black"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await platformWrite(path(invite.id), 'owner', {
                  action: 'accept',
                  token: invite.token,
                });
                if (!r.ok) {
                  setMessage(r.error);
                  return;
                }
                setInvite(null);
                location.replace('#workspaces');
                setMessage('Joined ' + invite.name + '.');
                await reload();
              } finally {
                setBusy(false);
              }
            }}
          >
            Accept invitation
          </button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </>
  );
}

export function Team({
  archived = false,
  id,
  name,
  offer,
}: {
  id: string;
  name: string;
  archived?: boolean;
  offer?: (account: string) => Promise<void>;
}) {
  const [team, setTeam] = useState<Roster | null>(null);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  async function update(body?: object, cursor?: string) {
    setBusy(true);
    setError('');
    setLink('');
    try {
      if (body) {
        const r = await platformWrite(path(id), 'owner', body);
        if (!r.ok) throw Error(r.error);
        const { token } = r.data as { token?: string };
        if (token) setLink(location.origin + '/platform#invite=' + id + '.' + token);
      }
      const r = await platformRead(path(id) + (cursor ? '?cursor=' + cursor : ''), 'owner');
      if (!r.ok) throw Error(r.error);
      const next = r.data as Roster;
      if (cursor && team) next.history.items = [...team.history.items, ...next.history.items];
      setTeam(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh the team and try again.');
      setTeam(null);
    } finally {
      setBusy(false);
    }
  }
  const owner = team?.role === 'owner';
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !busy) void update();
      }}
    >
      <summary>
        {archived ? 'Archived history for ' : 'Manage team for '}
        {name}
      </summary>
      {busy && <p role="status">Updating team…</p>}
      {error && (
        <p role="alert">
          {error}{' '}
          <button className="btn" disabled={busy} onClick={() => void update()}>
            Refresh team
          </button>
        </p>
      )}
      {link && (
        <label className="platform-form">
          Share this private link once. It expires in 24 hours.
          <input
            aria-label="Invitation link"
            readOnly
            value={link}
            onFocus={(e) => e.target.select()}
          />
          <button className="btn" onClick={() => setLink('')}>
            Hide link
          </button>
        </label>
      )}
      {team && (
        <>
          {' '}
          {!team.archived && (
            <>
              {!!team.github_bindings?.length && (
                <section className="platform-section">
                  <h3>Connected GitHub repositories</h3>
                  {team.github_bindings.map((binding) => (
                    <div className="account-method" key={binding.id}>
                      <div>
                        <strong>{binding.repository}</strong>
                        <p>
                          {!binding.available
                            ? 'Installation slot paused'
                            : binding.allow_comments
                              ? 'Repository, issues and approved comments'
                              : binding.allow_issues
                                ? 'Repository and issues'
                                : 'Repository only'}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        className="btn small steady"
                        onClick={() => {
                          if (
                            window.confirm(
                              'Disconnect ' +
                                binding.repository +
                                '? Affected agents will need new invitations. Other repositories stay connected.',
                            )
                          )
                            void update({ action: 'disconnect_github', binding: binding.id });
                        }}
                      >
                        Disconnect repository
                      </button>
                    </div>
                  ))}
                  <p>Disconnecting here leaves the app installed on GitHub.</p>
                </section>
              )}
              {team.github_setup &&
                (team.github_bindings?.length ?? 0) < (team.installation_limit ?? 1) && (
                  <section className="platform-note">
                    <h3>GitHub setup</h3>
                    <p>
                      Choose a GitHub installation for {name}. After verification, select one
                      repository and review permissions before connecting. Connect it before
                      inviting agents.
                    </p>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        setError('');
                        try {
                          const result = await startGithubSetup(id);
                          if (result.ok) location.assign(result.url);
                          else setError(result.error);
                        } catch {
                          setError('GitHub setup could not start. Try again.');
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Continue to GitHub
                    </button>
                  </section>
                )}
              <p>
                {team.members.length} {team.members.length === 1 ? 'member' : 'members'} ·{' '}
                {team.invitations.length} reserved · {team.limit} seats
              </p>
              <p className="platform-muted">
                Members can view events. Admins can also create events and invite or remove members.
                Only the owner can assign roles or transfer ownership.
              </p>
              {owner && team.custom_roles && (
                <section className="platform-section">
                  <h3>Custom roles</h3>
                  <p>
                    Members keep event viewing access. Assign one role per member for extra
                    permissions. A role cannot grant personal agent approvals or team management.
                  </p>
                  {team.custom_roles.map((role) => (
                    <RoleEditor
                      key={role.revision}
                      role={role}
                      assigned={team.members.filter((m) => m.custom_role_id === role.id).length}
                      busy={busy}
                      update={update}
                    />
                  ))}
                  {team.custom_roles.length < 20 && <RoleEditor busy={busy} update={update} />}
                </section>
              )}
              {team.members.some((m) => m.role === 'member' || (owner && m.role === 'admin')) && (
                <p>
                  Removing someone ends their workspace sessions and revokes their agent connections
                  here. Rejoining requires new grants.
                </p>
              )}
              {team.members.map((m) => (
                <div key={m.account} className="platform-row">
                  <code style={{ overflowWrap: 'anywhere' }}>{m.account}</code> · {m.role}
                  {owner && m.role === 'member' && !!team.custom_roles?.length && (
                    <RoleAssignment
                      key={m.custom_role_id ?? 'unassigned'}
                      account={m.account}
                      current={m.custom_role_id}
                      roles={team.custom_roles}
                      busy={busy}
                      update={update}
                    />
                  )}
                  {m.role !== 'owner' && (owner || m.role === 'member') && (
                    <div className="platform-actions">
                      {owner && offer && (
                        <button
                          className="btn"
                          disabled={busy}
                          onClick={async () => {
                            if (
                              !window.confirm(
                                'Offer ownership of ' +
                                  name +
                                  ' to ' +
                                  m.account +
                                  ' for five minutes? If accepted, you become a member, your pending invitations are cancelled, and the integration key and workspace sessions are revoked.',
                              )
                            )
                              return;
                            await offer(m.account);
                            await update();
                          }}
                        >
                          Offer ownership
                        </button>
                      )}
                      {owner && (
                        <button
                          disabled={busy}
                          className="btn"
                          onClick={() => {
                            const role = m.role === 'admin' ? 'member' : 'admin';
                            if (
                              window.confirm(
                                'Change ' + m.account + ' to ' + role + ' in ' + name + '?',
                              )
                            )
                              void update({ action: 'change', account: m.account, role });
                          }}
                        >
                          Make {m.role === 'admin' ? 'member' : 'admin'}
                        </button>
                      )}
                      <button
                        disabled={busy}
                        className="btn danger"
                        onClick={() => {
                          if (
                            window.confirm(
                              'Remove ' +
                                m.account +
                                ' from ' +
                                name +
                                ' and revoke all their agent connections here? Sessions will end. Rejoining will require new grants.',
                            )
                          )
                            void update({ action: 'remove', account: m.account });
                        }}
                      >
                        Remove member
                      </button>
                    </div>
                  )}
                </div>
              ))}
              <h3>Pending invitations ({team.invitations.length})</h3>
              {team.invitations.length > 0 && (
                <p>
                  Each invitation reserves a seat until accepted, cancelled or expired. Only the
                  named account can accept it.
                </p>
              )}
              <button className="btn" type="button" disabled={busy} onClick={() => void update()}>
                Refresh team status
              </button>
              {team.invitations.map((i) => (
                <div className="platform-row" key={i.id}>
                  <code style={{ overflowWrap: 'anywhere' }}>{i.recipient}</code> · {i.role} ·
                  Expires{' '}
                  <time dateTime={i.expires_at}>{new Date(i.expires_at).toLocaleString()}</time>
                  {(owner || i.role === 'member') && (
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() => void update({ action: 'cancel', invitation: i.id })}
                    >
                      Cancel invitation
                    </button>
                  )}
                </div>
              ))}
              {team.members.length + team.invitations.length < team.limit ? (
                <form
                  className="platform-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const data = new FormData(e.currentTarget);
                    void update({
                      action: 'invite',
                      account: String(data.get('account')).trim(),
                      role: data.get('role'),
                    });
                  }}
                >
                  <label>
                    Recipient account ID
                    <input required name="account" maxLength={36} minLength={36} />
                  </label>
                  <label>
                    Team role
                    <select name="role">
                      <option value="member">Member</option>
                      {owner && <option value="admin">Admin</option>}
                    </select>
                  </label>
                  <button className="btn black" disabled={busy}>
                    Create invitation
                  </button>
                </form>
              ) : (
                <p>All seats are taken or reserved.</p>
              )}
            </>
          )}
          <section aria-label={'Team history for ' + name}>
            <h3>Team history</h3>
            {!team.history.items.length && <p>No team changes recorded.</p>}
            {team.history.items.map((entry) => (
              <article key={entry.id} className="platform-row">
                <strong>
                  {operations[entry.operation] ?? entry.operation} ·{' '}
                  {entry.allowed ? 'Allowed' : 'Denied'}
                </strong>
                <p className="platform-muted">
                  <time dateTime={entry.created_at}>
                    {new Date(entry.created_at).toLocaleString()}
                  </time>
                </p>
                {entry.role_change && (
                  <p>
                    {describeRole(entry.role_change.before)} to{' '}
                    {describeRole(entry.role_change.after)}
                  </p>
                )}
                <details>
                  <summary>Account and target IDs</summary>
                  <p>
                    Actor <code style={{ overflowWrap: 'anywhere' }}>{entry.actor}</code>
                  </p>
                  <p>
                    {entry.operation === 'cancel' ? 'Invitation' : 'Account'}{' '}
                    <code style={{ overflowWrap: 'anywhere' }}>{entry.target}</code>
                  </p>
                </details>
              </article>
            ))}
            {team.history.next_cursor && (
              <button
                className="btn"
                disabled={busy}
                onClick={() => void update(undefined, team.history.next_cursor!)}
              >
                Load older changes
              </button>
            )}
          </section>
        </>
      )}
    </details>
  );
}
