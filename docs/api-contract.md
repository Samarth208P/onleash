# API contract

Runtime schemas in `packages/shared/src` are authoritative. The API exposes organization-scoped agent requests and a separate reusable connection platform under `/v1/platform`. Requests require idempotency keys; protected reads verify the current authorization state. Signed results include requested checks, observations, audience, timestamps and failures.

The receiving application must verify signatures, audience, freshness and the required checks, then consult current authorization before acting. See [connected workflows](connected-workflows.md) and the sample portal.
