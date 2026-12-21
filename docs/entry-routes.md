# Web entry routes

Use `/platform` for owner onboarding and `/platform/organizations` for workspace setup. The web app and sample portal have separate origins. A root-relative link stays on the current origin. Keep real invitations, callback parameters and participant tokens out of documentation and logs.

| App | Path | Entry and destination |
| --- | --- | --- |
| web | `/` | Get started opens owner sign-in. Try with sample data opens the isolated demo. The legacy links lead to participant setup, the qualification dashboard and new requests. |
| web | `/platform` | Owner workspace. Sections are owner-home, agents, approvals, activity, settings and developers. The reviews fragment opens Approvals with execution reviews first. An unknown fragment shows home. The invite fragment opens developers. |
| web | `/platform/organizations` | Organization onboarding and access. The qualification link deliberately enters the older dashboard. |
| web | `/platform/connect` | Review an event or session before granting access. Use the original invitation for the correct context. |
| web | `/auth/github/callback` | Owner sign-in returns to the workspace, settings, organization access or a validated connection destination. Invalid destinations fall back to the workspace. |
| web | `/platform/github` | Workspace GitHub installation status. Returns to the developers section. |
| web | `/platform/github/callback` | Installation callback starts verification or returns a setup result. |
| web | `/platform/github/verify` | Verification returns to the workspace GitHub status page. |
| web | `/demo` | Example experience with an exit to the real workspace. |
| web | `/guide` | Qualification guide links to the qualification dashboard. |
| web | `/evidence` | Historical evidence links to external records and the qualification dashboard. |
| web | `/dashboard` | Legacy qualification requests. Opens a request or starts a new one. |
| web | `/dashboard/new` | Creates a qualification request and links to its details. |
| web | `/dashboard/requests/[id]` | Request detail and report entry. |
| web | `/dashboard/requests/[id]/report` | Individual qualification report. |
| web | `/setup` | Accepts a participant token or link and opens its local participant page. |
| web | `/participant/[token]` | Participant setup and recovery through the original link or setup form. |
| web | `/github/callback` | Participant installation return. A valid flow returns to its participant page. |
| sample-portal | `/` | Legacy sample qualification evidence. |
| sample-portal | `/challenge/[requestId]` | Sample challenge detail with a link to portal home. |
| sample-portal | `/connect` | Sample connection start and result. |
| sample-portal | `/connect/start` | Starts a connection on the configured web origin at the platform connect page. |
| sample-portal | `/connect/callback` | Checks the response and returns to the portal connect page with success or failure. |
| sample-portal | `/api/leash/webhook` | Server delivery endpoint. Exclude from browser navigation. |

## Stale links and redirects

The [web configuration](../apps/web/next.config.ts) has no blanket redirect from the qualification dashboard. Old dashboard bookmarks still open qualification, so update owner-facing links individually. Preserve the dashboard links in qualification material. Distinguish participant, sign-in and workspace installation callbacks when updating OAuth settings. A stale invitation needs a fresh authorized link. Never forward its query or fragment to a different flow.

The [route check](../scripts/check-doc-links.mjs) compares this inventory with tracked page and handler files. It checks route coverage only. Browser journeys cover workspace behavior separately.
