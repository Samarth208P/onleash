# @leash/sdk

Private ESM client for Node 22.16 or newer in the Node 22 line. Import `integration` from `@leash/sdk` in a trusted server process. Pass the API origin and workspace key, then call `connect` with the authorized connection ID and access token. Never ship these values to a browser or log request bodies.

Call `propose` with a validated GitHub action and a stable idempotency key. Retry a lost response with the same inputs and key. Read `status` using the returned action ID. A pending action needs owner approval. An uncertain result requires reconciliation before further writes.
