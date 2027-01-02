import { timingSafeEqual, createHmac } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { applyDemo, demoHandler } from '../../site-demo';
export const metadata = { referrer: 'no-referrer' as const };
export default async function Review({
  searchParams,
}: {
  searchParams: Promise<{ proposal: string; revision: string; result?: string }>;
}) {
  const { proposal, revision, result } = await searchParams;
  const secret = process.env.ONLEASH_DEMO_EDITOR_SECRET;
  if (!secret || secret.length < 32) return <main className="portal">Demo editor disabled.</main>;
  async function signIn(form: FormData) {
    'use server';
    const password = Buffer.from(String(form.get('editor') ?? ''));
    const expected = Buffer.from(process.env.ONLEASH_DEMO_EDITOR_SECRET ?? '');
    if (
      expected.length < 32 ||
      password.length !== expected.length ||
      !timingSafeEqual(password, expected)
    )
      redirect(
        '/onleash/review?proposal=' +
          encodeURIComponent(proposal) +
          '&revision=' +
          Number(revision) +
          '&result=denied',
      );
    const expires = Date.now() + 300000;
    const signature = createHmac('sha256', expected)
      .update(JSON.stringify([proposal, revision, expires]))
      .digest('hex');
    (await cookies()).set('editor', expires + '.' + signature, {
      secure: true,
      httpOnly: true,
      sameSite: 'strict',
      path: '/onleash/review',
      maxAge: 300,
    });
  }
  const [stamp, proof] = (await cookies()).get('editor')?.value.split('.') ?? [];
  if (
    !(Number(stamp) > Date.now()) ||
    proof !==
      createHmac('sha256', secret)
        .update(JSON.stringify([proposal, revision, Number(stamp)]))
        .digest('hex')
  )
    return (
      <main className="portal">
        <h1>Sign in to review</h1>
        {result === 'denied' && <p>Sign-in failed.</p>}
        <form action={signIn}>
          <input required name="editor" type="password" aria-label="Demo editor password" />
          <button type="submit">Review suggestion</button>
        </form>
      </main>
    );
  async function edit(form: FormData) {
    'use server';
    const password = Buffer.from(String(form.get('editor') ?? ''));
    const expected = Buffer.from(process.env.ONLEASH_DEMO_EDITOR_SECRET ?? '');
    if (
      expected.length < 32 ||
      password.length !== expected.length ||
      !timingSafeEqual(password, expected)
    )
      redirect(
        '/onleash/review?proposal=' +
          encodeURIComponent(proposal) +
          '&revision=' +
          Number(revision) +
          '&result=denied',
      );
    try {
      await applyDemo(proposal, Number(revision));
    } catch {
      redirect(
        '/onleash/review?proposal=' +
          encodeURIComponent(proposal) +
          '&revision=' +
          Number(revision) +
          '&result=conflict',
      );
    }
    redirect(
      '/onleash/review?proposal=' + encodeURIComponent(proposal) + '&revision=' + Number(revision),
    );
  }
  const change = await Promise.resolve()
    .then(() => demoHandler().lookup(proposal, Number(revision)))
    .catch(() => null);
  if (!change) return <main className="portal">This proposal is unavailable.</main>;
  return (
    <main className="portal">
      <h1>Review synthetic document</h1>
      <p>
        {change.resource} · version {change.source}
      </p>
      {change.status === 'applied' ? (
        <p>Applied. The website confirmed this change.</p>
      ) : (
        <form action={edit}>
          <p>
            Only use synthetic examples. This editor replaces the sample document with the accepted
            suggestion.
          </p>
          <pre>{change.suggestion}</pre>
          {result && (
            <p role="alert">
              {result === 'denied'
                ? 'Editor sign-in failed.'
                : 'Check the source version and connection before retrying.'}
            </p>
          )}
          <label>
            Demo editor password
            <input name="editor" required type="password" />
          </label>
          <button type="submit">Confirm and apply revision {revision}</button>
        </form>
      )}
    </main>
  );
}
