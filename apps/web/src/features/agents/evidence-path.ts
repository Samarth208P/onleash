import { z } from 'zod';
import { decisionInterval, decisionPage, metricsInterval } from '@leash/shared';
const cursor = z.object({ cursor: z.string().uuid().optional() }).strict();
const audit = z
  .object({
    before: z
      .string()
      .regex(/^[1-9][0-9]{0,18}$/)
      .optional(),
  })
  .strict();

// Allow only canonical relative paths. Do not normalize URL escapes or duplicate fields.
export function isEvidencePath(path: string) {
  const match =
    /^\/agents\/([a-f0-9-]{36})(?:\/(activity|export|export-parts|metrics|audit))?(?:\?([0-9a-zA-Z:._=&-]+))?$/.exec(
      path,
    );
  if (!match || !z.string().uuid().safeParse(match[1]).success) return false;
  const params = new URLSearchParams(match[3]);
  if ([...params.keys()].length !== new Set(params.keys()).size) return false;
  const query = Object.fromEntries(params);
  switch (match[2]) {
    case 'metrics':
      return metricsInterval.safeParse(query).success;
    case 'export-parts':
      return decisionInterval.safeParse(query).success;
    case 'export':
      return decisionPage.safeParse(query).success;
    case 'activity':
      return decisionPage.safeParse(query).success || cursor.safeParse(query).success;
    case 'audit':
      return audit.safeParse(query).success;
    default:
      return cursor.safeParse(query).success;
  }
}
