# @leash/sdk

Private ESM client for Node 22.16 or newer in the Node 22 line. Import `integration` from `@leash/sdk` in a trusted server process. Pass the API origin and workspace key, then call `connect` with the authorized connection ID and access token. Never ship these values to a browser or log request bodies.

## Website proposals

Follow the [website pilot](../../docs/website-pilot.md) for the setup flow, token scopes and test checklist. Use the generated configuration on the receiving server. The following example assumes your own durable replay store and access checks.

```ts
import { websiteHandler } from '@leash/sdk';

const site = websiteHandler({
  api: process.env.LEASH_API_URL!,
  website: process.env.LEASH_PORTAL_URL!,
  site: process.env.LEASH_EVENT_ID!,
  key: process.env.ONLEASH_SITE_KEY!,
  resources: ['installation', 'quickstart'],
  consumeNonce: (id, expires) => replayStore.insertIfAbsent(id, expires),
  async read({ connection, task, resource }) {
    const principal = task
      ? await assignments.resolve(connection, task)
      : await accounts.resolve(connection);
    if (!principal || !(await canRead(principal, resource))) return null;
    const page = await docs.read(principal.tenant, resource);
    return { source: page.version, content: page.text };
  },
});
```

Call `site.receive(rawBody, signature)` at `POST /api/onleash`. Return its JSON result on success. Deny failures without echoing the body. Use `site.lookup(proposal, revision)` on the authenticated editor server. After a human confirms a version-checked edit, call `site.confirmApplied(proposal, revision, nativeChangeId)`. The [sample editor](../../apps/sample-portal/src/app/onleash/review/page.tsx) uses synthetic documents.

## Connect an agent to your product

In your workspace, create an event for the resource your server protects. Give each role the actions, expiry and call budget it needs. Register your product's exact HTTPS callback. Get the server settings from **Integrate this event**.

The following example assumes an existing signed-in user, a server-side session store and a server-generated operation ID. Keep the pending pairing bound to that user's session. The short example keeps the pairing object in memory. For multiple processes, use the [receiving portal](../../apps/sample-portal/src/app/connect) for a cookie-based flow.

```js
import { integration } from '@leash/sdk';

const auth = integration(process.env.LEASH_API_URL, process.env.LEASH_ORGANIZATION_KEY);

export async function start(session) {
  session.pending = await auth.pair(
    process.env.LEASH_WEB_URL,
    process.env.LEASH_EVENT_ID,
    process.env.LEASH_EVENT_ROLE,
    'https://your-app.example/connect/callback',
  );
  return session.pending.url;
}

export async function finish(session, callbackUrl) {
  const pending = session.pending;
  delete session.pending;
  session.credential = await pending.finish(callbackUrl);
}

export async function monthlyReport(session, operationId, loadMonthlyReport) {
  const agent = auth.connect(session.credential);
  const decision = await agent.authorize(
    { action: 'reports:read', resource: 'report:monthly' },
    operationId,
  );
  if (!decision.allowed) throw Error('Access denied');
  return loadMonthlyReport();
}
```

Use a fresh operation ID for each new operation and reuse it on retries. A replay never authorizes new work. Exceptions must stop the operation. Check every request, even if the user previously connected the same agent. Call `agent.revoke()` on disconnect and discard the credential. The owner can also revoke the entire connection in Onleash.

## Propose a GitHub action

Call `propose` with a validated GitHub action and a stable idempotency key. Retry a lost response with the same inputs and key. Read `status` using the returned action ID. A pending action needs owner approval. An uncertain result requires reconciliation before further writes.

## Check a comment receipt

Save the reviewed action ID, connection ID, digest and exact proposal together before dispatch. Use the expected GitHub App ID from trusted configuration. Retrieve the comment independently through an authenticated provider read against the approved repository. Keep credentials and comment bodies out of logs.

```js
import { matchesCommentReceipt } from '@leash/sdk';

const status = await client.status(reviewed.id);
const matches = matchesCommentReceipt(
  {
    id: reviewed.id,
    connection_id: reviewed.connection_id,
    digest: reviewed.digest,
    proposal: reviewed.proposal,
    appId: configuredAppId,
  },
  status,
  providerComment,
);
if (!matches) throw Error('Comment evidence does not match the reviewed action');
```

The helper performs a local comparison. It relies on the caller to authenticate both sources. A match confirms historical evidence only. Submit every new operation through the authorization service with its own idempotency key. Stop on denial or unavailable authorization.
