# Owner preview privacy and usage policy draft

**Internal draft for SEC-011.** Publication requires an approved private contact, confirmation of the providers used by the release and evidence that retention works across all copies. Backup expiry at Neon remains unresolved.

## What Onleash uses

When you sign in, Onleash uses your GitHub identity or public wallet address and sign-in proofs to identify your account and maintain a session. It records linked methods, security decisions and recovery activity to control access. Never submit wallet recovery words or private keys.

We store workspace membership, agent profiles, public keys, permissions, invitations and connections so owners can decide who can act. When you request work, the service processes instructions, repository references, results, delivery details and receipts. We use request diagnostics, quotas and queue measurements to troubleshoot failures and limit misuse.

## Who receives information

Your workspace and connected applications can see information needed to manage access or complete authorized work. Sign-in and wallet providers handle the authentication or pairing steps you choose. Hosting and database providers process service data. Approved actions can send content to GitHub or a configured receiver. Anyone who can read the target repository may see a published comment. Revoking access does not remove existing copies from another service.

## Your controls and retention

Review the resource, permissions, expiry and call limit before granting access. Revoke connections you no longer need. Use [account settings](account-recovery.md#export-and-delete-an-account) to export data or close your account. Closure ends access. A reviewed new registration starts with an empty account.

Our [retention targets](retention.md) are seven days from backup creation for all backup copies, 14 days for diagnostics and completed work content, and 30 days for decision and recovery evidence after the event or final resolution. We keep active configuration while needed and target removal of obsolete personal fields within 14 days of closure or disconnection. Access restrictions, replay prevention and unresolved incidents can require longer retention of limited identifiers and evidence. We have yet to verify these targets across every storage location.

## Acceptable use

Only connect accounts, repositories and agents you have permission to use. Keep server keys private and give each assistant the minimum access needed. Respect approvals, quotas, revocations and repository rules. Do not impersonate another user, evade limits, send spam, or submit secrets or content you lack permission to share. Access may be suspended during incident review.

See [help and recovery](support.md) for general questions and private security reporting. Keep account information and evidence out of public issues.
