import assert from 'node:assert/strict';
import { URL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { createOrganization, sha256 } from '../dist/database.js';

const { Response } = globalThis;
export function fixtureProvider(
  tenants,
  { providerLatencyMs = 0, throttleMs = 0, loseResponseFor } = {},
) {
  const comments = new Map();
  const calls = [];
  let limitedAt;
  let publications = 0;
  // Only in-memory fixtures. Unknown routes and mismatched installation tokens fail the drill.
  const fetch = async (input, init) => {
    const { origin, pathname } = new URL(input);
    assert.equal(origin, 'https://api.github.com');
    const at = performance.now();
    await wait(providerLatencyMs);
    const tenant = tenants.find(
      (t) =>
        pathname === '/app/installations/' + t.installation + '/access_tokens' ||
        pathname === '/repos/' + t.repo ||
        pathname.startsWith('/repos/' + t.repo + '/'),
    );
    assert.ok(tenant, 'Unexpected provider route');
    calls.push({ tenant, at });
    const token = 'fixture-' + tenant.installation;
    if (pathname.endsWith('/access_tokens')) {
      if (throttleMs && tenant === tenants[0] && limitedAt === undefined) {
        limitedAt = performance.now();
        return new Response(null, {
          status: 429,
          headers: { 'retry-after': String(throttleMs / 1000) },
        });
      }
      return Response.json({ token });
    }
    assert.equal(init.headers.Authorization, 'Bearer ' + token);
    const base = '/repos/' + tenant.repo;
    if (pathname === base)
      return Response.json({
        id: tenant.installation,
        full_name: tenant.repo,
        archived: false,
        disabled: false,
        has_issues: true,
        description: null,
      });
    const issue = base + '/issues/1';
    if (pathname === issue) return Response.json({ id: 1, number: 1, title: 'Trial' });
    if (pathname === issue + '/comments' && init.method === 'POST') {
      publications++;
      assert.ok(!comments.has(tenant), 'Duplicate publication');
      const comment = {
        id: tenant.installation,
        body: JSON.parse(init.body).body,
        issue_url: origin + issue,
        performed_via_github_app: { id: 123 },
      };
      comments.set(tenant, comment);
      if (tenant === loseResponseFor) throw Error('Response lost after publication');
      return Response.json(comment);
    }
    if (pathname === issue + '/comments' && !init.method)
      return Response.json(comments.has(tenant) ? [comments.get(tenant)] : []);
    assert.equal(pathname, base + '/issues/comments/' + tenant.installation);
    return Response.json(comments.get(tenant));
  };

  return {
    fetch,
    comments,
    calls,
    get limitedAt() {
      return limitedAt;
    },
    get publications() {
      return publications;
    },
  };
}
export function key(type) {
  return generateKeyPairSync(type, type === 'rsa' ? { modulusLength: 2048 } : {})
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString();
}

export async function seed(sql, tenant, maxCalls = 30) {
  const { organization_id: org, api_key: credential } = await createOrganization(sql, tenant.name);
  const agent = randomUUID(),
    event = randomUUID(),
    connection = randomUUID(),
    owner = randomUUID();
  const session = randomBytes(32).toString('base64url'),
    access = randomBytes(32).toString('base64url');
  await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES(${sha256(session)},${owner},now()+interval '1 hour')`;
  await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments)
    VALUES(${org},123,${tenant.installation},${tenant.repo},${tenant.installation},true,true)`;
  await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES(${agent},${owner},'Trial','','',${'fixture-' + agent})`;
  await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES(${event},${org},'{}',now()+interval '1 hour')`;
  await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at)
    VALUES(${connection},${agent},${event},'docs','["github:repo","github:comment"]',${'github:' + tenant.repo},${maxCalls},now()+interval '1 hour')`;
  await sql`INSERT INTO platform_tokens(token_hash,connection_id,expires_at) VALUES(${sha256(access)},${connection},now()+interval '1 hour')`;
  return {
    tenant,
    org,
    credential,
    session,
    connection,
    proposal: { connection_id: connection, access_token: access, repo: tenant.repo },
  };
}
