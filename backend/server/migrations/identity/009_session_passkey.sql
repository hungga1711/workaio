-- Which passkey opened a session (NULL for a password sign-in), so removing a passkey also ends the sessions it
-- opened. No foreign key: the passkey row is deleted while its sessions are being ended.
ALTER TABLE auth_sessions ADD COLUMN passkey_id text;
CREATE INDEX auth_sessions_passkey_idx ON auth_sessions (passkey_id) WHERE passkey_id IS NOT NULL AND revoked_at IS NULL;
