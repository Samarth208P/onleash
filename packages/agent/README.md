# @onleash/agent

A bounded research runtime for public GitHub repositories. It proves control of a per-agent Ed25519 key and signs a summary of a pinned README commit. The API uses `LEASH_RUNTIME_URL` and `LEASH_RUNTIME_SECRET`; the runtime also needs `LEASH_AGENT_SEED`. It does not perform repository writes or wallet transactions.
