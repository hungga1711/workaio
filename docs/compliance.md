# Compliance pack

> **Not legal advice.** These documents describe how workspace works and the rules that usually apply. Laws,
> works-council and union agreements differ by country and change. Have counsel review them for your jurisdiction
> before you rely on them.

Everything a small company usually needs before turning on AI Insights for staff, in one place.

| Document | What it is for |
|---|---|
| [Data inventory](#data-inventory) | What workspace collects, where it is stored, who can see it and how long it is kept. The base for every other document. |
| [DPIA for AI Insights (EU and UK)](#dpia-for-ai-insights-eu-and-uk) | EU/UK: why a DPIA is likely required for AI Insights, legal basis, balancing test, and the risk table. Fill it in with the [impact assessment template](ai-insights/templates/impact-assessment.en.md). |
| [US notes](#us-notes-employee-data-and-ai-monitoring) | US: California (CCPA/CPRA) employee data, and state laws on electronic monitoring notices (New York, Connecticut, Delaware). |
| [Staff representatives in the EU](#staff-representatives-in-the-eu) | EU: when staff representatives must be informed, consulted or must agree before monitoring tools go live (Germany, France, Netherlands, Spain, Austria). |
| Employee notice | [English](ai-insights/templates/employee-notice.en.md) · [Tiếng Việt](ai-insights/templates/employee-notice.vi.md) |
| Internal AI use policy | [English](ai-insights/templates/ai-use-policy.en.md) · [Tiếng Việt](ai-insights/templates/ai-use-policy.vi.md) · one-page version on the website guides |
| Impact assessment | [English](ai-insights/templates/impact-assessment.en.md) · [Tiếng Việt](ai-insights/templates/impact-assessment.vi.md) |

The templates are starting points: fill in everything in `[square brackets]`, and keep the settings they describe
equal to the settings in Admin › AI; if you change the policy, update the notice and tell staff. They point to the
rules that usually apply (Vietnam's Decree 13/2023/NĐ-CP on personal data protection; for staff in the EU, the GDPR, in
particular Article 88 on processing in the employment context, and the national rules adopted under it).

## Order of work

1. Fill in the data inventory with your settings (Admin › AI › Privacy shows the read policy, answer capture and
   retention).
2. EU/UK staff: do the DPIA and the works-council step **before** switching AI Insights on. US staff: check the state
   notice rules for where people work.
3. Send the employee notice in each person's language; collect acknowledgements where the law asks for them.
4. Switch on AI Insights; staff connect the extension themselves.
5. Review once a year, and whenever you change the read policy, capture answers, or add a model provider.

## Data inventory

> Not legal advice. Check every row against your installation and fill in the `[brackets]`.

**Controller:** [company] · **Installation:** [URL] · **Server location and operator:** [country, provider] ·
**Backups:** [where, how long] · **Reviewed:** [date]

workspace is self-hosted: one installation per company, data in the company's own PostgreSQL (one schema per module)
and file storage (local disk or the company's S3 bucket). The workspace project and its authors receive nothing.

### Personal data by area

| Area | Data | Stored in | Who can see it | Kept for |
|---|---|---|---|---|
| Accounts | Name, work email, phone (optional), photo, job title, department, manager, role, sign-in history, sessions, 2FA status | `identity`, `employee` | The person; admins; colleagues see the directory fields | Until the account is erased ([Admin › Members](#when-someone-leaves-hand-over-and-erasure)); sessions `AUTH_SESSION_MAX_DAYS` (90); audit `AUDIT_LOG_RETENTION_DAYS` (730) |
| Work | Tasks, comments, history, documents, whiteboards, files, projects, goals | `work`, file storage | Per project and space permissions | Until deleted; task activity `TASK_ACTIVITY_RETENTION_DAYS` (365) |
| Chat and meetings | Messages, files, reactions, read state; meeting recordings if enabled | `chat`, file storage | Channel members | Until deleted; recordings `MEET_RECORDING_RETENTION_DAYS` (365) |
| Time and leave | Check-in/out times, missed check-outs, corrections, leave requests and balances, approvals | `employee` | The person, their managers, HR | [policy, often payroll retention: e.g. 6 years UK, 3–4 years US, 5 years VN] |
| Notifications | Notification items, email digests, push subscriptions | `home` | The person | Read `NOTIFICATIONS_READ_RETENTION_DAYS` (90), unread 180 |
| AI Insights (optional, off until switched on) | Prompts sent on listed AI sites after the person connects the extension; answers only if "capture answers" is on; site, model, time, topic, sensitive-data kinds found, task links, "did AI help?" answers; company-AI use in the app; imported ChatGPT/Claude history (per-day message counts and titles; each day's first message is read for the topic and dropped) | `ai` | The person (Me › My AI); managers at the read-policy level (topic, or topic and the AI's one-line summary); nobody else reads prompts ([why](architecture/decisions.md#ai-insights-consent-and-nobody-reads-prompts)) | Policy retention, 7–730 days (default 180), deleted hourly; safety events `AI_SAFETY_RETENTION_DAYS` (365) |
| Local AI usage (optional) | Daily token counts per device from coding tools (Claude Code, Codex), task codes from branch or folder names; no prompt text | `ai` | The person; AI admins | Policy retention |
| Browser errors | Error message, stack, page, browser, user id | `platform` | Admins | `CLIENT_ERRORS_RETENTION_DAYS` (30) |
| Weekly AI report email | Counts only, no conversation text; sent to people who manage AI | email provider | Recipients | Your mail provider's retention |

### Processors and transfers

| Processor | What | Where | Agreement |
|---|---|---|---|
| [Hosting provider] | Server, database, backups | [country] | [DPA link] |
| [Email provider (SMTP)] | Invitations, password resets, digests, AI report | [country] | [DPA link] |
| [AI model provider, if connected] | Text sent to the company AI (assistant, summaries, workflows) | [country] | [DPA, zero-retention terms] |
| [S3 storage, if used] | Files | [country] | [DPA link] |

### People's rights

Each person can see their AI data and exactly what managers see of it (Me › My AI), export it as JSON, ask for deletion, and disconnect the
extension at any time. Admins can erase AI Insights data for the whole company (Admin › AI › Danger zone). A former
member's personal data is erased from Admin › Members ([what goes and what stays](#when-someone-leaves-hand-over-and-erasure)).
Requests for other data: [contact, process, response time].

### When someone leaves: hand-over and erasure

Admin › Members, for people with the `member.manage` permission. Both are recorded in the audit trail.

**Hand-over** (Members › ⋯ › Deactivate, or › Hand over work) lists what the person still holds, by kind with a count,
and moves it to a colleague, or to different colleagues per kind: open tasks assigned to them, open tasks they created
that nobody is on, projects they lead, requests and decisions waiting for them, docs, whiteboards and folders, Drive
files and folders (trash included), goals, processes, upcoming meetings they organise, channels they run, leave
requests waiting for their approval, and their direct reports. Finished tasks, past meetings and everything they wrote
keep their name. It can be repeated: only what the person still holds moves. The recipient must be a member who is not
deactivated or erased (and not the leaver): work, chat and the employee directory each refuse anyone else with
`recipient_inactive` before anything moves, and the dialog names the person and stays open.

**Erasing a former member** (Members › ⋯ › Erase personal data…) answers a deletion request from someone who has left.
It is allowed only when the member is deactivated and holds nothing more to hand over, the admin types the member's
email to confirm, and it cannot be undone. An API key can never do it.

| | What happens |
|---|---|
| **Erased** | Name, email (replaced by a placeholder nobody can sign in with), photo, department and roles; password, two-step secret and recovery codes, passkeys and known devices, sessions (the web app's stored copies too), reset and activation links, personal API keys and connected apps (OAuth). Employee profile fields (job title, phone, location, level, hire date, department, manager) and **salary history**. Notifications, Today items, reminders, briefs, notification preferences and push subscriptions. Chat status, saved messages, messages scheduled but not sent, channel memberships and read positions. Stars, watches, reading history, calendar feed link, delegations, runner devices, and their place on reader lists and future invitations. Everything they wrote to an AI and everything AI Insights kept about them, their extension and device links, local AI usage and connected AI tools. Their entry in search. |
| **Stripped of identifiers, kept** | Sign-in history: the rows stay, without the email, address and browser (failed attempts with their email too). Audit trail: what they did and what was done to them stays under their internal id, without their email and names, and without the address and browser of their own requests. Leave requests and attendance corrections: the days and decisions stay, the reasons and notes are blanked. Browser error reports lose the user id. |
| **Kept, shown as “Deleted member”** | Tasks, comments, messages, reactions, docs and their versions, whiteboards, files, decisions and approvals they wrote or took part in, and the activity history of those items. Attendance and leave days and balances (payroll and working-time records usually have a legal retention period: [check yours]). AI metering (tokens and cost per call, no text). |
| **Not reached** | Their name where someone else typed it into a message, a doc or a title; notifications already delivered to other people; emails already sent; text already sent to an AI provider; backups made earlier ([retention is the operator's](runbooks/backup-restore.md)); an export of the whole workspace downloaded earlier. Tell the person so when you answer the request. |

The erasure itself is recorded as `identity.member.erased` (who did it and when, the member's internal id, no name or
email) in the audit trail and in the server log. The same address can be invited again afterwards as a new person.
If a module was unreachable when the erasure ran, press Erase again: it repeats safely, and a failed part is also
listed under [dead letters](runbooks/operations.md#92-dead-letters-and-replays).

### Export and deletion of the whole workspace

Two actions in Admin › Settings, for the workspace owner only (not a permission a role can carry, and never an API key):

- **Export all data** prepares a ZIP archive (in parts for a large workspace) with every module's tables as JSON
  and every stored file: the company's portable copy, and the source for answering an access or portability request
  about data that has no export of its own. It is available for download for 24 hours (`EXPORT_TTL_HOURS`), then
  deleted from the server. **Not in it, on purpose:** password hashes, two-step secrets and recovery codes, sign-in,
  API and OAuth tokens, the token signing keys, the encrypted secrets of connections (AI providers, MCP servers,
  integrations, email, webhooks), push subscription keys, the search index and the event queues. It does contain
  everyone's personal data (profiles, messages, salaries, attendance, AI Insights records): treat the file as the
  database itself, store it encrypted, and delete it when done. Who asked for an export and each download are in the
  audit trail. It is not a backup ([operations](runbooks/operations.md#export-the-whole-workspace)).
- **Delete this workspace** erases every module's data, every stored file and every account, and returns the server to
  first-run setup. The owner types the workspace's name and their password. What remains afterwards: the server's
  log (which records the deletion), backups made earlier ([retention is the operator's](runbooks/backup-restore.md)),
  copies at processors (email already sent, text already sent to an AI provider), and exports downloaded before.

## DPIA for AI Insights (EU and UK)

> Not legal advice. Use with the full [impact assessment template](ai-insights/templates/impact-assessment.en.md),
> which describes how workspace processes the data. Have your DPO or counsel review the result.

**Controller:** [company] · **DPO / contact:** [name] · **Prepared by:** [name] · **Date:** [date] · **Next review:** [date]

### 1. Is a DPIA required?

GDPR Art. 35 requires a DPIA when processing is likely to result in a high risk. The EDPB guidelines (WP248 rev.01)
list criteria; two or more usually mean a DPIA is needed. For AI Insights:

| Criterion | Applies? | Why |
|---|---|---|
| Systematic monitoring | Yes | Prompts on AI sites are recorded over time. |
| Vulnerable data subjects | Yes | Employees, because of the power imbalance with the employer. |
| Innovative use of technology | Likely | Browser extension, AI summaries and topic classification. |
| Sensitive data | Possible | Staff may type health, union or other special-category data into prompts. |
| Evaluation or scoring | No, if configured as documented | AI Insights is not used to score individuals; say so in the notice and keep it true. |

**Conclusion:** [a DPIA is carried out before switching on]. Many national authorities include employee monitoring
in their mandatory DPIA lists.

### 2. Legal basis

- **Art. 6(1)(f), legitimate interest** is the usual basis: protecting company and customer data, managing AI tools
  and cost, improving how work is done. Record the balancing test below.
- **Consent** is rarely valid for employees (EDPB Guidelines 05/2020 on consent, section 3.1.1): do not rely on it.
- **Art. 88** and national employment rules may add conditions (for example, a works agreement in Germany); see
  [staff representatives](#staff-representatives-in-the-eu).
- Special-category data in prompts is not a purpose. Minimise it with the sensitive-data net set to redact or block,
  and say in the notice that it must not be typed.

### 3. Legitimate interest balancing test

| Question | Answer |
|---|---|
| What is the interest? | [Data protection, cost control, knowing whether AI helps work] |
| Is the processing necessary for it? | [Why less intrusive means are not enough: training alone, blocking AI sites, network inspection] |
| What would staff reasonably expect? | [Notice given before; extension connected by each person; notice shown on recorded pages] |
| Impact on staff | [Fear of being watched; mitigated by topic/summary-only manager view, self-view of all data, logging of every full-text opening, no individual scoring] |
| Safeguards | Read policy at [topic/summary]; answers not captured; retention [180] days; redaction [on]; access logs reviewed [monthly] |
| Outcome | [Interest not overridden, with the safeguards above] |

### 4. Risks and measures

| Risk | Likelihood / severity | Measures in workspace | Residual |
|---|---|---|---|
| Staff feel watched; chilling effect | [ ] | Self-view (Me › My AI) showing exactly what managers see, manager sees topic or summary only, nobody reads prompts, notice on every recorded page | [ ] |
| Prompt text reveals special-category data | [ ] | Sensitive-data net (warn / redact / block), answers off by default, retention limit | [ ] |
| Use for performance evaluation | [ ] | Purpose limitation in the notice and policy; no per-person scores in the product; works agreement | [ ] |
| Unauthorised access | [ ] | Role permissions, 2FA policy, audit log, self-hosted database | [ ] |
| Transfer outside the EEA/UK | [ ] | Self-hosted in [region]; model provider [none / EU region / SCCs] | [ ] |
| Data kept too long | [ ] | Hourly deletion after [180] days; side tables 365 days | [ ] |

### 5. Sign-off

DPO advice: [ ] · Staff representatives consulted: [date, outcome] · Decision: [ ] · Signed: [name, role, date]

## US notes: employee data and AI monitoring

> Not legal advice. State laws change often; confirm with employment counsel for each state where people work.

### California: CCPA as amended by the CPRA

Since 1 January 2023 the employee and job-applicant exemption has expired, so California employees and contractors
have CCPA rights when the employer is a covered "business" (for example, annual revenue above the threshold, which
is adjusted for inflation, [check the current figure]).

- **Notice at collection** before or when AI Insights starts: categories collected (see
  [data inventory](#data-inventory)), purposes, retention per category, whether sold or shared (it is not).
  The employee notice template covers most of this; add the CCPA categories.
- **Rights:** to know, delete, correct, and limit use of sensitive personal information. Me › My AI gives each person a
  view, JSON export and deletion request for AI data; set a process for the rest.
- **Sensitive personal information** (for example account log-ins, government ID numbers) may appear in prompts. The
  sensitive-data net redacting or blocking these keeps you closer to "collect only what is needed".
- **Service providers:** your hosting, email and AI model providers need CCPA service-provider terms.
- **Automated decision-making** rules from the California Privacy Protection Agency may apply to tools used for
  employment decisions. AI Insights is not designed for such decisions; keep it that way and say so.

Other comprehensive state privacy laws (Virginia, Colorado, Connecticut, Texas and others) generally exclude data
processed in an employment context. Check each one you rely on.

### Electronic monitoring notice laws

Some states require written notice of electronic monitoring of employees, regardless of privacy laws:

| State | Rule | What to do |
|---|---|---|
| New York | Civil Rights Law § 52-c (since May 2022) | Written notice at hiring, acknowledged by the employee, and posted in a conspicuous place. |
| Connecticut | Gen. Stat. § 31-48d | Prior written notice of the types of monitoring; post it where employees can see it. |
| Delaware | 19 Del. C. § 705 | Notice before monitoring, acknowledged electronically or in writing, or a daily notice on log-in. |

Using the employee notice template for every US employee, with an acknowledgement, covers the common ground.

### Practical checklist

- [ ] Notice sent and acknowledged before people connect the extension
- [ ] Retention set in Admin › AI and written in the notice
- [ ] Read policy chosen (topic, or topic and summary) and written in the notice
- [ ] Process for access, deletion and correction requests, with a response time (CCPA: 45 days)
- [ ] Service-provider terms with hosting, email and AI model providers

## Staff representatives in the EU

> Not legal advice. Whether and how representatives must be involved depends on the country, the size of the
> company and any collective agreement. Ask local employment counsel.

Monitoring tools usually need staff representatives to be informed or consulted, and in some countries their
agreement, **before** they go live. AI Insights records prompts on AI sites, which most regimes treat as a technical
means able to monitor employees, even when that is not the purpose.

| Country | Typical rule | What it means for AI Insights |
|---|---|---|
| Germany | Works Constitution Act (BetrVG) § 87(1) no. 6: co-determination on technical devices **suitable** to monitor behaviour or performance | A works agreement (Betriebsvereinbarung) before go-live, if there is a works council. |
| Austria | Labour Constitution Act (ArbVG) § 96(1) no. 3: monitoring measures affecting human dignity need the works council's consent; § 96a for personnel data systems | Consent of the works council, or individual consent where there is none. |
| France | Labour Code L2312-38 (CSE consultation on monitoring tools) and L1222-4 (prior information of employees) | Consult the CSE and inform each employee before use. |
| Netherlands | Works Councils Act (WOR) art. 27(1)(l): consent for systems to monitor attendance, behaviour or performance | Works council consent. |
| Spain | Workers' Statute art. 64; Organic Law 3/2018 (LOPDGDD) arts. 87–91 on digital rights at work | Inform workers' representatives; set criteria for use of digital devices with them; inform employees beforehand. |

### What to give the representatives

- The [data inventory](#data-inventory) and the [DPIA](#dpia-for-ai-insights-eu-and-uk).
- The settings you will use: read policy (topic / summary), answers captured (yes / no), retention, sensitive-data
  mode, who has admin access.
- The employee notice in the languages your staff read.
- A commitment written into the agreement: no individual performance scoring from AI Insights; aggregated use for
  decisions about tools, training and policy; access logs available to the representatives on request.

### Suggested clauses for a works agreement

1. Purpose: data protection, tool and cost management, learning whether AI helps work. Not performance evaluation.
2. Scope: listed AI sites only, after each employee connects the extension; company AI inside workspace.
3. Visibility: managers see [topic / topic and one-line summary] only; nobody but the employee can read their
   prompts, and the employee sees exactly what managers see.
4. Retention: [180] days, automatic deletion.
5. Changes to these settings require [notice to / agreement of] the works council.
6. Review after [6 months] with the usage report.
