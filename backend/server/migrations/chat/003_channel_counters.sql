-- The channel list (GET /chat/channels) reads everything it shows from the two rows it already joins, instead of
-- counting per channel: `channels.member_count`, `channels.last_message_at` and `channel_members.unread_mentions`.
-- (Unread itself needs no counter: it is `channels.last_seq - channel_members.last_read_seq`.)
--
-- Triggers keep them, so every writer (the API, imports, onboarding, a seed script, a later migration) stays exact
-- without knowing about them. What each one equals, at any time:
--   member_count     = count(channel_members of the channel)
--   last_message_at  = created_at of the channel's top-level message with the highest seq
--   unread_mentions  = count(messages of the channel with seq > last_read_seq whose mentions hold the member)
--                      (deleted messages included: soft deletion keeps `mentions`)
--
-- Concurrency: a change to who is mentioned and a new membership both take the channel's row lock (posting
-- already holds it for `last_seq`), so "member joins" and "message mentions them" never miss each other. A read
-- mark recounts under the member row's lock; an increment re-checks `last_read_seq` under the same lock.

LOCK TABLE channels, channel_members, messages IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE channels ADD COLUMN IF NOT EXISTS member_count integer NOT NULL DEFAULT 0;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS last_message_at timestamp with time zone;
ALTER TABLE channel_members ADD COLUMN IF NOT EXISTS unread_mentions integer NOT NULL DEFAULT 0;

-- ── Backfill ─────────────────────────────────────────────────────────────────────────────────────

UPDATE channels ch
   SET member_count = coalesce((SELECT count(*) FROM channel_members x WHERE x.channel_id = ch.id), 0),
       last_message_at = (SELECT m.created_at FROM messages m WHERE m.channel_id = ch.id AND m.thread_root_id IS NULL ORDER BY m.seq DESC LIMIT 1);

-- One pass over the messages that mention anyone (DISTINCT: a message counts once however often it names a person).
UPDATE channel_members cm
   SET unread_mentions = x.n
  FROM (SELECT m.channel_id, u.user_id, count(*)::int AS n
          FROM messages m
          CROSS JOIN LATERAL (SELECT DISTINCT unnest(m.mentions) AS user_id) u
          JOIN channel_members c ON c.channel_id = m.channel_id AND c.user_id = u.user_id AND m.seq > c.last_read_seq
         WHERE m.mentions <> '{}'
         GROUP BY m.channel_id, u.user_id) x
 WHERE cm.channel_id = x.channel_id AND cm.user_id = x.user_id AND cm.unread_mentions IS DISTINCT FROM x.n;

-- ── Messages → last_message_at, unread_mentions ──────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION messages_counters() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path FROM CURRENT
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- seq only grows (posting takes it under the channel's row lock), so the newest top-level insert is the last one.
    IF NEW.thread_root_id IS NULL THEN
      UPDATE channels SET last_message_at = NEW.created_at WHERE id = NEW.channel_id AND last_message_at IS DISTINCT FROM NEW.created_at;
    END IF;
    IF NEW.mentions <> '{}' THEN
      PERFORM 1 FROM channels WHERE id = NEW.channel_id FOR NO KEY UPDATE;
      UPDATE channel_members SET unread_mentions = unread_mentions + 1
       WHERE channel_id = NEW.channel_id AND user_id = ANY (NEW.mentions) AND last_read_seq < NEW.seq;
    END IF;
    RETURN NULL;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.mentions IS DISTINCT FROM OLD.mentions THEN
      PERFORM 1 FROM channels WHERE id = NEW.channel_id FOR NO KEY UPDATE;
      UPDATE channel_members
         SET unread_mentions = unread_mentions + CASE WHEN user_id = ANY (NEW.mentions) THEN 1 ELSE -1 END
       WHERE channel_id = NEW.channel_id AND last_read_seq < NEW.seq
         AND user_id = ANY (OLD.mentions || NEW.mentions)
         AND (user_id = ANY (NEW.mentions)) <> (user_id = ANY (OLD.mentions));
    END IF;
    IF NEW.created_at IS DISTINCT FROM OLD.created_at AND NEW.thread_root_id IS NULL THEN
      UPDATE channels ch
         SET last_message_at = (SELECT m.created_at FROM messages m WHERE m.channel_id = ch.id AND m.thread_root_id IS NULL ORDER BY m.seq DESC LIMIT 1)
       WHERE ch.id = NEW.channel_id;
    END IF;
    RETURN NULL;
  END IF;

  -- DELETE (messages are soft-deleted by the app; a hard delete comes from a script or with the whole channel,
  -- in which case the channel row is already gone and these touch nothing).
  IF OLD.mentions <> '{}' THEN
    PERFORM 1 FROM channels WHERE id = OLD.channel_id FOR NO KEY UPDATE;
    UPDATE channel_members SET unread_mentions = unread_mentions - 1
     WHERE channel_id = OLD.channel_id AND user_id = ANY (OLD.mentions) AND last_read_seq < OLD.seq;
  END IF;
  IF OLD.thread_root_id IS NULL THEN
    UPDATE channels ch
       SET last_message_at = (SELECT m.created_at FROM messages m WHERE m.channel_id = ch.id AND m.thread_root_id IS NULL ORDER BY m.seq DESC LIMIT 1)
     WHERE ch.id = OLD.channel_id;
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS messages_counters_ins ON messages;
CREATE TRIGGER messages_counters_ins AFTER INSERT ON messages FOR EACH ROW EXECUTE FUNCTION messages_counters();
DROP TRIGGER IF EXISTS messages_counters_upd ON messages;
CREATE TRIGGER messages_counters_upd AFTER UPDATE OF mentions, created_at ON messages FOR EACH ROW
    WHEN (NEW.mentions IS DISTINCT FROM OLD.mentions OR NEW.created_at IS DISTINCT FROM OLD.created_at)
    EXECUTE FUNCTION messages_counters();
DROP TRIGGER IF EXISTS messages_counters_del ON messages;
CREATE TRIGGER messages_counters_del AFTER DELETE ON messages FOR EACH ROW
    WHEN (OLD.mentions <> '{}' OR OLD.thread_root_id IS NULL)
    EXECUTE FUNCTION messages_counters();

-- ── Read marks → unread_mentions ─────────────────────────────────────────────────────────────────

-- Runs with the member row locked, and counts with a snapshot taken after that: whatever was committed before
-- is counted here, whatever commits later increments the row itself.
CREATE OR REPLACE FUNCTION channel_members_read_mark() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path FROM CURRENT
    AS $$
DECLARE same_row boolean := NEW.channel_id = OLD.channel_id AND NEW.user_id = OLD.user_id;
BEGIN
  IF same_row AND NEW.last_read_seq >= OLD.last_read_seq AND OLD.unread_mentions = 0 THEN
    -- Nothing was waiting, and reading further cannot add any.
    NEW.unread_mentions := 0;
  ELSIF NEW.last_read_seq >= (SELECT last_seq FROM channels WHERE id = NEW.channel_id) THEN
    -- Read to the end: the common mark, and no reason to look at the history.
    NEW.unread_mentions := 0;
  ELSE
    NEW.unread_mentions := (SELECT count(*) FROM messages m
                             WHERE m.channel_id = NEW.channel_id AND m.seq > NEW.last_read_seq AND m.mentions @> ARRAY[NEW.user_id]);
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS channel_members_read_mark ON channel_members;
CREATE TRIGGER channel_members_read_mark BEFORE UPDATE OF last_read_seq, channel_id, user_id ON channel_members FOR EACH ROW
    WHEN (NEW.last_read_seq IS DISTINCT FROM OLD.last_read_seq OR NEW.channel_id IS DISTINCT FROM OLD.channel_id OR NEW.user_id IS DISTINCT FROM OLD.user_id)
    EXECUTE FUNCTION channel_members_read_mark();

-- ── Membership → member_count, and a newcomer's unread_mentions ──────────────────────────────────

CREATE OR REPLACE FUNCTION channel_members_joined() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path FROM CURRENT
    AS $$
BEGIN
  -- In id order, so two statements adding people to the same channels never wait on each other in a circle.
  PERFORM 1 FROM channels WHERE id IN (SELECT channel_id FROM joined) ORDER BY id FOR NO KEY UPDATE;
  UPDATE channels ch SET member_count = ch.member_count + j.n
    FROM (SELECT channel_id, count(*)::int AS n FROM joined GROUP BY channel_id) j WHERE ch.id = j.channel_id;
  -- Someone added behind the channel's last message (added by an admin, or back after leaving) may already be
  -- mentioned in what they have not read.
  UPDATE channel_members cm
     SET unread_mentions = (SELECT count(*) FROM messages m WHERE m.channel_id = cm.channel_id AND m.seq > cm.last_read_seq AND m.mentions @> ARRAY[cm.user_id])
    FROM joined j JOIN channels ch ON ch.id = j.channel_id
   WHERE cm.channel_id = j.channel_id AND cm.user_id = j.user_id AND cm.last_read_seq < ch.last_seq;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION channel_members_left() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path FROM CURRENT
    AS $$
BEGIN
  UPDATE channels ch SET member_count = ch.member_count - l.n
    FROM (SELECT channel_id, count(*)::int AS n FROM gone GROUP BY channel_id) l WHERE ch.id = l.channel_id;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS channel_members_joined ON channel_members;
CREATE TRIGGER channel_members_joined AFTER INSERT ON channel_members REFERENCING NEW TABLE AS joined
    FOR EACH STATEMENT EXECUTE FUNCTION channel_members_joined();
DROP TRIGGER IF EXISTS channel_members_left ON channel_members;
CREATE TRIGGER channel_members_left AFTER DELETE ON channel_members REFERENCING OLD TABLE AS gone
    FOR EACH STATEMENT EXECUTE FUNCTION channel_members_left();
