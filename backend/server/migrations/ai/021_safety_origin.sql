-- Where in the company's AI a safety-net event happened (ask, mention, task_chat, workflow…): the safety net covers
-- every model call, and AI Insights shows which feature the data was caught in. Empty for the extension and the
-- AI on a person's computer, whose `source` already says it.
ALTER TABLE ai_safety_events ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT '';
