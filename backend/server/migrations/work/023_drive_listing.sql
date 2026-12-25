-- A folder (and My Drive's top level) is read a page at a time, folders first, then by name the way Vietnamese
-- sorts it, then id: these give each page in index order instead of sorting the whole folder on every request.
-- "vi-x-icu" is the ICU collation PostgreSQL ships with (the default one of the Alpine image sorts by byte).
CREATE INDEX IF NOT EXISTS drive_items_folder_listing ON drive_items (parent_id, kind, (name COLLATE "vi-x-icu"), id) WHERE trashed_at IS NULL;
CREATE INDEX IF NOT EXISTS drive_items_root_listing ON drive_items (owner_id, kind, (name COLLATE "vi-x-icu"), id) WHERE parent_id IS NULL AND trashed_at IS NULL;
