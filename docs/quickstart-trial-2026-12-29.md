# Organization quickstart trial report

The [organization quickstart](organization-quickstart.md) passed from setup to revocation. The trial found two small interface problems and three gaps in the guide.

| | |
| --- | --- |
| Date | 29 December 2026 |
| Revision | `f226f875b579ff1b7f12e3084b401dbd081b64f5` |
| Elapsed time | 9 min 19 s, from cloning to the trial's clean exit |
| Read before revocation | Allowed |
| Read after revocation | `Access denied: inactive` |
| Final count | `verified_connections: 1` |
| Completed without private help | **Not established.** See below |
| First unclear instruction | Step 3, Invitation. See [Gaps in the guide](#gaps-in-the-guide) |

## How far this result goes

This was a scripted browser run, not a first-time user. Source code and existing tests were consulted to write the script. It shows that the product does what the guide says. It does not show that a new organization could follow the guide unaided, and the elapsed time is not a human completion time.

Three things differed from the guide:

- **Database:** Docker was not installed. A portable PostgreSQL 17.12, listening on loopback only, replaced the Compose service. The guide's Docker commands were not tested.
- **Browser:** the steps ran in a second Chromium session with its own temporary owner and managed agent, not in the window the trial opens. Both used the same trial servers. The final count covers the whole trial database.
- **Settings:** the environment was Windows 11, Node 22.17.1 and pnpm 11.9.0.

The hosted site was not part of this trial.

## Results

| Step | Check | Result |
| --- | --- | --- |
| Setup | Install, package, API and web builds, Chromium install | Pass |
| Setup | Trial reaches **Trial ready** | Pass |
| 1 | Create an organization and open its workspace | Pass |
| 1 | Integration key is hidden after **Saved securely** | Pass |
| 1 | Rotating the key invalidates the old one | Pass: old key 401, new key 200 |
| 2 | Event form defaults match the guide | Pass |
| 2 | Publish rules with the local callback | Pass |
| 3 | Copied server configuration matches the screen and works once the key is added | Pass |
| 3 | Website integration: connect, approve, return | Pass |
| 3 | Invitation: approve, issue a credential, authorize with it | Pass |
| 4 | Read the protected resource | Pass: allowed |
| 4 | Usage appears in the owner workspace | Pass: 1 of 20 calls |
| 4 | Revoke in the owner tab, then read again | Pass: `Access denied: inactive` |
| 4 | Reconnect the same agent after revocation | Pass: refused |
| Webhook | `apps/api/test/api.test.ts` | Pass: 46 of 46 |
| Cleanup | Private trial schema removed | Pass |

### Requests that must be refused

| Attempt | Response |
| --- | --- |
| Invalid connection token | 403 `denied` |
| Invalid organization key | 401 `unauthorized` |
| Wrong action | Not allowed: `permission_denied` |
| Wrong resource | Not allowed: `resource_denied` |
| Expired event | 403 `denied`; the same credential was allowed 44 s before expiry |
| API unreachable | `Access is unavailable. No protected content was returned.` |

The API was stopped after the portal's connection had been revoked, so the last check shows that the portal fails closed when it cannot reach the API. It was not repeated with an active connection.

## Interface problems

Neither one affects access control.

1. **Two dropdown arrows.** On the approval card, the enabled **Agent** field shows two arrows. `apps/web/src/app/platform/invitation.css` draws its own arrow, and the shared select style probably adds another.
2. **Misleading message after revocation.** Reconnecting a revoked agent says "This agent already has a connection" and offers **Retry connection**. Retrying cannot succeed, because revocation is permanent for that agent and event. The message should say that access was revoked and a new event is needed. It comes from `apps/api/src/platform.ts`.

## Gaps in the guide

1. **Step 3, Invitation:** the guide does not say that the server needs the connection ID as well as the credential. The ID is in the agent's connection, under **Manage access**, then **Workspace and connection IDs**.
2. **Step 4, item 4:** it asks the reader to test an invalid token, a wrong action or resource, an expired event and an unreachable API, but not how. The sample portal has no controls for the first four. An example `/authorize` request would help.
3. **Setup:** Docker is the only database option given. A line on using another disposable loopback PostgreSQL 17 would unblock people without it.

## Failures during the run

All were in the test script, and all were recovered. None was a product failure.

- The sign-in helper expected a **Connect wallet** button after the wallet had already connected.
- The integration key was read before its panel opened, so nothing was captured. The key was rotated.
- **Return to the event** was clicked before the development page was ready. A second click worked.
- A signed-out tab from the first attempt was used by mistake.
- The first invitation check sent an invalid request and returned 400. It passed with the correct connection ID.

## Suggested next steps

1. Fix the two interface problems and the three gaps in the guide.
2. Repeat the trial with a person who has not seen the project, using Docker and the window the trial opens.

Credentials, logs, screenshots and private identifiers are left out, as the guide asks.
