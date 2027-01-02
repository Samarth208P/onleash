# Production candidate credential inventory

Reviewed on 28 December 2026 at 4bf48a9. The [incident owner](incident-response.md#intake-and-escalation) controls the Vercel projects, linked Neon store and local Windows recovery account. There is no verified second custodian. Each environment has its own inventory. This record contains no values, fingerprints, private resource IDs or paths. The historical service requires a separate recovery process.

## Who can use each credential

The following scopes reflect the candidate project settings inspected on 28 December. Project administrators who can deploy code or change settings must be treated as having access to secrets available to that project. Restrict that access to the owner. Review membership, linked integrations and deployment access before granting another operator access.

| Material | Custody and current consumers | Rotation and revocation |
| --- | --- | --- |
| Migration login, direct and pooled aliases | The owner administers the Neon integration in the migrations project. No application receives this credential. | Stop migrations, rotate at Neon, synchronize all aliases, verify the direct endpoint and ledger, terminate old sessions and reject the retired login. Never use it to run the API or worker. |
| Integration-generated object storage and AI gateway keys | Only the migrations project has the integration settings. Neither feature is required by the application. | Keep the project free of application deployments. Revoke unused access at the issuer following a dependency review. If retained, rotate through the integration and confirm the old credentials fail. |
| Restricted database logins | Each of the API and worker projects holds its own sensitive database URL. The owner has a Windows-protected recovery copy. | Drain the affected service, replace only its login secret, update its URL and recovery copy, end old connections and rerun the role-specific binding check. Verify the other service still works. |
| Result signing key | API and worker settings, plus the protected recovery copy. Only the public verification material is distributable. | Pause issuance, retain historical public keys, establish a fresh signer, update both consumers and verify fresh and historical fixtures. Remove private copies from retired deployments. For compromise, record the suspect interval and withhold trust in affected proofs pending review. |
| Setup secret | Both API and worker settings currently carry this value. The owner keeps a protected copy. | Pause enrollment, replace both settings together, invalidate outstanding setup links and prove old links fail before issuing replacements. |
| Runtime shared secret | API, worker and managed runtime. The owner keeps a protected copy. | Stop dispatch, change the runtime and callers together, reject the previous value and test a synthetic request before resuming. |
| Managed agent seed | Only the runtime and the owner recovery copy. Seed possession can confer signing authority. | Freeze affected agents. Loss requires verified recovery of the same material or new identities. Compromise requires revocation, fresh material, new agent keys and fresh authorization. Replacing the seed alone cannot revoke existing grants. |
| GitHub login, installation, webhook and signing material | Candidate OAuth and installation apps are registered. The owner controls client credentials and key issuance. See the [candidate inventory](environment-boundaries.md#candidate-checks-on-31-december-2026). | Before enabling, register independent apps and callbacks per environment. Scope each key to its consumer, replace at GitHub, revoke old tokens and keys and verify old credentials fail. Confirm webhook delivery and callback checks with a controlled fixture. |
| Diagnostic tokens and automation access | Single protected Preview only. The operator generated separate tokens per project and revoked automation access during cleanup. | Remove temporary deployments and keys, confirm the endpoint returns 404 and recheck the authentication policy and variable inventory. |

## Rotation record and recovery limits

For each change record the UTC time, approver, environment, affected consumers, non-secret version labels, revocation result and evidence of both denial and successful replacement. Review cached environment files, build artifacts, prior deployments and local recovery copies. A rollback must not restore compromised material. Keep dispatch stopped if any old credential still works.

The Windows-protected candidate copy contains both restricted passwords, signing material, setup and runtime secrets and the agent seed. It excludes the migration password and database contents. It is tied to one Windows account. Check [environment boundaries](environment-boundaries.md#verified-boundaries-on-28-december-2026) before any change.

### Offline recovery rehearsal

On 28 December 2026 at cbd5e83 the owner authorized an offline restore of the separately protected candidate credentials. Only the operator had file access. Two independent reads of the same Windows-protected copy produced six distinct values per read. The restored result signer verified a disposable signed challenge across reads in both directions. A managed agent proof verified for its request and failed for an unrelated request. Setup and runtime tokens reproduced across reads and substituting the setup secret changed the runtime token.

An outdated local build failed during schema setup. After rebuilding the API, a fresh loopback PostgreSQL 17 database applied all 42 migrations. The restored API and worker credentials authenticated under separate non-inheriting roles with the [restricted grants](../scripts/service-grants.sql). Both verified the ledger and lacked ledger update permission. The [role fixture](../apps/api/test/service-grant-fixture.sql) passed. The server was stopped and its temporary data directory removed.

The drill established usability of the protected copy under the original Windows account. It did not compare secrets with the live service, recover after loss of the device or prove independent custody. No hosted credentials were changed. Before a local recovery drill, confirm separate access to the migration login and keep dispatch disabled.
