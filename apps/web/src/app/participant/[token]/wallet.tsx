'use client';

import '@rainbow-me/rainbowkit/styles.css';
import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { connectorsForWallets, lightTheme, RainbowKitProvider } from '@rainbow-me/rainbowkit';
import { injectedWallet } from '@rainbow-me/rainbowkit/wallets';
import { createConfig, http, WagmiProvider } from 'wagmi';
import { sepolia } from 'wagmi/chains';

/** The connect modal in the app's flat sticker style: black on white, no shadows or blur. */
const theme = (() => {
  const base = lightTheme({
    accentColor: '#000',
    accentColorForeground: '#fff',
    borderRadius: 'large',
    overlayBlur: 'none',
  });
  return {
    ...base,
    colors: {
      ...base.colors,
      modalBorder: '#000',
      modalBackdrop: 'rgba(0, 0, 0, 0.35)',
      generalBorder: '#000',
      actionButtonBorder: '#000',
      profileForeground: '#fff',
    },
    fonts: { body: "Inter, 'Segoe UI', Arial, sans-serif" },
    shadows: {
      connectButton: 'none',
      dialog: 'none',
      profileDetailsAction: 'none',
      selectedOption: 'none',
      selectedWallet: 'none',
      walletLogo: 'none',
    },
  };
})();

export function WalletProviders({ children }: { children: ReactNode }) {
  const [state] = useState(() => ({
    queryClient: new QueryClient(),
    config: createConfig({
      chains: [sepolia],
      connectors: connectorsForWallets([{ groupName: 'Browser', wallets: [injectedWallet] }], {
        appName: 'onleash',
        projectId: '',
      }),
      // No chain reads are made by this flow; signing happens in the wallet.
      transports: { [sepolia.id]: http() },
      ssr: true,
    }),
  }));
  return (
    <WagmiProvider config={state.config}>
      <QueryClientProvider client={state.queryClient}>
        <RainbowKitProvider theme={theme} modalSize="compact" initialChain={sepolia}>
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
