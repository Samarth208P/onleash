'use client';
import { useState } from 'react';
import type { PlatformEvent } from '@leash/shared';

export function IntegrationKit({ event, api }: { event: PlatformEvent; api: string }) {
  const [selected, select] = useState(event.roles[0]?.name ?? '');
  const [status, setStatus] = useState('');
  const [permission, setPermission] = useState('');
  const role = event.roles.find((r) => r.name === selected);
  const action = role?.permissions.includes(permission) ? permission : role?.permissions[0];
  const github = action?.startsWith('github:');
  const web = typeof window === 'undefined' ? '' : window.location.origin;
  const portal = event.redirect_uri
    ? new URL(event.redirect_uri).origin
    : 'https://your-app.example';
  const config = [
    '# Server-only environment. Replace the key locally; never use NEXT_PUBLIC_ for secrets.',
    `LEASH_API_URL=${api}`,
    `LEASH_WEB_URL=${web}`,
    `LEASH_PORTAL_URL=${portal}`,
    'LEASH_ORGANIZATION_KEY=REPLACE_WITH_YOUR_ORGANIZATION_KEY',
    `LEASH_EVENT_ID=${event.id}`,
    `LEASH_EVENT_ROLE=${JSON.stringify(selected)}`,
    `LEASH_EVENT_RESOURCE=${JSON.stringify(event.resource)}`,
    `LEASH_EVENT_ACTION=${action ?? ''}`,
  ].join('\n');
  return (
    <details className="platform-integration">
      <summary>Integrate this event</summary>
      <p>
        Your product starts a private session for each user. Onleash shows the requested role,
        permissions and limits before the user approves an agent.
      </p>
      <label>
        Integration role
        <select
          value={selected}
          onChange={(e) => {
            select(e.target.value);
            setPermission('');
            setStatus('');
          }}
        >
          {event.roles.map((r) => (
            <option key={r.name}>{r.name}</option>
          ))}
        </select>
      </label>
      <label>
        Operation to check
        <select
          value={action}
          onChange={(e) => {
            setPermission(e.target.value);
            setStatus('');
          }}
        >
          {role?.permissions.map((item) => (
            <option key={item}>{item}</option>
          ))}
        </select>
      </label>
      <p className="platform-muted">
        This example checks one operation. The user approves the full role, up to {role?.max_calls}{' '}
        calls.
      </p>
      {!event.redirect_uri ? (
        <p role="alert">
          This event has no callback. Its invitation works, but a website integration needs a new
          event with an exact callback URL.
        </p>
      ) : (
        <p>
          Return users to <code>{event.redirect_uri}</code>.{' '}
          {new URL(event.redirect_uri).pathname !== '/connect/callback' &&
            'Adapt the starter callback route to this exact path.'}
        </p>
      )}
      {event.redirect_uri && (
        <>
          <pre className="platform-code">{config}</pre>
          <button
            className="btn black"
            type="button"
            disabled={!action || !web}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(config);
                setStatus('Configuration copied. Add the organization key on your server.');
              } catch {
                setStatus('Select the configuration above and copy it manually.');
              }
            }}
          >
            Copy server configuration
          </button>
          <p role="status">{status}</p>
          <ol className="integration-steps">
            <li>
              <a href="https://github.com/Samarth208P/onleash/tree/main/apps/sample-portal">
                Use the Next.js receiving portal
              </a>{' '}
              and set these environment variables.
            </li>
            <li>
              Link your Connect agent button to <code>/connect/start</code> on your app. Start a new
              session for each user. The server checks the callback and exchanges the one-time code.
            </li>
            <li>
              {github
                ? 'Use the server SDK to propose GitHub actions against the connected repository. Comments require separate approval. The starter’s example resource does not execute GitHub actions.'
                : action === 'research:run'
                  ? 'Choose Run repository research and review the completed result. Revoke in onleash, then confirm further runs and result reads are denied.'
                  : 'Try the protected resource. Revoke in onleash, then try again: access must be denied.'}
            </li>
          </ol>
          <p className="platform-muted">
            Check <code>{action}</code> on <code>{event.resource}</code> before each operation. Deny
            access on errors or replayed decisions. Reconnect after token expiry, at most one hour.
            Access ends {new Date(event.expires_at).toLocaleString()}.
          </p>
        </>
      )}
      <a href="https://github.com/Samarth208P/onleash/blob/main/docs/organization-quickstart.md">
        Integration guide and troubleshooting
      </a>
    </details>
  );
}
