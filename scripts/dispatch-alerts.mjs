import { URL } from 'node:url';

function statusOf({ dispatch_warning, stalled }) {
  if (typeof dispatch_warning !== 'boolean' || typeof stalled !== 'boolean')
    throw Error('Invalid dispatch snapshot');
  return stalled ? 'stalled' : dispatch_warning ? 'warning' : 'healthy';
}

export function createDispatchMonitor(endpoint, observe, send, report) {
  const url = URL.parse(endpoint);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash)
    throw Error('Configure DISPATCH_ALERT_URL with a private HTTPS receiver');

  let acknowledged = 'healthy';
  return async function poll() {
    let status;
    try {
      status = statusOf(await observe());
    } catch {
      report('Dispatch snapshot unavailable');
      status = 'unknown';
    }
    if (status === acknowledged) return;
    try {
      const response = await send(url, {
        method: 'POST',
        redirect: 'error',
        signal: globalThis.AbortSignal.timeout(5000),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          service: 'onleash-dispatch',
          status,
          observed_at: new Date().toISOString(),
        }),
      });
      await response.body?.cancel();
      if (!response.ok) throw Error('Alert rejected');
      acknowledged = status;
    } catch {
      // A lost acknowledgement may hide a successful delivery. Send even a
      // return to the previous state on the next poll.
      acknowledged = null;
      report('Dispatch notification failed');
    }
  };
}
