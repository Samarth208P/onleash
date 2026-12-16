# Governance UI audit

Compared with the owner workspace in `f01cc51`. This pass covers the owner platform, organization controls, connection consent and guided demo.

## What changed

| Area | Before | Current behavior |
| --- | --- | --- |
| Agent card | Separate identity, profile, pause and disable controls | Name, status, active connection count, one profile action and an actions menu. Pause and resume offer Undo for eight seconds. |
| Connection | Credential issuance, revoke and limit editing all visible | Resource, scopes, calls and expiry stay visible. Manage access contains limits, pairing, credentials and revocation. |
| Consent | Protocol explanation beneath a long form | Agent, role, permission list, destination, expiry and cap remain visible. Shared identity fields expand on demand. Changes show an amber warning. |
| Approval | A decision could look like completed work | Pending decisions show their phase. A verified GitHub result links to its receipt. The demo states that nothing is published. |
| Credentials | Public keys, signing challenges and generated organization secrets in the main flow | Reveal technical values only when needed. Signing and verification use separate progress labels. |
| Destructive changes | Browser confirmation prompts | Inline confirmation names the affected agent, event or credential and explains the consequence. Cancel sends no write. |

## Copy measurement

Static explanatory copy fell from 751 to 338 words, a 55% reduction. The count uses literal JSX text in paragraphs, small print and consequence summaries outside collapsed details. It excludes dynamic expressions, labels, button captions and user-provided text. This measures source copy across states, not a single page impression.

The comparison includes the platform and managed workspaces, demo page, account security, passkeys, agent controls, dashboard, review and connection card. Theme variables, font definitions and shared component styles remain in place. New state labels pair a colored dot with text. Busy animation respects reduced motion.

## Boundaries and verification

- Wallet login and linking request an offchain signature. Granting access updates the platform. Neither flow broadcasts a transaction. These screens have no live ENS resolution or gas estimate.
- Emergency pause blocks all current agents. Resume each separately to avoid restoring an agent that was already paused.
- Run `node apps/web/test/docker-owner.mjs` against the loopback Docker stack. It uses disposable owners to exercise the demo, passkeys, rotation, pause and Undo, cancellation, consent, limit reduction and revocation.
- UI state changes start before network calls. A formal 400 ms timing guarantee, physical wallet testing and a screen-reader audit remain unverified.
