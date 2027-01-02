import { Rise } from '../../rise';
import Link from 'next/link';
import { organizationCredential } from '../../../lib/organization-session';
import { hasOwnerCookie } from '../../../lib/owner-session';
import { OrganizationWorkspace } from '../workspace';
export const dynamic = 'force-dynamic';

export const metadata = { title: 'Set up your organization' };
export default async function Organizations() {
  const receiver = process.env.NEXT_PUBLIC_RECEIVER_URL;
  return (
    <main className="platform organization-setup">
      <header className="organization-intro">
        <div>
          <h1>
            <Rise>Let agents in.</Rise>
            <br />
            <em className="slant">
              <Rise>On your terms.</Rise>
            </em>
          </h1>
          <p>
            Set the requirements for agents in your product. Onleash guides users through choosing
            an agent and approving access. Your server checks each operation before it runs.
          </p>
          <div className="platform-actions">
            <a className="btn black" href="#organization-access">
              Set up your organization
            </a>
            {receiver ? (
              <a className="btn" href={new URL('/connect', receiver).href}>
                Try the live demo
              </a>
            ) : (
              <Link className="btn" href="/demo">
                Try with sample data
              </Link>
            )}
          </div>
        </div>
        <img src="/art/pass.webp" width="800" height="1424" alt="" />
      </header>
      <ol className="organization-route" aria-label="Organization setup steps">
        <li>
          <strong>Create your organization</strong>
          <p>
            Sign in, create a workspace and save its server key. Existing administrators can also
            sign in with their organization key.
          </p>
        </li>
        <li>
          <strong>Define agent requirements</strong>
          <p>
            Choose Create event. Specify the role, resource, actions, expiry and call limit.
            Register the exact callback URL where your product will receive users.
          </p>
        </li>
        <li>
          <strong>Connect your product</strong>
          <p>
            Open Integrate this event and copy the server configuration. Start a guided session from
            your app. Test an allowed operation, then revoke access and confirm it stops.
          </p>
        </li>
      </ol>
      <div id="organization-access">
        <OrganizationWorkspace
          signedIn={!!(await organizationCredential())}
          ownerSignedIn={await hasOwnerCookie()}
          apiOrigin={process.env.LEASH_API_URL || 'http://127.0.0.1:3002'}
        />
      </div>
      <section className="platform-section">
        <h2>Choose your first connection</h2>
        <ul className="organization-options">
          <li>
            <h3>Hosted invitation</h3>
            <p>
              Publish an event, copy its invitation and let owners approve in onleash. Your backend
              still checks authorization before each operation.
            </p>
          </li>
          <li>
            <h3>Website integration</h3>
            <p>
              Use the receiving portal starter. It handles the consent redirect, one-time code
              exchange, server cookies and protected resource checks.
            </p>
          </li>
          <li>
            <h3>Access controls</h3>
            <p>
              Users can review and revoke access from <Link href="/platform#agents">Agents</Link>.
              Close an event to stop access for all its connections.
            </p>
          </li>
        </ul>
        <a
          className="btn"
          href="https://github.com/Samarth208P/onleash/blob/main/docs/organization-quickstart.md"
        >
          Read the integration quickstart
        </a>
      </section>
    </main>
  );
}
