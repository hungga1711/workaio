-- "Saved" lists a person's saves most recently saved first, a page at a time (GET /chat/saved?cursor=): the page
-- is read straight off this index instead of sorting everything they ever saved.
CREATE INDEX IF NOT EXISTS saved_messages_recent_idx ON saved_messages USING btree (user_id, saved_at DESC, message_id DESC);
