import Link from 'next/link';
import { z } from 'zod';
import { platformWrite } from '../actions';
import { Consent } from './consent';

export const metadata = { title: 'GitHub setup', referrer: 'no-referrer' as const };
const reviewData = z.object({
  workspaceName: z.string().min(1),
  accountLogin: z.string().min(1),
  accountType: z.enum(['Organization', 'User']),
  repositories: z
    .array(
      z.object({
        id: z.number().int().positive().safe(),
        fullName: z.string().min(1),
        canReadIssues: z.boolean(),
        canComment: z.boolean(),
      }),
    )
    .min(1),
});
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ result?: string; workspace?: string; review?: string }>;
}) {
  const query = await searchParams;
  const ids = z
    .object({ workspace: z.string().uuid(), review: z.string().uuid() })
    .strict()
    .safeParse(query);
  const pending = query.result === 'pending';
  let content;
  if (ids.success) {
    const { workspace, review } = ids.data;
    const result = await platformWrite('/organizations/' + workspace + '/github/review', 'owner', {
      review,
    });
    const data = reviewData.safeParse(result.ok ? result.data : null);
    if (data.success)
      content = <Consent key={review} workspace={workspace} review={review} {...data.data} />;
  }
  return (
    <main className="platform">
      {content ?? (
        <>
          <h1>{pending ? 'Verification pending' : 'Setup incomplete'}</h1>
          <p>
            {pending
              ? 'Onleash received the installation details. This preview stops before verification and grants no repository access.'
              : 'Sign in with the account that started setup and try again from Manage team. Setup links expire after ten minutes and can only be used once.'}
          </p>
        </>
      )}
      <div className="platform-actions">
        <Link className="btn" href="/platform#developers">
          Back to workspaces
        </Link>
      </div>
    </main>
  );
}
