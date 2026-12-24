-- Run as the migration owner in a disposable transaction with SET ROLE for both logins.
-- This exercises database authority only. No provider is contacted.
SET LOCAL ROLE onleash_api;
DO $$
DECLARE
  org uuid := gen_random_uuid();
  agent uuid := gen_random_uuid();
  event uuid := gen_random_uuid();
  grant_id uuid := gen_random_uuid();
  proposal uuid := gen_random_uuid();
BEGIN
  PERFORM set_config('onleash.fixture_action', proposal::text, true);
  INSERT INTO organizations(id,name,api_key_hash) VALUES (org,'Grant fixture',org::text);
  -- Exercise the API's real conflict target, including a retry after the trigger
  -- has removed the caller's key. Both dates are old enough for maintenance.
  FOR attempt IN 1..2 LOOP
    INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,
      setup_token_hash,setup_expires_at,deadline)
      VALUES (gen_random_uuid(),org,'{}','completed','fixture-key','fixture-hash',
        gen_random_uuid()::text,now()-interval '15 days',now()-interval '15 days')
      ON CONFLICT (organization_id,key_digest) DO NOTHING;
    IF FOUND <> (attempt=1) THEN RAISE EXCEPTION 'Unexpected request replay'; END IF;
  END LOOP;
  IF NOT EXISTS (SELECT FROM agent_requests WHERE organization_id=org
      AND idempotency_key IS NULL
      AND key_digest=encode(sha256(convert_to(org::text || ':fixture-key','UTF8')),'hex'))
  THEN RAISE EXCEPTION 'Missing request replay digest'; END IF;
  BEGIN
    UPDATE agent_requests SET input=NULL WHERE organization_id=org;
    RAISE EXCEPTION 'API expired request content';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key)
    VALUES (agent,agent::text,'Synthetic','','https://example.invalid',agent::text);
  INSERT INTO platform_events(id,organization_id,input,expires_at)
    VALUES (event,org,'{}',now()+interval '1 hour');
  INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at)
    VALUES (grant_id,agent,event,'Reader','["github:repo"]','github:fixture/repository',1,now()+interval '1 hour');
  INSERT INTO platform_tokens(token_hash,connection_id,expires_at)
    VALUES (grant_id::text,grant_id,now()+interval '1 hour');
  INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,
    policy_version,idempotency_key,action,repo,digest,state,expires_at)
    VALUES (proposal,agent,org,grant_id,grant_id::text,'fixture',1,proposal::text,
      'github:repo','fixture/repository','fixture','pending',now()+interval '5 minutes');
  UPDATE platform_actions SET state='approved' WHERE id=proposal;
END $$;
RESET ROLE;

SET LOCAL ROLE onleash_worker;
DO $$
DECLARE
  proposal uuid := current_setting('onleash.fixture_action')::uuid;
  work platform_actions%ROWTYPE;
BEGIN
  SELECT * INTO STRICT work FROM platform_actions WHERE id=proposal AND state='approved' FOR UPDATE;
  UPDATE agent_requests SET state='action_required' WHERE organization_id=work.organization_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing request for worker'; END IF;
  BEGIN
    UPDATE agent_requests SET input=NULL WHERE organization_id=work.organization_id;
    RAISE EXCEPTION 'Worker expired request content';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  INSERT INTO platform_execution_usage(organization_id,operation_id,kind,charged_at)
    VALUES (work.organization_id,proposal,'read',now());
  INSERT INTO platform_action_attempts(id,action_id,kind) VALUES (gen_random_uuid(),proposal,'dispatch');
  UPDATE platform_connections SET used_calls=used_calls+1 WHERE id=work.connection_id;
  UPDATE platform_actions SET state='running' WHERE id=proposal;
  INSERT INTO platform_action_receipts(action_id,receipt) VALUES (proposal,'{"fixture":true}');
  UPDATE platform_actions SET state='verified' WHERE id=proposal;
END $$;
RESET ROLE;

SET LOCAL ROLE onleash_api;
DO $$
DECLARE
  proposal uuid := current_setting('onleash.fixture_action')::uuid;
BEGIN
  IF NOT EXISTS (SELECT FROM platform_actions a JOIN platform_action_receipts r ON r.action_id=a.id
      JOIN platform_decisions d ON d.id=a.id WHERE a.id=proposal AND a.state='verified' AND d.allowed)
    OR (SELECT count(*) FROM platform_action_transitions WHERE action_id=proposal) <> 4
  THEN RAISE EXCEPTION 'Missing staging action evidence'; END IF;
END $$;
RESET ROLE;
