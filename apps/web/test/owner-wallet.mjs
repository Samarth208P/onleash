import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { expect } from '@playwright/test';
export const temporaryOwner = () => privateKeyToAccount(generatePrivateKey());
export async function signInTestOwner(context, p, webOrigin, operator) {
  await context.exposeFunction('signOwnerMessage', async (raw) =>
    operator.signMessage({ message: { raw } }),
  );
  await context.addInitScript((address) => {
    let rejectOnce = true;
    globalThis.ethereum = {
      isMetaMask: true,
      on() {},
      removeListener() {},
      request: async ({ method, params }) => {
        if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [address];
        if (method === 'eth_chainId') return '0xaa36a7';
        if (method === 'personal_sign' && rejectOnce) {
          rejectOnce = false;
          throw Object.assign(Error('User rejected request'), { code: 4001 });
        }
        if (method === 'personal_sign') return globalThis.signOwnerMessage(params[0]);
        if (method === 'wallet_requestPermissions' || method === 'wallet_getPermissions') return [];
        throw Error('Unsupported test wallet method');
      },
    };
  }, operator.address);
  const response = await p.goto(webOrigin + '/platform', { waitUntil: 'domcontentloaded' });
  await finishWalletLogin(p);
  return response;
}

export async function finishWalletLogin(p) {
  await expect(p.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await p.getByText('Already use a wallet?', { exact: true }).click();
  if (!(await p.getByRole('button', { name: 'Sign in', exact: true }).isVisible())) {
    await p.getByRole('button', { name: 'Connect wallet', exact: true }).click();
    const browserWallet = p.getByRole('button', { name: 'Browser Wallet', exact: false });
    await expect(browserWallet).toBeVisible();
    await expect(p.getByRole('button', { name: /WalletConnect/i })).toHaveCount(0);
    await browserWallet.click();
  }
  await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(p.getByText(/Signature declined/)).toBeVisible();
  const wallet = p.locator('.desk-wallet');
  await expect(wallet).toHaveCSS('outline-style', 'none');
  await expect(wallet.getByRole('alert')).toBeVisible();
  await expect(wallet.locator('.wallet-status code')).toHaveCSS('white-space', 'nowrap');
  await p.getByRole('button', { name: 'Retry' }).click();
  await expect(p.getByRole('heading', { name: 'Your agents', exact: true })).toBeVisible();
  // The agents heading mounts before the owner data and navigation are ready.
  await expect(p.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
}
