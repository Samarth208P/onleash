# Connected research workflow

The owner registers an agent, creates or joins an organization event, and approves a scoped connection. An explicit research action reserves a call and queues a bounded public-repository job. The worker rechecks current authorization before work and before releasing the signed result. The receiving server checks the signature and current permission before showing protected content.

Managed agents use per-agent Ed25519 signing keys. External agents prove control of their own keys. The sample task summarizes a public README at a pinned commit. Jobs are idempotent, leased and retryable; revocation or expiry suppresses late results. The receiving portal demonstrates code exchange, protected result reads and webhook decisions.

Production work still includes a stable worker, backup and restore drills, monitoring, key rotation, tenant isolation review and an independently integrated customer application. The current pilot has no uptime SLA.
