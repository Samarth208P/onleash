import { cookies } from 'next/headers';

export const ownerCookie = 'leash-platform-owner';

/**
 * Whether this browser holds an owner session cookie. It only decides what to draw first, so a
 * signed-out visitor never waits on a session check. The API still verifies every request.
 */
export async function hasOwnerCookie() {
  return !!(await cookies()).get(ownerCookie)?.value;
}
