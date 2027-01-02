// Copy only into the isolated worker project's upload directory.
import { handleHostedReadiness } from '../apps/api/dist/on-demand-worker.js';

export default { fetch: handleHostedReadiness };
