import { HttpException } from "@nestjs/common";
import type { Pool } from "pg";
import { newId, withTransaction, type Principal } from "@workaio/shared";
import type { ServiceClient } from "@workaio/service-kit";
import { imageText } from "./image-text.js";
import { detectSensitive, redactWithCounts, type Sensitive } from "./insight.js";
import type { ModelImage, ModelRequest, ModelResponse, ModelStream } from "./providers.js";
import { aiFlags } from "./status.js";

/**
 * The data safety net on everything the company's AI is sent (Admin › AI › Privacy, `ai_policy.sensitive_mode`).
 * `meteredGenerate` runs every model request through `screenRequest`, so a feature cannot call a model around it;
 * the feature only says where the call comes from and whether a person is waiting for the answer.
 *
 * A request has two kinds of text, told apart by its shape (not by the caller):
 *
 *   the ask       what the person wrote for the AI in this request: the newest user message, outside any
 *                 `<untrusted_content>` block (their question, their instruction, a workflow step's rendered prompt).
 *   the context   everything brought along for the model to read: `<untrusted_content>` blocks (tasks, messages,
 *                 documents, files, tool results), earlier turns of the conversation and the system prompt.
 *
 *   mode     the ask                                      the context
 *   warn     goes as written, counted                     goes as written, not counted
 *   redact   masked before the model sees it, counted     masked, counted
 *   block    refused (422 `sensitive_blocked`), counted   masked, counted as a redaction
 *
 * Context is masked rather than refused under "block": the person did not write it, nothing sensitive reaches the
 * model either way, and refusing every answer that reads a task with a phone number would switch the AI off.
 *
 * Who is waiting decides what a refusal means: `attended` answers the person with the 422; `unattended` (a workflow
 * step) gets the same 422 and the run stops at that step for a person; `background` work nobody asked for (the Home
 * brief, summaries of recorded conversations) is never refused, its ask is masked like context.
 *
 * Images. The rules read text, and no model is asked to look at a picture first. What is read of an image is its
 * file name and the text embedded in the file (image-text.ts: captions, EXIF, XMP), as part of the message it is
 * attached to: under "warn" a find is counted, under "block" an image on the ask is refused like the ask, and
 * wherever text would be masked the image is withheld (a picture cannot be masked). What the picture shows is never
 * read. So an image whose name and details are clean goes to the model unread when a person is waiting, who is told
 * so and for whom it is recorded (kind `image`, under "redact" and "block"); with nobody waiting, under "redact" and
 * "block", it is withheld.
 *
 * The answer. `meteredGenerate` gives what the model wrote to `screenResponse` before anyone stores it, shows it or
 * runs a tool with it. It is handled like context, since the person did not write it: under "redact" and "block"
 * the answer's text and the arguments of its tool calls are masked and counted as a redaction; under "warn" it stays
 * as written and the person is told with the answer (nothing is recorded: the events count what people send). A
 * streamed answer goes through `screenStream`, which shows only masked text.
 *
 * What is recorded is one `ai_safety_events` row per request and action (person, origin, kinds, count), never the
 * text. A warning is not recorded while AI Insights is switched off; nothing is recorded for a call that is not a
 * person's (the hourly topic batch).
 */
export const SAFETY_ORIGINS = [
  "ask",
  "mention",
  "agent",
  "task_chat",
  "task_write",
  "task_assist",
  "workflow",
  "doc",
  "meeting",
  "summary",
  "translate",
  "whiteboard",
  "brief",
  "adoption",
  "insights",
] as const;
export type SafetyOrigin = (typeof SAFETY_ORIGINS)[number];
export type SafetyPresence = "attended" | "unattended" | "background";
export type SafetyAction = "warn" | "redact" | "block";
/** What an event is about: a kind of sensitive data, or `image` for a picture the rules could not read. */
export type SafetyKind = Sensitive | "image";

/**
 * What the person is told with the answer. `action`: nothing was changed ("warn"), or parts were masked or withheld
 * ("redact"). `kinds`: what was found in what they sent (empty when the news is only the answer or an image).
 */
export interface SafetyNotice {
  action: "warn" | "redact";
  kinds: Sensitive[];
  /** Found in the AI's answer: masked when `action` is "redact", left as written when it is "warn". */
  answer?: Sensitive[];
  /** Images not sent: their file name or embedded details carry sensitive data, or nobody was there to be told. */
  imagesWithheld?: number;
  /** Images sent without being read: the rules read text, not pictures. */
  imagesUnread?: number;
}

interface Screened {
  text: string;
  kinds: Sensitive[];
  count: number;
}

/** One request's safety net: made once where the request starts and passed to every model call it makes. */
export class SafetyNet {
  private policy: Promise<{ mode: SafetyAction; keywords: string[]; record: boolean }> | null = null;
  /** Texts already checked in this request (a tool loop sends the same messages again each turn). */
  private readonly seen = new Map<string, Screened>();
  private readonly events = new Map<SafetyAction, { id: string; kinds: Set<SafetyKind>; count: number }>();
  /** For the notice: the company's mode once known, and what was found where. */
  private mode: SafetyAction | null = null;
  private readonly sent = new Set<Sensitive>();
  private readonly answered = new Set<Sensitive>();
  /** Images already looked at in this request (the question goes again on every turn of a tool loop). */
  private readonly images = new Map<string, { kinds: Sensitive[]; fate: "sent" | "withheld" | null }>();
  private asked = false;
  /** The ask was refused: every later model call of this request is refused too (a fallback must not send it). */
  private refused: HttpException | null = null;

  constructor(
    readonly origin: SafetyOrigin,
    readonly presence: SafetyPresence = "attended",
  ) {}

  /** For the answer: what happened to what was sent, to the images with it and to the answer itself, or nothing. */
  notice(): SafetyNotice | null {
    const fates = [...this.images.values()];
    const withheld = fates.filter((i) => i.fate === "withheld").length;
    // Unread images are news only where the company masks or blocks: under "warn" everything goes as it is anyway.
    const unread = this.mode === "warn" ? 0 : fates.filter((i) => i.fate === "sent").length;
    if (!this.sent.size && !this.answered.size && !withheld && !unread) return null;
    return {
      action: this.mode === "warn" ? "warn" : "redact",
      kinds: [...this.sent],
      ...(this.answered.size ? { answer: [...this.answered] } : {}),
      ...(withheld ? { imagesWithheld: withheld } : {}),
      ...(unread ? { imagesUnread: unread } : {}),
    };
  }

  /** The same as sentences in the reader's language, for answers that carry notes (AI › Ask, @AI). */
  note(loc: "en" | "vi"): string | null {
    const n = this.notice();
    if (!n) return null;
    const names = (kinds: Sensitive[]) => kinds.map((k) => KIND_LABEL[k][loc]).join(", ");
    const vi = loc === "vi";
    const out: string[] = [];
    if (n.kinds.length)
      out.push(
        n.action === "redact"
          ? vi
            ? `Dữ liệu nhạy cảm (${names(n.kinds)}) đã được che trước khi gửi cho AI, theo quy định của công ty.`
            : `Sensitive data (${names(n.kinds)}) was hidden from the AI, as your company requires.`
          : vi
            ? `Nội dung bạn gửi có vẻ chứa ${names(n.kinds)}. Công ty đề nghị không gửi dữ liệu này cho AI.`
            : `What you sent seems to contain ${names(n.kinds)}. Your company asks you not to send this to AI.`,
      );
    if (n.answer?.length)
      out.push(
        n.action === "redact"
          ? vi
            ? `Dữ liệu nhạy cảm (${names(n.answer)}) trong câu trả lời của AI đã được che, theo quy định của công ty.`
            : `Sensitive data (${names(n.answer)}) in the AI's answer was hidden, as your company requires.`
          : vi
            ? `Câu trả lời của AI có vẻ chứa ${names(n.answer)}. Hãy cẩn thận khi sao chép sang nơi khác.`
            : `The AI's answer seems to contain ${names(n.answer)}. Take care where you copy it.`,
      );
    if (n.imagesWithheld)
      out.push(
        vi
          ? "Ảnh đính kèm không được gửi cho AI: tên tệp hoặc thông tin lưu trong ảnh có dữ liệu nhạy cảm."
          : "An attached image was not sent to the AI: its file name or the details stored in it carry sensitive data.",
      );
    if (n.imagesUnread)
      out.push(
        vi
          ? "Ảnh đính kèm đã được gửi cho AI nguyên trạng: lưới an toàn chỉ đọc chữ, không đọc được nội dung ảnh."
          : "The attached image went to the AI as it is: the safety net reads text, not what a picture shows.",
      );
    return out.join(" ") || null;
  }

  /** `{ safety }` to spread into an endpoint's answer when there is something to tell. */
  answer(): { safety?: SafetyNotice } {
    const safety = this.notice();
    return safety ? { safety } : {};
  }

  private load(d: SafetyDeps) {
    this.policy ??= (async () => {
      const [row, flags] = await Promise.all([
        withTransaction(d.pool, async (c) => ({
          mode: (await c.query<{ sensitive_mode: SafetyAction }>("SELECT sensitive_mode FROM ai_policy LIMIT 1")).rows[0]?.sensitive_mode ?? "warn",
          keywords: (await c.query<{ term: string }>("SELECT term FROM ai_keywords ORDER BY created_at, id LIMIT 500")).rows.map((r) => r.term),
        })),
        aiFlags(d),
      ]);
      this.mode = row.mode;
      return { ...row, record: flags.monitoring };
    })();
    return this.policy;
  }

  private check(text: string, keywords: string[], mask: boolean): Screened {
    const key = `${mask ? 1 : 0}${text}`;
    const hit = this.seen.get(key);
    if (hit) return { ...hit, count: 0, kinds: hit.kinds };
    const kinds = text.trim() ? detectSensitive(text, keywords) : [];
    let out: Screened = { text, kinds, count: kinds.length ? 1 : 0 };
    if (kinds.length && mask) {
      const r = redactWithCounts(text, keywords);
      out = {
        text: r.text,
        kinds,
        count: Math.max(
          1,
          Object.values(r.counts).reduce((s, n) => s + (n ?? 0), 0),
        ),
      };
    }
    this.seen.set(key, out);
    return out;
  }

  private async record(d: SafetyDeps, p: Principal, action: SafetyAction, kinds: SafetyKind[], count: number, record: boolean, part: "sent" | "answer" = "sent") {
    if (!kinds.length) return;
    // What the person is told with the answer (a refusal is told by the 422 itself).
    if (action !== "block") for (const k of kinds) if (k !== "image") (part === "sent" ? this.sent : this.answered).add(k);
    const had = this.events.get(action);
    const e = had ?? { id: newId(), kinds: new Set<SafetyKind>(), count: 0 };
    const before = e.kinds.size;
    for (const k of kinds) e.kinds.add(k);
    // One send is one warning or one refusal however many model calls it took; redactions add up.
    const add = action === "redact" ? count : had ? 0 : 1;
    e.count += add;
    this.events.set(action, e);
    // With AI Insights off nothing is recorded about what people send; a redaction or a refusal is the policy acting
    // and is counted either way (as AI › Ask always did).
    if ((action === "warn" && !record) || (p.type !== "user" && p.type !== "agent") || (had && !add && e.kinds.size === before)) return;
    await withTransaction(d.pool, (c) =>
      c.query(
        `INSERT INTO ai_safety_events (id, user_id, source, origin, action, kinds, count, at) VALUES ($1, $2, 'company', $3, $4, $5, $6, now())
         ON CONFLICT (id) DO UPDATE SET kinds = EXCLUDED.kinds, count = EXCLUDED.count`,
        [e.id, p.id, this.origin, action, [...e.kinds], Math.max(1, e.count)],
      ),
    );
  }

  /**
   * A person's own text before anything else is done with it (Ask stores the question): the text to use, masked under
   * "redact"; refused under "block". The model call that follows finds it already checked.
   */
  async screenAsk(d: SafetyDeps, p: Principal, text: string): Promise<string> {
    const { mode, keywords, record } = await this.load(d);
    const r = this.check(text, keywords, mode === "redact");
    if (!r.kinds.length) return text;
    await this.record(d, p, mode, r.kinds, r.count, record);
    if (mode === "block") throw (this.refused = blocked(r.kinds, this));
    return r.text;
  }

  /** The request as the model may see it (see the table above). Throws `sensitive_blocked` when the ask is refused. */
  async screenRequest<T extends Pick<ModelRequest, "system" | "messages">>(d: SafetyDeps, p: Principal, req: T): Promise<T> {
    if (this.refused) throw this.refused;
    const { mode, keywords, record } = await this.load(d);
    const first = !this.asked;
    this.asked = true;
    // The ask is read once, on the request's first model call: later calls add tool results and the model's own turns.
    const askAt = first ? req.messages.map((m) => m.role).lastIndexOf("user") : -1;
    const refuse = mode === "block" && this.presence !== "background";
    const masking = mode !== "warn";
    const found: Record<"ask" | "context", { kinds: Set<Sensitive>; count: number }> = { ask: { kinds: new Set(), count: 0 }, context: { kinds: new Set(), count: 0 } };
    const take = (text: string, part: "ask" | "context"): string => {
      // An ask that will be refused is only looked at; everything else is masked whenever the mode masks.
      const r = this.check(text, keywords, masking && !(part === "ask" && refuse));
      for (const k of r.kinds) found[part].kinds.add(k);
      found[part].count += r.count;
      return r.text;
    };
    if (mode === "warn") {
      // Nothing changes under "warn": only the ask is looked at (its text, and its images' names and details), to
      // count it and tell the person.
      const m = req.messages[askAt];
      if (m && this.presence !== "background") {
        if (m.content)
          splitUntrusted(
            m.content,
            (outside) => take(outside, "ask"),
            (inside) => inside,
          );
        for (const img of m.images ?? []) {
          const seen = this.image(img, keywords);
          if (seen.fate === null) for (const k of seen.kinds) found.ask.kinds.add(k);
          seen.fate = "sent";
        }
      }
      await this.record(d, p, "warn", [...found.ask.kinds], 1, record);
      return req;
    }
    /** Images this call newly lets through unread (a person is waiting) or holds back for want of anyone to tell. */
    let unread = 0;
    let unreadWithheld = 0;
    const pictures = (m: T["messages"][number], part: "ask" | "context"): ModelImage[] | undefined => {
      if (!m.images?.length) return m.images;
      const keep: ModelImage[] = [];
      for (const img of m.images) {
        const seen = this.image(img, keywords);
        const first = seen.fate === null;
        if (seen.kinds.length) {
          // Its name or details carry sensitive data. On an ask that will be refused it is part of the refusal;
          // anywhere else it is withheld, the way text there is masked.
          if (first) {
            for (const k of seen.kinds) found[part].kinds.add(k);
            found[part].count += 1;
          }
          if (part === "ask" && refuse) keep.push(img);
          else seen.fate = "withheld";
        } else if (this.presence === "attended") {
          if (first) unread += 1;
          seen.fate = "sent";
          keep.push(img);
        } else {
          // Nobody to tell that a picture went out unread: it does not go.
          if (first) unreadWithheld += 1;
          seen.fate = "withheld";
        }
      }
      return keep;
    };
    const system = take(req.system, "context");
    const messages = req.messages.map((m, i) => {
      const part = i === askAt ? "ask" : "context";
      const images = pictures(m, part);
      const dropped = (m.images?.length ?? 0) - (images?.length ?? 0);
      let content = !m.content
        ? m.content
        : i === askAt
          ? splitUntrusted(
              m.content,
              (outside) => take(outside, "ask"),
              (inside) => take(inside, "context"),
            )
          : take(m.content, "context");
      // The model is told, so it can say so instead of answering about a picture it never got.
      if (dropped) content = `${content}\n\n(${dropped === 1 ? "An attached image was" : `${dropped} attached images were`} withheld by the company's data safety rules.)`;
      if (content === m.content && !dropped) return m;
      const { images: _all, ...rest } = m;
      return { ...rest, content, ...(images?.length ? { images } : {}) };
    });
    const ask = [...found.ask.kinds];
    const context = [...found.context.kinds];
    if (refuse && ask.length) {
      await this.record(d, p, "block", ask, 1, record);
      throw (this.refused = blocked(ask, this));
    }
    const redacted: SafetyKind[] = [...new Set([...ask, ...context])];
    if (unreadWithheld) redacted.push("image");
    await this.record(d, p, "redact", redacted, found.ask.count + found.context.count + unreadWithheld, record);
    // A picture that went out unread, under a policy that masks or blocks: on record as a warning for the person.
    if (unread) await this.record(d, p, "warn", ["image"], 1, record);
    return { ...req, system, messages };
  }

  /** One image's readable part (file name and embedded text) checked once per request; `fate` is what became of it. */
  private image(img: ModelImage, keywords: string[]) {
    const key = `${img.name ?? ""}|${img.data.length}|${img.data.slice(0, 48)}|${img.data.slice(-24)}`;
    let seen = this.images.get(key);
    if (!seen) {
      const text = [img.name ?? "", imageText(Buffer.from(img.data, "base64"), img.mediaType)].filter(Boolean).join("\n");
      seen = { kinds: text.trim() ? detectSensitive(text, keywords) : [], fate: null };
      this.images.set(key, seen);
    }
    return seen;
  }

  /**
   * What the model wrote, before it is stored, shown or acted on (see the top of this file): masked under "redact"
   * and "block", its tool calls' arguments too; left as written and flagged for the person under "warn".
   */
  async screenResponse<T extends Pick<ModelResponse, "text" | "toolCalls">>(d: SafetyDeps, p: Principal, res: T): Promise<T> {
    const { mode, keywords, record } = await this.load(d);
    const masking = mode !== "warn";
    const kinds = new Set<Sensitive>();
    let count = 0;
    const take = (text: string): string => {
      const r = this.check(text, keywords, masking);
      for (const k of r.kinds) kinds.add(k);
      count += r.count;
      return r.text;
    };
    const text = take(res.text);
    // Under "warn" nothing changes, so only the text a person will read is looked at.
    const toolCalls = masking ? res.toolCalls.map((c) => ({ ...c, input: mapStrings(c.input, take) })) : res.toolCalls;
    if (!kinds.size) return res;
    if (masking) await this.record(d, p, "redact", [...kinds], count, record, "answer");
    else if (this.presence === "attended") for (const k of kinds) this.answered.add(k);
    return masking ? { ...res, text, toolCalls } : res;
  }

  /**
   * A streamed answer under a policy that masks: the stream to hand the model instead, which passes on masked text
   * only, and `end` to call with the final (already screened) text. Null under "warn", where the answer is shown as
   * it is written.
   *
   * The last characters are held back until more follow or the answer ends, so a number or a key is never shown
   * half-written and unmasked. A find that changes text already shown (a third email address makes a contact list of
   * the first two) redraws the answer from its start.
   */
  async screenStream(d: SafetyDeps, out: ModelStream): Promise<{ stream: ModelStream; end(final: string): void } | null> {
    const { mode, keywords } = await this.load(d);
    if (mode === "warn") return null;
    const mask = (text: string) => (detectSensitive(text, keywords).length ? redactWithCounts(text, keywords).text : text);
    let raw = "";
    let scanned = 0;
    let shown = "";
    const show = (next: string) => {
      if (next === shown) return;
      if (next.startsWith(shown)) out.text(next.slice(shown.length));
      else {
        out.reset();
        if (next) out.text(next);
      }
      shown = next;
    };
    return {
      stream: {
        ...out,
        text: (delta) => {
          raw += delta;
          // Checked again every few characters rather than on each token, and less often as the answer grows (it is
          // read whole each time): a long answer comes in larger pieces instead of costing more and more.
          if (raw.length - scanned < Math.max(STREAM_STEP, raw.length >> 6)) return;
          scanned = raw.length;
          const masked = mask(raw);
          const upTo = masked.length - STREAM_HOLD;
          // What is already shown stays unless a find changed it; then the answer is drawn again up to the held tail.
          if (masked.startsWith(shown)) show(masked.slice(0, Math.max(shown.length, upTo)));
          else show(masked.slice(0, Math.max(0, upTo)));
        },
        reset: () => {
          raw = "";
          scanned = 0;
          shown = "";
          out.reset();
        },
      },
      end: (final) => {
        // A backend that did not stream wrote nothing here: the caller shows the answer itself.
        if (raw) show(final);
      },
    };
  }
}

/** A streamed answer's tail kept back while it is written: longer than a card number, an ID or the start of a key. */
const STREAM_HOLD = 48;
const STREAM_STEP = 16;

/** Every string in a JSON-like value mapped; the value itself when nothing changed. */
function mapStrings<T>(v: T, f: (s: string) => string): T {
  if (typeof v === "string") return f(v) as T;
  if (Array.isArray(v)) {
    const out = v.map((x) => mapStrings(x, f));
    return out.some((x, i) => x !== v[i]) ? (out as T) : v;
  }
  if (v && typeof v === "object") {
    const entries = Object.entries(v).map(([k, x]) => [k, mapStrings(x, f)] as const);
    return entries.some(([k, x]) => x !== (v as Record<string, unknown>)[k]) ? (Object.fromEntries(entries) as T) : v;
  }
  return v;
}

const KIND_LABEL: Record<Sensitive, { en: string; vi: string }> = {
  personal_id: { en: "an ID number", vi: "số giấy tờ tuỳ thân" },
  card: { en: "a card number", vi: "số thẻ" },
  secret: { en: "a password or key", vi: "mật khẩu hoặc khoá bí mật" },
  contacts: { en: "contact details", vi: "thông tin liên hệ" },
  bank_account: { en: "bank details", vi: "thông tin ngân hàng" },
  keyword: { en: "a company keyword", vi: "từ khoá của công ty" },
};

export interface SafetyDeps {
  pool: Pool;
  platform?: ServiceClient | undefined;
}

export const safetyNet = (origin: SafetyOrigin, presence: SafetyPresence = "attended") => new SafetyNet(origin, presence);

const blocked = (kinds: Sensitive[], s: SafetyNet) =>
  new HttpException(
    { error: "sensitive_blocked", message: `this has sensitive data (${kinds.join(", ")}); the company blocks sending it to AI`, kinds, origin: s.origin, presence: s.presence },
    422,
  );

/** Whether an error is the safety net refusing (for callers that otherwise swallow a failed model call). */
export const isSensitiveBlocked = (e: unknown): boolean => e instanceof HttpException && (e.getResponse() as { error?: string })?.error === "sensitive_blocked";

const UNTRUSTED = /<untrusted_content>[\s\S]*?<\/untrusted_content>/g;

/** The text with its `<untrusted_content>` blocks and the text around them mapped separately (runtime.ts `untrusted`). */
export function splitUntrusted(text: string, outside: (s: string) => string, inside: (s: string) => string): string {
  let out = "";
  let at = 0;
  for (const m of text.matchAll(UNTRUSTED)) {
    out += outside(text.slice(at, m.index)) + inside(m[0]);
    at = m.index + m[0].length;
  }
  return out + outside(text.slice(at));
}

/**
 * Where a safety-net event happened, as one key: the company-AI feature (`origin`; rows from before it was recorded
 * are AI › Ask, the only covered feature then), `local` for the AI on a person's computer, else `extension`.
 */
export const SAFETY_WHERE = `CASE WHEN source = 'company' THEN coalesce(nullif(origin, ''), 'ask') WHEN source = 'local' THEN 'local' ELSE 'extension' END`;
