'use client';
import { useEffect, useState } from 'react';
import type { PlatformConnection } from '@leash/shared';
import { platformWrite } from '../../app/platform/actions';
import { CopyButton, PairCode } from './controls';
import { canPair } from './owner';
import { Effect, State } from './status';

type Task = 'limit' | 'token' | 'revoke';
type Credential = { access_token: string; expires_at: string };
const date = (s: string) => new Date(s).toLocaleString();

export function ConnectionCard({
  connection: c,
  audience,
  canRevoke = true,
  refresh,
}: {
  connection: PlatformConnection;
  audience: 'owner' | 'organization';
  canRevoke?: boolean;
  refresh: () => Promise<void>;
}) {
  const [limit, setLimit] = useState(String(c.max_calls));
  const [task, setTask] = useState<Task>();
  const [failed, setFailed] = useState<Task>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [credential, setCredential] = useState<Credential>();
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 1500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!credential) return;
    const timer = setTimeout(
      () => setCredential(undefined),
      Math.max(0, Date.parse(credential.expires_at) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [credential]);
  const busy = !!task;
  const workspace = c.organization_name + ' · ' + c.organization_id.slice(0, 8);
  const owner = audience === 'owner';
  const dirty = limit !== String(c.max_calls);
  const valid = Number.isInteger(Number(limit)) && Number(limit) > 0 && Number(limit) < c.max_calls;
  const capped = c.used_calls >= c.max_calls;
  const state = c.revoked_at
    ? 'Revoked'
    : capped
      ? 'Capped'
      : !c.active
        ? 'Inactive'
        : c.used_calls >= c.max_calls * 0.9
          ? 'Near limit'
          : 'Active';
  async function act(op: Task) {
    if (busy) return;
    setTask(op);
    setError('');
    setNotice('');
    setFailed(undefined);
    try {
      const result = await platformWrite(
        '/' + audience + '/connections/' + c.id + '/' + op,
        audience,
        op === 'limit' ? { max_calls: Number(limit) } : undefined,
      );
      if (!result.ok) throw Error(result.error);
      if (op === 'token') {
        setCredential(result.data as Credential);
        setNotice('Credential issued.');
      } else {
        if (op === 'revoke') {
          setCredential(undefined);
          setConfirm(false);
        }
        setNotice(op === 'limit' ? 'Limit saved.' : 'Access revoked.');
        await refresh();
      }
    } catch (e) {
      setFailed(op);
      setError(e instanceof Error ? e.message : 'Request interrupted. Refresh to verify.');
    } finally {
      setTask(undefined);
    }
  }
  return (
    <article className="platform-row agent-card scope-card">
      <div className="scope-tools">
        <h3 id={'grant-name-' + c.id}>
          {c.agent_name} / {c.event_name}
        </h3>
        <State
          tone={
            state === 'Active'
              ? 'ok'
              : state === 'Capped' || state === 'Near limit'
                ? 'wait'
                : 'blocked'
          }
        >
          {state}
        </State>
      </div>
      <p id={'grant-workspace-' + c.id}>
        Workspace {workspace} · {c.role}
      </p>
      <p>{c.resource}</p>
      <ul className="platform-permissions">
        {c.permissions.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <p>
        {c.used_calls} of {c.max_calls} authorized calls · Expires {date(c.expires_at)}
      </p>
      <progress
        value={c.used_calls}
        max={Math.max(c.max_calls, c.used_calls)}
        aria-label={c.agent_name + ' usage'}
      />
      {dirty && !c.revoked_at && <State tone="wait">Unsaved scope changes</State>}
      <details
        className="scope-controls"
        onToggle={(e) => {
          if (!e.currentTarget.open) {
            setConfirm(false);
            setCredential(undefined);
          }
        }}
      >
        <summary>{c.revoked_at || !canRevoke ? 'Connection details' : 'Manage access'}</summary>
        <details>
          <summary>Workspace and connection IDs</summary>
          <p>Workspace</p>
          <code>{c.organization_id}</code>
          <p>Connection</p>
          <code>{c.id}</code>
        </details>
        <small>Calls count reservations, including unfinished work.</small>
        {owner && c.active && !c.revoked_at && (
          <>
            <details>
              <summary>Call limit</summary>
              <form
                className="platform-limit"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (valid) void act('limit');
                }}
              >
                <label>
                  Total calls
                  <input
                    type="number"
                    min={1}
                    max={c.max_calls}
                    required
                    value={limit}
                    disabled={busy}
                    onChange={(e) => setLimit(e.target.value)}
                  />
                </label>
                {dirty && (
                  <p>
                    {valid
                      ? Number(limit) <= c.used_calls
                        ? 'Blocks further calls immediately.'
                        : 'Remaining calls: ' + (Number(limit) - c.used_calls)
                      : 'Enter a lower positive whole number.'}
                  </p>
                )}
                <small>Offchain · Limits can only decrease.</small>
                <button
                  className="btn"
                  disabled={busy || !valid}
                  title={
                    busy
                      ? 'Request in progress'
                      : !valid
                        ? 'Enter a lower positive limit'
                        : undefined
                  }
                >
                  {task === 'limit' ? 'Saving…' : failed === 'limit' ? 'Retry' : 'Lower limit'}
                </button>
                {dirty && (
                  <button
                    type="button"
                    disabled={busy}
                    className="btn"
                    onClick={() => setLimit(String(c.max_calls))}
                  >
                    Discard
                  </button>
                )}
              </form>
            </details>
            {c.github_bound === false && c.permissions.some((p) => p.startsWith('github:')) && (
              <p>
                This connection has no active GitHub installation. Ask the workspace manager to
                connect the repository and issue a new event invitation.
              </p>
            )}
            {canPair(c) && (
              <details>
                <summary>Pair MCP</summary>
                <p>
                  Pairing lets an assistant use{' '}
                  {c.permissions.filter((p) => p.startsWith('github:')).join(', ')} on {c.resource}{' '}
                  within this connection’s limits. onleash checks each request. Comments still need
                  owner approval. Pairing does not change independent GitHub access.
                </p>
                <PairCode id={c.id} />
              </details>
            )}
            <details
              onToggle={(e) => {
                if (!e.currentTarget.open) setCredential(undefined);
              }}
            >
              <summary>Runtime credential</summary>
              <Effect target={c.agent_name}>
                Bearer access for one hour. Share only with the runtime.
              </Effect>
              {credential ? (
                <>
                  <p>Expires {date(credential.expires_at)}</p>
                  <pre className="platform-code">{credential.access_token}</pre>
                  <div className="platform-actions">
                    <CopyButton value={credential.access_token} label="Copy credential" />
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setCredential(undefined)}
                    >
                      Hide credential
                    </button>
                  </div>
                </>
              ) : (
                <button className="btn small" disabled={busy} onClick={() => void act('token')}>
                  {task === 'token'
                    ? 'Issuing…'
                    : failed === 'token'
                      ? 'Retry'
                      : 'Issue credential'}
                </button>
              )}
            </details>
          </>
        )}
        {canRevoke &&
          !c.revoked_at &&
          (confirm ? (
            <div className="scope-confirm">
              <Effect target={workspace + ' / ' + c.agent_name + ' / ' + c.event_name}>
                Revoking this connection permanently stops new onleash requests for {c.resource}{' '}
                through this grant, including paired assistants. Other connections, independent
                access and completed work remain unchanged.
              </Effect>
              <div className="platform-actions">
                <button className="btn" disabled={busy} onClick={() => setConfirm(false)}>
                  Cancel
                </button>
                <button
                  className="btn scope-final"
                  aria-describedby={'grant-name-' + c.id + ' grant-workspace-' + c.id}
                  disabled={busy}
                  onClick={() => void act('revoke')}
                >
                  {task === 'revoke'
                    ? 'Revoking…'
                    : failed === 'revoke'
                      ? 'Retry'
                      : 'Confirm revocation'}
                </button>
              </div>
            </div>
          ) : (
            <button
              className="btn small danger"
              aria-describedby={'grant-name-' + c.id + ' grant-workspace-' + c.id}
              disabled={busy}
              onClick={() => setConfirm(true)}
            >
              Revoke connection
            </button>
          ))}
      </details>
      {busy && (
        <div role="status">
          <State tone="busy">
            {task === 'token'
              ? 'Issuing credential…'
              : task === 'limit'
                ? 'Saving limit…'
                : 'Revoking access…'}
          </State>
        </div>
      )}
      {notice && (
        <div role="status">
          <State tone="ok">✓ {notice}</State>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}
