# @leash/sdk

Private ESM client for Node 22.16 or newer in the Node 22 line. Import `integration` from `@leash/sdk` in a trusted server process. Pass the API origin and workspace key, then call `connect` with the authorized connection ID and access token. Never ship these values to a browser or log request bodies.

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
