// Dashboard analytics: fetches the visitor report and draws it.
import { compact, createCharts, duration, hourLabel, html, longDate, number, percent, scale, shortDate } from "./cms-charts.js";

(() => {
  const root = document.querySelector("[data-analytics]");
  if (!root) return;
  const body = root.querySelector("[data-body]");
  const message = root.querySelector("[data-message]");
  const period = root.querySelector("[data-period]");
  const live = root.querySelector("[data-live]");
  const buttons = [...root.querySelectorAll("[data-range]")];
  const STORAGE_KEY = "nodecms-analytics-range";
  const REFRESH_MS = 60_000;

  const { plot, heatmap, barList, card, drawAll, reset } = createCharts();

  // ---- Stat tiles ----
  const change = (now, before, { points = false, upIsGood = true, neutral = false } = {}) => {
    if (now === null || before === null || before === undefined || (!points && !before)) return { text: "No earlier data to compare", tone: "" };
    const difference = points ? Math.round((now - before) * 100) : Math.round(((now - before) / before) * 100);
    if (!difference) return { text: "No change vs previous period", tone: "" };
    const up = difference > 0;
    return { text: `${up ? "▲" : "▼"} ${Math.abs(difference).toLocaleString("en")}${points ? (Math.abs(difference) === 1 ? " pt" : " pts") : "%"} vs previous period`, tone: neutral ? "" : up === upIsGood ? "is-good" : "is-bad" };
  };
  const tiles = ({ totals, previous: earlier }) => {
    const previous = earlier ?? {};
    const list = html("div", "stats");
    const add = (label, value, delta, hint) => {
      const tile = html("article", "stat");
      tile.title = hint;
      tile.append(html("span", "", label), html("strong", "", value), html("small", delta.tone, delta.text));
      list.append(tile);
    };
    add("Visitors", compact(totals.visitors), change(totals.visitors, previous.visitors), "Unique visitors per day, added up. Someone who returns on another day is counted again.");
    add("Page views", compact(totals.views), change(totals.views, previous.views), "Every public page opened.");
    add("Sessions", compact(totals.sessions), change(totals.sessions, previous.sessions), "Visits, ended by 30 minutes without activity.");
    add("Bounce rate", percent(totals.bounceRate), change(totals.bounceRate, previous.bounceRate, { points: true, upIsGood: false }), "Share of sessions that viewed only one page.");
    add("Avg. time on site", duration(totals.engagedSeconds), change(totals.engagedSeconds, previous.engagedSeconds), "Average time per session with the site visible on screen.");
    add("Pages / session", totals.viewsPerSession === null ? "—" : totals.viewsPerSession.toFixed(1), change(totals.viewsPerSession, previous.viewsPerSession), "Average number of pages opened per session.");
    return list;
  };

  const render = (report) => {
    reset();
    const { daily } = report;
    const empty = !report.totals.views;
    const grid = html("div", "insights-grid");
    const share = (rows) => { const total = rows.reduce((sum, row) => sum + row.value, 0); return rows.map((row) => [row.label, number(row.value), `${Math.round((row.value / total) * 100)}%`]); };
    const shared = (rows) => Object.assign([...rows], { share: true });

    card(grid, {
      title: "Traffic", note: "Page views and visitors per day. Today is still in progress.", size: "is-wide", empty, legend: ["Page views", "Visitors"],
      draw: (host) => plot(host, { name: "Page views and visitors per day", series: ["Page views", "Visitors"], ticks: scale(Math.max(...daily.map((day) => day.views))), format: (value, exact) => (exact ? number(value) : compact(value)), points: daily.map((day) => ({ label: shortDate(day.date), tip: longDate(day.date), values: [day.views, day.visitors] })) }),
      head: ["Day", "Page views", "Visitors", "Sessions"], rows: daily.toReversed().map((day) => [longDate(day.date), number(day.views), number(day.visitors), number(day.sessions)])
    });
    card(grid, {
      title: "Bounce rate", note: "Share of sessions that viewed one page, per day", size: "is-half", empty,
      draw: (host) => plot(host, { name: "Bounce rate per day", columns: true, series: ["Bounce rate"], ticks: [0, 0.25, 0.5, 0.75, 1], format: percent, points: daily.map((day) => ({ label: shortDate(day.date), tip: longDate(day.date), values: [day.bounceRate] })) }),
      head: ["Day", "Bounce rate", "Sessions"], rows: daily.toReversed().map((day) => [longDate(day.date), percent(day.bounceRate), number(day.sessions)])
    });
    card(grid, {
      title: "Busiest hours", note: `Page views by hour of day (${report.timezone})`, size: "is-half", empty,
      draw: (host) => plot(host, { name: "Page views by hour of day", columns: true, series: ["Page views"], ticks: scale(Math.max(...report.hours)), format: (value, exact) => (exact ? number(value) : compact(value)), points: report.hours.map((value, hour) => ({ label: hourLabel(hour), tip: `${hourLabel(hour)}–${hourLabel((hour + 1) % 24)}`, values: [value] })) }),
      head: ["Hour", "Page views"], rows: report.hours.map((value, hour) => [hourLabel(hour), number(value)])
    });
    const average = (value) => (value === null ? "—" : value.toLocaleString("en", { maximumFractionDigits: 1 }));
    const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    card(grid, {
      title: "Best times of the week", note: `Average page views for each weekday and hour (${report.timezone}). Darker means busier.`, size: "is-wide", empty,
      draw: (host) => heatmap(host, {
        name: "Average page views by weekday and hour", rows: weekdays.map((day) => day.slice(0, 3)), columns: report.hours.map((_, hour) => hourLabel(hour)), values: report.weekdayHours,
        tip: (row, hour, value) => [`${weekdays[row]}, ${hourLabel(hour)}–${hourLabel((hour + 1) % 24)}`, value === null ? "Not tracked yet" : `${average(value)} page views on average`]
      }),
      head: ["Hour", ...weekdays.map((day) => day.slice(0, 3))], rows: report.hours.map((_, hour) => [hourLabel(hour), ...report.weekdayHours.map((hours) => average(hours[hour]))])
    });
    const ranked = (title, note, rows, first, value, withShare, size) => card(grid, {
      title, note, size, empty: empty || !rows.length,
      draw: (host) => { host.replaceChildren(); barList(host, withShare ? shared(rows) : rows); },
      head: withShare ? [first, value, "Share"] : [first, value],
      rows: withShare ? share(rows) : rows.map((row) => [row.path && row.path !== row.label ? `${row.label} (${row.path})` : row.label, number(row.value)])
    });
    ranked("Top pages", "Page views", report.pages, "Page", "Page views", false);
    ranked("Traffic channels", "Sessions by how people arrived", report.channels, "Channel", "Sessions", true);
    ranked("Top sources", "Sessions by site or campaign", report.sources, "Source", "Sessions", false);
    ranked("Devices", "Sessions", report.devices, "Device", "Sessions", true, "is-half");
    ranked("Browsers", "Sessions", report.browsers, "Browser", "Sessions", false, "is-half");

    body.replaceChildren(tiles(report), grid);
    // Charts measure their card, so they are drawn once it is on the page.
    drawAll();
    period.textContent = `${shortDate(report.from)} – ${shortDate(report.to)}, ${report.previous ? `compared with the ${report.range} days before` : `last ${report.range} days`}. Signed-in staff and bots are not counted.`;
    live.textContent = `${number(report.activeNow)} active now`;
    live.title = "Visitors seen in the last 5 minutes";
    message.hidden = !empty;
    if (empty) message.textContent = "No visits recorded in this period yet. Visits are counted from now on. To test it, open the site in a private window, because your own signed-in visits are not counted.";
  };

  let range = 30;
  try { range = Number(localStorage.getItem(STORAGE_KEY)) || 30; } catch { /* storage blocked */ }
  if (!buttons.some((button) => Number(button.dataset.range) === range)) range = 30;
  let request = 0;
  const load = async ({ quiet = false } = {}) => {
    const current = ++request;
    for (const button of buttons) button.setAttribute("aria-pressed", String(Number(button.dataset.range) === range));
    if (!quiet) body.classList.add("is-loading");
    try {
      const response = await fetch(`${root.dataset.analytics}?range=${range}`, { credentials: "same-origin", headers: { accept: "application/json" } });
      if (!response.ok || !response.headers.get("content-type")?.includes("json")) throw new Error(`Request failed (${response.status})`);
      const report = await response.json();
      if (current === request) render(report);
    } catch {
      if (current !== request || quiet) return;
      period.textContent = "";
      message.hidden = false;
      message.textContent = "Analytics could not be loaded. Reload the page to try again.";
    } finally {
      if (current === request) body.classList.remove("is-loading");
    }
  };
  for (const button of buttons) button.addEventListener("click", () => {
    range = Number(button.dataset.range);
    try { localStorage.setItem(STORAGE_KEY, String(range)); } catch { /* storage blocked */ }
    load();
  });
  // Skip the refresh while someone is reading a chart, so the tooltip stays put.
  setInterval(() => { if (document.visibilityState === "visible" && !body.contains(document.activeElement) && !body.matches(":hover")) load({ quiet: true }); }, REFRESH_MS);
  load();
})();
