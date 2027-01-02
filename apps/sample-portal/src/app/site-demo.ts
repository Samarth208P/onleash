import 'server-only';
import { websiteHandler } from '@leash/sdk';
import { randomUUID } from 'node:crypto';
import { connectionConfig } from './connect/config';

// Single-process synthetic data only. No user documents or production writes.
const docs = new Map([
  ['installation', { source: '1', content: 'Install the example app.' }],
  ['quickstart', { source: '1', content: 'Open the sample project.' }],
]);
const state = globalThis as typeof globalThis & {
  onleashDemo?: { docs: typeof docs; seen: Map<string, number>; changes: Map<string, string> };
};
const demo = (state.onleashDemo ??= { docs, seen: new Map(), changes: new Map() });
export function demoHandler() {
  const conf = connectionConfig(),
    key = process.env.ONLEASH_SITE_KEY;
  if (!conf || !key || conf.action !== 'website:read') throw Error('Demo disabled');
  return websiteHandler({
    site: conf.event,
    api: conf.api,
    website: conf.portal,
    key,
    resources: [...demo.docs.keys()],
    consumeNonce: async (n, expires) => {
      for (const [old, t] of demo.seen) if (t < Date.now()) demo.seen.delete(old);
      if (demo.seen.has(n)) return false;
      demo.seen.set(n, expires);
      return true;
    },
    read: async ({ resource }) => demo.docs.get(resource) ?? null,
  });
}
export async function applyDemo(id: string, revision: number) {
  const api = demoHandler();
  const change = await api.lookup(id, revision);
  const ref = id + '/' + revision;
  let nativeId = demo.changes.get(ref);
  if (!nativeId) {
    const doc = demo.docs.get(change.resource);
    if (!doc || doc.source !== change.source || change.status !== 'accepted')
      throw Error('Stale source');
    nativeId = randomUUID();
    demo.changes.set(ref, nativeId);
    demo.docs.set(change.resource, { source: nativeId, content: change.suggestion });
  }
  await api.confirmApplied(id, revision, nativeId);
}
