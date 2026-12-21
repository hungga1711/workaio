-- Processes (AI › Processes, src/modules/work/processes.ts): a department's recurring work written down as steps, each
-- done by a person, by AI, by a person with AI, or an approval; the workflow that runs the AI part; which tasks are this
-- work (their labels, words in their title, their project, or the task named for it); and the day the new way started,
-- so what it changed can be read against the weeks before. Buying AI seats changes nothing by itself: this is where a
-- company redesigns the work, gives each step to someone, and sees whether it got faster, better or cheaper.
--
-- `steps`: [{ key, title, who: "person" | "ai" | "together" | "approval", personId?, note? }]
-- `before_steps`: the steps as they were when the new way started (shown side by side with the new ones).
-- `match`: { labels: text[], words: text[], projectIds: text[] }.
CREATE TABLE IF NOT EXISTS processes (
    id text NOT NULL,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    department_id text,
    owner_id text NOT NULL,
    steps jsonb DEFAULT '[]'::jsonb NOT NULL,
    before_steps jsonb,
    workflow_id text,
    match jsonb DEFAULT '{}'::jsonb NOT NULL,
    live_at timestamp with time zone,
    template text,
    archived boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT processes_pkey PRIMARY KEY (id),
    CONSTRAINT processes_name_check CHECK (((length(name) >= 1) AND (length(name) <= 120))),
    CONSTRAINT processes_workflow_id_fkey FOREIGN KEY (workflow_id) REFERENCES agent_workflows(id) ON DELETE SET NULL
);
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE processes TO workspace_work_rw;

-- A task said to be this work (picked on the task, or set when the process's workflow was given to it).
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS process_id text;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_process_id_fkey;
ALTER TABLE tasks ADD CONSTRAINT tasks_process_id_fkey FOREIGN KEY (process_id) REFERENCES processes(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS tasks_process_idx ON tasks USING btree (process_id) WHERE (process_id IS NOT NULL);
