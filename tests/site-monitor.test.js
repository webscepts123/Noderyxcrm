import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AnalyticsStore } from "../app/Services/AnalyticsStore.js";
import { SiteMonitor, activityReport, attentionReport, commentReport, contentReport, percentile, taskReport } from "../app/Services/SiteMonitor.js";
import { AdminController } from "../app/Controllers/AdminController.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const start = Date.parse("2026-12-20T10:00:00Z");
const iso = (daysAgo) => new Date(start - daysAgo * DAY).toISOString();

async function withDirectory(callback) {
  const directory = await mkdtemp(join(tmpdir(), "nodecms-monitor-"));
  try { await callback(directory); } finally { await rm(directory, { recursive: true, force: true }); }
}
const site = () => ({
  settings: { indexSite: true },
  users: [{ id: 1, name: "Ada" }],
  posts: [
    { id: 1, type: "post", title: "Complete", status: "published", seoDescription: "Text", featuredImage: "/a.png", content: "Body", authorId: 1, createdAt: iso(3), updatedAt: iso(1), publishedAt: iso(3) },
    { id: 2, type: "page", title: "Old page", status: "published", content: "", blocks: [], authorId: 1, createdAt: iso(400), updatedAt: iso(300), publishedAt: iso(400) },
    { id: 3, type: "post", title: "Idea", status: "draft", content: "", authorId: 9, createdAt: iso(60), updatedAt: iso(60), publishedAt: null }
  ],
  revisions: [{ id: 1, postId: 1, authorId: 1, createdAt: iso(1) }],
  comments: [
    { id: 1, postId: 1, name: "Reader", email: "reader@example.com", content: "Hi", status: "pending", createdAt: iso(2) },
    { id: 2, postId: 1, parentId: 1, name: "Ada", content: "Hello", status: "approved", createdAt: iso(2) }
  ],
  media: [], categories: [],
  tasks: [
    { id: 1, title: "Late", status: "todo", priority: "low", dueDate: "2026-12-19", authorId: 1, createdAt: iso(5) },
    { id: 2, title: "Soon", status: "progress", priority: "high", dueDate: "2026-12-20", authorId: 1, createdAt: iso(5) },
    { id: 3, title: "Finished", status: "done", priority: "low", dueDate: "2026-12-01", authorId: 1, createdAt: iso(9) },
    { id: 4, title: "Someday", status: "todo", priority: "high", dueDate: "", authorId: 1, createdAt: iso(5) }
  ]
});

test("requests are grouped per minute and leave the window after an hour", () => {
  const clock = { now: start };
  const monitor = new SiteMonitor("unused", { clock: () => clock.now });
  for (const ms of [10, 20, 30, 400]) monitor.recordRequest({ method: "GET", path: "/", status: 200, ms });
  clock.now += MINUTE;
  monitor.recordRequest({ method: "POST", path: "/nodecms/posts/save", status: 500, ms: 50 });
  const report = monitor.requests();
  assert.equal(report.total, 5);
  assert.equal(report.errors, 1);
  assert.equal(report.median, 30);
  assert.equal(report.p95, 400);
  assert.equal(report.minutes.length, 60);
  assert.deepEqual(report.minutes.slice(-2).map((minute) => minute.count), [4, 1]);
  assert.equal(report.minutes[0].p95, null, "a quiet minute has no response time");
  assert.deepEqual(report.slowest.map((entry) => entry.ms), [400, 50], "each address is listed once");
  assert.equal(report.failures[0].path, "/nodecms/posts/save");
  clock.now += 60 * MINUTE;
  assert.equal(monitor.requests().total, 0);
  assert.equal(percentile([], 0.5), null);
});

test("the middleware times responses without query strings and skips its own polling", () => {
  const monitor = new SiteMonitor("unused");
  const run = (url) => { const response = Object.assign(new EventEmitter(), { statusCode: 200 }); let passed = false; monitor.middleware({ request: { url, method: "GET" }, response }, () => { passed = true; }); response.emit("finish"); assert.ok(passed); };
  run("/post/hello?token=secret");
  run("/nodecms/monitor/data");
  const report = monitor.requests();
  assert.equal(report.total, 1);
  assert.equal(report.slowest[0].path, "/post/hello");
});

test("server figures are shares between 0 and 1", async () => {
  await withDirectory(async (directory) => {
    const monitor = new SiteMonitor(join(directory, "monitor"));
    monitor.sample();
    monitor.sample();
    const report = await monitor.server();
    assert.equal(report.history.length, 2);
    assert.equal(report.history[0].cpu, null, "the first sample has nothing to compare with");
    for (const share of [report.memory.used, report.disk.used]) assert.ok(share >= 0 && share <= 1);
  });
});

test("sign-ins are counted per day, old files are pruned, and typed emails are not stored", async () => {
  await withDirectory(async (directory) => {
    const clock = { now: start - 2 * DAY };
    const monitor = new SiteMonitor(directory, { clock: () => clock.now });
    await writeFile(join(directory, "signins-2020-01-01.jsonl"), "{}\n");
    await monitor.recordSignIn(null);
    clock.now = start;
    await monitor.recordSignIn(null);
    await monitor.recordSignIn({ id: 1, name: "Ada", email: "ada@example.com" });
    const report = await monitor.signIns();
    assert.equal(report.daily.length, 7);
    assert.deepEqual(report.daily.at(-1), { date: "2026-12-20", failed: 1, succeeded: 1 });
    assert.equal(report.daily.at(-3).failed, 1);
    assert.equal(report.failed24h, 1);
    assert.deepEqual(report.recent, [{ name: "Ada", at: start }]);
    assert.deepEqual((await readdir(directory)).sort(), ["signins-2026-12-18.jsonl", "signins-2026-12-20.jsonl"]);
    assert.doesNotMatch(await readFile(join(directory, "signins-2026-12-20.jsonl"), "utf8"), /example\.com/);
  });
});

test("content, comments and tasks are summarised", () => {
  const data = site();
  const content = contentReport(data, start);
  assert.equal(content.published, 2);
  assert.equal(content.drafts, 1);
  assert.equal(content.weeks.length, 12);
  assert.equal(content.weeks.at(-1).count, 1);
  assert.deepEqual(Object.fromEntries(content.checks.map((check) => [check.id, check.count])), { description: 1, image: 0, empty: 1, stale: 1, drafts: 1 });
  const comments = commentReport(data);
  assert.equal(comments.total, 1, "replies are not counted");
  assert.equal(comments.waiting[0].post, "Complete");
  assert.equal("email" in comments.waiting[0], false);
  const tasks = taskReport(data, "2026-12-20");
  assert.deepEqual([tasks.todo, tasks.progress, tasks.done, tasks.overdue, tasks.dueSoon], [2, 1, 1, 1, 1]);
  assert.deepEqual(tasks.next.map((task) => task.title), ["Late", "Soon", "Someday"]);
});

test("activity hides areas the role cannot open", () => {
  const all = activityReport(site(), () => true, 50);
  assert.equal(all[0].text, "Ada edited “Complete”");
  assert.ok(all.every((event, index) => !index || all[index - 1].at >= event.at));
  assert.ok(activityReport(site(), (permission) => permission === "comments", 50).every((event) => event.href === "/nodecms/comments"));
});

test("attention lists the most urgent first and is empty when all is well", () => {
  const calm = { requests: { errors: 0 }, server: { disk: { used: 0.4 }, memory: { used: 0.5 } }, signIns: { failed24h: 2 }, backups: { latest: { at: start - DAY } }, comments: { pending: 0 }, tasks: { overdue: 0 }, content: { checks: [] }, settings: { indexSite: true } };
  assert.deepEqual(attentionReport(calm, start), []);
  const busy = attentionReport({ ...calm, comments: { pending: 1 }, backups: { latest: { at: start - 9 * DAY } }, server: { disk: { used: 0.95 }, memory: { used: 0.5 } } }, start);
  assert.deepEqual(busy.map((item) => item.level), ["critical", "warning", "info"]);
  assert.match(busy[1].text, /9 days old/);
  assert.equal(attentionReport({ ...calm, backups: { latest: null } }, start).length, 1);
  assert.deepEqual(attentionReport({}, start), [], "a role without access gets no alerts");
});

test("live visitors and weekday averages come from recorded visits", async () => {
  await withDirectory(async (directory) => {
    const clock = { now: start };
    const analytics = new AnalyticsStore(directory, { secret: "test", clock: () => clock.now });
    let next = 0;
    const view = (ip, path) => analytics.record({ type: "view", id: `view-${String(++next).padStart(6, "0")}`, path }, { ip, agent: "Mozilla/5.0 Chrome/140.0", host: "site.test" });
    await view("10.0.0.1", "/");
    clock.now += 20 * MINUTE;
    await view("10.0.0.2", "/");
    await view("10.0.0.2", "/post/hello");
    const live = await analytics.live();
    assert.equal(live.activeNow, 1);
    assert.equal(live.views, 3);
    assert.equal(live.minutes.length, 30);
    assert.equal(live.minutes.at(-1), 2);
    assert.equal(live.minutes[9], 1);
    assert.deepEqual(live.pages, [{ label: "/post/hello", value: 1 }]);
    const { weekdayHours } = await analytics.report(7);
    assert.equal(weekdayHours[6][10], 3, "2026-12-20 is a Sunday");
    assert.equal(weekdayHours[0][10], null, "days before tracking began are not averaged in");
    clock.now += 31 * MINUTE;
    assert.equal((await analytics.live()).views, 0);
  });
});

test("the monitor endpoint only sends what the role may see", async () => {
  await withDirectory(async (directory) => {
    const run = async (role, permissions) => {
      let sent;
      const services = {
        cms: { read: async () => ({ ...site(), rolePermissions: { Author: permissions } }), backups: async () => [], backupDestinations: async () => [], loginPath: () => "/nodecms/login" },
        monitor: new SiteMonitor(directory), analytics: new AnalyticsStore(join(directory, "analytics"))
      };
      await AdminController.handle("monitorData")({ session: { user: { id: 1, name: "Ada", role } }, request: { headers: {} }, query: {}, service: (name) => services[name], json: (data) => { sent = data; } });
      return Object.keys(sent).sort();
    };
    assert.deepEqual(await run("Author", { comments: true }), ["activity", "attention", "comments", "live"]);
    assert.deepEqual(await run("Administrator", {}), ["activity", "attention", "backups", "comments", "content", "live", "requests", "server", "signIns", "tasks"]);
  });
});
