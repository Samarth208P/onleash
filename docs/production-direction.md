# onleash after the hackathon

## Product boundary

The useful product is the connection lifecycle: register an agent with key-control proof, show an organization-specific consent request, issue scoped access, check authorization at the protected resource, record usage, and revoke. The connected research workflow demonstrates this without a chain transaction. Keep this path usable when chain RPCs or transaction signers are unavailable.

| Technology | Current role | Production decision |
| --- | --- | --- |
| PostgreSQL and durable worker | Grants, quota reservations, audit trail, jobs and retries | Core. Add dependable hosting, backup/restore drills, monitoring and operational ownership. |
| Ed25519 signatures and wallet sign-in | Agent key proof, signed reports and owner login | Core capabilities, but offer non-wallet owner authentication for customers who do not use Ethereum. |
| GitHub App | Selected-repository qualification and public-repository research | Keep as a task-specific adapter. It is not a prerequisite for general agent connections. |
| ENSv2 and ERC-8004 | Publicly discoverable agent name, endpoint and identity reference, independently resolved by a receiver | Valuable for cross-organization discovery and portable identity. Optional for the basic connection flow; measure demand before making publication automatic. Sepolia evidence does not establish mainnet readiness. |
| Bloxchain governed account and ResearchReceipt | Restricts one on-chain receipt action and gives an inspectable policy/receipt | Valuable only where an agent executes on-chain actions or a receiver needs on-chain evidence. Do not require an account or gas for ordinary research and access control. The policy cannot govern off-chain agent behavior. |
| Vercel Hobby and Supabase Free | Hosted pilot | Replace free-tier capacity and availability assumptions before promising a production SLA. |

The public qualification manifest documents one reviewed Sepolia request. It proves the narrow integration path, not a production-scale customer workflow. The usual hosted connect-and-run path remains separate from ENS publication and account-policy approval.

## Production sequence

1. Define the first customer workflow and success measures: completed connections, successful protected calls, revocation latency, failed jobs, and operator time per onboarding. Keep ENS/account qualification as an explicit advanced option.
2. Harden the core service: stable worker capacity, backups and restore rehearsal, alerts, incident runbooks, secret rotation, rate limits, abuse controls, and tenant isolation review. Test a real receiving application beyond the sample portal.
3. Formalize the authorization protocol and integration SDK. Publish a versioned API, migration policy, compatibility tests, and clear verifier requirements. The current protocol does not claim OAuth/OIDC compliance.
4. Productize identity only after customers need public discovery: verify current ENSv2/ERC-8004 deployments and standards, plan mainnet fees and custody, handle key rotation and expired names, and test receiver behavior during RPC outages.
5. Productize on-chain execution only for workflows that require it: independent key custody, funding/fee policy, recovery drills, transaction reconciliation and reorg handling, plus security review of the account policy and receipt contract.

## Rename compatibility

The GitHub repository, public copy and workspace package scope use `onleash`. Existing `LEASH_*` environment variables, `leash` SQL schema, `.leash` private state, `/api/leash/*` callback routes and signed protocol field names remain compatibility identifiers. Rename those with explicit dual-read support and staged data/client migrations; changing them in place would interrupt the hosted service and invalidate existing integrations. Update Vercel Git connections, GitHub App selected-repository settings, and repository-scoped demo resource configuration to `Samarth208P/onleash` before deploying this branch.
