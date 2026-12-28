import { SEPOLIA_CHAIN_ID } from './chain.js';

/** Reviewed public Sepolia deployments. No credentials or operational private keys. */
export const ONLEASH_SEPOLIA = {
  chainId: SEPOLIA_CHAIN_ID,
  parentName: 'onleash.eth',
  identityRegistry: '0x8004A818BFB912233c491871b3d84c89A494BD9e',
  owner: '0x2f35EBB0142Bf8195D599a46257D1dC9C6d49434',
  rootRegistry: '0x256e2630f8d137066320be9c5cd8fa9766e428f0',
  ethRegistry: '0x8883ad83d864b980e4e59616064435a3e4e13da0',
  parentRegistry: '0x570A035452c203302396aD281E5a0b6415De33eD',
  resolver: '0x2E49db4A96cdb5fb579AcFDb8B7c070FfcaB1e2d',
  universalResolver: '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe',
  factory: '0x85dd30ad2f0ab38a1e30512ca086f2b64c37ec2e',
  proxyLogic: '0x9F055d8fAec47A2255EEB6fEF42DaC3ee834aFB6',
  resolverImplementation: '0x2d686e0a740e7bae291e2ebb342f0222a1ccfe9c',
  registryImplementation: '0xfbf40d9eb1938c88609144c0307343a0ff42d1f1',
  parentExpiry: 1956117432n,
  registrationTransaction: '0x21b91142926b0faed06fac4a91151133b2869d10d6878f6b42347c80fff45faa',
} as const;

/** Retired route. Read only for diagnostics if the Universal Resolver rolls back. */
export const RETIRED_SEPOLIA_ENS = {
  rootRegistry: '0xb458d6a3a77919449d03e7a6903c26827c1ec43f',
  ethRegistry: '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4',
} as const;
