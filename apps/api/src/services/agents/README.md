# Agent services

Plan owner-scoped reads across agents, connections, decisions and jobs. Resolve ownership before loading activity. Aggregate decisions separately from job outcomes so retries and joins cannot inflate totals. Keep HTTP handlers in [platform routes](../../platform.ts) and use the existing database connection.
