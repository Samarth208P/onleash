import { Rise } from '../../rise';
import Link from 'next/link';
import { OrganizationWorkspace } from '../workspace';
export const dynamic = 'force-dynamic';

export const metadata = { title: 'Set up your organization' };
export default function Organizations() {
  const receiver = process.env.NEXT_PUBLIC_RECEIVER_URL || 'https://onleash-portal.vercel.app';
  return (
    <main id="main" className="platform organization-setup">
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
            Define access once. Share a hosted invitation, or add “Connect with Leash” to your app.
            Leash hosts consent and checks permissions; your server protects the resource.
          </p>
          <div className="platform-actions">
            <a className="btn black" href="#organization-access">
              Set up your organization
            </a>
            <a className="btn" href={new URL('/connect', receiver).href}>
              Try the live demo
            </a>
          </div>
          <p className="platform-muted">
            The demo uses real signatures, consent and authorization. Sign in and choose a
            registered agent. Connecting is free.
          </p>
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
          <strong>Publish your rules</strong>
          <p>
            Choose a resource, role, allowed actions, end date and call limit. Add your app’s
            callback if integrating.
          </p>
        </li>
        <li>
          <strong>Invite and verify</strong>
          <p>
            Share the invitation or copy the generated server configuration. Run the approved task,
            inspect the result, then test revocation.
          </p>
        </li>
      </ol>
      <div id="organization-access">
        <OrganizationWorkspace apiOrigin={process.env.LEASH_API_URL || 'http://127.0.0.1:3002'} />
      </div>
      <section className="platform-section">
        <h2>Choose your first connection</h2>
        <p>
          <strong>Hosted invitation:</strong> publish an event, copy its invitation and let owners
          approve in Leash. Your backend still checks authorization before each operation.
        </p>
        <p>
          <strong>Website integration:</strong> use the receiving portal starter. It handles the
          consent redirect, one-time code exchange, server cookies and protected resource checks.
        </p>
        <p>
          <strong>On-chain qualification:</strong>{' '}
          <Link href="/dashboard/new">create a qualification request</Link> when you need GitHub,
          ENS and governed-account evidence. This requires additional setup and separate participant
          approvals.
        </p>
        <a href="https://github.com/Samarth208P/onleash/blob/main/docs/organization-quickstart.md">
          Read the integration quickstart
        </a>
      </section>
    </main>
  );
}
