# Incident response

## Intake and escalation

The repository owner, [@Samarth208P](https://github.com/Samarth208P), owns the [private reporting channel](../SECURITY.md), incident decisions, recovery and follow-up. Monitor the private advisory inbox directly. Acknowledge privately and record UTC discovery time, affected environment, revision, scope and a sanitized timeline. Never copy tokens, keys, customer content or raw payloads into tickets.

Treat unauthorized access, cross-workspace disclosure, a fresh write after revocation, duplicate dispatch or uncertain execution as urgent. Immediately escalate to the owner through the private report, including the suspected impact and requested containment. The owner coordinates with affected service operators through their private support channels if required. Keep routine findings in the advisory until verified and fixed. No secondary responder or guaranteed response time is established. If the owner is unavailable, keep unsafe operations paused and withhold release.

## Containment and recovery

1. Stop new dispatch and public registration. Preserve revocation and read access to incident evidence. If controls cannot be verified, isolate the affected service. Record the last known safe revision and migration ledger.
2. Preserve grants, timestamps, attempt IDs, receipts and provider references privately. Compare unsettled attempts with provider records. Quarantine uncertain outcomes and never replay them to see what happened.
3. Establish scope and correct the cause in isolation. For credential exposure, revoke compromised access and verify replacement credentials and dependent services. Restore only a compatible build, following the [release checklist](RELEASE-CHECKLIST.md).
4. Prove denied access after revocation, isolation between workspaces, single execution and healthy queues. Leave dispatch paused if evidence conflicts. The owner records the decision, time and checks before reopening in stages. Monitor for recurrence and update the reporter privately.
5. The owner conducts a post-incident review. Record impact, timeline, root cause, missed signals, containment time, remediation owners and deadlines. Add a regression test, verify corrective actions and coordinate disclosure before closing the advisory.

## Private escalation drill

22 December 2026. GitHub returned enabled for private vulnerability reporting. Codex escalated a synthetic fresh write after revocation with an uncertain provider outcome directly to the repository owner in a private conversation. The owner accepted triage and chose to pause dispatch and signup, preserve revocation and evidence, and reconcile before resuming. This passed the containment decision check. No real report was filed and no service was stopped. Notification delivery and timed worker alerts were outside this tabletop exercise.

## Agent signing recovery

First stop dispatch and registration, pause affected agents, preserve the last trusted key history and mark uncertain in-flight results for review. Record observation times independently of the agent. Verify the owner through a separate sign-in method.

**Lost external key.** If the old private key is unavailable, a signature from a new key cannot prove continuity. Disable the old agent permanently, revoke its grants, register a new identity with proof of control and obtain fresh consent for every workspace. Verify the old token fails. If both keys remain controlled and exposure is excluded, use normal two-key rotation instead.

**Lost managed material.** Only restore a trusted, uncompromised copy in isolation. Match every stored public key against its original runtime slot before resuming. Without that proof, retire the affected identities and enroll replacements.

**Compromised managed seed.** Stop the runtime and freeze all affected owners across every workspace. An owner pause covers only that owner's agents. Treat every slot derived from the seed as exposed. Disable old identities, revoke grants, replace the seed and any exposed runtime credentials, then provision new agents. Never rotate to another slot under the compromised seed. Reject stale token issuance and verify the replacements require fresh consent. Resume only after reviewing outstanding operations.

Record each affected key ID and exposure interval from the earliest possible compromise until containment. Leave the end open while uncertain. Use the [offline verifier](../packages/agent/src/index.ts) with the original job, trusted observation time and key history. Quarantine flagged proofs even when signatures verify. Keep historical public keys for review.

The [external loss test](../apps/api/test/platform.test.ts) and [managed compromise drill](../apps/api/test/platform-workflows.test.ts) use disposable agents. The latter uses real derived keys and signed evidence with a simulated provisioner. It exercises paused queue processing, seed replacement, rejection of continuity, denied old grants and fresh consent. [Proof tests](../packages/agent/test/runtime.test.ts) cover both time boundaries. No live secrets are changed by these drills.
