# API redaction checks

The [PostgreSQL regression](../apps/api/test/redaction.test.ts) exercises two accounts in separate workspaces. Run it with the API suite against a disposable PostgreSQL database by setting `TEST_DATABASE_URL` and running `pnpm exec vitest run apps/api/test/redaction.test.ts apps/api/test/api.test.ts`. Without a database the checks are skipped. Use synthetic markers only.

| Surface | Positive control | Exclusion check |
| --- | --- | --- |
| Activity and analytics | Each owner sees its own synthetic resource and reason in detailed activity. Metrics count one decision and one failed job. | Metrics omit private fixture text and the foreign decision ID. A different owner receives 404. |
| Exports | The owner receives the exact four allowed decision fields. Part boundaries and counts reconcile. | Both export endpoints deny the other owner. Responses exclude synthetic markers and foreign decision IDs. |
| API logging | Each routed request produces a completion event. The [API tests](../apps/api/test/api.test.ts) include a simulated provider failure. | Inspect the arguments passed to the application logger for bearer, cookie, resource, provider and body markers, and for agent and decision IDs. |
| Error handling | Invalid identifiers and malformed paths return 400. Overlong path parameters return 414. | Neither routing errors nor ordinary validation errors may echo synthetic markers. Malformed paths retain the generated request ID and privacy headers. |

On 19 December 2026 the malformed participant URL check initially reproduced the full path in the router response. The [API](../apps/api/src/app.ts) now handles these failures before normal route hooks. The focused run passed 41 tests across two files on local PostgreSQL 17.

This check covers API responses and application logging arguments. It does not inspect proxy logs, hosting diagnostics, browser analytics or downstream log collectors. Before release, repeat the synthetic drill through the deployed ingress and inspect those systems separately. Record the revision, environment, checks and counts without copying any raw credentials or participant links.
