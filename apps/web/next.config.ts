import type { NextConfig } from 'next';
const config: NextConfig = {
  transpilePackages: ['@leash/shared', '@leash/github'],
  // RainbowKit -> Base Account -> @coinbase/cdp-sdk lazily imports optional x402 payment
  // packages that are not installed. Leash makes no payments; see the stub for details.
  turbopack: {
    resolveAlias: Object.fromEntries(
      [
        '@x402/core/client',
        '@x402/evm',
        '@x402/evm/exact/client',
        '@x402/evm/upto/client',
        '@x402/svm/exact/client',
      ].map((name) => [name, './src/lib/unavailable-x402.cjs']),
    ),
  },
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Setup links are capabilities: keep them out of caches, referrers and search indexes.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [{ key: 'Content-Security-Policy', value: "frame-ancestors 'none'" }],
      },
      {
        source: '/:area(participant|dashboard|platform)/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
      {
        source: '/github/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
    ];
  },
};
export default config;
