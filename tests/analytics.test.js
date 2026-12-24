import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AnalyticsStore, browserOf, deviceOf, sourceOf } from "../app/Services/AnalyticsStore.js";
import { allowTrackingHosts, trackingStatus, trackingTags } from "../app/Services/TrackingTags.js";
import { CmsController } from "../app/Controllers/CmsController.js";

const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1";
const MINUTE = 60_000;
const start = Date.parse("2026-12-20T10:00:00Z");

async function withAnalytics(callback, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "nodecms-analytics-"));
  const clock = { now: start };
  let next = 0;
  const analytics = new AnalyticsStore(directory, { secret: "test", clock: () => clock.now, ...options });
  const from = (ip, agent = DESKTOP) => ({ ip, agent, host: "site.test" });
  const view = async (visitor, path = "/", extra = {}) => { const id = `view-${String(++next).padStart(6, "0")}`; assert.equal(await analytics.record({ type: "view", id, path, ...extra }, visitor), true); return id; };
  try { await callback({ analytics, clock, from, view, directory }); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

test("visitors, sessions, bounce rate and time on site are derived from visits", async () => {
  await withAnalytics(async ({ analytics, clock, from, view }) => {
    const reader = from("10.0.0.1");
    const first = await view(reader, "/", { referrer: "https://www.google.com/" });
    clock.now += MINUTE;
    // Pings are cumulative, so only the largest counts.
    await analytics.record({ type: "engage", id: first, ms: 20_000 }, reader);
    await analytics.record({ type: "engage", id: first, ms: 60_000 }, reader);
    await view(reader, "/post/hello", { referrer: "http://site.test/" });
    await view(from("10.0.0.2", PHONE), "/post/hello", { referrer: "https://l.facebook.com/x" });
    clock.now += 45 * MINUTE;
    await view(reader, "/page/about");

    const report = await analytics.report(7);
    assert.equal(report.totals.views, 4);
    assert.equal(report.totals.visitors, 2);
    assert.equal(report.totals.sessions, 3, "a 30 minute gap starts a new session");
    assert.equal(report.totals.bounceRate, 2 / 3);
    assert.equal(report.totals.engagedSeconds, 20);
    assert.equal(report.daily.length, 7);
    assert.equal(report.daily.at(-1).date, "2026-12-20");
    assert.equal(report.hours[10], 4);
    assert.deepEqual(report.pages[0], { label: "/post/hello", value: 2 });
    assert.deepEqual(Object.fromEntries(report.channels.map((row) => [row.label, row.value])), { Direct: 1, Search: 1, Social: 1, Referral: 0, Campaign: 0 });
    assert.equal(report.activeNow, 1);
  });
});

test("reports compare with the previous period and fall back to a known range", async () => {
  await withAnalytics(async ({ analytics, clock, from, view }) => {
    await view(from("10.0.0.1"));
    clock.now += 7 * 24 * 60 * MINUTE;
    await view(from("10.0.0.1"));
    await view(from("10.0.0.2"));
    const report = await analytics.report("7");
    assert.equal(report.totals.visitors, 2);
    assert.equal(report.previous, null, "a partly tracked period is not compared");
    clock.now += 6 * 24 * 60 * MINUTE;
    const full = await analytics.report(7);
    assert.equal(full.totals.visitors, 2);
    assert.equal(full.previous.visitors, 1);
    assert.equal((await analytics.report("9999")).range, 30);
  });
});

test("bots and malformed events are ignored, and no address is stored", async () => {
  await withAnalytics(async ({ analytics, from, view, directory }) => {
    const visitor = from("203.0.113.9");
    await view(visitor, "/", { referrer: "https://news.example/story?token=secret" });
    const id = "abcdef123456";
    assert.equal(await analytics.record({ type: "view", id, path: "/" }, from("1.1.1.1", "Googlebot/2.1")), false);
    assert.equal(await analytics.record({ type: "view", id, path: "/nodecms" }, visitor), false);
    assert.equal(await analytics.record({ type: "view", id, path: "https://evil.example" }, visitor), false);
    assert.equal(await analytics.record({ type: "view", id: "x", path: "/" }, visitor), false);
    assert.equal(await analytics.record({ type: "engage", id, ms: "NaN" }, visitor), false);
    assert.equal(await analytics.record("text", visitor), false);
    const saved = await readFile(join(directory, "2026-12-20.jsonl"), "utf8");
    assert.equal(saved.trim().split("\n").length, 1);
    assert.doesNotMatch(saved, /203\.0\.113\.9|secret|Mozilla/);
  });
});

test("days follow the configured time zone, broken lines are skipped, and old days are pruned", async () => {
  await withAnalytics(async ({ analytics, clock, from, view, directory }) => {
    await writeFile(join(directory, "2020-01-01.jsonl"), "{}\n");
    clock.now = Date.parse("2026-12-20T20:00:00Z");
    await view(from("10.0.0.1"));
    const files = await readdir(directory);
    assert.deepEqual(files, ["2026-12-21.jsonl"]);
    await writeFile(join(directory, files[0]), `${await readFile(join(directory, files[0]), "utf8")}{"k":"v","t":`);
    const report = await analytics.report(7);
    assert.equal(report.to, "2026-12-21");
    assert.equal(report.totals.views, 1);
    assert.equal(report.hours[1], 1);
  }, { timezone: "Asia/Kolkata" });
});

test("devices, browsers and sources are classified", () => {
  assert.equal(deviceOf(DESKTOP), "Desktop");
  assert.equal(deviceOf(PHONE), "Mobile");
  assert.equal(deviceOf("Mozilla/5.0 (Linux; Android 16; SM-X900) Safari/537.36"), "Tablet");
  assert.equal(browserOf(DESKTOP), "Chrome");
  assert.equal(browserOf(PHONE), "Safari");
  assert.equal(browserOf(`${DESKTOP} Edg/140.0`), "Edge");
  assert.deepEqual(sourceOf({ referrer: "https://news.example/a", host: "site.test" }), { source: "news.example", channel: "Referral" });
  assert.deepEqual(sourceOf({ referrer: "https://site.test/a", host: "site.test:3000" }), { source: "Direct", channel: "Direct" });
  assert.deepEqual(sourceOf({ campaign: "mail / news", referrer: "https://google.com" }), { source: "mail / news", channel: "Campaign" });
  assert.equal(sourceOf({ referrer: "javascript:alert(1)" }).channel, "Direct");
});

test("only well-formed tag ids reach the page, with the hosts they need", () => {
  const policy = "default-src 'self'; script-src 'self' 'nonce-abc'; img-src 'self' data:; connect-src 'self'";
  const none = trackingTags({ googleAnalytics: { measurementId: "UA-1\"><script>" }, metaAds: { pixelId: "12ab" } });
  assert.deepEqual(none, { ga: "", ads: "", pixel: "" });
  assert.equal(allowTrackingHosts(policy, none), policy);

  const integrations = { googleAnalytics: { measurementId: " g-abc1234567 " }, metaAds: { pixelId: "123456789012345" }, googleAds: { tagId: "nope" } };
  const tags = trackingTags(integrations);
  assert.deepEqual(tags, { ga: "G-ABC1234567", ads: "", pixel: "123456789012345" });
  const next = allowTrackingHosts(policy, tags);
  assert.match(next, /script-src 'self' 'nonce-abc' https:\/\/\*\.googletagmanager\.com https:\/\/connect\.facebook\.net/);
  assert.match(next, /default-src 'self';/);
  assert.doesNotMatch(next, /doubleclick/);
  assert.match(allowTrackingHosts(policy, { ads: "AW-123456789" }), /frame-src 'self' https:\/\/td\.doubleclick\.net/);
  assert.deepEqual(trackingStatus(integrations).map((tag) => tag.state), ["on", "invalid", "on"]);
});

test("the collect endpoint only counts this site's own signed-out visitors", async () => {
  const run = async (headers, user) => {
    const recorded = [];
    let status;
    await CmsController.handle("collectVisit")({
      request: { headers: { host: "site.test", "user-agent": DESKTOP, ...headers } }, body: {}, ip: "10.0.0.1", session: user ? { user } : {},
      service: () => ({ record: async (...input) => recorded.push(input) }), text: (_body, code) => { status = code; }
    });
    assert.equal(status, 204);
    return recorded.length;
  };
  assert.equal(await run({ "sec-fetch-site": "same-origin" }), 1);
  assert.equal(await run({ origin: "https://site.test" }), 1);
  assert.equal(await run({ "sec-fetch-site": "cross-site", origin: "https://site.test" }), 0);
  assert.equal(await run({}), 0);
  assert.equal(await run({ "sec-fetch-site": "same-origin" }, { id: 1 }), 0);
});
