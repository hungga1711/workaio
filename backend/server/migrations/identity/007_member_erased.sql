-- Member erasure (a privacy request, docs/compliance.md "Erasing a former member"): the row stays so what the person
-- wrote keeps an author id, with the name replaced by "Deleted member", the email by a placeholder nobody can sign
-- in with, and everything else about them removed. erased_at marks it: an erased member is never re-enabled.
ALTER TABLE members ADD COLUMN IF NOT EXISTS erased_at timestamp with time zone;
