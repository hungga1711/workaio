// workspace AI Insights: the background worker queues what the pages captured and sends it in small batches
// to the company's workspace (POST <server>/api/ai-monitor/events, Bearer <connection code>).
// Nothing is sent until the person has pasted the connection code from workspace › AI › Connect (/app/ai/connect).

// The registry, the same list the pages read.
globalThis.importScripts("sites.js");

const QUEUE_KEY = "queue";
const MAX_QUEUE = 500;
const HINT_SCRIPT = "workspace-hint";

async function settings() {
  const s = await chrome.storage.local.get(["server", "token"]);
  return s.server && s.token ? s : null;
}

// Every change to the stored queue goes through this chain, one at a time: a capture that arrives while a batch
// is on its way to the server must not be overwritten by that batch's "sent, remove them" write.
let queueLock = Promise.resolve();
const withQueue = (fn) => {
  const run = queueLock.then(async () => {
    const { [QUEUE_KEY]: q = [] } = await chrome.storage.local.get(QUEUE_KEY);
    const next = await fn(q);
    if (next) await chrome.storage.local.set({ [QUEUE_KEY]: next });
  });
  queueLock = run.catch(() => undefined);
  return run;
};

async function enqueue(event) {
  await withQueue((q) => [...q, event].slice(-MAX_QUEUE));
  flush();
}

let flushing = false;
async function flush(ping = false) {
  if (flushing) return;
  flushing = true;
  try {
    const s = await settings();
    if (!s) return;
    for (;;) {
      const { [QUEUE_KEY]: q = [] } = await chrome.storage.local.get(QUEUE_KEY);
      // Nothing queued: only a ping (on connect / startup) asks, to check the code and learn the policy.
      if (!q.length && !ping) return;
      ping = false;
      const batch = q.slice(0, 20);
      const res = await fetch(`${s.server.replace(/\/$/, "")}/api/ai-monitor/events`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${s.token}` },
        body: JSON.stringify({ events: batch }),
      }).catch(() => null);
      if (!res) return; // offline: the queue goes with the next capture or browser start
      if (res.status === 401 || res.status === 404) {
        await chrome.storage.local.set({ status: "disconnected" });
        return;
      }
      // The company switched AI Insights off (Admin › AI): nothing is recorded, and what waited is dropped. The
      // pages show "not recording"; the next browser start or page load asks again.
      if (res.status === 403) {
        await withQueue(() => []);
        await chrome.storage.local.set({ status: "paused", pausedAt: Date.now() });
        return;
      }
      if (!res.ok && res.status !== 400) return;
      const body = await res.json().catch(() => ({}));
      // Every answer carries the policy: whether answers are kept, what to do with sensitive data, the
      // company's own keywords. A 400 (a malformed batch) keeps what we knew and drops the batch.
      const policy = res.ok
        ? {
            captureResponses: !!body.captureResponses,
            sensitiveMode: ["warn", "redact", "block"].includes(body.sensitiveMode) ? body.sensitiveMode : "warn",
            keywords: Array.isArray(body.keywords) ? body.keywords.filter((k) => typeof k === "string").slice(0, 500) : [],
          }
        : {};
      // Remove exactly what was sent (the queue only grows at its end; MAX_QUEUE may have dropped the oldest).
      const sent = new Set(batch.map((e) => JSON.stringify(e)));
      await withQueue((now) => {
        let i = 0;
        while (i < batch.length && i < now.length && sent.has(JSON.stringify(now[i]))) i++;
        return now.slice(i);
      });
      await chrome.storage.local.set({ status: "connected", lastSentAt: new Date().toISOString(), ...policy });
    }
  } finally {
    flushing = false;
  }
}

/** "http://localhost:3000" → "http://localhost/*" (match patterns ignore the port). */
const originPattern = (server) => {
  const u = new URL(server);
  return `${u.protocol}//${u.hostname}/*`;
};

/**
 * The hint script runs on the company's workspace only, and only when the person allowed it (options page,
 * which asks the browser for that one origin). It reads the id of the task opened last, nothing else.
 */
async function syncHintScript() {
  const { server, token, hintsEnabled } = await chrome.storage.local.get(["server", "token", "hintsEnabled"]);
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [HINT_SCRIPT] }).catch(() => []);
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [HINT_SCRIPT] }).catch(() => undefined);
  if (!server || !token || !hintsEnabled) return;
  const origin = originPattern(server);
  if (!(await chrome.permissions.contains({ origins: [origin] }))) return;
  await chrome.scripting.registerContentScripts([{ id: HINT_SCRIPT, matches: [origin], js: ["hint.js"], runAt: "document_idle" }]).catch(() => undefined);
}

// Sites that are off until the person turns them on (Grok inside X, x.com/i/grok): the host is an optional
// permission asked for on the options page, and the content script is registered here, for that path only, while
// the permission is held and the option is on.
const OPTIONAL_SITES = WORKSPACE_AI_SITES.filter((s) => s.optional);
const siteScriptId = (s) => `workspace-site-${s.hosts[0]}`;
/** "https://x.com/i/grok*": the page itself, a conversation (?conversation=…) and anything under it. */
const sitePatterns = (s) => s.hosts.map((h) => `https://${h}${s.path ?? "/"}*`);
const onSite = (s, url) => {
  const u = new URL(url);
  return u.protocol === "https:" && s.hosts.includes(u.hostname) && (!s.path || u.pathname === s.path || u.pathname.startsWith(`${s.path}/`));
};
const SITE_FILES = ["sites.js", "content.js"];
// content.js ignores a second copy of itself on the same page.
const inject = (tabId) => chrome.scripting.executeScript({ target: { tabId }, files: SITE_FILES }).catch(() => undefined);
const siteAllowed = async (s) => {
  const { [s.optional]: on } = await chrome.storage.local.get(s.optional);
  return !!on && (await chrome.permissions.contains({ origins: sitePatterns(s) }).catch(() => false));
};

async function syncOptionalSites() {
  for (const s of OPTIONAL_SITES) {
    const id = siteScriptId(s);
    const matches = sitePatterns(s);
    const { [s.optional]: on } = await chrome.storage.local.get(s.optional);
    const granted = await chrome.permissions.contains({ origins: matches }).catch(() => false);
    // The permission was taken back in the browser's own settings: the option follows it, and the copies of the
    // script on open pages see the change and stop.
    if (on && !granted) await chrome.storage.local.remove(s.optional);
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [id] }).catch(() => []);
    if (!(on && granted)) {
      if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [id] }).catch(() => undefined);
      continue;
    }
    if (existing.length) continue;
    await chrome.scripting.registerContentScripts([{ id, matches, js: SITE_FILES, runAt: "document_idle" }]).catch(() => undefined);
    // Pages already open on it get the script now; the registration covers the ones loaded from here on.
    for (const tab of await chrome.tabs.query({ url: matches }).catch(() => [])) if (tab.url && onSite(s, tab.url)) inject(tab.id);
  }
}

// X moves between its pages without reloading, so a tab that opened on the timeline and then went to Grok never
// loads the registered script. The browser reports the new address of a tab only for hosts the extension was
// granted; it is looked at for one thing, whether it is now the site's chat path, and is not kept or sent.
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status !== "complete" || !tab.url) return;
  const s = OPTIONAL_SITES.find((x) => onSite(x, tab.url));
  if (s) siteAllowed(s).then((ok) => ok && inject(tabId));
});

chrome.permissions.onRemoved.addListener(() => {
  syncHintScript();
  syncOptionalSites();
});

chrome.storage.onChanged.addListener((c, area) => {
  if (area === "local" && (c.server || c.token || c.hintsEnabled)) syncHintScript();
  if (area === "local" && OPTIONAL_SITES.some((s) => c[s.optional])) syncOptionalSites();
});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "capture" && msg.event) {
    enqueue(msg.event).then(() => reply({ ok: true }));
    return true;
  }
  if (msg?.type === "state") {
    chrome.storage.local.get(["server", "token", "status", "pausedAt", "captureResponses", "sensitiveMode", "keywords"]).then((s) => {
      // Paused by the company: ask again now and then, so recording resumes when it is switched back on.
      if (s.status === "paused" && Date.now() - (s.pausedAt ?? 0) > 10 * 60_000) flush(true);
      reply({
        connected: !!(s.server && s.token) && s.status !== "paused" && s.status !== "disconnected",
        captureResponses: !!s.captureResponses,
        sensitiveMode: s.sensitiveMode ?? "warn",
        keywords: s.keywords ?? [],
        server: s.server ?? null,
      });
    });
    return true;
  }
  if (msg?.type === "flush") {
    flush(true).then(() => chrome.storage.local.get(["status"]).then((st) => reply({ ok: st.status !== "disconnected" })));
    return true;
  }
  return false;
});

chrome.runtime.onStartup.addListener(() => {
  flush(true);
  syncHintScript();
  syncOptionalSites();
});
chrome.runtime.onInstalled.addListener((d) => {
  syncHintScript();
  syncOptionalSites();
  if (d.reason === "install") chrome.runtime.openOptionsPage();
});
