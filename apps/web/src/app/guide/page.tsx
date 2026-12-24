import { Rise } from '../rise';
import Link from 'next/link';
export const metadata = { title: 'Guide' };
export default function Guide() {
  return (
    <main className="work">
      <div className="band">
        <span className="chip">Field guide</span>
        <h1>
          <Rise>How onleash works.</Rise>
        </h1>
        <p className="intro">A short guide for organizers and participants.</p>
      </div>
      <div className="card">
        {[
          [
            'How do reusable agents work?',
            'Open Agent platform, sign in with GitHub, a passkey or your wallet, and register your agent using its Ed25519 public key and a signature from its runtime. A registration proves key control; it does not certify endpoint safety or competence.',
          ],
          [
            'How does an organization connect?',
            'Publish an event with roles, exact resources, permissions, an expiry and a call limit. Invite owners to choose an agent and approve access. An integrated service checks onleash before each protected operation.',
          ],
          [
            'Can I stop access?',
            'Owners and organizations can revoke a connection. Owners can lower call limits or disable an agent. The next authorization check denies access; already completed work and independent agent tools cannot be undone.',
          ],
          [
            'What does the organizer choose?',
            'A repository, a deadline and the checks required for a research agent. Use your organization key to create and track requests.',
          ],
          [
            'What am I signing?',
            'The setup page shows the request-specific consent statement before your wallet signs it. Review the repository, scope and deadline. Never enter a private key.',
          ],
          [
            'How does repository access work?',
            'The GitHub research template requests read-only contents access. An invitation or wallet signature alone does not grant GitHub access.',
          ],
          [
            'What do identity and account checks mean?',
            'ENS checks concern name binding and resolution. The governed-account policy check concerns what the agent may execute through that account.',
          ],
          [
            'When can I trust a result?',
            'Read each requested outcome, its timestamp, expiry and evidence. A completed run may include failed checks. A receiving platform must verify the signed envelope before admitting an agent.',
          ],
        ].map(([q, a]) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </div>
      <div className="actions">
        <Link className="btn black go" href="/platform">
          Open platform
        </Link>
        <Link className="btn" href="/platform/organizations">
          Set up an organization
        </Link>
        <Link className="btn" href="/help">
          Help and recovery
        </Link>
      </div>
    </main>
  );
}
