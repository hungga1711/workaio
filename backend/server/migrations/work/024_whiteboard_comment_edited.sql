-- A whiteboard comment's author can change its text; `edited_at` is when they last did, shown as "edited" beside
-- the comment (as on a task comment). whiteboard-comments.ts.

ALTER TABLE whiteboard_comments ADD COLUMN IF NOT EXISTS edited_at timestamp with time zone;
