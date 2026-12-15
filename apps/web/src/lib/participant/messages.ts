import type { CheckOutcome, RequestState } from '@onleash/shared';

/**
 * Initial setup and later chain approvals are separate stages. A completed run
 * does not prove that a receiving portal admitted the agent.
 */
export function closedMessage(
  state: Exclude<RequestState, 'participant_action_required'>,
  hasChainApprovals = false,
): {
  tone: 'info' | 'attention';
  text: string;
} {
  switch (state) {
    case 'provisioning':
      return {
        tone: 'info',
        text: hasChainApprovals
          ? 'onleash is setting up the agent. Once it is ready, review the separate identity and account approvals requested below with the wallet that signed consent. Reload this page to check progress.'
          : 'Nothing left for you to do. onleash is setting up the agent, and the organizer will see the results. You can close this page.',
      };
    case 'completed':
      return {
        tone: 'info',
        text: hasChainApprovals
          ? 'onleash has finished the latest check run. Review any identity and account approvals requested below with the wallet that signed consent. The organizer applies approved changes and refreshes the checks; the receiving portal makes the admission decision.'
          : 'onleash has finished setting up and checking the agent. The organizer has the results. You can close this page.',
      };
    case 'action_required':
      return {
        tone: 'attention',
        text: hasChainApprovals
          ? 'This request needs attention. Contact the organizer to review the failed checks. If an identity or account approval is needed, reconnect the wallet that signed consent and review the separate approvals below. Signing alone does not apply the changes.'
          : "onleash couldn't finish setting up or checking the agent, so this request needs attention. Contact the organizer: they can see what failed and send you a new setup link if needed.",
      };
  }
}

/**
 * The message for a check the API answered. `null` means it was verified.
 * `unavailable` (and any other non-failure) means onleash couldn't check it, not that the
 * participant did something wrong, so it never reuses the step's failure text.
 */
export function outcomeMessage(
  outcome: CheckOutcome,
  failedText: string,
): { tone: 'error' | 'info'; text: string } | null {
  if (outcome.result === 'verified') return null;
  if (outcome.result === 'failed') return { tone: 'error', text: failedText };
  return {
    tone: 'info',
    text: "onleash couldn't check this step right now. Nothing is wrong with what you did and nothing was confirmed. Try again in a few minutes.",
  };
}

/** The notice shown after GitHub sends the participant back. `null` when it worked. */
export function githubReturnMessage(
  status: string | undefined,
  repo: string,
): { tone: 'error' | 'info'; text: string } | null {
  switch (status) {
    case undefined:
    case 'verified':
      return null;
    case 'failed':
      return {
        tone: 'error',
        text: `The installation doesn't give read access to ${repo}. Install the onleash GitHub App again, select that repository and grant only the requested access.`,
      };
    case 'requested':
      return {
        tone: 'info',
        text: 'GitHub sent an install request to the owner of that account. Once they approve it, install again from this page.',
      };
    case 'not_yours':
      return {
        tone: 'error',
        text: "The GitHub account you signed in with can't see that installation. Sign in as the account that installed the App and try again.",
      };
    case 'not_installed':
      return {
        tone: 'error',
        text: `Your GitHub account cannot access an active onleash App installation for ${repo}. Install the App for that repository or sign in with an account that has access, then authorize the existing installation.`,
      };
    case 'incomplete':
      return {
        tone: 'error',
        text: "GitHub didn't finish authorization. If the App is already installed, use Authorize existing installation. Otherwise, install the App and return here.",
      };
    case 'github_unreachable':
    case 'unavailable':
      return {
        tone: 'info',
        text: "onleash couldn't reach GitHub to check the installation. Nothing is wrong on your side. Try again in a few minutes.",
      };
    default:
      return {
        tone: 'info',
        text: "onleash couldn't record the installation. Try again in a moment.",
      };
  }
}
