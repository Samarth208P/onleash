'use client';
import { useState } from 'react';
import Link from 'next/link';
import { platformWrite } from '../actions';

interface ConsentProps {
  workspace: string;
  review: string;
  workspaceName: string;
  accountLogin: string;
  accountType: string;
  repositories: { id: number; fullName: string; canReadIssues: boolean; canComment: boolean }[];
}
export function Consent({
  workspace,
  review,
  workspaceName,
  accountLogin,
  accountType,
  repositories,
}: ConsentProps) {
  const [selected, setSelected] = useState('');
  const [scope, setScope] = useState('metadata');
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState('');
  const [error, setError] = useState('');
  const repo = repositories.find((r) => String(r.id) === selected);
  const issues = !!repo?.canReadIssues && scope !== 'metadata';
  const comments = issues && !!repo?.canComment && scope === 'comments';
  if (connected)
    return (
      <section role="status">
        <h1>Repository connected</h1>
        <p>
          <strong>{connected}</strong> is connected to <strong>{workspaceName}</strong>.
        </p>
        <p>
          Use <code>github:{connected}</code> as the resource for a new event. Existing grants
          cannot switch to a replacement installation.
        </p>
        <Link className="btn black" href="/platform/organizations">
          Return to workspaces
        </Link>
      </section>
    );
  return (
    <>
      <h1>Review access</h1>
      <form
        className="platform-form platform-panel"
        style={{ overflowWrap: 'anywhere' }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!repo || busy) return;
          setBusy(true);
          setError('');
          try {
            const response = await platformWrite(
              '/organizations/' + workspace + '/github/activate',
              'owner',
              { review, repository_id: repo.id, issues, comments },
            );
            if (!response.ok) {
              setError(response.error);
              return;
            }
            const data = response.data as { status?: string; repository?: string } | null;
            if (
              data?.status === 'connected' &&
              data.repository?.toLowerCase() === repo.fullName.toLowerCase()
            )
              setConnected(repo.fullName);
            else
              setError(
                'Could not confirm the connection. Check your workspace before trying again.',
              );
          } catch {
            setError('Could not confirm the connection. Check your workspace before trying again.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>
          Connect <strong>{workspaceName}</strong> to one repository from the GitHub{' '}
          {accountType === 'Organization' ? 'organization' : 'account'}{' '}
          <strong>{accountLogin}</strong>.
        </p>
        <label>
          Repository
          <select
            required
            disabled={busy}
            value={selected}
            onChange={(e) => {
              setSelected(e.target.value);
              setScope('metadata');
              setError('');
            }}
          >
            <option value="">Choose a repository</option>
            {repositories.map((r) => (
              <option key={r.id} value={r.id}>
                {r.fullName}
              </option>
            ))}
          </select>
        </label>
        <label>
          Permissions
          <select disabled={busy || !repo} value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="metadata">Read repository metadata only</option>
            {repo?.canReadIssues && <option value="issues">Read metadata and issues</option>}
            {repo?.canReadIssues && repo.canComment && (
              <option value="comments">Read metadata and issues, post approved comments</option>
            )}
          </select>
        </label>
        {repo && (
          <p aria-live="polite">
            Agents with permission can read metadata{issues ? ' and issues' : ''} in{' '}
            <strong>{repo.fullName}</strong>.{' '}
            {comments
              ? 'The agent owner must approve the exact text of each comment before it is posted.'
              : 'Agents cannot post comments.'}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="btn black" type="submit" disabled={busy || !repo}>
          {busy ? 'Connecting…' : 'Connect repository'}
        </button>
      </form>
    </>
  );
}
