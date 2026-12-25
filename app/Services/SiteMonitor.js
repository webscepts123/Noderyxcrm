import { appendFile, mkdir, readFile, readdir, stat, statfs, unlink } from "node:fs/promises";
import { cpus, freemem, totalmem } from "node:os";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { dirname, join } from "node:path";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const WINDOW_MINUTES = 60;
const SAMPLE_MS = 15_000;
const MAX_SAMPLES = (WINDOW_MINUTES * MINUTE_MS) / SAMPLE_MS;
const MAX_DURATIONS = 200;
const SLOWEST = 5;
const SIGN_IN_DAYS = 7;
const SIGN_IN_RETENTION_DAYS = 30;
const MAX_SIGN_IN_BYTES = 1024 * 1024;
const SIGN_IN_FILE = /^signins-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const STALE_CONTENT_DAYS = 180;
const STALE_DRAFT_DAYS = 30;
export const STALE_BACKUP_DAYS = 7;

// The dashboard polls these, so counting them would measure the dashboard itself.
const IGNORED_PATHS = new Set(["/nodecms/monitor/data", "/nodecms/analytics/data"]);

const shiftDay = (day, offset) => new Date(Date.parse(`${day}T00:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
const time = (value) => { const parsed = Date.parse(value ?? ""); return Number.isNaN(parsed) ? 0 : parsed; };

export function percentile(values, share) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)];
}

/**
 * Measures the running server and logs sign-in attempts.
 *
 * Request and server figures live in memory: they cover this process only and
 * start again when it restarts. Sign-ins are appended to one file per day under
 * storage/monitor, so they survive restarts and are shared by every process.
 */
export class SiteMonitor {
  constructor(directory = join(process.cwd(), "storage", "monitor"), { clock = Date.now, today = () => new Date(clock()).toISOString().slice(0, 10) } = {}) {
    this.directory = directory;
    this.clock = clock;
    this.today = today;
    this.startedAt = clock();
    this.minutes = new Map();
    this.samples = [];
    this.lastCpu = null;
    this.prunedOn = "";
    this.middleware = this.middleware.bind(this);
  }

  /** Begin sampling CPU and memory. The timers never keep the process alive. */
  start() {
    if (this.timer) return this;
    this.delay = monitorEventLoopDelay({ resolution: 20 });
    this.delay.enable();
    this.sample();
    this.timer = setInterval(() => this.sample(), SAMPLE_MS);
    this.timer.unref();
    return this;
  }

  // ---- Requests ----
  middleware(context, next) {
    const { request, response } = context;
    const path = new URL(request.url, "http://localhost").pathname;
    if (!IGNORED_PATHS.has(path)) {
      const started = performance.now();
      response.once("finish", () => this.recordRequest({ method: request.method, path, status: response.statusCode, ms: performance.now() - started }));
    }
    return next();
  }

  recordRequest({ method, path, status, ms }) {
    const now = this.clock();
    const minute = Math.floor(now / MINUTE_MS);
    let bucket = this.minutes.get(minute);
    if (!bucket) {
      bucket = { count: 0, errors: 0, durations: [], slowest: [], failures: [] };
      this.minutes.set(minute, bucket);
      for (const key of this.minutes.keys()) if (key <= minute - WINDOW_MINUTES) this.minutes.delete(key);
    }
    const entry = { method, path: path.slice(0, 200), status, ms: Math.round(ms), at: now };
    bucket.count += 1;
    // Reservoir sampling keeps memory flat in a busy minute without favouring its start.
    if (bucket.durations.length < MAX_DURATIONS) bucket.durations.push(ms);
    else { const slot = Math.floor(Math.random() * bucket.count); if (slot < MAX_DURATIONS) bucket.durations[slot] = ms; }
    bucket.slowest = [...bucket.slowest, entry].sort((a, b) => b.ms - a.ms).slice(0, SLOWEST);
    if (status >= 500) { bucket.errors += 1; bucket.failures = [entry, ...bucket.failures].slice(0, SLOWEST); }
  }

  requests() {
    const last = Math.floor(this.clock() / MINUTE_MS);
    const buckets = Array.from({ length: WINDOW_MINUTES }, (_, index) => ({ minute: last - WINDOW_MINUTES + 1 + index })).map(({ minute }) => ({ minute, bucket: this.minutes.get(minute) }));
    const active = buckets.map(({ bucket }) => bucket).filter(Boolean);
    const durations = active.flatMap((bucket) => bucket.durations);
    const sum = (key) => active.reduce((total, bucket) => total + bucket[key], 0);
    // One row per address: a slow page opened repeatedly would otherwise fill the list.
    const slowest = new Map();
    for (const entry of active.flatMap((bucket) => bucket.slowest).sort((a, b) => b.ms - a.ms)) {
      const key = `${entry.method} ${entry.path}`;
      if (!slowest.has(key)) slowest.set(key, entry);
    }
    return {
      total: sum("count"), errors: sum("errors"),
      median: percentile(durations, 0.5), p95: percentile(durations, 0.95),
      minutes: buckets.map(({ minute, bucket }) => ({
        at: minute * MINUTE_MS, count: bucket?.count ?? 0, errors: bucket?.errors ?? 0,
        median: bucket ? percentile(bucket.durations, 0.5) : null, p95: bucket ? percentile(bucket.durations, 0.95) : null
      })),
      slowest: [...slowest.values()].slice(0, SLOWEST),
      failures: active.flatMap((bucket) => bucket.failures).sort((a, b) => b.at - a.at).slice(0, SLOWEST)
    };
  }

  // ---- Server ----
  cpuUsage() {
    const totals = cpus().reduce((sum, { times }) => ({ idle: sum.idle + times.idle, all: sum.all + Object.values(times).reduce((a, b) => a + b, 0) }), { idle: 0, all: 0 });
    const before = this.lastCpu;
    this.lastCpu = totals;
    const elapsed = before ? totals.all - before.all : 0;
    return elapsed > 0 ? Math.min(1, Math.max(0, 1 - (totals.idle - before.idle) / elapsed)) : null;
  }

  sample() {
    this.samples.push({ at: this.clock(), cpu: this.cpuUsage(), memory: 1 - freemem() / totalmem() });
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
    if (this.delay) {
      // The histogram includes its own 20 ms interval; what is left is the delay.
      const measured = this.delay.percentile(99) / 1e6 - 20;
      this.lag = Number.isFinite(measured) ? Math.max(0, measured) : null;
      this.delay.reset();
    }
  }

  async disk() {
    try {
      const info = await statfs(dirname(this.directory));
      const total = info.blocks * info.bsize;
      return total ? { total, free: info.bavail * info.bsize, used: 1 - info.bavail / info.blocks } : null;
    } catch { return null; }
  }

  async server() {
    const latest = this.samples.at(-1);
    return {
      cpu: latest?.cpu ?? null, cores: cpus().length,
      memory: { used: 1 - freemem() / totalmem(), total: totalmem() },
      processMemory: process.memoryUsage().rss,
      disk: await this.disk(),
      uptimeSeconds: Math.round((this.clock() - this.startedAt) / 1000),
      lagMs: this.lag ?? null,
      node: process.version,
      history: this.samples
    };
  }

  // ---- Sign-ins ----
  /** Logs an attempt. The typed email is not kept for failures: people paste passwords into it. */
  async recordSignIn(user) {
    const day = this.today();
    const file = join(this.directory, `signins-${day}.jsonl`);
    await mkdir(this.directory, { recursive: true });
    // The form is public, so a flood of attempts must not be able to fill the disk.
    if (((await stat(file).catch(() => null))?.size ?? 0) > MAX_SIGN_IN_BYTES) return;
    await appendFile(file, `${JSON.stringify({ t: this.clock(), ...(user ? { name: String(user.name).slice(0, 80) } : {}) })}\n`);
    if (this.prunedOn === day) return;
    this.prunedOn = day;
    const oldest = shiftDay(day, -SIGN_IN_RETENTION_DAYS);
    for (const name of await readdir(this.directory).catch(() => [])) {
      const match = name.match(SIGN_IN_FILE);
      if (match && match[1] < oldest) await unlink(join(this.directory, name)).catch(() => {});
    }
  }

  async signIns() {
    const now = this.clock();
    const today = this.today();
    const daily = [];
    const successes = [];
    let failed24h = 0;
    let lastFailure = null;
    for (let offset = SIGN_IN_DAYS - 1; offset >= 0; offset -= 1) {
      const date = shiftDay(today, -offset);
      const row = { date, failed: 0, succeeded: 0 };
      const contents = await readFile(join(this.directory, `signins-${date}.jsonl`), "utf8").catch(() => "");
      for (const line of contents.split("\n")) {
        let event;
        try { event = line ? JSON.parse(line) : null; } catch { continue; }
        if (!event) continue;
        if (event.name) { row.succeeded += 1; successes.push({ name: event.name, at: event.t }); continue; }
        row.failed += 1;
        lastFailure = Math.max(lastFailure ?? 0, event.t);
        if (now - event.t <= DAY_MS) failed24h += 1;
      }
      daily.push(row);
    }
    return { daily, failed24h, lastFailure, recent: successes.sort((a, b) => b.at - a.at).slice(0, 4) };
  }
}

// ---- Reports built from the CMS data ----
const editHref = (post) => `/nodecms/posts/${post.id}/edit`;

export function contentReport(data, now = Date.now()) {
  const published = data.posts.filter((post) => post.status === "published");
  const olderThan = (days) => (post) => now - time(post.updatedAt ?? post.createdAt) > days * DAY_MS;
  const check = (id, label, posts) => ({ id, label, count: posts.length, items: posts.slice(0, 3).map((post) => ({ title: post.title || "Untitled", href: editHref(post) })) });
  const weeks = Array.from({ length: 12 }, (_, index) => ({ from: now - (12 - index) * 7 * DAY_MS, to: now - (11 - index) * 7 * DAY_MS }));
  return {
    published: published.length,
    drafts: data.posts.length - published.length,
    weeks: weeks.map(({ from, to }) => ({ from, to, count: published.filter((post) => { const at = time(post.publishedAt); return at > from && at <= to; }).length })),
    checks: [
      check("description", "Published without an SEO description", published.filter((post) => !post.seoDescription?.trim())),
      check("image", "Posts without a featured image", published.filter((post) => post.type === "post" && !post.featuredImage)),
      check("empty", "Published with no content", published.filter((post) => !post.content?.trim() && !post.blocks?.length)),
      check("stale", `Not updated for ${STALE_CONTENT_DAYS} days`, published.filter(olderThan(STALE_CONTENT_DAYS))),
      check("drafts", `Drafts untouched for ${STALE_DRAFT_DAYS} days`, data.posts.filter((post) => post.status !== "published").filter(olderThan(STALE_DRAFT_DAYS)))
    ]
  };
}

export function commentReport(data) {
  // Replies are not moderated on their own, which matches the Comments screen.
  const roots = data.comments.filter((comment) => !comment.parentId);
  const titles = new Map(data.posts.map((post) => [post.id, post.title]));
  const count = (status) => roots.filter((comment) => comment.status === status).length;
  return {
    pending: count("pending"), approved: count("approved"), spam: count("spam"), total: roots.length,
    waiting: roots.filter((comment) => comment.status === "pending").sort((a, b) => time(b.createdAt) - time(a.createdAt)).slice(0, 3)
      .map((comment) => ({ name: comment.name, text: String(comment.content ?? "").slice(0, 140), post: titles.get(comment.postId) ?? "Deleted post", at: time(comment.createdAt) }))
  };
}

export function taskReport(data, today) {
  const open = (data.tasks ?? []).filter((task) => task.status !== "done");
  const soon = shiftDay(today, 7);
  const rank = { high: 0, normal: 1, low: 2 };
  return {
    todo: open.filter((task) => task.status === "todo").length,
    progress: open.filter((task) => task.status === "progress").length,
    done: (data.tasks ?? []).length - open.length,
    overdue: open.filter((task) => task.dueDate && task.dueDate < today).length,
    dueSoon: open.filter((task) => task.dueDate && task.dueDate >= today && task.dueDate <= soon).length,
    next: open.sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999") || rank[a.priority] - rank[b.priority]).slice(0, 4)
      .map((task) => ({ title: task.title, dueDate: task.dueDate || null, priority: task.priority, overdue: Boolean(task.dueDate && task.dueDate < today) }))
  };
}

/** Latest changes across the site. `can` leaves out areas the reader has no access to. */
export function activityReport(data, can, limit = 8) {
  const users = new Map(data.users.map((user) => [user.id, user.name]));
  const posts = new Map(data.posts.map((post) => [post.id, post]));
  const who = (id) => users.get(id) ?? "Someone";
  const events = [];
  const add = (at, text, href) => { if (time(at)) events.push({ at: time(at), text, href }); };
  if (can("content")) {
    for (const post of data.posts) add(post.createdAt, `${who(post.authorId)} created the ${post.type} “${post.title}”`, editHref(post));
    // A revision is stored on every save, and holds the person who saved.
    for (const revision of data.revisions) {
      const post = posts.get(revision.postId);
      if (post) add(revision.createdAt, `${who(revision.authorId)} edited “${post.title}”`, editHref(post));
    }
  }
  if (can("comments")) for (const comment of data.comments) add(comment.createdAt, `${comment.name || "Someone"} ${comment.parentId ? "replied to a comment" : "commented"} on “${posts.get(comment.postId)?.title ?? "a deleted post"}”`, "/nodecms/comments");
  if (can("media")) for (const item of data.media) add(item.createdAt, `“${item.title}” was added to the media library`, "/nodecms/media");
  if (can("workspace")) {
    for (const task of data.tasks ?? []) add(task.createdAt, `${who(task.authorId)} added the task “${task.title}”`, "/nodecms/workspace/tasks");
    for (const note of data.notes ?? []) add(note.createdAt, `${who(note.authorId)} added the note “${note.title}”`, "/nodecms/workspace/notes");
  }
  return events.sort((a, b) => b.at - a.at).slice(0, limit);
}

const plural = (count, one, many = `${one}s`) => `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

/** Everything that needs a person, most urgent first. Only looks at the reports it is given. */
export function attentionReport({ server, requests, signIns, backups, comments, tasks, content, settings }, now = Date.now()) {
  const list = [];
  const add = (level, text, href, action) => list.push({ level, text, href, action });
  const usage = (value, label, detail) => { if (value >= 0.8) add(value >= 0.9 ? "critical" : "warning", `${label} is ${Math.round(value * 100)}% full${detail}`, "#monitor-server", "View server"); };
  if (requests?.errors) add("critical", `${plural(requests.errors, "server error")} in the last hour`, "#monitor-requests", "View errors");
  if (server?.disk) usage(server.disk.used, "The disk", "");
  if (server) usage(server.memory.used, "Server memory", "");
  if (signIns?.failed24h >= 10) add("warning", `${plural(signIns.failed24h, "failed sign-in")} in the last 24 hours`, "#monitor-signins", "View sign-ins");
  if (backups) {
    const age = backups.latest ? Math.floor((now - backups.latest.at) / DAY_MS) : null;
    if (age === null) add("warning", "This site has no backup yet", "/nodecms/backups", "Create a backup");
    else if (age >= STALE_BACKUP_DAYS) add("warning", `The last backup is ${plural(age, "day")} old`, "/nodecms/backups", "Create a backup");
  }
  if (settings?.indexSite === false) add("warning", "Search engines are asked not to index this site", "/nodecms/settings", "Open settings");
  if (tasks?.overdue) add("warning", `${plural(tasks.overdue, "task is", "tasks are")} overdue`, "/nodecms/workspace/tasks", "Open tasks");
  if (comments?.pending) add("info", `${plural(comments.pending, "comment is", "comments are")} waiting for moderation`, "/nodecms/comments?filter=pending", "Moderate");
  const empty = content?.checks.find((check) => check.id === "empty");
  if (empty?.count) add("warning", `${plural(empty.count, "published item has", "published items have")} no content`, "#monitor-content", "View content");
  const order = { critical: 0, warning: 1, info: 2 };
  return list.sort((a, b) => order[a.level] - order[b.level]);
}
