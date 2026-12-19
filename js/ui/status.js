/* Clock, connectivity, feed status strip and the context-aware map key. */
import { CONFIG } from "../config.js";
import { onFeeds, allFeeds, onEvent } from "../core/store.js";
import { ago, timePHT } from "../core/format.js";
import { LAYERS, isOn } from "../layers/registry.js";
import { openPanel } from "./panels.js";

/* Clock (PHT) */
const clock = document.getElementById("clock");
const fmt = new Intl.DateTimeFormat("en-PH", { timeZone: CONFIG.timeZone, hour: "2-digit", minute: "2-digit", hour12: false });
const tick = () => { clock.textContent = fmt.format(new Date()); clock.setAttribute("datetime", new Date().toISOString()); };
tick(); setInterval(tick, 15000);

/* Connectivity */
const net = document.getElementById("net");
const banner = document.getElementById("offline-banner");
function syncNet() {
  const off = !navigator.onLine;
  net.classList.toggle("offline", off);
  net.querySelector(".net-label").textContent = off ? "Offline" : "Online";
  banner.hidden = !off;
}
window.addEventListener("online", syncNet);
window.addEventListener("offline", syncNet);
syncNet();

/* Feed strip */
const bar = document.getElementById("feedbar");
const STATE_TEXT = { ok: "", empty: "none", loading: "loading", cached: "cached", stale: "cached", error: "unavailable", unavailable: "unavailable" };
function drawBar(feeds = allFeeds()) {
  const active = feeds.filter((f) => f.state !== "off");
  bar.replaceChildren(...active.map((f) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button"; b.className = "feed-chip"; b.dataset.state = f.state;
    const when = f.updatedAt ? ago(f.updatedAt) : "";
    const st = STATE_TEXT[f.state];
    b.innerHTML = `<span class="feed-dot" aria-hidden="true"></span><b>${f.label}</b> ${f.source}${st ? ` · ${st}` : ""}${when && f.kind !== "static" ? ` · ${when}` : ""}`;
    b.title = `${f.label} (${f.source}) — ${f.message || f.state}${f.updatedAt ? `, updated ${timePHT(f.updatedAt)}` : ""}`;
    b.setAttribute("aria-label", b.title);
    b.addEventListener("click", () => openPanel("sources"));
    li.append(b);
    return li;
  }));
}
onFeeds(drawBar);
setInterval(() => drawBar(), 30000);

/* Map key */
const legendBody = document.getElementById("legend-body");
const legend = document.getElementById("legend");
function drawLegend() {
  const parts = LAYERS.filter((l) => l.legend && isOn(l.id)).map((l) => l.legend());
  legendBody.innerHTML = parts.length ? parts.join("") : `<p class="lg-empty">Turn on a layer to see its key.</p>`;
}
onEvent("layers-changed", drawLegend);
drawLegend();
if (window.matchMedia("(min-width: 1100px)").matches && localStorage.getItem(CONFIG.storagePrefix + "legend") !== "closed") legend.open = true;
legend.addEventListener("toggle", () => localStorage.setItem(CONFIG.storagePrefix + "legend", legend.open ? "open" : "closed"));
