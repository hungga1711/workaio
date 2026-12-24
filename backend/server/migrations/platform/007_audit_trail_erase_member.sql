-- Member erasure (docs/compliance.md "Erasing a former member"): the trail keeps what the person did, under their
-- opaque id, and loses what identifies them: the email kept as a readable label, the names in a rename entry, and
-- the address and browser of their own requests and sign-ins. The module's role may only append to the trail, so
-- this function (owned by the maintenance role, like audit_trail_prune) is the one way to do it.
SET LOCAL check_function_bodies = false;

CREATE OR REPLACE FUNCTION audit_trail_erase_member(uid text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path FROM CURRENT
    AS $$
DECLARE
  n integer;
  total integer := 0;
  emails text[];
BEGIN
  -- The addresses the trail knows them by (a member's label is their email at the time).
  SELECT coalesce(array_agg(DISTINCT lower(target_label)), '{}') INTO emails
    FROM audit_trail WHERE target_type = 'member' AND target_id = uid AND target_label LIKE '%@%';

  -- What they did: the action stays, where they did it from goes.
  UPDATE audit_trail SET ip = NULL, user_agent = NULL
   WHERE actor_id = uid AND (ip IS NOT NULL OR user_agent IS NOT NULL);
  GET DIAGNOSTICS n = ROW_COUNT;
  total := total + n;

  -- What was done to them, and sign-ins tried with their address (a failed one is filed under the typed email).
  UPDATE audit_trail
     SET target_label = NULL,
         target_id = uid,
         ip = CASE WHEN actor_type = 'anonymous' THEN NULL ELSE ip END,
         user_agent = CASE WHEN actor_type = 'anonymous' THEN NULL ELSE user_agent END,
         meta = (meta - ARRAY['email', 'name', 'displayName', 'phone'])
                - CASE WHEN action LIKE '%.renamed' THEN ARRAY['from', 'to'] ELSE ARRAY[]::text[] END,
         changes = changes - ARRAY['email', 'name', 'displayName', 'display_name', 'phone', 'title', 'location']
   WHERE target_type = 'member'
     AND (target_id = uid OR lower(target_id) = ANY (emails) OR lower(target_label) = ANY (emails));
  GET DIAGNOSTICS n = ROW_COUNT;
  total := total + n;

  DELETE FROM audit_subjects WHERE type = 'member' AND id = uid;
  RETURN total;
END
$$;

REVOKE ALL ON FUNCTION audit_trail_erase_member(uid text) FROM PUBLIC;
GRANT ALL ON FUNCTION audit_trail_erase_member(uid text) TO workspace_platform_rw;
GRANT SELECT,UPDATE ON TABLE audit_trail TO workspace_maintenance;
GRANT SELECT,DELETE ON TABLE audit_subjects TO workspace_maintenance;
ALTER FUNCTION audit_trail_erase_member(uid text) OWNER TO workspace_maintenance;
