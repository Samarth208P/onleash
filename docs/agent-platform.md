# Reusable agent platform

Owners register agents using signing-key control, and organizations publish events with permissions, resources, expiry and call limits. A consent handoff lets an owner approve a connection. The receiving backend checks authorization before each protected operation. Revocation prevents future decisions from allowing access.

The platform uses a purpose-built code handoff with PKCE and exact redirect matching. It does not claim full OAuth/OIDC compliance. See [connected workflows](connected-workflows.md).
