// Shared pieces of the dashboard: number formats, SVG charts, and widget cards.
// Labels such as referrers come from visitors, so text is only ever set with
// textContent, never as HTML.

export const html = (tag, className = "", text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
export const svg = (tag, attributes = {}, text) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (text !== undefined) node.textContent = text;
  return node;
};

export const number = (value) => Math.round(value).toLocaleString("en");
export const compact = (value) => (value < 10_000 ? number(value) : new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value));
export const percent = (value) => (value === null ? "—" : `${Math.round(value * 100)}%`);
export const duration = (seconds) => {
  if (seconds === null) return "—";
  const total = Math.round(seconds);
  return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${total % 60}s`;
};
export const shortDate = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
export const longDate = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
export const hourLabel = (hour) => `${String(hour).padStart(2, "0")}:00`;

/** Round axis maximum split into whole-number steps. */
export const scale = (highest) => {
  const rough = Math.max(highest, 4) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].find((size) => size * power >= rough) * power);
  const count = Math.max(1, Math.ceil(highest / step));
  return Array.from({ length: count + 1 }, (_, index) => index * step);
};

/** Chart drawing for one group of cards. Each group is redrawn and reset on its own. */
export function createCharts() {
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
          // A missing value breaks the line, so a value without neighbours is drawn as a dot.
          const known = (index) => (points[index]?.values[line] ?? null) !== null;
          chart.append(svg("path", { class: `line${line ? " s2" : ""}`, d: points.map((point, index) => (known(index) ? `${known(index - 1) ? "L" : "M"}${x(index)},${y(point.values[line])}` : "")).join("") }));
          points.forEach((point, index) => { if (known(index) && !known(index - 1) && !known(index + 1)) chart.append(svg("circle", { class: `dot${line ? " s2" : ""}`, cx: x(index), cy: y(point.values[line]), r: 4 })); });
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
        dots.forEach((dot, line) => {
          const value = point.values[line] ?? null;
          dot.setAttribute("visibility", value === null ? "hidden" : "inherit");
          if (value === null) return;
          dot.setAttribute("cx", x(index));
          dot.setAttribute("cy", y(value));
        });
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

  /** Rows by columns, one hue: the stronger the cell, the higher the value. Null cells have no data. */
  const heatmap = (host, { rows, columns, values, tip: describe, name }) => {
    const CELL = 20;
    const LEFT = 36;
    const draw = () => {
      drawnWidth = host.clientWidth;
      const width = Math.max(280, host.clientWidth);
      const slot = (width - LEFT) / columns.length;
      const height = rows.length * CELL + 20;
      const highest = Math.max(...values.flat().map((value) => value ?? 0)) || 1;
      const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, height, role: "img", tabindex: "0", "aria-label": `${name}. Use the arrow keys to read values, or show the table.` });
      const tip = html("div", "insights-tip");
      tip.hidden = true;
      const cells = rows.map((label, row) => {
        chart.append(svg("text", { x: 0, y: row * CELL + 14 }, label));
        return columns.map((_, column) => {
          const value = values[row][column];
          const cell = svg("rect", { class: "heat", x: LEFT + column * slot + 1, y: row * CELL + 1, width: Math.max(1, slot - 2), height: CELL - 2, rx: 2 });
          if (value) cell.style.fillOpacity = 0.15 + 0.85 * (value / highest);
          else cell.classList.add("is-zero");
          chart.append(cell);
          return cell;
        });
      });
      const every = Math.ceil(44 / slot);
      columns.forEach((label, column) => { if (column % every === 0) chart.append(svg("text", { x: LEFT + (column + 0.5) * slot, y: height - 4, "text-anchor": "middle" }, label)); });

      let active = null;
      const hide = () => { if (active) cells[active[0]][active[1]].classList.remove("is-active"); active = null; tip.hidden = true; };
      const show = (row, column) => {
        if (active?.[0] === row && active[1] === column) return;
        hide();
        active = [row, column];
        cells[row][column].classList.add("is-active");
        const [title, text] = describe(row, column, values[row][column]);
        tip.replaceChildren(html("div", "", title), html("b", "", text));
        tip.hidden = false;
        const center = LEFT + (column + 0.5) * slot;
        tip.style.left = `${Math.max(0, center + 14 + tip.offsetWidth > width ? center - tip.offsetWidth - 14 : center + 14)}px`;
        tip.style.top = `${row * CELL}px`;
      };
      const clamp = (value, length) => Math.min(length - 1, Math.max(0, value));
      const nearest = (event) => {
        const box = chart.getBoundingClientRect();
        show(clamp(Math.floor((event.clientY - box.top) / CELL), rows.length), clamp(Math.floor((event.clientX - box.left - LEFT) / slot), columns.length));
      };
      chart.addEventListener("pointermove", nearest);
      chart.addEventListener("pointerdown", nearest);
      chart.addEventListener("pointerleave", hide);
      chart.addEventListener("blur", hide);
      chart.addEventListener("keydown", (event) => {
        if (event.key === "Escape") hide();
        const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key];
        if (!step) return;
        event.preventDefault();
        const [row, column] = active ?? [0, 0];
        show(clamp(row + (active ? step[0] : 0), rows.length), clamp(column + (active ? step[1] : 0), columns.length));
      });
      host.replaceChildren(chart, tip);
    };
    let drawnWidth = 0;
    draw();
    resizer.observe(host);
    redraw.set(host, () => { if (host.clientWidth && host.clientWidth !== drawnWidth) draw(); });
  };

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
  /**
   * One card: heading, optional content, and a chart with a table of the same numbers.
   * `content` and `after` are nodes placed above and below the chart.
   */
  const card = (grid, { id, title, note, link, size = "", legend, empty, emptyText = "No visits in this period.", content = [], after = [], draw, head, rows }) => {
    const panel = html("article", `panel insights-card ${size}`.trim());
    if (id) panel.id = id;
    const top = html("div", "panel-head");
    const words = html("div");
    words.append(html("h2", "", title), html("p", "muted", note));
    top.append(words);
    panel.append(top);
    grid.append(panel);
    if (link) { const anchor = html("a", "", link.text); anchor.href = link.href; top.append(anchor); }
    panel.append(...content);
    if (empty) panel.append(html("p", "insights-empty", emptyText));
    if (empty || !draw) { panel.append(...after); return panel; }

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
    panel.append(chart, numbers, ...after);
    charts.push(() => { draw(host); sync(); });
    return panel;
  };

  const drawAll = () => { for (const draw of charts) draw(); };
  const reset = () => { resizer.disconnect(); redraw.clear(); charts.length = 0; };
  return { plot, heatmap, barList, card, drawAll, reset };
}
