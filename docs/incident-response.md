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
