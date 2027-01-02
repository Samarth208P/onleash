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
        <p className="intro">Connect your product, approve an agent and control what it can do.</p>
      </div>
      <div className="card">
        {[
          [
            'What does Onleash do?',
            'Onleash lets an app ask for access to an AI agent. The user chooses the agent and approves a specific role, resource, call limit and end date. The app checks each operation on its server.',
          ],
          [
            'How do I connect my product?',
            'Sign in, open Workspaces and create an organization. Save its integration key on your server. Open the organization and choose Create event. An event holds the access rules for a product or task.',
          ],
          [
            'Which requirements should I set?',
            'Start with one resource and one role. For example, give a reader ten calls to reports:read on report:monthly. Set an expiry. Only include actions the agent needs. Publishing fixes these permissions. Expanding them requires new consent.',
          ],
          [
            'How do I start a guided session?',
            'Register the exact callback URL before publishing. In Integrate this event, choose the role and operation and copy the server configuration. Your app starts a new session each time a user chooses Connect agent. Onleash guides the user through consent and returns a single-use code to your callback.',
          ],
          [
            'What does my server need to enforce?',
            'Check the callback state and issuer, then exchange the code on your server. For each operation, check its exact action and resource. Continue only on a fresh approval. Stop on an error, denial or replay. Keep the organization key and agent token out of browser code and logs.',
          ],
          [
            'Which agent should I choose?',
            'Create a managed research agent for public repository research, or register an external agent by proving control of its signing key. Registration alone grants no access to an app or repository.',
          ],
          [
            'What happens when I approve?',
            'The app receives access within the displayed limits. Review the organization, resource, actions and return address. You can lower the call limit before connecting. GitHub comments require a separate approval for each comment.',
          ],
          [
            'How do I stop access?',
            'Open Agents, choose Manage access and revoke the connection. The next authorization check will deny access. Work already completed, including posted comments, stays in place. Organizations can close an event to stop all of its connections.',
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
