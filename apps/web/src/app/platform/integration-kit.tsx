'use client';
import { useState } from 'react';
import type { PlatformEvent } from '@leash/shared';

export function IntegrationKit({ event, api }: { event: PlatformEvent; api: string }) {
  const [selected, select] = useState(event.roles[0]?.name ?? '');
  const [status, setStatus] = useState('');
  const role = event.roles.find((r) => r.name === selected);
  const web =
    typeof window === 'undefined' ? 'https://onleash-pearl.vercel.app' : window.location.origin;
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
    `LEASH_EVENT_ACTION=${role?.permissions[0] ?? ''}`,
  ].join('\n');
  return (
    <details className="platform-integration">
      <summary>Integrate this event</summary>
      <p>
        Use the receiving portal as a working starter. Your organization key stays on your server.
      </p>
      <label>
        Integration role
        <select
          value={selected}
          onChange={(e) => {
            select(e.target.value);
            setStatus('');
          }}
        >
          {event.roles.map((r) => (
            <option key={r.name}>{r.name}</option>
          ))}
        </select>
      </label>
      {!event.redirect_uri ? (
        <p role="alert">
          This event has no callback. Its invitation works, but a website integration needs a new
          event with an exact callback URL.
        </p>
      ) : (
        <p>
          Registered callback: <code>{event.redirect_uri}</code>.{' '}
          {new URL(event.redirect_uri).pathname !== '/connect/callback' &&
            'Adapt the starter callback route to this exact path.'}
        </p>
      )}
      <pre className="platform-code">{config}</pre>
      <button
        className="btn black"
        type="button"
        disabled={!event.redirect_uri || !role?.permissions.length}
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
          Open <code>/connect</code> on your app. Connect an agent and approve this role.
        </li>
        <li>
          {role?.permissions[0] === 'research:run'
            ? 'Choose Run repository research and review the completed result. Revoke in onleash, then confirm further runs and result reads are denied.'
            : 'Try the protected resource. Revoke in onleash, then try again: access must be denied.'}
        </li>
      </ol>
      <p className="platform-muted">
        The starter checks <code>{role?.permissions[0]}</code> on <code>{event.resource}</code>.
        Check every additional protected operation on your server. Tokens last at most an hour;
        reconnect when expired. Event access ends {new Date(event.expires_at).toLocaleString()}.
      </p>
      <a href="https://github.com/Samarth208P/onleash/blob/main/docs/organization-quickstart.md">
        Integration guide and troubleshooting
      </a>
    </details>
  );
}
