-- Devices an account has signed in from, to tell a sign-in from somewhere new ("New device signed in" notice).
-- device_hash: SHA-256 of the browser's device cookie (set by the web app at sign-in), or of the browser and
-- system names when a client sends no cookie. An account with no row yet (its first sign-in) is not notified.
CREATE TABLE auth_devices (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_hash text NOT NULL,
  label text NOT NULL DEFAULT '',
  ip text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, device_hash)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE auth_devices TO workspace_identity_rw;

-- Passkeys (WebAuthn credentials): the public key only; the private key never leaves the person's device or
-- password manager. counter: the authenticator's signature counter (0 for synced passkeys, which do not count).
CREATE TABLE auth_passkeys (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id text NOT NULL UNIQUE,
  public_key bytea NOT NULL,
  counter bigint NOT NULL DEFAULT 0,
  transports text[] NOT NULL DEFAULT '{}',
  device_type text NOT NULL DEFAULT 'singleDevice' CHECK (device_type IN ('singleDevice', 'multiDevice')),
  backed_up boolean NOT NULL DEFAULT false,
  aaguid text,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE INDEX auth_passkeys_user_idx ON auth_passkeys (user_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE auth_passkeys TO workspace_identity_rw;

-- A session opened with a passkey (it counts as two-step: the device, plus its screen lock or biometrics).
ALTER TABLE auth_sessions DROP CONSTRAINT auth_sessions_method_check;
ALTER TABLE auth_sessions ADD CONSTRAINT auth_sessions_method_check CHECK (method IN ('password', 'passkey'));
