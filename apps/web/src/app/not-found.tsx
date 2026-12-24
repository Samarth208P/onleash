import Link from 'next/link';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <main className="work">
      <section className="band lost">
        <span className="chip">404</span>
        <h1>This page slipped its leash.</h1>
        <p className="intro">
          The address may be mistyped, or the page has moved. If you followed an invitation, ask
          whoever sent it for a new link.
        </p>
        <div className="actions">
          <Link className="btn black go" href="/">
            Go to the home page
          </Link>
          <Link className="btn" href="/help">
            Get help
          </Link>
        </div>
      </section>
    </main>
  );
}
