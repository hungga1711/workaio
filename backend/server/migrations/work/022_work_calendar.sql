-- The working days of the week, copied from the employee module's settings (employee.settings.work_week_changed.v1):
-- a task or a meeting that repeats on "weekdays" repeats on the days the company works (Sunday to Thursday, six
-- days…), not on a fixed Monday to Friday. ISO weekdays, 1 = Monday … 7 = Sunday; no row means Monday to Friday.
-- settings.ts (workspaceWorkWeek), docs/database/work.md.

CREATE TABLE IF NOT EXISTS work_calendar (
    singleton boolean DEFAULT true NOT NULL,
    work_week smallint[] DEFAULT '{1,2,3,4,5}'::smallint[] NOT NULL,
    -- When the change this row holds was made: an older event arriving late never replaces a newer one.
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT work_calendar_pkey PRIMARY KEY (singleton),
    CONSTRAINT work_calendar_one CHECK (singleton)
);

-- A workspace whose admin chose its work week before this copy existed: taken over once, here (the migration runs
-- as the owner of every schema; the module's own role never reads another module's tables). A new installation has
-- no employee tables yet at this point and starts from the default.
DO $$
BEGIN
  IF to_regclass('employee.employee_settings') IS NOT NULL THEN
    INSERT INTO work_calendar (work_week, changed_at)
    SELECT work_week, '-infinity'::timestamptz FROM employee.employee_settings WHERE cardinality(work_week) > 0 LIMIT 1
    ON CONFLICT (singleton) DO NOTHING;
  END IF;
END $$;
