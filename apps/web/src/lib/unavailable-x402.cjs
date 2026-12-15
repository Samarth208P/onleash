/* global module */
// Stand-in for Coinbase's optional x402 payment packages, which are not installed.
// RainbowKit reaches them through the Base Account connector (@coinbase/cdp-sdk), which loads
// them lazily, only to make x402 payments. onleash never makes payments, so using anything from
// this module is a bug and throws. A proxy keeps the exports dynamic, so the bundler accepts
// the named imports that the SDK's payment code declares.
const unavailable = () => {
  throw new Error('x402 payments are not available in this app.');
};
module.exports = new Proxy(
  {},
  {
    get(_target, key) {
      if (typeof key === 'symbol' || key === '__esModule' || key === 'then') return undefined;
      return unavailable;
    },
  },
);
