# Product direction after the hackathon

The production candidate is the connection lifecycle: agent key proof, organization-scoped consent, protected-resource authorization, usage records and revocation. The public-repository research job is one adapter that exercises this lifecycle.

## Priorities

1. Validate a real receiving customer workflow and measure completed connections, denied calls after revocation, failed jobs and setup time.
2. Harden the core service with stable worker capacity, backups and restore drills, monitoring, rate limits, abuse controls, tenant isolation review and key rotation.
3. Version the integration API and SDK, define compatibility rules, and test an independent receiving application.
4. Research portable agent identity separately. Keep registration based on agent signing-key control until a need for public discovery is demonstrated.

The current hosted deployment is a pilot. A production rollout needs fresh environment configuration and migration planning; this branch removes the previous qualification stack and changes the initial SQL migration.
