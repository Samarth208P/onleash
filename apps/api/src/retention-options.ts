export type RetentionOptions = { mode?: 'preview' | 'apply'; batch?: number; hold?: boolean };

// Reject null explicitly at the JS boundary. LIMIT NULL would remove the bound.
export function validateBatch(batch: number, maximum: number) {
  if (!Number.isInteger(batch) || batch < 1 || batch > maximum)
    throw Error('Invalid retention batch');
}

export function retentionOptions(
  { mode = 'preview', batch = 100, hold = true }: RetentionOptions,
  scope: 'Agent' | 'Workspace' | 'Account' | 'Dispatch',
) {
  validateBatch(batch, 500);
  if (mode !== 'preview' && mode !== 'apply') throw Error('Invalid retention mode');
  const apply = mode === 'apply';
  if (apply && hold !== false) throw Error(scope + ' hold review required');
  return { apply, batch };
}
