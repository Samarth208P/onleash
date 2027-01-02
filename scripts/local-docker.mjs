import { execFileSync } from 'node:child_process';
import process from 'node:process';

// Resolve once and pin the endpoint across capture, verification and cleanup.
export function localDockerHost() {
  if (process.env.DOCKER_HOST) throw Error('Unset DOCKER_HOST and select a local Docker context');
  const endpoint = execFileSync(
    'docker',
    ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
    {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
    },
  ).trim();
  if (!/^unix:\/\/\/[^/]/.test(endpoint) && !/^npipe:\/\/\/\/\.\/pipe\/[\w.-]+$/i.test(endpoint))
    throw Error('Use a local Docker daemon');
  return endpoint;
}
