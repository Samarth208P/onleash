import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import process from 'node:process';

// Offline only. Never read private settings, link projects or invoke a deploy command.
const cwd = fileURLToPath(new URL('../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd, maxBuffer: 32 * 1024 * 1024 });
const revision = git('rev-parse', 'HEAD').toString().trim();
const files = [];
for (const entry of git('ls-tree', '-rz', revision).toString().split('\0')) {
  const [meta, path] = entry.split('\t');
  if (!path) continue;
  if (
    /^(package\.json|tsconfig\.base\.json|pnpm-(lock|workspace)\.yaml|patches\/[\w@.-]+\.patch)$/.test(
      path,
    ) ||
    /^(apps\/api|packages\/(agent|github|identity|operator|shared))\/(package\.json|tsconfig\.json|src\/[\w./-]+\.ts)$/.test(
      path,
    ) ||
    /^apps\/api\/(migrations\/\d{4}_[\w-]+\.sql|public\/robots\.txt|certs\/prod-ca-2021\.crt)$/.test(
      path,
    ) ||
    path === 'scripts/staging-probe.mjs'
  ) {
    if (!meta.startsWith('100644 blob ')) throw Error('Unexpected staging file mode');
    files.push(path);
  }
}
if (!files.includes('scripts/staging-probe.mjs')) throw Error('Commit the probe before packaging');
const archive = git('archive', '--format=tar', revision, '--', ...files);
const root = mkdtempSync(join(tmpdir(), 'onleash-staging-'));
for (const role of ['api', 'worker']) {
  const dir = join(root, role);
  mkdirSync(dir);
  execFileSync('tar', ['-xf', '-'], { cwd: dir, input: archive });
  mkdirSync(join(dir, 'api'));
  writeFileSync(
    join(dir, 'api/check.mjs'),
    [
      "import { createProbe } from '../scripts/staging-probe.mjs';",
      "import { verifyServiceBinding } from '../apps/api/dist/service-binding.js';",
      `export default createProbe('${role}', '${revision}', verifyServiceBinding);`,
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'vercel.json'),
    JSON.stringify(
      {
        framework: null,
        installCommand: 'pnpm install --frozen-lockfile',
        buildCommand: 'pnpm --filter @leash/api... -r build',
        outputDirectory: 'apps/api/public',
        functions: { 'api/check.mjs': { maxDuration: 30, includeFiles: 'apps/api/migrations/**' } },
      },
      null,
      2,
    ),
  );
}
process.stdout.write(JSON.stringify({ root, revision, filesPerBundle: files.length + 2 }) + '\n');
