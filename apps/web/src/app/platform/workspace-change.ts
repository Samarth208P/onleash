export const workspaceChangeKey = 'onleash.workspace.changed';

// Notify sibling tabs without putting credentials or workspace IDs in browser storage.
export function notifyWorkspaceChange() {
  try {
    localStorage.setItem(workspaceChangeKey, crypto.randomUUID());
  } catch {
    // Storage can be disabled. Mutations still check the server-side session.
  }
}
