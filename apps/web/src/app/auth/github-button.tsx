'use client';
import { useEffect, useState } from 'react';
import { platformRead } from '../platform/actions';
import { github } from './actions';

export function GithubButton({ invite }: { invite?: string }) {
  const link = invite === undefined;
  const [available, setAvailable] = useState<boolean>();
  useEffect(() => {
    let current = true;
    void platformRead('/capabilities', 'public')
      .then((reply) => {
        if (!current) return;
        const data = reply.ok ? reply.data : null;
        setAvailable(
          !!data &&
            typeof data === 'object' &&
            'github_login' in data &&
            data.github_login === true,
        );
      })
      .catch(() => {
        if (current) setAvailable(false);
      });
    return () => {
      current = false;
    };
  }, []);

  if (available === false) return <p role="status">GitHub sign-in is currently unavailable.</p>;
  return (
    <form action={github.bind(null, link)}>
      {!link && (
        <>
          <p>Signing in with GitHub doesn’t grant repository access.</p>
          <input type="hidden" name="invite" value={invite} />
        </>
      )}
      <button disabled={!available} className={link ? 'btn' : 'btn black'}>
        {link ? 'Link GitHub' : 'Continue with GitHub'}
      </button>
    </form>
  );
}
