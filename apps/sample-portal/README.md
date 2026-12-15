# @onleash/sample-portal

A receiving application example. It starts a connection, exchanges the returned code on the server, checks authorization before protected operations, verifies signed research results, and records webhook decisions in its own PostgreSQL schema. Configure its API and web origins, organization key, event ID and portal database URL from the root `.env.example`.

The portal is an integration example; each receiving service must enforce its own protected-resource checks.
