# Web entry routes

Use `/platform` for owner onboarding and `/platform/organizations` for workspace setup. The web app and sample portal have separate origins. A root-relative link stays on the current origin. Keep real invitations, callback parameters and participant tokens out of documentation and logs.

| App | Path | Entry and destination |
| --- | --- | --- |
| web | `/` | Get started opens owner sign-in. Try with sample data opens the isolated demo. The legacy links lead to participant setup, the qualification dashboard and new requests. |
| web | `/help` | Public recovery steps, preview limits, integration guidance and separate public and private contact routes. |
| web | `/platform` | Owner workspace. Sections are owner-home, agents, approvals, activity, settings and developers. The reviews fragment opens Approvals with execution reviews first. An unknown fragment shows home. The invite fragment opens developers. |
| web | `/platform/organizations` | Organization onboarding and access. The qualification link deliberately enters the older dashboard. |
| web | `/platform/work` | Personal website connections, scoped MCP consent, jobs and proposal reviews. |
| web | `/platform/connect` | Review an event or session before granting access. Use the original invitation for the correct context. |
| web | `/auth/github/callback` | Owner sign-in returns to the workspace, settings, organization access or a validated connection destination. Invalid destinations fall back to the workspace. |
| web | `/platform/github` | Workspace GitHub installation status. Returns to the developers section. |
| web | `/platform/github/callback` | Installation callback starts verification or returns a setup result. |
| web | `/platform/github/verify` | Verification returns to the workspace GitHub status page. |
| web | `/demo` | Example experience with an exit to the real workspace. |
| web | `/guide` | Qualification guide links to the qualification dashboard. |
| web | `/evidence` | Historical evidence links to external records and the qualification dashboard. |
| web | `/evidence/status` | Cached read-only Sepolia deployment status snapshot for the evidence page. |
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
| sample-portal | `/api/onleash` | Signed website verification and synthetic resource reads. Server only. |
| sample-portal | `/onleash/review` | Authenticated sample editor for human application of an accepted revision. |

## Stale links and redirects

The [web configuration](../apps/web/next.config.ts) has no blanket redirect from the qualification dashboard. Old dashboard bookmarks still open qualification, so update owner-facing links individually. Preserve the dashboard links in qualification material. Distinguish participant, sign-in and workspace installation callbacks when updating OAuth settings. A stale invitation needs a fresh authorized link. Never forward its query or fragment to a different flow.

The [route check](../scripts/check-doc-links.mjs) compares this inventory with tracked page and handler files. It checks route coverage only. Browser journeys cover workspace behavior separately.

## Workspace component review

Reviewed 22 December 2026. The [browser journeys](../tests/e2e/owner.spec.ts) exercise registration, connection approval, organization setup and the demo. The public site, legacy dashboard and participant setup retain their own layouts. The narrow layout test checks each of those entry points for horizontal overflow and a unique skip target.

| Area | Shared behavior | Regression check |
| --- | --- | --- |
| Agent registration and event creation | [Form controls](../apps/web/src/app/platform/platform.css) use 16 px text, a 16 px grid gap and 44 px minimum field height for single-line inputs and selects. Form labels stay visible. | Check accessible names, rendered field size and dialog width in both forms. |
| Dialogs | A [shared dialog](../apps/web/src/app/platform/workspace.tsx) associates the title, focuses a control on open and provides a named 44 px close button. | Check keyboard and touch registration, then Escape and restored focus on event creation. |
| Invitations and actions | The call limit and role controls share 16 px type. Compact workspace buttons use 13 px type on narrow screens. Pending submissions expose their busy state. | Change a call limit, verify consent resets and approve again. Check repeat submissions and stale results in the competing decision journey. |
| Decision feedback | Approval labels use words alongside indicators. Notices distinguish failures from status updates. | Check ten labels, contrast in both themes and reduced motion. See the [Orca trial](owner-accessibility.md). |
