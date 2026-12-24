// Dashboard analytics: fetches the report and draws the charts as SVG.
// Labels such as referrers come from visitors, so text is only ever set with
// textContent, never as HTML.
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

  const html = (tag, className = "", text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const svg = (tag, attributes = {}, text) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const number = (value) => Math.round(value).toLocaleString("en");
  const compact = (value) => (value < 10_000 ? number(value) : new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value));
  const percent = (value) => (value === null ? "—" : `${Math.round(value * 100)}%`);
  const duration = (seconds) => {
    if (seconds === null) return "—";
    const total = Math.round(seconds);
    return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${total % 60}s`;
  };
  const shortDate = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
  const longDate = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const hourLabel = (hour) => `${String(hour).padStart(2, "0")}:00`;

  /** Round axis maximum split into whole-number steps. */
  const scale = (highest) => {
    const rough = Math.max(highest, 4) / 4;
    const power = 10 ** Math.floor(Math.log10(rough));
    const step = Math.max(1, [1, 2, 5, 10].find((size) => size * power >= rough) * power);
    const count = Math.max(1, Math.ceil(highest / step));
    return Array.from({ length: count + 1 }, (_, index) => index * step);
  };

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

  // ---- Charts ----
  const HEIGHT = 220;
  const PAD = { top: 12, right: 12, bottom: 26, left: 44 };

  /**
   * Shared frame for the time and hour charts: axis, grid, tooltip, and pointer
   * and arrow-key navigation. `points` is [{ label, tip, values }].
   */
  const plot = (host, { points, ticks, format, name, columns, series }) => {
    const draw = () => {
      const width = Math.max(240, host.clientWidth);
      const right = width - PAD.right;
      const bottom = HEIGHT - PAD.bottom;
      const slot = (right - PAD.left) / (columns ? points.length : Math.max(1, points.length - 1));
      const x = (index) => PAD.left + slot * (columns ? index + 0.5 : index);
      const top = ticks.at(-1);
      const y = (value) => bottom - (value / top) * (bottom - PAD.top);

      const chart = svg("svg", { viewBox: `0 0 ${width} ${HEIGHT}`, height: HEIGHT, role: "img", tabindex: "0", "aria-label": `${name}. Use the arrow keys to read values, or show the table.` });
      for (const tick of ticks) {
        chart.append(svg("line", { class: tick ? "grid-line" : "axis-line", x1: PAD.left, x2: right, y1: y(tick), y2: y(tick) }));
        chart.append(svg("text", { x: PAD.left - 8, y: y(tick) + 4, "text-anchor": "end" }, format(tick)));
      }
      const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor((right - PAD.left) / 64))));
      points.forEach((point, index) => {
        if (index % every) return;
        // Edge labels turn inward so they stay inside the card.
        const anchor = !columns && index === 0 ? "start" : !columns && index === points.length - 1 ? "end" : "middle";
        chart.append(svg("text", { x: x(index), y: HEIGHT - 6, "text-anchor": anchor }, point.label));
      });

      const bars = [];
      if (columns) {
        const thickness = Math.max(1, Math.min(24, slot - 2));
        points.forEach((point, index) => {
          const value = point.values[0];
          if (!value) return;
          const left = x(index) - thickness / 2;
          const height = Math.max(1, bottom - y(value));
          const radius = Math.min(4, thickness / 2, height);
          const bar = svg("path", { class: "column", d: `M${left},${bottom}v${-(height - radius)}q0,${-radius} ${radius},${-radius}h${thickness - radius * 2}q${radius},0 ${radius},${radius}v${height - radius}z` });
          bars[index] = bar;
          chart.append(bar);
        });
      } else {
        series.forEach((_, line) => {
          chart.append(svg("path", { class: `line${line ? " s2" : ""}`, d: points.map((point, index) => `${index ? "L" : "M"}${x(index)},${y(point.values[line])}`).join("") }));
        });
      }

      const marker = svg("g", { visibility: "hidden" });
      const hair = svg("line", { class: "crosshair", y1: PAD.top, y2: bottom });
      const dots = columns ? [] : series.map((_, line) => svg("circle", { class: `dot${line ? " s2" : ""}`, r: 5 }));
      if (!columns) marker.append(hair, ...dots);
      chart.append(marker);
      const tip = html("div", "insights-tip");
      tip.hidden = true;

      let active = -1;
      const hide = () => { bars[active]?.classList.remove("is-active"); active = -1; tip.hidden = true; marker.setAttribute("visibility", "hidden"); };
      const show = (index) => {
        if (index === active) return;
        bars[active]?.classList.remove("is-active");
        active = index;
        bars[index]?.classList.add("is-active");
        const point = points[index];
        hair.setAttribute("x1", x(index));
        hair.setAttribute("x2", x(index));
        dots.forEach((dot, line) => { dot.setAttribute("cx", x(index)); dot.setAttribute("cy", y(point.values[line])); });
        marker.setAttribute("visibility", "visible");
        tip.replaceChildren(html("div", "", point.tip));
        series.forEach((label, line) => {
          const row = html("div");
          row.append(html("i", `insights-key${line ? " s2" : ""}`), html("b", "", point.values[line] === null ? "—" : format(point.values[line], true)), label);
          tip.append(row);
        });
        tip.hidden = false;
        const besideRight = x(index) + 12;
        tip.style.left = `${Math.max(0, besideRight + tip.offsetWidth > width ? x(index) - tip.offsetWidth - 12 : besideRight)}px`;
      };
      const nearest = (event) => {
        const position = event.clientX - chart.getBoundingClientRect().left - PAD.left;
        const index = columns ? Math.floor(position / slot) : Math.round(position / slot);
        show(Math.min(points.length - 1, Math.max(0, index)));
      };
      chart.addEventListener("pointermove", nearest);
      chart.addEventListener("pointerdown", nearest);
      chart.addEventListener("pointerleave", hide);
      chart.addEventListener("blur", hide);
      chart.addEventListener("focus", () => { if (active < 0 && chart.matches(":focus-visible")) show(points.length - 1); });
      chart.addEventListener("keydown", (event) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (event.key === "Escape") hide();
        if (!step) return;
        event.preventDefault();
        show(Math.min(points.length - 1, Math.max(0, (active < 0 ? points.length - 1 : active) + step)));
      });
      host.replaceChildren(chart, tip);
      drawnWidth = host.clientWidth;
    };
    let drawnWidth = 0;
    draw();
    resizer.observe(host);
    redraw.set(host, () => { if (host.clientWidth && host.clientWidth !== drawnWidth) draw(); });
  };
  const redraw = new Map();
  const resizer = new ResizeObserver((entries) => { for (const entry of entries) redraw.get(entry.target)?.(); });

  const barList = (host, rows) => {
    const total = rows.reduce((sum, row) => sum + row.value, 0);
    const highest = Math.max(...rows.map((row) => row.value));
    const list = html("ul", "insights-bars");
    for (const row of rows) {
      const item = html("li");
      const head = html("div");
      const label = html("span", "", row.label);
      item.title = `${row.path ?? row.label}: ${number(row.value)}${rows.share ? ` (${Math.round((row.value / total) * 100)}%)` : ""}`;
      head.append(label, html("strong", "", compact(row.value)));
      const track = html("div", "insights-track");
      const fill = html("div", "insights-fill");
      fill.style.width = `${(row.value / highest) * 100}%`;
      track.append(fill);
      item.append(head, track);
      list.append(item);
    }
    host.append(list);
  };

  const table = (head, rows) => {
    const wrap = html("div", "insights-table");
    const element = html("table");
    const header = html("tr");
    for (const title of head) { const cell = html("th", "", title); cell.scope = "col"; header.append(cell); }
    const top = html("thead");
    top.append(header);
    const content = html("tbody");
    for (const row of rows) {
      const line = html("tr");
      for (const value of row) line.append(html("td", "", value));
      content.append(line);
    }
    element.append(top, content);
    wrap.append(element);
    return wrap;
  };

  const openTables = new Set();
  const charts = [];
  /** One card: heading, chart, and a table with the same numbers. */
  const card = (grid, { title, note, size = "", legend, empty, draw, head, rows }) => {
    const panel = html("article", `panel insights-card ${size}`.trim());
    const top = html("div", "panel-head");
    const words = html("div");
    words.append(html("h2", "", title), html("p", "muted", note));
    top.append(words);
    panel.append(top);
    grid.append(panel);
    if (empty) { panel.append(html("p", "insights-empty", "No visits in this period.")); return; }

    const chart = html("div");
    if (legend) {
      const keys = html("div", "insights-legend");
      legend.forEach((label, index) => { const key = html("span"); key.append(html("i", `insights-key${index ? " s2" : ""}`), label); keys.append(key); });
      chart.append(keys);
    }
    const host = html("div", "insights-plot");
    chart.append(host);
    const numbers = table(head, rows);
    const toggle = html("button", "insights-toggle");
    toggle.type = "button";
    const sync = () => {
      const open = openTables.has(title);
      chart.hidden = open;
      numbers.hidden = !open;
      toggle.textContent = open ? "Chart" : "Table";
      toggle.setAttribute("aria-label", `Show ${title} as a ${open ? "chart" : "table"}`);
    };
    toggle.addEventListener("click", () => { if (!openTables.delete(title)) openTables.add(title); sync(); });
    top.append(toggle);
    panel.append(chart, numbers);
    charts.push(() => { draw(host); sync(); });
  };

  const render = (report) => {
    resizer.disconnect();
    redraw.clear();
    charts.length = 0;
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
    for (const draw of charts) draw();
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
