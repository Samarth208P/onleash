# Browser request controls

Reviewed on 19 December 2026 for SEC-007. These controls apply to the Onleash web app. The separate API authenticates credentials and enforces resource permissions.

## Cookies and expiry

Production cookies use Secure, HttpOnly, SameSite=Lax and omit Domain. Lax allows the browser to return from GitHub on a top-level navigation. Cookie paths limit where browsers send credentials. They do not authorize access.

| Cookie | Path | Maximum age | Authority |
| --- | --- | ---: | --- |
| leash-platform-owner | /platform | 3,600 seconds | Personal session issued after wallet, GitHub or passkey proof |
| leash-organization-session | / | 3,600 seconds | Workspace session shared by the platform and qualification dashboard |
| leash-github-flow | /auth/github/callback | 300 seconds | State and verifier for the pending sign-in or link |

[Personal sessions](../apps/api/src/platform.ts) must have an unexpired database record with the owner role. [Workspace policy](../apps/api/src/workspace-policy.ts) checks session expiry, workspace state and the live parent and membership for delegated access. A stale cookie can outlive those grants. A refused action must end without switching credentials. [Workspace sign-out](../apps/web/src/lib/organization-session.ts) clears current and legacy cookies even if revocation fails. A copied token may remain usable until server expiry if logout cannot reach the API.

## Origin and authorization

The [web proxy](../apps/web/src/proxy.ts) checks every POST, including form submissions. It requires Origin to match the request protocol and Host including the port. When present, Sec-Fetch-Site must be same-origin. A missing, null or mismatched origin receives a non-cacheable 403. The web app has no external POST integration endpoint. Send integrations to the API. At ingress, preserve the public host and scheme, allow only configured names and overwrite untrusted forwarding headers. Verify the deployed path separately under SEC-006.

GitHub returns via GET. The [owner callback](../apps/web/src/app/auth/github/callback/route.ts) checks a single matching state and code, consumes the flow cookie and sends the verifier to the API. A callback cannot choose an arbitrary return URL.

[Platform actions](../apps/web/src/app/platform/actions.ts) select credentials only after checking the audience and route. Public reads send no session. Workspace event creation checks the expected workspace against the current session. Personal operations cannot use the workspace credential. API authorization still applies to direct calls. Participant actions use their request capability and the [participant approvals](api-contract.md) instead of a workspace session.

## Local evidence

- [Browser control tests](../apps/web/test/browser-controls.test.ts) check production cookie flags, rejection of malformed server-action arguments, prevention of credential fallback after expiry and the origin matrix.
- [Workspace tests](../apps/web/test/organization-session.test.ts) cover stale tabs and cookie replacement. [OAuth tests](../apps/web/test/owner-oauth.test.ts) exercise callback state and destination handling.
- Against the local production web build, POST requests to /platform with missing, null and unrelated origins each returned 403. Real hosted ingress and physical browsers remain outside this local check.
