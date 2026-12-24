'use client';
import Link from 'next/link';
import { useEffect } from 'react';

/** Shown inside the shell when a page fails to render, so navigation keeps working. */
export default function PageError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main className="work">
      <section className="band lost" role="alert">
        <span className="chip">Something went wrong</span>
        <h1>This page didn’t load.</h1>
        <p className="intro">
          Try again in a moment. If you were changing something, check your activity before you
          repeat it.
        </p>
        <div className="actions">
          <button type="button" className="btn black" onClick={reset}>
            Try again
          </button>
          <Link className="btn" href="/help">
            Get help
          </Link>
        </div>
        {error.digest && <p className="lost-ref">Reference {error.digest}</p>}
      </section>
    </main>
  );
}
