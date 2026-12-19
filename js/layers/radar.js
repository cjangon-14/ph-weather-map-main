/* Precipitation radar — RainViewer public composite (latest past frame). Coverage over the Philippines is partial. */
import { CONFIG } from "../config.js";
import { fetchData, every } from "../core/net.js";
import { registerFeed, updateFeed } from "../core/store.js";
import { map } from "../map.js";
import { timePHT } from "../core/format.js";

const R = CONFIG.radar;
registerFeed("radar", {
  label: "Radar", source: "RainViewer", kind: "live",
  description: "Latest precipitation radar composite from RainViewer (past frames, about every 10 minutes). Radar coverage of the Philippines in this composite is incomplete — a blank area may simply have no radar, so it does not mean there is no rain.",
  url: "https://www.rainviewer.com/api.html",
});

let tiles = null, enabled = false, stopTimer = null, frameTime = null;

async function load() {
  if (!enabled) return;
  updateFeed("radar", { state: "loading" });
  try {
    const res = await fetchData(R.url, { key: "rainviewer", ttl: R.cacheTtl });
    const frame = res.data?.radar?.past?.at(-1);
    if (!frame) throw new Error("No radar frame available");
    if (frame.time !== frameTime) {
      frameTime = frame.time;
      const next = L.tileLayer(`${res.data.host}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`, {
        pane: "radar", opacity: 0.6, maxNativeZoom: R.maxNativeZoom, maxZoom: CONFIG.map.maxZoom,
        attribution: '<a href="https://www.rainviewer.com/">RainViewer</a>',
      });
      if (enabled) { next.addTo(map); if (tiles) map.removeLayer(tiles); tiles = next; }
    }
    updateFeed("radar", { state: res.stale ? "stale" : "ok", updatedAt: frameTime * 1000, message: `Frame ${timePHT(frameTime * 1000)}` });
  } catch (err) {
    updateFeed("radar", { state: "error", message: `Radar unavailable — ${err.message}` });
  }
}

export function setRadar(on) {
  enabled = on;
  if (on) { if (tiles) tiles.addTo(map); load(); stopTimer ||= every(R.refresh, load); }
  else { if (tiles) map.removeLayer(tiles); stopTimer?.(); stopTimer = null; updateFeed("radar", { state: "off" }); }
}

export const radarLegend = () => `
  <div class="lg"><div class="lg-title">Radar · RainViewer</div>
    <div class="lg-row"><svg width="90" height="10"><defs><linearGradient id="rv" x1="0" x2="1"><stop offset="0" stop-color="#88ddee"/><stop offset=".35" stop-color="#0099cc"/><stop offset=".6" stop-color="#ffee00"/><stop offset=".8" stop-color="#ff8800"/><stop offset="1" stop-color="#dd0000"/></linearGradient></defs><rect width="90" height="10" fill="url(#rv)" opacity=".8"/></svg><span>Light → intense</span></div>
    <div class="lg-row fine">Blank ≠ dry: coverage is partial.</div>
  </div>`;
