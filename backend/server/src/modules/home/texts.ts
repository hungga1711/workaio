import type { PoolClient } from "pg";

/**
 * Text the home module writes for a person (inbox, Home items, "while you were away", push, email digest),
 * in that person's UI language. The web app records the language in user_prefs.locale whenever it calls
 * Home (x-locale header), so text created later follows the language the person last used.
 */
export type Locale = "vi" | "en";
export const isLocale = (v: unknown): v is Locale => v === "vi" || v === "en";

/**
 * A due time kept as data ({ at, tz }) is written in the reader's language when shown; older rows kept the text as it
 * was formatted then (a string), which is shown as is.
 */
export interface DueAt {
  at: string;
  tz: string;
}
const TAG: Record<Locale, string> = { vi: "vi-VN", en: "en-US" };
export const dueAt = (at: Date | string, tz: string): DueAt => ({ at: new Date(at).toISOString(), tz });
function fmtDue(when: unknown, lang: Locale): string {
  if (typeof when === "string") return when;
  const w = when as Partial<DueAt> | null;
  if (!w?.at) return "";
  try {
    return new Intl.DateTimeFormat(TAG[lang], { timeZone: w.tz || "UTC", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(w.at));
  } catch {
    return new Date(w.at).toISOString().slice(0, 16).replace("T", " ");
  }
}

const ddmm = (d: unknown) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : String(d));

// Every source the extension and imports report (ai/insight.ts SOURCES); "company" and "other" differ by language.
const AI_SOURCE: Record<string, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  copilot: "Copilot",
  perplexity: "Perplexity",
  deepseek: "DeepSeek",
  grok: "Grok",
  meta: "Meta AI",
  poe: "Poe",
  qwen: "Qwen",
  kimi: "Kimi",
  doubao: "Doubao",
  you: "You.com",
  huggingchat: "HuggingChat",
  zai: "Z.ai",
  duckai: "Duck.ai",
};
const AI_SOURCE_VI: Record<string, string> = { ...AI_SOURCE, company: "Trợ lý AI công ty", import: "dữ liệu nhập từ nhà cung cấp", other: "một công cụ AI khác" };
const AI_SOURCE_EN: Record<string, string> = { ...AI_SOURCE, company: "the company assistant", import: "imported provider data", other: "another AI tool" };
const AI_KIND_VI: Record<string, string> = {
  personal_id: "số CCCD/hộ chiếu",
  card: "số thẻ",
  secret: "mật khẩu/khoá API",
  contacts: "danh sách liên hệ",
  bank_account: "số tài khoản",
  keyword: "từ khoá công ty đặt",
};
const AI_KIND_EN: Record<string, string> = {
  personal_id: "ID number",
  card: "card number",
  secret: "password/API key",
  contacts: "contact list",
  bank_account: "bank account",
  keyword: "company keyword",
};

const vi = {
  lang: "vi" as Locale,
  push: {
    "task.assigned": "Bạn vừa được giao một việc",
    "approval.requested": "Có yêu cầu cần bạn duyệt",
    mention: "Bạn được nhắc tên trong một cuộc trò chuyện",
    "leave.requested": "Có đơn nghỉ phép cần bạn duyệt",
    "decision.proposed": "Có quyết định cần bạn chốt",
    "task.mention": "Bạn được nhắc tên trong một việc",
    "whiteboard.mention": "Bạn được nhắc tên trên một bảng trắng",
    "task.agent_ask": "AI cần bạn trả lời vài câu hỏi",
    "task.agent_approval": "Có kết quả của AI cần bạn duyệt",
    "task.agent_blocked": "Quy tắc an toàn dữ liệu đã chặn một bước AI",
    "task.agent_failed": "Một quy trình AI đã dừng vì lỗi",
  } as Record<string, string>,
  pushDefault: "Có việc cần bạn",
  pushDm: "Bạn có tin nhắn riêng mới",
  pushChannel: (name: string) => (name ? `Tin nhắn mới trong #${name}` : "Tin nhắn mới trong kênh"),
  pushOpen: "Mở Workaio để xem",
  taskAssigned: (t: string) => `Bạn được giao: ${t}`,
  taskByAi: (t: string) => `AI đã tạo việc: ${t}`,
  taskFromChat: (t: string) => `Việc mới từ cuộc trò chuyện: ${t}`,
  done: (t: string) => `Đã xong: ${t}`,
  blocked: (t: string) => `${t} đang bị chặn`,
  commented: (code: string, t: string) => `Bình luận mới ở ${code}: ${t}`,
  taskMention: (code: string) => `Bạn được nhắc tên trong ${code}`,
  approvalOnBehalf: "Duyệt thay người vắng mặt",
  approvalWaiting: "Chờ bạn duyệt",
  approvalNeeded: (t: string) => `Cần duyệt: ${t}`,
  approvalDecided: (approved: boolean, t: string) => `${approved ? "Đã duyệt" : "Bị từ chối"}: ${t}`,
  approvalCommented: (t: string) => `Trao đổi mới về yêu cầu: ${t}`,
  message: "Tin nhắn",
  mentioned: "Bạn được nhắc tên",
  dmWaiting: "Đang chờ bạn trả lời",
  meeting: (rescheduled: boolean, recurrence: string | null, t: string) =>
    `${rescheduled ? "Cuộc họp thay đổi" : recurrence !== null ? `Lời mời họp ${({ daily: "hằng ngày", weekdays: "các ngày trong tuần", weekly: "hằng tuần", biweekly: "2 tuần một lần", monthly: "hằng tháng" } as Record<string, string>)[recurrence] ?? "định kỳ"}` : "Lời mời họp"}: ${t}`,
  leaveItem: (name: string, days: number) => `Nghỉ phép: ${name} (${days} ngày)`,
  leaveRange: (a: unknown, b: unknown) => `${ddmm(a)} → ${ddmm(b)}`,
  leaveRequested: (name: string, days: number) => `${name} xin nghỉ ${days} ngày`,
  leaveDecided: (approved: boolean): string => (approved ? "Đơn nghỉ phép đã được duyệt" : "Đơn nghỉ phép bị từ chối"),
  aiFlagged: (kinds: string[], source: string): string =>
    `Dữ liệu nhạy cảm (${kinds.map((k) => AI_KIND_VI[k] ?? k).join(", ")}) vừa được gửi vào ${AI_SOURCE_VI[source] ?? source}`,
  aiFlaggedBody: "Xem ai đã gửi và gửi ở đâu trong AI › Áp dụng AI › Mức sử dụng. Thông báo này không kèm nội dung đã gửi.",
  aiPolicy: "Công ty vừa đổi chính sách ghi nhận việc dùng AI",
  newDevice: (browser: string | null, os: string | null): string =>
    browser || os ? `Tài khoản của bạn vừa đăng nhập trên thiết bị mới: ${[browser, os].filter(Boolean).join(" · ")}` : "Tài khoản của bạn vừa đăng nhập trên thiết bị mới",
  passkeyAdded: (name: string) => `Một passkey vừa được thêm vào tài khoản của bạn: ${name}`,
  passkeyAddedBody: "Passkey đăng nhập được mà không cần mật khẩu. Nếu không phải bạn thêm, hãy gỡ nó trong Của tôi › Bảo mật rồi đổi mật khẩu.",
  newDeviceBody: (ip: string | null, local: boolean): string =>
    `${ip ? (local ? `Từ mạng nội bộ (${ip}). ` : `Từ địa chỉ IP ${ip}. `) : ""}Nếu không phải bạn, hãy đổi mật khẩu và đăng xuất khỏi mọi thiết bị.`,
  announcement: (t: string) => `Thông báo mới: ${t}`,
  leaveReminder: (name: string, days: number) => `Nhắc: đơn nghỉ ${days} ngày của ${name} vẫn chờ bạn duyệt`,
  aiExtension: "Công ty đề nghị bạn cài tiện ích Workaio AI",
  aiExtensionBody: "Chỉ mất khoảng 1 phút: tải tiện ích rồi dán mã kết nối lấy ở AI › Kết nối. Bạn luôn xem được mọi thứ tiện ích ghi lại.",
  aiPolicyBody: (detail: string, answers: boolean, days: number): string =>
    `Quản lý được xem: ${detail === "topic" ? "chỉ chủ đề" : detail === "summary" ? "chủ đề và tóm tắt" : "quản trị viên đọc được toàn bộ nội dung"}; ${answers ? "có" : "không"} lưu câu trả lời của AI; dữ liệu tự xoá sau ${days} ngày. Chi tiết ở Của tôi › AI.`,
  quota: (pct: number): string => (pct >= 100 ? "Đã dùng hết hạn mức AI tháng này" : `Đã dùng ${pct}% hạn mức AI tháng này`),
  quotaBody: "Hạn mức mới bắt đầu từ ngày 1 tháng sau; cần dùng thêm thì nhờ quản trị viên nâng hạn mức.",
  decisionWaiting: "Chờ bạn chốt",
  decisionNeeded: (t: string) => `Cần bạn chốt: ${t}`,
  decided: (t: string) => `Đã chốt: ${t}`,
  docCreated: (t: string) => `Tài liệu mới: ${t}`,
  docUpdated: (t: string) => `${t} vừa được cập nhật`,
  docCommented: (t: string) => `Bình luận mới ở trang ${t}`,
  wbCommented: (t: string) => `Bình luận mới trên bảng trắng ${t}`,
  wbMention: (code: string) => `Bạn được nhắc tên trên bảng trắng ${code}`,
  agentAnswered: (agent: string, prompt: string) => `${agent} đã trả lời: ${prompt}`,
  dueSoon: (when: unknown, t: string) => `Sắp đến hạn (${fmtDue(when, "vi")}): ${t}`,
  overdue: (when: unknown, t: string) => `Đã quá hạn (${fmtDue(when, "vi")}): ${t}`,
  dueSoonPush: "Một việc của bạn sắp đến hạn",
  reminder: (t: string) => `Nhắc bạn: ${t}`,
  reminderPush: "Bạn có một lời nhắc",
  agentAsked: (code: string, n: number) => `AI đang hỏi ở ${code}: ${n} câu hỏi cần bạn trả lời`,
  agentApproval: (code: string, step: string) => `Kết quả của AI ở ${code} chờ bạn duyệt: ${step}`,
  agentBlocked: (code: string, step: string) => `Quy tắc an toàn dữ liệu đã chặn AI ở ${code}: ${step}`,
  agentFailed: (code: string, step: string) => `Quy trình AI ở ${code} dừng vì lỗi${step ? `: ${step}` : ""}`,
  agentFailedBody: (workflow: string) => `Quy trình “${workflow}” chưa chạy xong. Mở để xem lý do và chạy lại từ bước này.`,
  agentBlockedBody: (workflow: string, kinds: string[]): string =>
    `Quy trình “${workflow}” dừng ở bước này vì chỉ dẫn của bước hoặc nội dung việc có dữ liệu nhạy cảm (${kinds.map((k) => AI_KIND_VI[k] ?? k).join(", ") || "dữ liệu nhạy cảm"}). Công ty chặn gửi dữ liệu này cho AI. Hãy bỏ phần đó rồi chạy lại từ bước này.`,
  quickApprove: "Duyệt",
  quickOpen: "Mở",
  quickDone: "Đã ghi nhận. AI tiếp tục làm.",
  today: "hôm nay",
  tomorrow: "ngày mai",
  dayTitle: "Hôm nay của bạn",
  dayCounts: (tasks: number, meetings: number, approvals: number) => `${tasks} việc · ${meetings} cuộc họp · ${approvals} phê duyệt`,
  briefTitle: "Tóm tắt hôm nay",
  digest: {
    kind: { approval: "Phê duyệt", decision: "Quyết định chờ chốt", blocker: "Việc bị chặn", mention: "Nhắc tên bạn", dm: "Tin nhắn chờ trả lời", task: "Việc" } as Record<
      string,
      string
    >,
    body: (n: number, meetings: number) => `${n} việc cần bạn xử lý${meetings ? ` · ${meetings} cuộc họp hôm nay` : ""}.`,
    heading: "Việc cần bạn hôm nay",
    open: "Mở Workaio",
    subject: (n: number, meetings: number) => `Hôm nay: ${n} việc cần bạn xử lý${meetings ? `, ${meetings} cuộc họp` : ""}`,
    teamHeading: "Đội của bạn tuần này",
    team: (overdue: number, stale: number, blocked: number, done: number, risk = 0) =>
      `${overdue} việc trễ hạn · ${risk ? `${risk} việc có nguy cơ trễ · ` : ""}${stale} việc lâu chưa cập nhật · ${blocked} việc bị chặn · ${done} việc xong trong 7 ngày.`,
    teamWhy: { late: "trễ hạn", risk: "có nguy cơ trễ", stale: "lâu chưa cập nhật", blocked: "bị chặn" } as Record<string, string>,
    teamSubject: (overdue: number) => (overdue ? `Đầu tuần: đội có ${overdue} việc trễ hạn` : "Đầu tuần: đội của bạn đang đúng tiến độ"),
    teamOpen: "Mở Trang chủ",
    myWeek: (done: number, doing: number, late: number) => `Tuần qua bạn đã xong ${done} việc · ${doing} việc đang làm${late ? ` · ${late} việc trễ hạn` : ""}.`,
  },
};
export type Texts = typeof vi;

/** "1 task", "2 tasks". */
const n = (k: number, word: string) => `${k} ${word}${k === 1 ? "" : "s"}`;

const en: Texts = {
  lang: "en",
  push: {
    "task.assigned": "You were assigned a task",
    "approval.requested": "A request needs your approval",
    mention: "You were mentioned in a conversation",
    "leave.requested": "A leave request needs your approval",
    "decision.proposed": "A decision is waiting for you",
    "task.mention": "You were mentioned in a task",
    "whiteboard.mention": "You were mentioned on a whiteboard",
    "task.agent_ask": "The AI needs a few answers from you",
    "task.agent_approval": "An AI result is waiting for your approval",
    "task.agent_blocked": "A data safety rule stopped an AI step",
    "task.agent_failed": "An AI workflow stopped with an error",
  },
  pushDefault: "Something needs your attention",
  pushDm: "You have a new direct message",
  pushChannel: (name: string) => (name ? `New messages in #${name}` : "New messages in a channel"),
  pushOpen: "Open Workaio to see it",
  taskAssigned: (t) => `Assigned to you: ${t}`,
  taskByAi: (t) => `AI created a task: ${t}`,
  taskFromChat: (t) => `New task from a conversation: ${t}`,
  done: (t) => `Done: ${t}`,
  blocked: (t) => `${t} is blocked`,
  commented: (code, t) => `New comment on ${code}: ${t}`,
  taskMention: (code) => `You were mentioned in ${code}`,
  approvalOnBehalf: "Approving for someone who's away",
  approvalWaiting: "Awaiting your approval",
  approvalNeeded: (t) => `Approval needed: ${t}`,
  approvalDecided: (approved, t) => `${approved ? "Approved" : "Declined"}: ${t}`,
  approvalCommented: (t) => `New message on a request: ${t}`,
  message: "Message",
  mentioned: "You were mentioned",
  dmWaiting: "Waiting for your reply",
  meeting: (rescheduled, recurrence, t) =>
    `${rescheduled ? "Meeting changed" : recurrence !== null ? `${({ daily: "Daily", weekdays: "Weekday", weekly: "Weekly", biweekly: "Fortnightly", monthly: "Monthly" } as Record<string, string>)[recurrence] ?? "Recurring"} meeting invitation` : "Meeting invitation"}: ${t}`,
  leaveItem: (name, days) => `Leave: ${name} (${days} ${days === 1 ? "day" : "days"})`,
  leaveRange: (a, b) => `${ddmm(a)} → ${ddmm(b)}`,
  leaveRequested: (name, days) => `${name} requested ${days} ${days === 1 ? "day" : "days"} off`,
  leaveDecided: (approved) => (approved ? "Your leave request was approved" : "Your leave request was declined"),
  aiFlagged: (kinds: string[], source: string): string => `Sensitive data (${kinds.map((k) => AI_KIND_EN[k] ?? k).join(", ")}) was just sent to ${AI_SOURCE_EN[source] ?? source}`,
  aiFlaggedBody: "See who sent it and where in AI › AI adoption › Usage. This notification does not include what was sent.",
  aiPolicy: "Your company changed how AI use is recorded",
  newDevice: (browser, os) =>
    browser || os ? `Your account was signed in to on a new device: ${[browser, os].filter(Boolean).join(" · ")}` : "Your account was signed in to on a new device",
  passkeyAdded: (name) => `A passkey was added to your account: ${name}`,
  passkeyAddedBody: "A passkey signs in without your password. If you did not add it, remove it in Me › Security, then change your password.",
  newDeviceBody: (ip, local) =>
    `${ip ? (local ? `From the local network (${ip}). ` : `From IP address ${ip}. `) : ""}If this was not you, change your password and sign out of all devices.`,
  announcement: (t: string) => `New announcement: ${t}`,
  leaveReminder: (name: string, days: number) => `Reminder: ${name}'s ${days}-day leave request is still waiting for you`,
  aiExtension: "Your company asks you to install the Workaio AI extension",
  aiExtensionBody: "It takes about a minute: download it and paste the connection code from AI › Connect. You can always see everything it records.",
  aiPolicyBody: (detail, answers, days) =>
    `Managers see: ${detail === "topic" ? "topics only" : detail === "summary" ? "topics and summaries" : "admins can read the full text"}; AI answers ${answers ? "are" : "are not"} kept; data is deleted after ${days} days. Details in Me › AI.`,
  quota: (pct) => (pct >= 100 ? "This month's AI quota is used up" : `${pct}% of this month's AI quota used`),
  quotaBody: "The quota resets on the 1st of next month; if you need more before then, ask an admin to raise it.",
  decisionWaiting: "Awaiting your decision",
  decisionNeeded: (t) => `Your decision needed: ${t}`,
  decided: (t) => `Decided: ${t}`,
  docCreated: (t) => `New doc: ${t}`,
  docUpdated: (t) => `${t} was updated`,
  docCommented: (t) => `New comment on ${t}`,
  wbCommented: (t) => `New comment on the whiteboard ${t}`,
  wbMention: (code) => `You were mentioned on the whiteboard ${code}`,
  agentAnswered: (agent, prompt) => `${agent} answered: ${prompt}`,
  dueSoon: (when, t) => `Due soon (${fmtDue(when, "en")}): ${t}`,
  overdue: (when, t) => `Overdue since ${fmtDue(when, "en")}: ${t}`,
  dueSoonPush: "One of your tasks is due soon",
  reminder: (t) => `Reminder: ${t}`,
  reminderPush: "You have a reminder",
  agentAsked: (code, n) => `The AI is asking on ${code}: ${n === 1 ? "1 question" : `${n} questions`} for you`,
  agentApproval: (code, step) => `The AI's work on ${code} is waiting for your approval: ${step}`,
  agentBlocked: (code, step) => `A data safety rule stopped the AI on ${code}: ${step}`,
  agentFailed: (code, step) => `The AI workflow on ${code} stopped with an error${step ? `: ${step}` : ""}`,
  agentFailedBody: (workflow) => `The workflow “${workflow}” did not finish. Open it to see why and run again from this step.`,
  agentBlockedBody: (workflow, kinds) =>
    `The workflow “${workflow}” stopped at this step: its instructions or the task hold sensitive data (${kinds.map((k) => AI_KIND_EN[k] ?? k).join(", ") || "sensitive data"}), which your company blocks from being sent to AI. Remove it, then run again from this step.`,
  quickApprove: "Approve",
  quickOpen: "Open",
  quickDone: "Done. The AI carries on.",
  today: "today",
  tomorrow: "tomorrow",
  dayTitle: "Your day",
  dayCounts: (tasks, meetings, approvals) => `${n(tasks, "task")} · ${n(meetings, "meeting")} · ${n(approvals, "approval")}`,
  briefTitle: "Today at a glance",
  digest: {
    kind: { approval: "Approval", decision: "Decision to make", blocker: "Blocked task", mention: "Mentioned you", dm: "Message awaiting reply", task: "Task" },
    body: (n, meetings) => `${n} ${n === 1 ? "item needs" : "items need"} your attention${meetings ? ` · ${meetings} ${meetings === 1 ? "meeting" : "meetings"} today` : ""}.`,
    heading: "Needs your attention today",
    open: "Open Workaio",
    subject: (n, meetings) => `Today: ${n} ${n === 1 ? "item" : "items"} to handle${meetings ? `, ${meetings} ${meetings === 1 ? "meeting" : "meetings"}` : ""}`,
    teamHeading: "Your team this week",
    team: (overdue, stale, blocked, done, risk = 0) =>
      `${overdue} overdue · ${risk ? `${risk} at risk · ` : ""}${stale} not updated lately · ${blocked} blocked · ${done} done in the last 7 days.`,
    teamWhy: { late: "overdue", risk: "at risk", stale: "not updated lately", blocked: "blocked" },
    teamSubject: (overdue) => (overdue ? `This week: ${overdue} overdue ${overdue === 1 ? "task" : "tasks"} in your team` : "This week: your team is on track"),
    teamOpen: "Open Home",
    myWeek: (done, doing, late) => `Last week you finished ${done} ${done === 1 ? "task" : "tasks"} · ${doing} in progress${late ? ` · ${late} overdue` : ""}.`,
  },
};

const TEXTS: Record<Locale, Texts> = { vi, en };
export const texts = (l: unknown): Texts => TEXTS[isLocale(l) ? l : "en"];

/**
 * A text kept as data so it can be written in whoever reads it's language later: the name of a Texts entry plus its
 * arguments (user content such as a task title travels as an argument and is never translated). Notifications store
 * these (title_msg/body_msg) and render them per request, so the inbox follows the language the reader uses now.
 */
export interface Msg {
  k: string;
  a?: unknown[];
}
export const msg = (k: keyof Texts, ...a: unknown[]): Msg => (a.length ? { k, a } : { k });
export const isMsg = (v: unknown): v is Msg => !!v && typeof v === "object" && typeof (v as Msg).k === "string";

/** The message in these texts; null for a key this version does not know (an old row after a text was removed). */
export function renderMsg(t: Texts, m: Msg): string | null {
  const v = (t as unknown as Record<string, unknown>)[m.k];
  if (typeof v === "string") return v;
  if (typeof v === "function") return String((v as (...a: unknown[]) => unknown)(...(m.a ?? [])));
  return null;
}

/** The person's language for generated text; the workspace's when unknown (no prefs row yet), English for a broadcast "*". */
export async function textsFor(c: PoolClient, userId: string): Promise<Texts> {
  if (userId === "*") return en;
  // Someone who never opened the app has no user_prefs row: their texts follow the workspace language.
  return texts(
    (
      await c.query<{ locale: string }>("SELECT coalesce((SELECT locale FROM user_prefs WHERE user_id = $1), (SELECT locale FROM workspace_settings LIMIT 1), 'en') AS locale", [
        userId,
      ])
    ).rows[0]?.locale,
  );
}
