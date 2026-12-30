import Link from 'next/link';

export const metadata = { title: 'Help and recovery' };
const repository = 'https://github.com/Samarth208P/onleash';
const topics = [
  [
    'I lost a sign-in method',
    'Sign in with another method already linked to this account. In Settings, open Sign-in and recovery within five minutes. Disable the lost method, sign in again and review sessions and grants. Support cannot reset a wallet, bypass proof of ownership or restore a deleted account.',
  ],
  [
    'My invitation or setup link expired',
    'Ask the organizer for a new invitation or setup link through the channel you already use. Check the organization, repository and permissions before signing. Keep the full link private.',
  ],
  [
    'I need to stop an agent',
    'Pause the agent and revoke the affected connection. Review Activity and reject outstanding approvals. Revocation blocks new access checks. It cannot undo work already sent to a provider. Report unexpected access privately.',
  ],
  [
    'A GitHub action is stuck',
    'Check Activity and the destination repository before retrying. If the outcome is uncertain, leave it for review and contact your workspace owner. Never resubmit a comment to find out whether it posted. Signing in with GitHub does not install the repository app.',
  ],
  [
    'My workspace is limited or suspended',
    'Check Workspaces for usage. The preview allows three owned workspaces. Each workspace allows five members, five connected agents, one installation by default and 20 outstanding proposals. The optional multi-installation preview allows up to three installations. The daily limits of 50 executions and 10 comments reset at 00:00 UTC. Each comment uses an execution. For a suspension, ask the owner to request a review without posting account details.',
  ],
  [
    'I need to export or close my account',
    'Sign in again and download your profile in Settings. Transfer or archive workspaces where you are the only owner before deleting your account. Deletion ends sessions and disables agents. Shared records, audit evidence and public posts can remain.',
  ],
  [
    'My integration stopped working',
    'Check the callback address, event expiry and permissions. After a key rotation, update the server credential and start a new session. If a key was exposed, rotate it and report the incident privately. Verify each delivery signature before using its contents.',
  ],
] as const;

export default function Help() {
  return (
    <main className="work">
      <div className="band">
        <span className="chip">Owner preview</span>
        <h1>Help and recovery</h1>
        <p className="intro">
          Hosted features vary by deployment. Background work can pause when free capacity runs out.
        </p>
      </div>
      <section className="card" aria-label="Troubleshooting">
        {topics.map(([title, answer]) => (
          <details key={title}>
            <summary>{title}</summary>
            <p>{answer}</p>
          </details>
        ))}
      </section>
      <section className="card">
        <h2>Contact the maintainers</h2>
        <p>
          For general help, open a public GitHub issue with the steps and a sanitized error message.
          For suspected unauthorized access or exposed credentials, use the private security form.
          Both routes require a GitHub account.
        </p>
        <p>
          Never include keys, tokens, setup links, personal data or customer content. If private
          reporting is unavailable, keep the details private until it returns.
        </p>
        <div className="actions">
          <a className="btn black" href={repository + '/security/advisories/new'}>
            Report privately
          </a>
          <a className="btn" href={repository + '/issues/new'}>
            Ask a public question
          </a>
        </div>
      </section>
      <div className="actions">
        <Link className="btn" href="/platform">
          Agent platform
        </Link>
        <a className="btn" href={repository + '/blob/main/docs/organization-quickstart.md'}>
          Organization setup
        </a>
        <a className="btn" href={repository + '/blob/main/docs/api-contract.md'}>
          API reference
        </a>
      </div>
    </main>
  );
}
