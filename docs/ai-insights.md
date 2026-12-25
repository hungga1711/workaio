# AI Insights

AI Insights shows a company what its people do with AI, with what data, and whether the work gets done better. It
covers the company's own AI (the AI assistant and the AI features inside workspace) and popular AI chat tools used in the
browser, recorded by the workspace browser extension.

It is built to be the opposite of employee-monitoring software. The rules are in
[why](architecture/decisions.md#ai-insights-consent-and-nobody-reads-prompts); this page explains how they work in practice. For the notice to
staff, an internal AI policy and an impact assessment, start from the [templates](ai-insights/templates/) and the [compliance pack](compliance.md).

- [What it records, and what it does not](#what-it-records-and-what-it-does-not)
- [Turning it on](#turning-it-on)
- [What each person sees: Me › My AI](#what-each-person-sees-me--my-ai)
- [What managers and owners see: AI › AI adoption](#what-managers-and-owners-see-ai--ai-adoption)
- [Safety net for sensitive data](#safety-net-for-sensitive-data)
- [Linking AI use to tasks](#linking-ai-use-to-tasks)
- [Did AI help?](#did-ai-help)
- [Topics](#topics)
- [Prompt library and skills map](#prompt-library-and-skills-map)
- [Importing from AI vendors' admin consoles](#importing-from-ai-vendors-admin-consoles)
- [Weekly report](#weekly-report)
- [Without a model, and with one](#without-a-model-and-with-one)
- [Retention, export and deletion](#retention-export-and-deletion)

## What it records, and what it does not

| Recorded | Never recorded |
|---|---|
| The prompt a person sends on a listed AI chat site, at the moment they press send | Screenshots or screen video |
| The answer, only if the company policy turns on "capture responses" (off by default) | Keystrokes, typing speed, mouse movement |
| The site, the model name when the page shows it, the time | Idle time, active time, "productivity" scores |
| Topic, sensitive-data kinds found, one-line summary (if a model is connected) | Other websites, browsing history, other tabs |
| Which task the conversation served, when the person links or confirms it | Text typed and deleted before sending |
| "Did AI help?" when the person answers | The text that the safety net redacted or blocked |
| Safety-net events: who, which site or company-AI feature, what kind, how many | Anything before the person connects the extension |

Listed sites: the major AI chat assistants (the extension's `manifest.json` has the exact list). Company-AI use
inside workspace is recorded in the same store with the source `company`.

## Turning it on

1. An admin switches on **AI Insights** in Admin › AI (or at `/setup`). It is off by default. While it is off, the
   gateway answers the extension with `403 monitoring_off` and installed extensions show "not connected".
2. The admin sets the policy: how much managers may read (`topic` or `summary`; nobody reads prompts, [why](architecture/decisions.md#ai-insights-consent-and-nobody-reads-prompts)), whether answers are captured,
   how long data is kept (7–730 days, default 180), and the safety-net mode. Every policy change notifies everyone.
3. The company publishes a notice to staff (template in [templates/](ai-insights/templates/)) and installs the
   extension: enterprise browser policy for everyone, or the download link in Me › My AI.
4. Each person creates a connection code in **Me › My AI** and pastes it into the extension. Nothing is recorded
   before that. A new code revokes the old one. The person can disconnect at any time.
5. Every page the extension records shows a small notice in the corner.

## What each person sees: Me › My AI

Me › My AI is meant to be useful to the person, not a privacy disclaimer:

- **This week**: what they used AI for, by topic, with the number of conversations per topic and per tool.
- **Tasks AI helped with**: tasks linked to their AI use, and how much faster those finished than their tasks
  without AI (median days to done).
- **Their own warnings**: sensitive data the safety net caught in their prompts, by kind, and what happened
  (warned, redacted, blocked).
- **What managers see**: the very rows a manager reads about them (tool, topic, count and, under `summary`, the
  one line the AI wrote), so it is never a guess. Nobody but the person can read their prompts.
- **Export**: all their AI data as one JSON file.
- **Ask for deletion**: a request admins see and handle; the person sees its state.
- The current policy in plain words, and their extension's connection status.

## What managers and owners see: AI › AI adoption

Managers see their reporting line; admins (holders of `ai.policy.manage`) see everyone.

- Tools, topics, departments and people; company-AI use per feature; cost per person, department and week.
- Sensitive-data warnings and safety-net counts per person and department, never the redacted text.
- **Does AI help?** Tasks finished with AI help against tasks finished without: done, on time, median days to done,
  and the share of conversations rated "helped". It is a correlation (people pick AI for some kinds of tasks); the
  page says so and keeps the per-person view next to it.
- What a manager or admin sees of a conversation depends on the policy, and is never the prompt itself
  ([why](architecture/decisions.md#ai-insights-consent-and-nobody-reads-prompts)):
  - `topic`: topic, tool and time only.
  - `summary` (default): plus the one-line summary the AI wrote. It exists only when a hosted model is connected;
    without one the conversation shows its topic. The title is not shown: it is cut from the person's first prompt.
- The skills map and the weekly report (below).

## Safety net for sensitive data

The extension checks a prompt in the browser before it is sent, with the same rules the server uses
(`backend/server/src/modules/ai/insight.ts`): personal ID numbers (Vietnamese CCCD/CMND, passports, US SSN,
Singapore NRIC, UK NI numbers, "id number …"), card numbers (Luhn-checked), secrets (passwords, API keys of the
common providers, JWTs, private keys), bank details (Vietnamese STK, account and routing numbers, IBAN with its
check digits, SWIFT/BIC), contact lists (three or more emails or phone numbers, Vietnamese or international), plus
the **company's own keywords** (client names, project codes) that an admin keeps in Admin › AI. The extension downloads the keyword list when it connects and refreshes it with each
batch.

The company picks one mode (`ai_policy.sensitive_mode`):

| Mode | What the person sees |
|---|---|
| `warn` (default) | A warning naming the kinds found; they choose to send anyway or cancel. |
| `redact` | The prompt with the sensitive parts replaced by placeholders such as `[CCCD]` or `[ID]`, `[CARD]`, `[EMAIL]`, `[PHONE]`, `[SECRET]`, `[IBAN]`, `[ACCOUNT]`, shown to them before they press send. |
| `block` | The prompt is not sent; the warning says why. |

Each warned, redacted or blocked send is stored in `ai_safety_events` as person, site, action, kinds and count.
The redacted or blocked text itself is never stored or sent to the server.

### The company's own AI

The same mode and keywords apply to everything sent to the company's own AI. There is one way to a model,
`meteredGenerate` (`ai/runtime.ts`), and it runs every request through the safety net (`ai/safety-net.ts`) before the
budget check and the model: a feature cannot call a model around it. The feature only names where the call comes
from and whether a person is waiting.

A request holds two kinds of text, told apart by its shape:

- **The ask**: what the person wrote for the AI in this request (the question, the `@AI` message, the instruction
  to rewrite a task, a workflow step's rendered prompt). It is the newest user message outside any
  `<untrusted_content>` block.
- **The context**: what is brought along for the model to read. Tasks, messages, documents, attached files and tool
  results (all wrapped in `<untrusted_content>`), earlier turns of the conversation, and the system prompt.

| Mode | The ask | The context |
|---|---|---|
| `warn` | Sent as written; counted; the person is told with the answer | Sent as written; not counted |
| `redact` | Masked before the model sees it; counted; the person is told what was hidden | Masked; counted |
| `block` | Refused (HTTP 422 `sensitive_blocked`, naming the kinds); no model is called; counted | Masked, counted as a redaction; never refused |

Context is masked under `block` because the person did not write it, nothing sensitive reaches the model either way,
and refusing every answer that reads a task with a phone number in it would switch the AI off. Tool results are
checked each time they go back to the model, so what an answer reads half-way is masked too.

| Where (`origin`) | What goes through it | Who is waiting |
|---|---|---|
| `ask` | AI › Ask and the Ask panel (also a regenerated answer and an answer resumed after a confirm card), the command palette's question, a project update's suggestion | a person |
| `mention` | `@AI` in a channel, a thread or a task's comments | a person |
| `agent` | `@Agent` in a channel | a person |
| `task_chat` | AI chat on a task | a person |
| `task_write` | AI writing a task's title and description; a task drafted from a sentence | a person |
| `task_assist` | Summary, subtasks, description, priority, assignee and field changes on a task | a person |
| `doc` | Summary, questions, action items, changes and drafts on a document | a person |
| `meeting` | Summary, action items and decisions from meeting minutes | a person |
| `summary` | Thread summary | a person |
| `translate` | Translate a chat message | a person |
| `whiteboard` | Summary, grouping and ideas on a whiteboard | a person |
| `adoption` | AI adoption ideas, a prompt for a task | a person |
| `workflow` | A workflow's AI step on the server | nobody |
| `brief` | The Home brief and its channel digest | nobody asked |
| `insights` | One-line summaries and topics of recorded conversations | nobody asked |

- **A person is waiting**: a refusal is shown where they asked, with the kinds found; a warning or a redaction is
  shown with the answer. AI › Ask and AI chat on a task keep the masked question in their history, not the original.
- **A workflow step** has nobody to ask: under `block` the step is refused and the run stops at that step, not
  retried on its own. The run reads as **blocked by a safety rule** rather than as an error (status `failed` with
  `blocked: { by: "safety", kinds }` on the run and its step; the chip, the task's Agent card, the pipeline and the
  run's conversation say so), and the person who started the run and the task's assignee each get a "needs action"
  notification (`task.agent_blocked`, also pushed) naming the task, the step, the workflow and the kinds of data
  found, with a link to the run (`/app/chat/ask/<run>`). A person takes the data out of the task or the step and
  runs it again from that step; the notice is settled when the run ends again. Under `redact` the step works from
  the masked text; under `warn` it runs and the warning is counted for the person who started the run. Steps that
  run on a person's own computer are checked by the connect program (`POST /local/guard`); a run stopped there ends
  as an ordinary failure: the same two people get a plain update (`task.agent_failed`), and the reason is on the run.
- **Work nobody asked for** (the Home brief, summaries of recorded conversations) is never refused: under `redact`
  and `block` everything it reads is masked.

Each event is stored with the source `company` and its `origin`; its `kinds` are the kinds of data found, or
`image` for a picture that could not be read. Me › My AI lists the person's own events with
where they happened; AI › AI adoption counts them per person, department and place. A warning is not recorded while
AI Insights is switched off; redactions and refusals are the policy acting and are counted either way. Calls that
are not a person's (the hourly topic batch) are masked and not counted.

#### Images attached to a question

The rules read text. No vision model looks at a picture before it is sent, so **what an image shows is never
checked**: a photographed ID card, a screenshot of a contract or a bank statement saved as a picture passes the rules
unread. What is read of an image is the text that travels with it:

- its **file name**, and
- the **text stored in the file** (`ai/image-text.ts`): PNG text chunks, a JPEG's comment, EXIF, XMP and IPTC blocks,
  GIF comments, a WebP's EXIF and XMP (captions, titles, authors, notes a scanner or a phone wrote).

That text is treated as part of the message the image is attached to:

| Mode | Name or stored text has sensitive data | Name and stored text are clean |
|---|---|---|
| `warn` | Sent; counted; the person is told | Sent; nothing to tell |
| `redact` | The image is withheld (a picture cannot be masked); counted as a redaction; the person and the model are told one was withheld | Sent **unread**; the person is told with the answer that the image went as it is; recorded as a warning of kind `image` |
| `block` | Refused like the question (422 `sensitive_blocked`); counted | Same as `redact`: sent unread, told, recorded |

With nobody waiting (a workflow step, background work) there is no one to tell, so under `redact` and `block` an
image is not sent at all and that is counted as a redaction of kind `image`. No feature sends images there today;
the rule is in the safety net so that one added later cannot skip it. The `image` warning follows the rule for
warnings: it is not recorded while AI Insights is switched off (the person is still told).

A company that must keep pictures of documents away from an AI provider cannot rely on this safety net for that:
use a model on the company's own hardware, or tell people not to attach such images.

#### The model's answer

What the model writes goes through the same rules before it is stored, shown or used: `meteredGenerate` screens
every answer on its way back (`screenResponse`), so a feature cannot skip it either. The answer is handled like
context, since the person did not write it:

| Mode | The answer's text | The arguments of a tool call the model asks for |
|---|---|---|
| `warn` | Left as written; the person is told with the answer that it seems to contain sensitive data; nothing is recorded | Left as written |
| `redact`, `block` | Masked with the same placeholders; counted as a redaction; the person is told | Masked before the tool runs |

Under `redact` and `block` the model has only seen masked text, so what this catches is data the model produced by
itself or brought in from the provider's own web tools. A streamed answer (AI › Ask, a workflow step's live draft)
is masked as it is written: the last 48 characters are held back until more text follows, so a number or a key is
not shown half-written. One case can show for a moment: a contact list is recognised at its third address, so the
first two may be visible until the third arrives, when the answer is redrawn masked. What is stored is always the
masked answer. Under `warn` an answer is streamed as it is written. The cost is a few regular expressions over the
answer (measured: about 0.15 ms for a 2 KB answer, 0.6 ms for 8 KB; a streamed answer is re-read every 16
characters, less often as it grows: about 10 ms in all for 2 KB, 50 ms for 8 KB).

Not checked: what an image shows (above), files the Office tools write, and answers that are not a model's (lists
read straight from workspace data).

Detection is heuristic: it catches common patterns, not everything, and it can flag harmless text.

## Linking AI use to tasks

AI › AI adoption compares tasks done with AI help against tasks done without ([why](architecture/decisions.md#ai-use-linked-to-the-work)).
Company-AI features know their task. For AI chat in the browser, three ways add up:

1. **Manual**: the person links a conversation to one of their tasks (from the extension's notice).
2. **Hint**: workspace remembers the task the person last opened (in the browser's local storage); when the person
   allows it, the extension sends that task id with the prompt as a hint. An unconfirmed hint is never counted.
3. **Suggestion**: workspace matches the conversation's prompts against the person's open task titles with
   Postgres full-text search and suggests a task. Only a suggestion; the person confirms.

When a link is made, the ai module emits `ai.usage.recorded.v1` with `source: "extension"`, so the work module counts the
task in `task_ai_assists` and in `followup/outcomes` like company-AI help.

## Did AI help?

After a conversation the extension shows one small question, "Did AI help? yes / no / partly". The company
assistant inside workspace asks the same. One tap, never required. The answer is stored on the conversation
(`ai_conversations.helpful`) and feeds the "helped" share in AI › AI adoption and the skills map.

## Topics

Every conversation gets a topic (code, writing, analysis, translation, research, sales, HR, design, planning,
other). Without a model, topics come from keywords in Vietnamese and English. Admins can add and edit topics that
fit the business in Admin › AI (name in both languages and keywords). When the company has connected its own model,
conversations are classified in an hourly batch, not in real time, to keep cost low; the keyword topic stays as the
fallback.

## Prompt library and skills map

- **Prompt library**: on one of their own conversations a person can press "Share this prompt". The prompt is
  redacted with the safety-net rules, they review it, and it goes into a shared library with search and a use
  count. Nothing is shared without that press.
- **Skills map** (managers): per department, people who use AI often and whose conversations are often rated
  "helped", suggested as mentors for colleagues. It lists possible mentors; it is not a ranking.

## Importing from AI vendors' admin consoles

Business plans of AI tools let an admin download usage or compliance exports. Admin › AI › "Import from a provider's
dashboard" reads such a CSV or JSON file, lets the admin map its columns (person e-mail, time, tool, model, prompt
or title, tokens) and records the rows with the source `import`. It also takes a whole **ChatGPT or Claude history
export** (the ZIP or its `conversations.json`, with `users.json` for the emails) without any mapping: one row per
conversation and day with the person's message count and the conversation title, task codes in titles or prompts
noted for linking. Only each day's first message travels to the server; it is used for the title, topic,
sensitive-data kinds and task codes, then dropped. Format and mapping: [below](#provider-import-format-and-mapping).

## Weekly report

AI › AI adoption › Usage › **Weekly report** produces one page (HTML, printable to PDF): what AI was used for, which people and
departments, whether it helped, cost, sensitive-data warnings, and three suggested actions. It is also e-mailed to
the people who manage AI: a first report 7 days after the install, then every Monday from 08:00 in the workspace's
time zone, each in the recipient's language (English or Tiếng Việt). It is on by default; turn it off in
Admin › AI. When there is too little data to compare work with and without AI, the email says so instead of
showing a ratio.

## Without a model, and with one

AI Insights works without any AI provider: recording, topics by keyword, sensitive-data detection and the safety
net, task links and suggestions, helpful ratings, the prompt library, the skills map, imports and the weekly report
all run on the server alone.

With a model connected in Admin › AI connections (the company's own key, API or self-hosted model), it adds one-line
summaries and model-based topics in the hourly batch. Nothing is sent to a model the company did not configure.

## Retention, export and deletion

- Conversations older than the policy's retention are deleted every hour. The side tables (safety-net events, the agent
  audit, and `ai_content_views`, which nothing writes) are kept 365 days by default (`AI_VIEWS_RETENTION_DAYS`,
  `AI_SAFETY_RETENTION_DAYS`, `AI_AUDIT_RETENTION_DAYS`).
- Each person can export everything about them (JSON) and ask for deletion in Me › My AI.
- Admins can delete all AI Insights data of the company in Admin › AI; switching AI Insights off stops recording.
- Data lives in the `ai` schema of the company's own Postgres; see [database/ai.md](database/ai.md), and
  back it up with the rest of the database.

## Provider import: format and mapping

The browser extension sees AI use in the browser. People also use AI in desktop apps, on phones and through
tools the extension does not cover. Most AI providers' admin consoles can export usage or compliance data for a
company account; Admin › AI › **Import from a provider's dashboard** reads
those exports so they count in AI Insights too.

### What happens to the file

1. The admin picks a CSV or JSON file. The browser reads it; the file itself is never uploaded.
2. workspace guesses which column is which from the header names (below). The admin can change every choice.
3. The first 20 rows are shown as they will be imported.
4. Only the mapped fields of each row are sent, in chunks of 1,000 rows, to `POST /api/ai/insights/imports`.
5. Each row becomes one conversation in AI Insights, owned by the member whose email (or workspace user id)
   matches. Rows without a matching member, without a valid time, older than the retention period or dated in
   the future are skipped and counted.
6. Importing the same file again adds nothing: every row has a stable key built from the person, time, tool,
   model, title, prompt, count and tokens.
7. The log under the form lists recent imports; **Undo** removes every conversation one import added.

The person sees imported rows in Me › My AI like any other conversation (source "Imported from a provider").
Imported rows follow the same company policy as everything else: retention, what managers may read, the
sensitive-data flags, topics.

### Columns

| Field | Required | Header names recognised (case and punctuation ignored) | Notes |
|---|---|---|---|
| Email | one of email / user id | `email`, `user email`, `user_email`, `actor email`, `owner email`, anything starting with `email` | Matched to members case-insensitively |
| workspace user id | one of email / user id | `user id`, `member id`, `actor id` | Only useful for exports you produced yourself |
| Time | yes | `timestamp`, `time`, `date`, `datetime`, `created_at`, `created`, `occurred_at`, `event_time`, `day`, `usage_date`, `last_active` | ISO 8601 (`2026-10-20T08:15:00Z`), `2026-10-20 08:15`, a date, or Unix seconds / milliseconds |
| Tool | no | `tool`, `product`, `app`, `application`, `client`, `source`, `surface`, `feature`, `service` | Decides the source shown in AI Insights; unknown tools show as "Imported" |
| Model | no | `model`, `model name`, `model id`, `engine` | Also used to recognise the tool |
| Conversation title | no | `title`, `conversation title`, `name`, `subject`, `chat title` | Masked like any title |
| Prompt text | no | `prompt`, `message`, `content`, `text`, `input`, `query`, `request`, `user message` | Stored as the conversation's first prompt; classified and checked for sensitive data |
| Messages | no | `count`, `messages`, `message count`, `requests`, `prompts`, `conversations`, `interactions` | For aggregated exports (one row per person per day): the number of prompts that row stands for |
| Tokens | no | `tokens`, `total tokens`, `token count`, `usage tokens`, `input tokens` | Shown as imported usage |
| Cost (USD) | no | `cost`, `cost usd`, `amount`, `spend`, `price`, `usd` | `0.02`, `$0.02`, `0,02` and `1.234,56` all work; counted as "From provider files" in the weekly report |

### Accepted shapes

**CSV**: a header row, then one row per event or per person and day. Comma or semicolon separated, quoted
cells, CRLF or LF, an optional byte-order mark.

```csv
User Email,Timestamp,Product,Model,Message count,Cost (USD)
an.nguyen@example.com,2026-10-20T08:15:00Z,Chat assistant,gpt-4o,12,0.08
binh.tran@example.com,2026-10-20,Desktop app,,3,
```

**JSON**: an array of objects, or an object whose first array property holds them (`{"data": [...]}`,
`{"users": [...]}`). Nested objects are flattened to dotted names up to two levels (`user.email`).

```json
{
  "data": [
    { "user": { "email": "an.nguyen@example.com" }, "created_at": "2026-10-20T08:15:00Z", "model": "claude-sonnet", "messages": 4 },
    { "user": { "email": "binh.tran@example.com" }, "created_at": 1760947200, "product": "mobile", "messages": 1 }
  ]
}
```

### ChatGPT and Claude history exports

A whole chat-history export needs no column mapping; pick the ZIP (or `conversations.json`) and the page recognises it.

| Export | How to get it | What the page reads |
|---|---|---|
| ChatGPT ("Export data", Team or Enterprise workspace export) | ChatGPT settings › Data controls › Export, or the workspace admin console | `conversations.json` (each conversation's `mapping` of messages, `create_time`, `title`, model slug) and `user.json`/`users.json` for the email |
| Claude (Team export) | claude.ai › Settings › Privacy › Export data, or the organisation admin export | `conversations.json` (`chat_messages` with `sender`, `created_at`, `name`) and `users.json` (`uuid` → `email_address`) |

Each conversation becomes one row per UTC day on which the person wrote in it: the time of the first message, the
number of the person's messages that day, the title, the model, and the first message of the day. Assistant answers
are never sent. When the export has no email (a personal export with one user only, or none), the page asks which
person to count it for.

On the server the row is recorded like any import, plus:

- the first message is never stored: it is used for the title, topic, sensitive-data kinds and task codes, then
  dropped;
- task codes in the title or message (T-157) are kept as a suggestion the person can confirm in Me › My AI;
- the messages count in the daily charts at once, so Adoption shows the imported use straight away;
- undoing the import removes its conversations and takes their counts back out of the charts.

### Limits

- At most 2,000 rows per request (the page sends 1,000 at a time) and 1,000,000 rows per file.
- Only admins with `ai.policy.manage` can import or undo, and only while AI Insights is on.
- Text fields are cut to the same sizes as extension prompts (title 500, prompt 20,000 characters).
