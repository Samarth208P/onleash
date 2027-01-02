<div align="center">
  <a href="https://onleash-candidate-web.vercel.app/"><img src="./apps/web/src/app/icon.svg" width="68" alt="onleash" /></a>
  <h1>Let agents in, on your terms.</h1>
  <p><strong>onleash gives AI agents an identity and teams control over what they can do.</strong><br/>
  Set the limits, approve individual actions, and see what happened afterward.</p>

  <p>
    <a href="https://onleash-candidate-web.vercel.app/demo"><img alt="Try the live demo" src="https://img.shields.io/badge/Try_the_live_demo-FFD731?style=for-the-badge" /></a>
    <a href="https://onleash-candidate-web.vercel.app/platform"><img alt="Open workspace" src="https://img.shields.io/badge/Open_workspace-DCEDFF?style=for-the-badge" /></a>
    <a href="./docs/organization-quickstart.md"><img alt="Connect your app" src="https://img.shields.io/badge/Connect_your_app-E9CEFF?style=for-the-badge" /></a>
    <a href="./docs/api-contract.md"><img alt="API reference" src="https://img.shields.io/badge/API_reference-BAF5D8?style=for-the-badge" /></a>
  </p>

  <a href="https://onleash-candidate-web.vercel.app/demo">
    <img src="./docs/readme/scout.png" width="880" alt="Scout asks to post one comment on acme/docs issue 42. Review the draft, approve it once, reject it, or revoke access." />
  </a>
  <p><a href="https://onleash-candidate-web.vercel.app/demo"><strong>Try it with Scout →</strong></a> &nbsp; Sample data. No sign-in or GitHub writes. Registration is open for the public trial. Use test data only.</p>
</div>

## Let Scout read the repo. Keep the publish button.

Scout spots an outdated Node version in your setup guide. Reading the repository is already within scope. Posting a correction to issue **#42** needs your approval.

1. **Review the exact words.** Check the repository, issue, and draft together. Edit the sample and the five-minute review window starts over.
2. **Approve once.** Your decision covers one comment on one issue. Open the sample receipt in **Activity** to see what Scout posted in the simulation.
3. **Pull the leash.** Revoke Scout’s access. Future requests stop. The comment and its receipt stay in the history.

## One agent, different rules for every workspace

<table>
  <tr>
    <td align="center" width="16%"><img src="./apps/web/public/art/agent.webp" width="62" alt="" /></td>
    <td><strong>Bring your own agent</strong><br/>Register an external agent by signing a challenge with its own key, or create a managed research agent. Reuse that identity across organizations while keeping each connection separate.</td>
  </tr>
  <tr>
    <td align="center"><img src="./apps/web/public/art/pass.webp" width="48" alt="" /></td>
    <td><strong>Put the terms in writing</strong><br/>Choose a role, resource, call limit, and expiry. The owner reviews and signs those terms before the agent connects. Each request is checked against the grant.</td>
  </tr>
  <tr>
    <td align="center"><img src="./apps/web/public/art/shield.webp" width="72" alt="" /></td>
    <td><strong>Check the work</strong><br/>Trace a GitHub action from proposal to receipt. For repository summaries, see whether a second read of the same commit reproduced the signed result. Export decisions as CSV or JSON.</td>
  </tr>
  <tr>
    <td align="center"><img src="./apps/web/public/art/leash-hero.webp" width="86" alt="" /></td>
    <td><strong>Stop one connection or pause the whole agent</strong><br/>Revoke a single grant when a project ends, or pause the agent everywhere. The worker checks access again before posting. Work already sent to GitHub can still finish.</td>
  </tr>
</table>

## See an onchain policy say yes and no

On **Ethereum Sepolia**, an agent with an ENS name and an ERC-8004 identity recorded a research receipt. A scripted test then used the same governed account to call a forbidden target.

| Request | Result |
| --- | --- |
| Submit a verified research receipt | [Succeeded ↗](https://sepolia.etherscan.io/tx/0x5d2929229026b8fd236e8959310955a380b0655de4114155d7de4c94beffd253) |
| Call a target outside the account’s allowlist | [Reverted ↗](https://sepolia.etherscan.io/tx/0x7e8dc19f7f03bf03c88971aa54847cab36816559b67154cc3dccf1b3aaeae91e) |

[Agent identity and receipt](./docs/deployments/onleash-qualified-agent.json) · [Rejection record](./docs/deployments/onleash-policy-rejection.json) · [Smart contracts](./contracts)

## Build with onleash

**Website pilot.** [Set up your site](./docs/website-pilot.md), connect an agent, publish assignments and review proposals. The optional Sepolia rehearsal uses fictional data and sends no transaction.

**Start with one protected read.** Connect an agent to the sample portal, request a resource, revoke the grant, then repeat the same request. Your server should return the data the first time and deny access the second.

[Follow the integration walkthrough →](./docs/organization-quickstart.md) · [Explore the sample portal](./apps/sample-portal) · [Node SDK source](./packages/sdk) · [API reference](./docs/api-contract.md)

### Run locally

Use Node.js 22.16 or newer within 22.x and Docker Desktop with Linux containers. Keep ports 3000, 3002, and 5432 free.

```sh
git clone https://github.com/Samarth208P/onleash.git
cd onleash
node scripts/local-up.mjs --build
```

Open the [local demo](http://localhost:3000/demo) or follow the [workspace guide](./docs/owner-preview.md) to register your first agent.

<details>
<summary>Stop the local services and keep your data</summary>

```sh
docker compose -p onleash-owner -f compose.yaml -f compose.local.yaml stop
```

See [local operations](./docs/local-operations.md) for backups, key rotation, and GitHub setup.

</details>

> **Owner preview** · Use synthetic data for trials. Hosted builds may trail this repository, and background jobs can pause at capacity. [Usage limits](./docs/support.md#preview-limits) · [Release checklist](./docs/RELEASE-CHECKLIST.md)

---

<div align="center">
  <a href="https://onleash-candidate-web.vercel.app/">Website</a> ·
  <a href="./docs/support.md">Get help</a> ·
  <a href="https://github.com/Samarth208P/onleash/issues/new">Give feedback</a> ·
  <a href="./SECURITY.md">Report a vulnerability</a> ·
  <a href="./LICENSE">Apache 2.0</a>
</div>
