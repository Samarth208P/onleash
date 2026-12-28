import { checkIdentityDeployment } from '@leash/identity';
import { createPublicClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import parent from '../../../../../../docs/deployments/onleash-sepolia-2026-12-28.json';
import pilot from '../../../../../../docs/deployments/onleash-operations-live.json';
import { publicSnapshot, type Snapshot } from '../../../lib/sepolia-status';

export const dynamic = 'force-dynamic';

async function readNetwork() {
  const client = createPublicClient({
    chain: sepolia,
    ccipRead: false,
    cacheTime: 0,
    transport: http('https://ethereum-sepolia-rpc.publicnode.com', {
      batch: true,
      retryCount: 0,
      timeout: 4000,
      fetchOptions: { cache: 'no-store', signal: AbortSignal.timeout(15000) },
    }),
  });
  const { recordWriter, receiptOrganizer } = pilot.roles;
  const report = await checkIdentityDeployment({
    client,
    skipBalances: true,
    config: {
      issuer: parent.issuer,
      recordWriter,
      receiptOrganizer,
      receipt: pilot.receipt.address,
    },
  });
  return publicSnapshot(report);
}

// One fixed, read-only query per instance per window, including concurrent requests.
// No visitor-supplied name, address, RPC endpoint or request identifier.
let cached: { until: number; result: Promise<Snapshot | null> } | undefined;
export async function GET() {
  if (!cached || Date.now() >= cached.until) {
    cached = { until: Date.now() + 30_000, result: readNetwork().catch(() => null) };
  }
  const snapshot = await cached.result;
  return Response.json(snapshot, {
    status: snapshot ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
