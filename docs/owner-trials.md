# Help test Onleash before launch

Start with the phone check if you have a spare wallet. You can do the developer and GitHub checks separately. Keep any real accounts, customer repositories and funds out of these trials.

## 1. Try a phone wallet (AUTH-009)

**Why this needs a phone.** The automated test simulates a browser extension. A phone also needs to scan a QR code, switch apps and send the result back to the computer.

1. Use an empty test wallet on a phone that supports WalletConnect. Keep the recovery phrase and private key on the device. You never need to send them to anyone.
2. On your computer, open the [Reown dashboard](https://dashboard.reown.com). Choose a dedicated test project or create one on the free plan. Copy its **public project ID**. Allow the exact local origin used for the trial, including its port. Keep this separate from production.
3. **Pause here for build setup.** The developer needs the public ID for `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` in the local web build. Confirm the agreed origin and that the updated build is running before testing. A build without the ID offers browser wallets only.
4. On the computer, open `/platform` on that origin. Choose **Already use a wallet? → Connect wallet → WalletConnect**. Scan the QR code with the wallet app and check the site before pairing. Do not share the QR code.
5. Choose **Sign in**, then reject the first signature on the phone. Check that the dashboard stays closed. Choose **Retry** and review the new sign-in message. Stop if asked to transfer funds, approve spending or send a transaction.
6. Sign the test login message. Check that your dashboard opens. Sign out, disconnect the session in the wallet, pair again and confirm you can return to the same account. Sign out and disconnect when finished.

Report the phone OS, wallet version, browser, date and whether pairing, rejection, retry and reconnection each worked. Leave out addresses, signatures and QR images.

## 2. Ask another developer to try the docs (INT-006)

**Why a second person matters.** Someone who built the system already knows the missing steps. A fresh developer can show where the documentation leaves them guessing.

Give a developer who did not build Onleash the agreed isolated test URL and the [organization quickstart](organization-quickstart.md). They can also use the [local setup](local-setup.md). Do not give them your account, keys, internal notes or a walkthrough. The historical hosted demo may be behind the current release.

Suggested invitation to send yourself

> Could you try connecting a small test app to Onleash using only the guide? Use sample data. Protect one resource, confirm access after consent, revoke the connection and try again. Please record what worked, where you got stuck and how long it took. Leave out tokens and private data.

Record the tested revision, whether the developer was independent, the allowed operation, the denial after revocation and any assistance needed. If they get stuck, capture the missing step and fix the guide before a fresh trial.

## 3. Prepare a second GitHub installation (GH-015)

**Why another repository alone is insufficient.** An installation is the access GitHub gives an app on one account. Two repositories selected in that same installation can lose access together. We need two different installations of the same test app.

1. Use a personal test account and a separate test organization where you are an admin. Create one private, empty test repository under each owner. Enable Issues and add one synthetic issue in each. Do not select an existing work repository.
2. **Stop before changing the current app.** The local fixture is private and its helper expects a single installation. Leave it alone. GitHub limits a private app to its owning account. Use a separate staging app that permits installation on other accounts. Making an app available to other accounts is a visibility decision for its owner. [GitHub installation guide](https://docs.github.com/en/apps/using-github-apps/installing-your-own-github-app)
3. Before registering that app, confirm the isolated web and API origins with the operator. In GitHub, open **Settings → Developer settings → GitHub Apps → New GitHub App**. Use a unique test name, the test web homepage, setup path `/platform/github/callback` and callback path `/platform/github/verify` on the web origin. Leave automatic authorization during installation off. Use the API origin plus `/v1/platform/github/webhook` for signed JSON events. Use a separate webhook secret.
4. For this read-only exercise, use repository Metadata read, Issues read and organization Members read for admin checks. Do not request write access. The operator must configure the [installation app and event receiver](../apps/api/src/services/actions/README.md#workspace-installation-and-consent) in the isolated environment before the trial. Never send app keys, client secrets or webhook secrets in chat or commit them.
5. In Onleash workspace A, open **Manage team → Continue to GitHub**. Choose the personal account, **Only select repositories**, and only its test repository. Verify the return to workspace A and grant read access. Repeat from workspace B for the organization and its test repository. Confirm the installation IDs differ.
6. Have the operator verify a permitted read in both workspaces. With explicit approval, revoke only installation A. Check that A cannot start another read and B can still complete a fresh read. Do not post a comment.

Report the date, whether the installations differed, each read result before and after removal, and whether the removal event reached the API. Refer to the two workspaces as A and B.
