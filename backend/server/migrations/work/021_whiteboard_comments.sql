-- Comments on a whiteboard: a thread starts at a pin on the canvas, replies hang under it (one level, like page
-- comments). The pin is a point in scene coordinates; placed on an element it also keeps the element's id and its
-- offset from the element's corner, so it moves with the element. Every save of the scene writes the pin's current
-- point back here (whiteboards.ts), so a pin whose element is deleted stays at the last place it was.
-- docs/database/work.md, whiteboard-comments.ts.

CREATE TABLE IF NOT EXISTS whiteboard_comments (
    id text NOT NULL,
    whiteboard_id text NOT NULL,
    parent_id text,
    author_id text NOT NULL,
    body text NOT NULL,
    element_id text,
    x double precision,
    y double precision,
    dx double precision DEFAULT 0 NOT NULL,
    dy double precision DEFAULT 0 NOT NULL,
    resolved_at timestamp with time zone,
    resolved_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT whiteboard_comments_pkey PRIMARY KEY (id),
    CONSTRAINT whiteboard_comments_body_check CHECK (((length(body) >= 1) AND (length(body) <= 10000))),
    -- A thread's first comment has the pin; a reply has none.
    CONSTRAINT whiteboard_comments_pin_check CHECK (((parent_id IS NULL) = ((x IS NOT NULL) AND (y IS NOT NULL)))),
    CONSTRAINT whiteboard_comments_board_fkey FOREIGN KEY (whiteboard_id) REFERENCES whiteboards(id) ON DELETE CASCADE,
    CONSTRAINT whiteboard_comments_parent_fkey FOREIGN KEY (parent_id) REFERENCES whiteboard_comments(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS whiteboard_comments_board_idx ON whiteboard_comments USING btree (whiteboard_id, created_at);
CREATE INDEX IF NOT EXISTS whiteboard_comments_parent_idx ON whiteboard_comments USING btree (parent_id) WHERE (parent_id IS NOT NULL);

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE whiteboard_comments TO workspace_work_rw;
