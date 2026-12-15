# Hosted qualification walkthrough

This is the prepared procedure for one real qualified admission. It is not evidence that the hosted flow has passed. Use the latest deployment and the [operations guide](identity-governance-operations.md) for signer configuration and chain commands. The separate `/connect` research demo proves scoped authorization and execution; its platform agent, connection and job IDs do not identify a qualification request.

**Please take note — critical workflow:** ordinary operator consent, public identity approval and account-policy approval are separate decisions. The participant reviews and signs each explicitly. The signer team reviews public Sepolia operations separately. This walkthrough does not authorize a broadcast, change signer custody or replace the required custody and parent-grant review.

## Before inviting a participant

| Owner | Required condition |
| --- | --- |
| Service operator | Hosted web GitHub OAuth callback and API GitHub App verification are configured for the same App. The participant can install that App for the named public repository. Configuration flags alone are not proof of a working callback. |
| Service operator | API, database, worker and managed runtime are healthy. Ordered migrations are applied. The runtime can produce a signed, source-checked `repo-summary-v1` result for the chosen repository. |
| Identity operator | Dedicated operational addresses, narrow issuer permission, resolver isolation, account roles, faucet funds and the ResearchReceipt organizer/deployment have been reviewed. The read-only deployment preflight passes. The parent administrator stays outside the application. |
| Service operator | API and portal use the same Sepolia receipt address and network. The receiver has its trusted API/JWKS origin, organization audience, server-only organization key for current checks and persistent webhook store configured. |
| Organizer | The dashboard workspace belongs to the receiver's configured `LEASH_ORGANIZATION_ID`. Opening a newly created organization does not change the receiver's audience. Use the authorized workspace or have the service operator deliberately configure a separate receiver. |
| Participant | The original operator wallet is available for consent, wallet proof and both later approvals. The signer workflow can use the intended operator and operational accounts without exporting personal keys into hosted services. |

Do not invite until the deployment and human signing path are ready. An invitation expires, approvals last at most five minutes, and the qualified research observation must be no more than five minutes old when used. Prepare the screens and signer team before starting those clocks. Do not place keys, setup links, OAuth state, signatures, session cookies or signed transaction bytes in recordings or repository artifacts.

## Organizer: create the scoped request

1. Open the [hosted dashboard](https://onleash-pearl.vercel.app/dashboard), connect the authorized workspace, and choose **New request**. Select **Create a research agent**.
2. Enter a recognizable request name, the exact public repository and a deadline that leaves time for review. Set **Webhook URL** to `https://onleash-portal.vercel.app/api/leash/webhook` for the hosted demo receiver.
3. Request these eight checks: operator consent, GitHub access, agent wallet control, ENS binding, ENS resolution, account policy, runtime and sample task. These are the receiving portal's required checks. Team membership is optional and requires a real roster if selected; it is not needed for this admission.
4. Choose **Create setup invitation**. Share **Private setup link** only with the intended participant. Save the request UUID and organization UUID from **View request**; both are needed for independent verification. The private invitation is not a public demo link.

## Participant: consent, repository and wallet proof

1. Open the private invitation and review the named repository, read-only scope, deadline and requested checks.
2. Choose **Connect a wallet**, use the intended operator wallet, then **Sign and agree** after reviewing the exact consent statement. This does not approve publication or a chain transaction.
3. If the App is already installed, choose **Authorize existing installation** and complete GitHub's real user-authorization prompt. onleash uses PKCE, derives the repository from this request and checks that your GitHub account can access that exact repository through an active installation. For a new installation, choose **Install the onleash GitHub App**, select the named repository and return through the callback. If an organization owner must approve installation, wait for that approval before retrying; an installation request is not verified access. Reconfiguring an existing installation is not a substitute for user authorization; do not uninstall the App just to manufacture a new-install callback.
4. Complete **Sign the wallet challenge** with the wallet intended by this request. This records a one-time proof; it is not receipt-executor authorization or public chain evidence.
5. The worker now provisions the request-bound agent and observes checks. Use **Reload progress** on the invitation and **Reload** on the organizer's request page. Initial ENS/account checks can be unavailable until the approved chain operations exist. Inspect each reason; do not interpret `completed` or a signed envelope alone as admission.

## Participant and signer team: two approvals, then chain operations

1. Once the agent exists, return to the invitation. **Connect a wallet** remains available after initial setup. Use the wallet that signed consent; switching to a different address cannot approve the original request.
2. In **Publish agent identity**, choose **Review details**. Verify the request-bound public metadata, Sepolia registry/name/resolver, operator, issuer, writer and expiry. Choose **Sign this approval** only for the intended publication.
3. In **Approve account permissions**, choose **Review details**. Verify the account, operator, distinct executor/broadcaster/recovery roles, receipt target and allowed action. Choose **Sign this approval** only for the intended policy.
4. **Signature recorded** means approval was stored. It does not mean the name was published or account policy was applied. Previews and signatures expire; reopen **Review details** and renew the same intent when required. A changed plan needs a fresh review.
5. The authorized signer team follows the [approved chain sequence](identity-governance-operations.md#run-the-approved-sequence) on the signer's computer. `chain complete <request-uuid> --broadcast` performs account creation, policy, publication, receipt authorization and receipt submission through the journaled commands. It requires the qualification request UUID and the reviewed configuration.
6. If the sample-task observation is stale before receipt submission, the organizer refreshes it and waits for a passing result; renew the applicable approval too. Retry the same request/configuration so existing journal entries reconcile. Do not delete history to force a retry. A recorded receipt hash cannot be replaced: if a later repository revision changes the result hash, inspect the mismatch instead of trying to overwrite it.

Record public transaction hashes only after confirmation and readback. A successful outer transaction is insufficient for governed execution: the permitted receipt needs the matching successful inner execution and a receipt containing this request's qualified task digest. `chain_steps_completed` is a chain-operation summary, not a portal admission decision. The separately approved public rejected-transaction demonstration remains a separate sponsor evidence task.

## Organizer and receiver: refresh and prove admission

1. Open the request details and choose **Refresh all requested checks**. This queues one observation run limited to the original requested scope. It does not sign approvals, broadcast transactions or grant admission. Wait for the worker, then **Reload**.
2. Inspect every required outcome: consent, GitHub, wallet, ENS binding/resolution and account policy must be verified; runtime must be reachable; sample task must pass. Confirm the latest report names the expected agent and governed account and has no failed steps. Missing or stale evidence is a blocker.
3. Open **Open evidence report**, choose **Download result**, and immediately open the [receiving verifier](https://onleash-portal.vercel.app/). Enter the expected organization and request UUIDs, load the signed report file and choose **Verify signed result**. The signature must verify and the admission decision must be eligible. The receiver independently checks current identity, policy, matching receipt and the API's current report status.
4. Open `https://onleash-portal.vercel.app/challenge/<request-uuid>`. Wait for the signed webhook delivery and reload. Require **Unlocked.** for the same request and latest run while its evidence is current. HTTP 200 from the webhook, **Report signature verified**, or an old stored unlock is insufficient. Keep failed/expired/superseded reports locked.
5. Capture a safe evidence record: request/run IDs, observation and verification times, ENS name, ERC-8004 token/registry, governed account, receipt address, qualified task digest and confirmed public transaction hashes, plus the current unlocked challenge screenshot. Report the exact scope and observed network. Keep the signed report in approved private evidence storage unless its contents have been reviewed for publication.

The challenge contains demonstration content and is addressable by request UUID; it is not a general authenticated customer portal. A production customer application still needs its own authentication, authorization and integration. Free-tier availability, custody/recovery drills and production operations remain separate readiness work.

## Recover without overstating the result

| Visible result | Next action |
| --- | --- |
| GitHub button unavailable, installation pending or callback rejected | Service operator fixes OAuth/App configuration or the account owner approves installation; participant retries the invitation flow. |
| Approval preview says endpoint/configuration unavailable | Organizer confirms provisioning and reviewed role/receipt configuration. The participant cannot resolve missing service configuration by signing again. |
| Approval expired or chain sequence stopped | Read the failed step, renew the required approval for the same intent, refresh stale research if needed, then retry through the existing journal. |
| Refresh says a run is already active | Wait and reload. Do not create parallel requests to bypass it. |
| Signature verifies but admission is withheld | Inspect required checks, current report, live account/ENS and the receipt hash. Preserve the denial as evidence of enforcement. |
| Portal has no delivery or evidence is unavailable | Service operator checks the configured audience, webhook/store and chain reads. Configuration/read outages do not justify an unlock. |
| Evidence expired, a newer run superseded it, or consent was withdrawn | Do not reuse the old unlock. Obtain current permitted evidence or leave access locked. Consent withdrawal must not be undone by an observation refresh. |

The local frontend regression covers wallet re-entry after initial setup, both real typed approval signatures against the local API, and refresh-all preserving the original requested scope. It uses a disposable database and fixture agent/run state; it is not hosted OAuth, public-chain or successful-admission evidence.
