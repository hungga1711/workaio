-- Leave asked for before its year is granted: the person's allowance for next year is written ahead, marked here, and the
-- start-of-year grant replaces it with the real figure (carry-over included). See employee/leave-grant.ts.
ALTER TABLE leave_balances ADD COLUMN IF NOT EXISTS advance boolean DEFAULT false NOT NULL;
