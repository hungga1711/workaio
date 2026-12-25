-- Whole-workspace exports (Admin › Settings, owner only): one row per archive the owner asked for. The archive is
-- built in the background (workspace-export.ts) and kept in the file store under exports/<id>/ until expires_at;
-- the row survives a restart, so a build that stopped half way starts again. docs/database/platform.md.
CREATE TABLE IF NOT EXISTS workspace_exports (
    id text NOT NULL,
    status text NOT NULL,
    requested_by text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    heartbeat_at timestamp with time zone,
    finished_at timestamp with time zone,
    expires_at timestamp with time zone,
    phase text DEFAULT ''::text NOT NULL,
    done bigint DEFAULT 0 NOT NULL,
    total bigint DEFAULT 0 NOT NULL,
    parts jsonb DEFAULT '[]'::jsonb NOT NULL,
    error text,
    CONSTRAINT workspace_exports_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'ready'::text, 'failed'::text, 'expired'::text]))),
    CONSTRAINT workspace_exports_pkey PRIMARY KEY (id)
);

-- One archive is built at a time.
CREATE UNIQUE INDEX IF NOT EXISTS workspace_exports_one_active ON workspace_exports ((true)) WHERE status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS workspace_exports_requested_at ON workspace_exports (requested_at DESC);

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE workspace_exports TO workspace_platform_rw;
