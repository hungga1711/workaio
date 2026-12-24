-- The admin's sign-in log is read a page at a time and matches a failed attempt (which names no account) to the
-- member with that email, whatever its case: one index lookup per event instead of every member.
CREATE INDEX IF NOT EXISTS members_email_lower_idx ON members (lower(email));
