/**
 * Minimal SVG time-series chart: one series (line, or bars), optional min–max band,
 * recessive grid, hover/touch crosshair with tooltip, and a table view for accessibility.
 */
import { h } from "./panels.js";
import { datePHT } from "../core/format.js";

const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

function niceTicks(min, max, count = 4) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) || step0;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return { lo, hi, ticks };
}

/**
 * renderChart(container, { rows, x: row → Date, y: row → number, band?: row → [lo, hi], type: "line"|"bar",
 *   unit, label, zeroBased, format: v → string })
 */
export function renderChart(container, opts) {
  const { rows, x, y, band, type = "line", unit = "", label = "", zeroBased = false, format = (v) => v.toFixed(1) } = opts;
  const W = 340, H = 168, m = { t: 10, r: 8, b: 22, l: 34 };
  const data = rows.filter((r) => y(r) != null && !isNaN(y(r)));
  container.replaceChildren();
  if (!data.length) { container.append(h("p", { class: "note" }, "No values for this period.")); return; }

  let vals = data.map(y);
  if (band) data.forEach((r) => { const b = band(r); if (b) vals.push(b[0], b[1]); });
  vals = vals.filter((v) => v != null && !isNaN(v));
  let min = Math.min(...vals), max = Math.max(...vals);
  if (zeroBased || type === "bar") min = Math.min(0, min);
  const { lo, hi, ticks } = niceTicks(min, max);
  const t0 = x(data[0]).getTime(), t1 = x(data[data.length - 1]).getTime();
  const sx = (t) => m.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - m.l - m.r);
  const sy = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);

  const svg = svgEl("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${label}, ${datePHT(x(data[0]))} to ${datePHT(x(data[data.length - 1]))}. Range ${format(Math.min(...data.map(y)))} to ${format(Math.max(...data.map(y)))} ${unit}.` });

  // grid + y axis
  const grid = svgEl("g", { class: "grid" }), axis = svgEl("g", { class: "axis" });
  ticks.forEach((v) => {
    grid.append(svgEl("line", { x1: m.l, x2: W - m.r, y1: sy(v), y2: sy(v) }));
    const t = svgEl("text", { x: m.l - 6, y: sy(v) + 3, "text-anchor": "end" }); t.textContent = v; axis.append(t);
  });
  // x axis: ~4 date labels
  const n = data.length, labelEvery = Math.max(1, Math.ceil(n / 4));
  data.forEach((r, i) => {
    if (i % labelEvery !== 0 && i !== n - 1) return;
    if (i === n - 1 && n - 1 - Math.floor((n - 1) / labelEvery) * labelEvery < labelEvery / 2 && i !== 0) return;
    const t = svgEl("text", { x: sx(x(r).getTime()), y: H - 6, "text-anchor": i === 0 ? "start" : "middle" });
    t.textContent = x(r).toLocaleDateString("en-PH", { month: "short", day: "numeric", timeZone: "Asia/Manila" });
    axis.append(t);
  });
  svg.append(grid, axis);

  if (band) {
    const pts = data.filter((r) => band(r));
    if (pts.length > 1) {
      const top = pts.map((r) => `${sx(x(r).getTime())},${sy(band(r)[1])}`);
      const bot = pts.slice().reverse().map((r) => `${sx(x(r).getTime())},${sy(band(r)[0])}`);
      svg.append(svgEl("polygon", { class: "band", points: [...top, ...bot].join(" ") }));
    }
  }
  if (type === "bar") {
    const bw = Math.max(1.5, (W - m.l - m.r) / n - 2);
    data.forEach((r) => {
      const v = y(r), bx = sx(x(r).getTime()) - bw / 2, by = sy(Math.max(v, 0)), bh = Math.abs(sy(v) - sy(0));
      if (bh > 0.2) svg.append(svgEl("rect", { class: "bar", x: bx, y: by, width: bw, height: bh, rx: Math.min(2, bw / 2) }));
    });
  } else {
    svg.append(svgEl("path", { class: "line", d: data.map((r, i) => `${i ? "L" : "M"}${sx(x(r).getTime()).toFixed(1)},${sy(y(r)).toFixed(1)}`).join("") }));
  }

  // Hover layer
  const cross = svgEl("line", { class: "cross", y1: m.t, y2: H - m.b, visibility: "hidden" });
  const dot = svgEl("circle", { class: "dot", r: 4, visibility: "hidden" });
  const hit = svgEl("rect", { x: m.l, y: 0, width: W - m.l - m.r, height: H, fill: "transparent" });
  svg.append(cross, dot, hit);
  const tip = h("div", { class: "chart-tip", hidden: true });
  const wrap = h("div", { class: "chart-wrap" }, svg, tip);
  container.append(wrap);

  const show = (clientX) => {
    const r = svg.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * W;
    let best = data[0], bd = Infinity;
    data.forEach((row) => { const d = Math.abs(sx(x(row).getTime()) - px); if (d < bd) { bd = d; best = row; } });
    const cx = sx(x(best).getTime()), cy = sy(y(best));
    cross.setAttribute("x1", cx); cross.setAttribute("x2", cx); cross.setAttribute("visibility", "visible");
    dot.setAttribute("cx", cx); dot.setAttribute("cy", type === "bar" ? sy(Math.max(y(best), 0)) : cy); dot.setAttribute("visibility", "visible");
    const b = band?.(best);
    tip.innerHTML = `${datePHT(x(best))}<br><b>${format(y(best))} ${unit}</b>${b ? ` <span style="opacity:.75">(${format(b[0])}–${format(b[1])})</span>` : ""}`;
    tip.hidden = false;
    tip.style.left = (cx / W) * r.width + "px";
    tip.style.top = ((type === "bar" ? sy(Math.max(y(best), 0)) : cy) / H) * r.height + "px";
  };
  const hide = () => { cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip.hidden = true; };
  hit.addEventListener("pointermove", (e) => show(e.clientX));
  hit.addEventListener("pointerdown", (e) => show(e.clientX));
  hit.addEventListener("pointerleave", hide);
}

/** Accessible table alternative */
export function renderTable(container, rows, columns) {
  const table = h("table", { class: "data-table" },
    h("thead", {}, h("tr", {}, ...columns.map((c) => h("th", { scope: "col" }, c.label)))),
    h("tbody", {}, ...rows.map((r) => h("tr", {}, ...columns.map((c) => h("td", {}, c.value(r)))))));
  container.replaceChildren(h("div", { class: "table-scroll" }, table));
}
