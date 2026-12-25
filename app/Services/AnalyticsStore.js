import { createHmac, randomBytes } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";

const DAY_MS = 86_400_000;
const SESSION_GAP_MS = 30 * 60_000;
const ACTIVE_WINDOW_MS = 5 * 60_000;
const LIVE_MINUTES = 30;
const MAX_ENGAGED_MS = 60 * 60_000;
const MAX_DAY_BYTES = 50 * 1024 * 1024;
const RETENTION_DAYS = 400;
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

export const ANALYTICS_RANGES = [7, 30, 90];
export const CHANNELS = ["Direct", "Search", "Social", "Referral", "Campaign"];

const BOTS = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|whatsapp|curl|wget|python|axios|node-fetch|monitor|uptime/i;
const SEARCH = /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|yahoo\.[a-z.]+|ecosia\.org|yandex\.[a-z.]+|baidu\.com|brave\.com|startpage\.com)$/;
const SOCIAL = /(^|\.)(facebook\.com|fb\.com|instagram\.com|t\.co|twitter\.com|x\.com|linkedin\.com|lnkd\.in|youtube\.com|tiktok\.com|pinterest\.[a-z.]+|reddit\.com|threads\.net|threads\.com|whatsapp\.com|bsky\.app|telegram\.org|t\.me)$/;
// The only pages that carry the tracking script.
const PUBLIC_PATH = /^\/(?:$|(?:post|page|category)\/[^/]+$)/;

const text = (value, limit) => (typeof value === "string" ? value.trim().slice(0, limit) : "");
const bump = (map, key, amount = 1) => { map[key] = (map[key] ?? 0) + amount; };
const shiftDay = (day, offset) => new Date(Date.parse(`${day}T00:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);

export function deviceOf(agent) {
  if (/ipad|tablet|kindle|silk|android(?!.*mobile)/i.test(agent)) return "Tablet";
  return /mobi|iphone|ipod|android/i.test(agent) ? "Mobile" : "Desktop";
}

export function browserOf(agent) {
  if (/edg(e|a|ios)?\//i.test(agent)) return "Edge";
  if (/opr\/|opera/i.test(agent)) return "Opera";
  if (/samsungbrowser/i.test(agent)) return "Samsung Internet";
  if (/firefox|fxios/i.test(agent)) return "Firefox";
  if (/chrome|crios|chromium/i.test(agent)) return "Chrome";
  return /safari/i.test(agent) ? "Safari" : "Other";
}

/** Work out where a visit came from. Campaign tags win over the referrer. */
export function sourceOf({ referrer, campaign, host }) {
  if (campaign) return { source: campaign, channel: "Campaign" };
  let from = "";
  try {
    const url = new URL(referrer);
    if (/^https?:$/.test(url.protocol)) from = url.hostname.toLowerCase().replace(/^www\./, "");
  } catch { /* no usable referrer */ }
  if (!from || from === String(host ?? "").split(":")[0].toLowerCase().replace(/^www\./, "")) return { source: "Direct", channel: "Direct" };
  return { source: from, channel: SEARCH.test(from) ? "Search" : SOCIAL.test(from) ? "Social" : "Referral" };
}

function emptyDay() {
  return { views: 0, visitors: 0, sessions: 0, bounces: 0, engagedMs: 0, pages: {}, sources: {}, channels: {}, devices: {}, browsers: {}, hours: Array(24).fill(0), lastSeen: {}, recent: [] };
}

/**
 * Reduce one day's events. Visitor ids change every day, so a session never
 * spans two files and each day can be summarised (and cached) on its own.
 */
export function summarizeDay(events) {
  const day = emptyDay();
  const engaged = new Map();
  const visitors = new Map();
  for (const event of events) {
    if (event.k === "e") { engaged.set(event.i, Math.max(engaged.get(event.i) ?? 0, event.ms)); }
    if (!visitors.has(event.v)) visitors.set(event.v, []);
    visitors.get(event.v).push(event);
    day.lastSeen[event.v] = Math.max(day.lastSeen[event.v] ?? 0, event.t);
  }
  for (const list of visitors.values()) {
    list.sort((a, b) => a.t - b.t);
    let session = null;
    let previous = -Infinity;
    let counted = false;
    const close = () => { if (session?.views === 1) day.bounces += 1; };
    for (const event of list) {
      const idle = event.t - previous > SESSION_GAP_MS;
      previous = event.t;
      if (event.k !== "v") continue;
      if (!session || idle) {
        close();
        session = { views: 0 };
        day.sessions += 1;
        bump(day.sources, event.s);
        bump(day.channels, event.c);
        bump(day.devices, event.d);
        bump(day.browsers, event.b);
      }
      counted = true;
      session.views += 1;
      day.views += 1;
      day.hours[event.h] += 1;
      day.engagedMs += engaged.get(event.i) ?? 0;
      bump(day.pages, event.p);
    }
    close();
    if (counted) day.visitors += 1;
  }
  // Enough for the live view, which only ever looks back this far from "now".
  const views = events.filter((event) => event.k === "v");
  const latest = views.reduce((last, event) => Math.max(last, event.t), 0);
  day.recent = views.filter((event) => latest - event.t <= LIVE_MINUTES * 60_000).map(({ t, v, p }) => ({ t, v, p }));
  return day;
}

/**
 * First-party, cookieless site analytics.
 *
 * Events are appended to one JSON-lines file per day under storage/analytics,
 * so several server processes (cPanel/Passenger) can write at once and
 * cms.json is never rewritten by traffic. IP addresses are never stored: a
 * visitor is a keyed hash of the date, address and browser, which cannot be
 * linked from one day to the next.
 */
export class AnalyticsStore {
  constructor(directory = join(process.cwd(), "storage", "analytics"), { timezone = "UTC", secret, clock = Date.now } = {}) {
    this.directory = directory;
    this.secret = secret || randomBytes(32).toString("hex");
    this.clock = clock;
    this.cache = new Map();
    this.prunedOn = "";
    const options = { hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" };
    try { this.format = new Intl.DateTimeFormat("en-CA", { ...options, timeZone: timezone }); this.timezone = timezone; }
    catch { this.format = new Intl.DateTimeFormat("en-CA", { ...options, timeZone: "UTC" }); this.timezone = "UTC"; }
  }

  local(time) {
    const part = Object.fromEntries(this.format.formatToParts(time).map(({ type, value }) => [type, value]));
    return { day: `${part.year}-${part.month}-${part.day}`, hour: Number(part.hour) };
  }

  today() { return this.local(this.clock()).day; }

  /** Record a page view or an engagement ping. Returns false when it is ignored. */
  async record(input, { ip, agent, host } = {}) {
    if (!input || typeof input !== "object" || !agent || BOTS.test(agent)) return false;
    const id = text(input.id, 40);
    if (!/^[a-z0-9-]{8,40}$/i.test(id)) return false;
    const now = this.clock();
    const { day, hour } = this.local(now);
    const visitor = createHmac("sha256", this.secret).update(`${day}|${ip}|${agent}`).digest("base64url").slice(0, 16);
    let event;
    if (input.type === "view") {
      const path = text(input.path, 300);
      if (!PUBLIC_PATH.test(path)) return false;
      const { source, channel } = sourceOf({ referrer: text(input.referrer, 1000), campaign: text(input.campaign, 80), host });
      event = { k: "v", t: now, h: hour, v: visitor, i: id, p: path, s: source, c: channel, d: deviceOf(agent), b: browserOf(agent) };
    } else if (input.type === "engage") {
      const ms = Math.round(Number(input.ms));
      if (!(ms > 0)) return false;
      event = { k: "e", t: now, v: visitor, i: id, ms: Math.min(ms, MAX_ENGAGED_MS) };
    } else return false;

    await mkdir(this.directory, { recursive: true });
    const file = join(this.directory, `${day}.jsonl`);
    // The endpoint is public, so a flood must not be able to fill the disk.
    if (((await stat(file).catch(() => null))?.size ?? 0) > MAX_DAY_BYTES) return false;
    await appendFile(file, `${JSON.stringify(event)}\n`);
    if (this.prunedOn !== day) { this.prunedOn = day; await this.prune(day); }
    return true;
  }

  async prune(today) {
    const oldest = shiftDay(today, -RETENTION_DAYS);
    for (const name of await readdir(this.directory).catch(() => [])) {
      const match = name.match(DAY_FILE);
      if (match && match[1] < oldest) await unlink(join(this.directory, name)).catch(() => {});
    }
  }

  async day(day) {
    const file = join(this.directory, `${day}.jsonl`);
    const info = await stat(file).catch(() => null);
    if (!info) return emptyDay();
    const stamp = `${info.size}:${info.mtimeMs}`;
    const cached = this.cache.get(day);
    if (cached?.stamp === stamp) return cached.summary;
    const events = [];
    for (const line of (await readFile(file, "utf8")).split("\n")) {
      // A half-written last line is skipped and picked up on the next read.
      try { if (line) events.push(JSON.parse(line)); } catch { /* skip */ }
    }
    const summary = summarizeDay(events);
    this.cache.set(day, { stamp, summary });
    if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value);
    return summary;
  }

  async firstDay() {
    const names = await readdir(this.directory).catch(() => []);
    return names.map((name) => name.match(DAY_FILE)?.[1]).filter(Boolean).sort()[0] ?? null;
  }

  async period(lastDay, length) {
    const days = [];
    for (let offset = length - 1; offset >= 0; offset -= 1) {
      const date = shiftDay(lastDay, -offset);
      days.push({ date, summary: await this.day(date) });
    }
    return days;
  }

  /** Who is on the site now, and page views per minute for the last half hour. */
  async live() {
    const now = this.clock();
    const from = now - LIVE_MINUTES * 60_000;
    const days = await Promise.all([...new Set([this.local(from).day, this.local(now).day])].map((day) => this.day(day)));
    const views = days.flatMap((day) => day.recent).filter((view) => view.t > from && view.t <= now).sort((a, b) => a.t - b.t);
    const active = new Map();
    for (const day of days) for (const [visitor, seen] of Object.entries(day.lastSeen)) if (now - seen <= ACTIVE_WINDOW_MS) active.set(visitor, null);
    // The page each active visitor opened last is the one they are on.
    for (const view of views) if (active.has(view.v)) active.set(view.v, view.p);
    const pages = {};
    for (const path of active.values()) if (path) bump(pages, path);
    const minutes = Array(LIVE_MINUTES).fill(0);
    for (const view of views) minutes[LIVE_MINUTES - 1 - Math.floor((now - view.t) / 60_000)] += 1;
    return { activeNow: active.size, views: views.length, minutes, pages: Object.entries(pages).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 4) };
  }

  /** Average page views for each weekday (Monday first) and hour, over tracked days only. */
  weekdayHours(days, firstDay) {
    const totals = Array.from({ length: 7 }, () => Array(24).fill(0));
    const counted = Array(7).fill(0);
    for (const { date, summary } of days) {
      if (!firstDay || date < firstDay) continue;
      const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
      counted[weekday] += 1;
      summary.hours.forEach((value, hour) => { totals[weekday][hour] += value; });
    }
    return totals.map((hours, weekday) => hours.map((value) => (counted[weekday] ? value / counted[weekday] : null)));
  }

  async report(requested = 30) {
    const range = ANALYTICS_RANGES.includes(Number(requested)) ? Number(requested) : 30;
    const now = this.clock();
    const today = this.local(now).day;
    const current = await this.period(today, range);
    const previous = await this.period(shiftDay(today, -range), range);
    // Comparing with a period that was only partly tracked would invent growth.
    const firstDay = await this.firstDay();
    const comparable = firstDay !== null && firstDay <= previous[0].date;

    const totals = (days) => {
      const sum = (key) => days.reduce((total, { summary }) => total + summary[key], 0);
      const sessions = sum("sessions");
      return {
        visitors: sum("visitors"), views: sum("views"), sessions,
        bounceRate: sessions ? sum("bounces") / sessions : null,
        engagedSeconds: sessions ? sum("engagedMs") / sessions / 1000 : null,
        viewsPerSession: sessions ? sum("views") / sessions : null
      };
    };
    const ranked = (key, limit) => {
      const merged = {};
      for (const { summary } of current) for (const [label, value] of Object.entries(summary[key])) bump(merged, label, value);
      const rows = Object.entries(merged).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
      return limit ? rows.slice(0, limit) : rows;
    };
    const channels = Object.fromEntries(ranked("channels").map(({ label, value }) => [label, value]));

    return {
      range, timezone: this.timezone,
      from: current[0].date, to: today,
      totals: totals(current), previous: comparable ? totals(previous) : null,
      activeNow: Object.values((await this.day(today)).lastSeen).filter((time) => now - time <= ACTIVE_WINDOW_MS).length,
      daily: current.map(({ date, summary }) => ({
        date, visitors: summary.visitors, views: summary.views, sessions: summary.sessions,
        bounceRate: summary.sessions ? summary.bounces / summary.sessions : null
      })),
      hours: Array.from({ length: 24 }, (_, hour) => current.reduce((total, { summary }) => total + summary.hours[hour], 0)),
      weekdayHours: this.weekdayHours(current, firstDay),
      pages: ranked("pages", 8),
      sources: ranked("sources", 8),
      channels: CHANNELS.map((label) => ({ label, value: channels[label] ?? 0 })),
      devices: ranked("devices"),
      browsers: ranked("browsers", 6)
    };
  }
}
