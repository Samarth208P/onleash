-- Each site version has its own immutable consent event and separate installation key.
CREATE TABLE websites (
 id uuid PRIMARY KEY REFERENCES platform_events(id), org uuid NOT NULL REFERENCES organizations(id),
 origin text NOT NULL, resources jsonb NOT NULL, phase text NOT NULL CHECK(phase IN ('draft','test','live','paused')),
 verified_at timestamptz, parent uuid REFERENCES websites(id),
 created_at timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX website_org ON websites(org);
CREATE TABLE website_setup_drafts (
 org uuid NOT NULL REFERENCES organizations(id), owner_id uuid NOT NULL REFERENCES platform_accounts(id) ON DELETE CASCADE,
 settings jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org,owner_id)
);
-- Only a successful server-side callback exchange can enable personal website access.
CREATE TABLE site_personal_connections (
 connection uuid PRIMARY KEY REFERENCES platform_connections(id),
 exchanged_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE site_briefs (
 id uuid PRIMARY KEY, site uuid NOT NULL REFERENCES websites(id), title text NOT NULL,
 instructions text NOT NULL, distribution text NOT NULL CHECK(distribution IN ('public','invite','application')),
 mode text NOT NULL CHECK(mode IN ('exclusive','collaborative')), deadline timestamptz NOT NULL,
 closed boolean NOT NULL DEFAULT false, published_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE site_participants (
 brief uuid REFERENCES site_briefs(id), account uuid NOT NULL,
 approved boolean NOT NULL, PRIMARY KEY(brief,account)
);
CREATE TABLE site_tasks (
 id uuid PRIMARY KEY, brief uuid NOT NULL REFERENCES site_briefs(id),
 resource text NOT NULL, connection uuid REFERENCES platform_connections(id),
 claimed_at timestamptz, UNIQUE(brief,resource)
);
CREATE TABLE site_proposals (
 id uuid PRIMARY KEY, site uuid NOT NULL REFERENCES websites(id),
 connection uuid NOT NULL REFERENCES platform_connections(id), task uuid REFERENCES site_tasks(id),
 resource text NOT NULL, status text NOT NULL DEFAULT 'submitted',
 revision integer NOT NULL DEFAULT 1, created_at timestamptz DEFAULT now() NOT NULL
);
CREATE TABLE site_task_tokens (
 token_hash text PRIMARY KEY REFERENCES platform_tokens(token_hash) ON DELETE CASCADE,
 task uuid NOT NULL REFERENCES site_tasks(id)
);
CREATE TABLE site_revisions (
 proposal uuid REFERENCES site_proposals(id), revision integer, source text NOT NULL,
 suggestion text NOT NULL, evidence text NOT NULL, feedback text, reviewer text, decision text,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(proposal,revision)
);
CREATE TABLE site_receipts (
 proposal uuid PRIMARY KEY REFERENCES site_proposals(id), revision integer NOT NULL,
 native_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(proposal,revision) REFERENCES site_revisions(proposal,revision)
);
CREATE TABLE site_calls (
 connection uuid REFERENCES platform_connections(id), operation uuid, digest text NOT NULL,
 result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(connection,operation)
);
CREATE TABLE site_oauth (
 task uuid REFERENCES site_tasks(id),
 code_hash text PRIMARY KEY, client_id text NOT NULL, redirect_uri text NOT NULL,
 challenge text NOT NULL, connection uuid NOT NULL REFERENCES platform_connections(id),
 expires_at timestamptz NOT NULL, token_hash text UNIQUE
);
CREATE TABLE site_checks (
 site uuid REFERENCES websites(id), connection uuid REFERENCES platform_connections(id),
 allowed boolean DEFAULT false, denied boolean DEFAULT false, stopped boolean DEFAULT false,
 PRIMARY KEY(site,connection)
);
CREATE INDEX site_oauth_expiry ON site_oauth(expires_at,code_hash);
CREATE INDEX site_tasks_by_connection ON site_tasks(connection);
CREATE INDEX site_proposals_by_connection ON site_proposals(connection,created_at DESC);
CREATE INDEX site_proposals_by_task ON site_proposals(task);
CREATE INDEX site_briefs_by_site ON site_briefs(site,deadline);
CREATE INDEX site_reads ON site_calls(connection,(result->>'read'));
