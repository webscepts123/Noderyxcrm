// Site monitor: live widgets for the server, visitors, content and team.
// The server leaves out widgets the signed-in role has no access to.
import { compact, createCharts, html, number, percent, scale, shortDate } from "./cms-charts.js";

(() => {
  const root = document.querySelector("[data-monitor]");
  if (!root) return;
  const grid = root.querySelector("[data-widgets]");
  const message = root.querySelector("[data-message]");
  const updated = root.querySelector("[data-updated]");
  const refresh = root.querySelector("[data-refresh]");
  const STORAGE_KEY = "nodecms-monitor-hidden";
  const REFRESH_MS = 15_000;

  // ---- Formats ----
  const clock = (time) => new Date(time).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const milliseconds = (value) => (value === null ? "—" : value < 1000 ? `${value < 10 ? value.toFixed(1) : Math.round(value)} ms` : `${(value / 1000).toFixed(1)} s`);
  const bytes = (value) => {
    const units = ["B", "KB", "MB", "GB", "TB"];
    const unit = value ? Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024))) : 0;
    const amount = value / 1024 ** unit;
    return `${unit && amount < 10 ? amount.toFixed(1) : Math.round(amount)} ${units[unit]}`;
  };
  const span = (seconds) => {
    if (seconds < 60) return `${Math.max(0, Math.round(seconds))}s`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
    if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
    return `${Math.floor(seconds / 86_400)}d ${Math.floor((seconds % 86_400) / 3600)}h`;
  };
  const ago = (time) => {
    const seconds = (Date.now() - time) / 1000;
    return seconds < 60 ? "just now" : seconds < 86_400 ? `${span(seconds).split(" ")[0]} ago` : `${Math.floor(seconds / 86_400)}d ago`;
  };

  // ---- Building blocks ----
  const badge = (text, tone = "") => html("span", `insights-tag ${tone}`.trim(), text);
  const linked = (text, href) => { const anchor = html("a", "", text); anchor.href = href; return anchor; };
  /** Headline numbers: [label, value, tone, badge text]. A tone always comes with words. */
  const facts = (items) => {
    const list = html("dl", "monitor-facts");
    for (const [label, value, tone, note] of items) {
      const item = html("div");
      const detail = html("dd", "", value);
      if (note) detail.append(badge(note, tone));
      item.append(html("dt", "", label), detail);
      list.append(item);
    }
    return list;
  };
  const meters = (items) => {
    const list = html("ul", "monitor-meters");
    for (const [label, value, detail] of items) {
      const level = value === null ? "" : value >= 0.9 ? "is-critical" : value >= 0.8 ? "is-warning" : "";
      const item = html("li");
      const head = html("div");
      const figure = html("span");
      if (level) figure.append(badge(level === "is-critical" ? "Very high" : "High", level === "is-critical" ? "is-invalid" : "is-warning"));
      figure.append(html("strong", "", percent(value)));
      head.append(html("span", "", label), figure);
      const track = html("div", `monitor-track ${level}`.trim());
      const fill = html("div");
      fill.style.width = `${(value ?? 0) * 100}%`;
      track.append(fill);
      item.append(head, track, html("small", "", detail));
      list.append(item);
    }
    return list;
  };
  /** Rows of [main node or text, detail]. */
  const rows = (items) => {
    const list = html("ul", "monitor-list");
    for (const [main, detail, tag] of items) {
      const item = html("li");
      const words = html("div");
      words.append(main);
      if (detail) words.append(html("small", "", detail));
      item.append(words);
      if (tag) item.append(tag);
      list.append(item);
    }
    return list;
  };
  const heading = (text) => html("h3", "monitor-heading", text);
  const section = (title, items) => (items.length ? [heading(title), rows(items)] : []);
  const requestRows = (entries, tag) => entries.map((entry) => [`${entry.method} ${entry.path}`, ago(entry.at), tag(entry)]);

  // ---- Widgets, in the order they are shown ----
  const widgets = [
    {
      id: "attention", title: "Needs attention", size: "is-wide",
      build: ({ attention }) => {
        const names = { critical: ["Urgent", "is-invalid"], warning: ["Warning", "is-warning"], info: ["To do", ""] };
        return {
          note: attention.length ? "Checked automatically, most urgent first." : "Checked automatically.",
          content: attention.length
            ? [rows(attention.map((item) => { const words = html("span", "monitor-alert"); words.append(badge(...names[item.level]), item.text); return [words, "", linked(`${item.action} →`, item.href)]; }))]
            : [html("p", "monitor-clear", "✓ Everything looks good. Nothing needs you right now.")]
        };
      }
    },
    {
      id: "live", title: "Live visitors", size: "is-half",
      build: ({ live }, { plot }) => ({
        note: "Page views per minute, last 30 minutes. Staff and bots are not counted.",
        content: [facts([["On the site now", number(live.activeNow)], ["Page views, 30 min", number(live.views)]])],
        empty: !live.views, emptyText: "No visits in the last 30 minutes.",
        draw: (host) => plot(host, { name: "Page views per minute", columns: true, series: ["Page views"], ticks: scale(Math.max(...live.minutes)), format: number, points: live.minutes.map((value, index) => { const back = live.minutes.length - 1 - index; return { label: back ? `-${back}m` : "now", tip: back ? `${back} min ago` : "This minute", values: [value] }; }) }),
        head: ["Minutes ago", "Page views"], rows: live.minutes.map((value, index) => [number(live.minutes.length - 1 - index), number(value)]).reverse(),
        after: section("Being read now", live.pages.map((page) => [linked(page.label, page.path), "", html("strong", "", number(page.value))]))
      })
    },
    {
      id: "server", title: "Server health", size: "is-half",
      build: ({ server }, { plot }) => ({
        note: "CPU and memory of the whole server, last hour.",
        content: [
          meters([
            ["CPU", server.cpu, `${server.cores} ${server.cores === 1 ? "core" : "cores"}`],
            ["Memory", server.memory.used, `of ${bytes(server.memory.total)}`],
            ...(server.disk ? [["Disk", server.disk.used, `${bytes(server.disk.free)} free`]] : [])
          ]),
          facts([["Running for", span(server.uptimeSeconds)], ["CMS memory", bytes(server.processMemory)], ["Event loop delay", milliseconds(server.lagMs), "is-warning", server.lagMs > 100 ? "Slow" : ""], ["Node.js", server.node]])
        ],
        empty: server.history.filter((sample) => sample.cpu !== null).length < 2, emptyText: "The chart appears after about 30 seconds of measuring.",
        legend: ["CPU", "Memory"],
        draw: (host) => plot(host, { name: "CPU and memory use", series: ["CPU", "Memory"], ticks: [0, 0.25, 0.5, 0.75, 1], format: percent, points: server.history.map((sample) => ({ label: clock(sample.at), tip: clock(sample.at), values: [sample.cpu, sample.memory] })) }),
        head: ["Time", "CPU", "Memory"], rows: server.history.toReversed().map((sample) => [clock(sample.at), percent(sample.cpu), percent(sample.memory)])
      })
    },
    {
      id: "speed", title: "Response time", size: "is-half", source: "requests",
      build: ({ requests }, { plot }) => ({
        note: "How long the CMS takes to answer, last hour, since the last restart.",
        content: [facts([["Typical", milliseconds(requests.median)], ["Slowest 5%", requests.p95 === null ? "—" : `over ${milliseconds(requests.p95)}`, "is-warning", requests.p95 > 1000 ? "Slow" : ""]])],
        empty: !requests.total, emptyText: "No requests measured yet.",
        legend: ["Typical (median)", "Slowest 5% (p95)"],
        draw: (host) => plot(host, { name: "Response time per minute", series: ["Typical", "Slowest 5%"], ticks: scale(Math.max(...requests.minutes.map((minute) => minute.p95 ?? 0))), format: (value, exact) => (exact ? milliseconds(value) : `${number(value)} ms`), points: requests.minutes.map((minute) => ({ label: clock(minute.at), tip: clock(minute.at), values: [minute.median, minute.p95] })) }),
        head: ["Time", "Typical", "Slowest 5%"], rows: requests.minutes.filter((minute) => minute.count).reverse().map((minute) => [clock(minute.at), milliseconds(minute.median), milliseconds(minute.p95)]),
        after: section("Slowest requests", requestRows(requests.slowest.slice(0, 3), (entry) => html("strong", "", milliseconds(entry.ms))))
      })
    },
    {
      id: "requests", title: "Requests & errors", size: "is-half",
      build: ({ requests }, { plot }) => ({
        note: "Pages and actions handled per minute, last hour, since the last restart.",
        content: [facts([["Requests", number(requests.total)], ["Server errors", number(requests.errors), "is-invalid", requests.errors ? "Check" : ""], ["Error rate", requests.total ? `${((requests.errors / requests.total) * 100).toFixed(1)}%` : "—"]])],
        empty: !requests.total, emptyText: "No requests measured yet.",
        draw: (host) => plot(host, { name: "Requests per minute", columns: true, series: ["Requests"], ticks: scale(Math.max(...requests.minutes.map((minute) => minute.count))), format: (value, exact) => (exact ? number(value) : compact(value)), points: requests.minutes.map((minute) => ({ label: clock(minute.at), tip: `${clock(minute.at)}${minute.errors ? `, ${number(minute.errors)} failed` : ""}`, values: [minute.count] })) }),
        head: ["Time", "Requests", "Server errors"], rows: requests.minutes.filter((minute) => minute.count).reverse().map((minute) => [clock(minute.at), number(minute.count), number(minute.errors)]),
        after: section("Latest errors", requestRows(requests.failures.slice(0, 3), (entry) => badge(`Error ${entry.status}`, "is-invalid")))
      })
    },
    {
      id: "publishing", title: "Publishing activity", size: "is-half", source: "content", link: { text: "All posts", href: "/nodecms/posts" },
      build: ({ content }, { plot }) => ({
        note: "Posts and pages published per week, last 12 weeks.",
        content: [facts([["Published", number(content.published)], ["Drafts", number(content.drafts)], ["This week", number(content.weeks.at(-1).count)]])],
        empty: !content.weeks.some((week) => week.count), emptyText: "Nothing was published in the last 12 weeks.",
        draw: (host) => plot(host, { name: "Items published per week", columns: true, series: ["Published"], ticks: scale(Math.max(...content.weeks.map((week) => week.count))), format: number, points: content.weeks.map((week) => ({ label: day(week.to), tip: `${day(week.from)} – ${day(week.to)}`, values: [week.count] })) }),
        head: ["Week ending", "Published"], rows: content.weeks.toReversed().map((week) => [day(week.to), number(week.count)])
      })
    },
    {
      id: "signins", title: "Sign-in security", size: "is-half", source: "signIns",
      build: ({ signIns }, { plot }) => ({
        note: "Failed sign-ins per day, last 7 days.",
        content: [facts([["Failed, 24 hours", number(signIns.failed24h), "is-warning", signIns.failed24h >= 10 ? "Unusual" : ""], ["Last failure", signIns.lastFailure ? ago(signIns.lastFailure) : "None"]])],
        empty: !signIns.daily.some((entry) => entry.failed), emptyText: "No failed sign-ins in the last 7 days.",
        draw: (host) => plot(host, { name: "Failed sign-ins per day", columns: true, series: ["Failed sign-ins"], ticks: scale(Math.max(...signIns.daily.map((entry) => entry.failed))), format: number, points: signIns.daily.map((entry) => ({ label: shortDate(entry.date), tip: shortDate(entry.date), values: [entry.failed] })) }),
        head: ["Day", "Failed", "Successful"], rows: signIns.daily.toReversed().map((entry) => [shortDate(entry.date), number(entry.failed), number(entry.succeeded)]),
        after: section("Recent sign-ins", signIns.recent.slice(0, 3).map((entry) => [entry.name, "", html("small", "", ago(entry.at))]))
      })
    },
    {
      id: "content", title: "Content health", link: { text: "All posts", href: "/nodecms/posts" },
      build: ({ content }) => ({
        note: "Gaps that hurt search results and readers.",
        content: [rows(content.checks.map((check) => {
          const words = html("span", "", check.label);
          if (!check.count) return [words, "", badge("✓ None", "is-on")];
          const examples = html("small", "monitor-links");
          check.items.forEach((item, index) => { if (index) examples.append(", "); examples.append(linked(item.title, item.href)); });
          if (check.count > check.items.length) examples.append(` and ${number(check.count - check.items.length)} more`);
          words.append(examples);
          return [words, "", badge(number(check.count), "is-warning")];
        }))]
      })
    },
    {
      id: "comments", title: "Comments", link: { text: "Moderate", href: "/nodecms/comments" },
      build: ({ comments }, { barList }) => ({
        note: "Threads by moderation status.",
        empty: !comments.total, emptyText: "No comments yet.",
        content: comments.total ? [(() => { const host = html("div"); barList(host, Object.assign([["Waiting", comments.pending], ["Approved", comments.approved], ["Spam", comments.spam]].map(([label, value]) => ({ label, value })), { share: true })); return host; })()] : [],
        after: section("Waiting for you", comments.waiting.map((comment) => [`${comment.name}: ${comment.text}`, `${comment.post}, ${ago(comment.at)}`]))
      })
    },
    {
      id: "tasks", title: "Editorial tasks", link: { text: "Open tasks", href: "/nodecms/workspace/tasks" },
      build: ({ tasks }) => ({
        note: "Open work and what is due next.",
        content: [facts([["To do", number(tasks.todo)], ["In progress", number(tasks.progress)], ["Overdue", number(tasks.overdue), "is-invalid", tasks.overdue ? "Late" : ""], ["Due in 7 days", number(tasks.dueSoon)]])],
        empty: !tasks.next.length, emptyText: "No open tasks.",
        after: section("Next up", tasks.next.map((task) => [task.title, task.dueDate ? `Due ${shortDate(task.dueDate)}` : "No due date", task.overdue ? badge("Overdue", "is-invalid") : task.priority === "high" ? badge("High priority", "is-warning") : null]))
      })
    },
    {
      id: "backups", title: "Backups", link: { text: "Manage", href: "/nodecms/backups" },
      build: ({ backups }) => ({
        note: backups.offsite.length ? `Off-site copies: ${backups.offsite.join(", ")}.` : "Stored on this server only. Connect an off-site copy under Integrations.",
        content: [facts([["Last backup", backups.latest ? ago(backups.latest.at) : "Never"], ["Stored", number(backups.count)], ["Total size", bytes(backups.bytes)]])],
        empty: !backups.count, emptyText: "No backups yet.",
        after: section("Latest", backups.recent.map((file) => [`${day(file.at)}, ${clock(file.at)}`, "", html("small", "", bytes(file.size))]))
      })
    },
    {
      id: "activity", title: "Recent activity", size: "is-two-thirds",
      build: ({ activity }) => ({
        note: "Latest changes across the site.",
        empty: !activity.length, emptyText: "Nothing has happened yet.",
        content: activity.length ? [rows(activity.map((event) => [linked(event.text, event.href), "", html("small", "", ago(event.at))]))] : []
      })
    }
  ];
  function day(time) { return new Date(time).toLocaleDateString("en", { month: "short", day: "numeric" }); }

  // ---- Showing and hiding widgets ----
  let hidden = new Set();
  try { hidden = new Set(JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? []); } catch { /* storage blocked or damaged */ }
  const shown = new Map();
  let report = null;
  const options = document.querySelector(".screen-fields");
  let optionsReady = false;
  const addOptions = () => {
    if (optionsReady || !options) return;
    optionsReady = true;
    const group = html("fieldset", "monitor-options");
    group.append(html("legend", "", "Site monitor widgets"));
    for (const widget of widgets) {
      if (!report[widget.source ?? widget.id]) continue;
      const label = html("label");
      const box = html("input");
      box.type = "checkbox";
      box.checked = !hidden.has(widget.id);
      box.addEventListener("change", () => {
        if (box.checked) hidden.delete(widget.id); else hidden.add(widget.id);
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...hidden])); } catch { /* storage blocked */ }
        render();
      });
      label.append(box, widget.title);
      group.append(label);
    }
    options.append(group);
  };

  // ---- Rendering ----
  const render = () => {
    let previous = null;
    for (const widget of widgets) {
      const entry = shown.get(widget.id) ?? { charts: createCharts(), panel: null };
      shown.set(widget.id, entry);
      if (hidden.has(widget.id) || !report[widget.source ?? widget.id]) {
        entry.charts.reset();
        entry.panel?.remove();
        entry.panel = null;
        continue;
      }
      // Leave a widget alone while someone is reading or using it.
      if (!entry.panel || !(entry.panel.matches(":hover") || entry.panel.contains(document.activeElement))) {
        entry.charts.reset();
        const holder = document.createDocumentFragment();
        const panel = entry.charts.card(holder, { id: `monitor-${widget.id}`, title: widget.title, size: widget.size, link: widget.link, ...widget.build(report, entry.charts) });
        if (entry.panel) entry.panel.replaceWith(panel);
        else if (previous) previous.after(panel);
        else grid.prepend(panel);
        entry.panel = panel;
        // Charts measure their card, so they are drawn once it is on the page.
        entry.charts.drawAll();
      }
      previous = entry.panel;
    }
  };

  let request = 0;
  const load = async () => {
    const current = ++request;
    try {
      const response = await fetch(root.dataset.monitor, { credentials: "same-origin", headers: { accept: "application/json" } });
      if (!response.ok || !response.headers.get("content-type")?.includes("json")) throw new Error(`Request failed (${response.status})`);
      const next = await response.json();
      if (current !== request) return;
      report = next;
      addOptions();
      render();
      message.hidden = true;
      updated.textContent = `Updated ${new Date().toLocaleTimeString("en", { hourCycle: "h23" })}`;
    } catch (error) {
      if (current !== request) return;
      console.error("Site monitor:", error);
      message.hidden = false;
      message.textContent = report ? "The site monitor could not be updated, so these numbers may be out of date. It keeps trying." : "The site monitor could not be loaded. It keeps trying.";
      if (!report) updated.textContent = "";
    }
  };
  refresh.addEventListener("click", load);
  const visible = () => document.visibilityState === "visible" && !root.hidden;
  setInterval(() => { if (visible()) load(); }, REFRESH_MS);
  document.addEventListener("visibilitychange", () => { if (visible()) load(); });
  load();
})();
