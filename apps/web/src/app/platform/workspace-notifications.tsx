'use client';

import { useState } from 'react';
import { platformWrite, type workspaceSnapshot } from './actions';

type Workspace = Extract<Awaited<ReturnType<typeof workspaceSnapshot>>, { ok: true }>['workspace'];
type Settings = NonNullable<Workspace['notifications']>;
const topics = [
  ['executions', 'Daily execution limit'],
  ['comments', 'Daily comment limit'],
] as const;

export function WorkspaceNotifications({
  workspace,
  settings,
  refresh,
}: {
  workspace: string;
  settings: Settings;
  refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { target } = settings;
  async function change(topic: (typeof topics)[number][0]) {
    setBusy(true);
    setError('');
    try {
      const reply = await platformWrite('/organization/notifications', 'organization', {
        organization_id: workspace,
        topic,
        subscribe: settings[topic] === 'off',
        version: target?.version ?? null,
      });
      if (!reply.ok) setError(reply.error);
    } catch {
      setError('Change unconfirmed. Check the current subscription before trying again.');
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  return (
    <details className="workspace-notifications">
      <summary>External notifications</summary>
      {target ? (
        <p>
          Send an alert to <strong>{target.host}</strong> when a daily limit is reached. Alerts
          contain only the limit type and a delivery reference. Subscribe only if you recognize this
          destination.
        </p>
      ) : (
        <p>Delivery is unavailable. You can still unsubscribe below.</p>
      )}
      {topics.map(([topic, label]) => {
        const state = settings[topic];
        const subscribed = state !== 'off';
        if (!target && !subscribed) return null;
        return (
          <div className="account-method" key={topic}>
            <span>
              {label} · {state === 'changed' ? 'Destination changed' : subscribed ? 'On' : 'Off'}
            </span>
            <button
              type="button"
              className="btn small steady"
              aria-label={(subscribed ? 'Unsubscribe from ' : 'Subscribe to ') + label}
              disabled={busy}
              onClick={() => void change(topic)}
            >
              {subscribed ? 'Unsubscribe' : 'Subscribe'}
            </button>
          </div>
        );
      })}
      <p>
        Unsubscribing cancels pending alerts. A delivery already underway may still arrive. If the
        destination changes, unsubscribe before choosing the new one.
      </p>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
