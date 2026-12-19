/* Search combobox (WAI-ARIA 1.2 pattern): places, provinces and volcanoes. */
import { search, loadPlaces } from "../data/places.js";
import { emitEvent } from "../core/store.js";
import { escapeHTML, normalize } from "../core/format.js";
import { iconHTML } from "./panels.js";

const input = document.getElementById("search");
const list = document.getElementById("search-results");
let results = [];
let active = -1;
let ready = false;

loadPlaces().then(() => { ready = true; if (input.value) update(); });

function highlight(label, q) {
  const n = normalize(label), nq = normalize(q);
  const i = n.indexOf(nq);
  if (!nq || i < 0) return escapeHTML(label);
  return escapeHTML(label.slice(0, i)) + "<mark>" + escapeHTML(label.slice(i, i + nq.length)) + "</mark>" + escapeHTML(label.slice(i + nq.length));
}

const META = {
  place: (it) => ({ icon: "i-station", sub: `${it.province}${it.region ? " · " + it.region : ""}`, type: it.type }),
  province: (it) => ({ icon: "i-boundary", sub: it.region || "Province", type: "Province" }),
  volcano: (it) => ({ icon: "i-volcano", sub: `${it.subregion?.replace(" Volcanic Province", "") || ""} · ${it.elevation} m`, type: "Volcano" }),
};

function render(q) {
  list.replaceChildren();
  if (!q) return close();
  if (!ready) {
    list.innerHTML = `<div class="results-empty">Loading place index…</div>`;
    return open();
  }
  if (!results.length) {
    list.innerHTML = `<div class="results-empty" role="option" aria-disabled="true"><strong>No match for “${escapeHTML(q)}”</strong>Try a city, municipality, province or volcano name — e.g. “Legazpi”, “Cebu”, “Taal”.</div>`;
    return open();
  }
  list.insertAdjacentHTML("beforeend", `<div class="results-head" aria-hidden="true">${results.length} result${results.length > 1 ? "s" : ""} · ↑↓ to move, Enter to open</div>`);
  results.forEach((r, i) => {
    const m = META[r.kind](r.item);
    const el = document.createElement("div");
    el.className = "result";
    el.id = `sr-${i}`;
    el.setAttribute("role", "option");
    el.setAttribute("aria-selected", String(i === active));
    el.innerHTML = `${iconHTML(m.icon)}<span><span class="result-name">${highlight(r.label, q)}</span><span class="result-sub">${escapeHTML(m.sub)}</span></span><span class="result-type">${escapeHTML(m.type)}</span>`;
    el.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus in input
    el.addEventListener("click", () => choose(i));
    list.append(el);
  });
  open();
}

function open() { list.hidden = false; input.setAttribute("aria-expanded", "true"); }
function close() {
  list.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); active = -1;
}

function update() {
  const q = input.value.trim();
  results = q ? search(q, 10) : [];
  active = results.length ? 0 : -1;
  render(q);
  setActive(active);
}

function setActive(i) {
  active = i;
  [...list.querySelectorAll(".result")].forEach((el, j) => el.setAttribute("aria-selected", String(j === i)));
  if (i >= 0) {
    input.setAttribute("aria-activedescendant", `sr-${i}`);
    document.getElementById(`sr-${i}`)?.scrollIntoView({ block: "nearest" });
  } else input.removeAttribute("aria-activedescendant");
}

function choose(i) {
  const r = results[i];
  if (!r) return;
  input.value = r.label;
  close();
  input.blur();
  document.body.classList.remove("search-open");
  emitEvent(`select-${r.kind}`, { [r.kind]: r.item, fly: true });
}

input.addEventListener("input", update);
input.addEventListener("focus", () => { if (input.value.trim()) update(); });
input.addEventListener("blur", () => setTimeout(close, 120));
input.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); if (list.hidden) update(); else setActive(Math.min(results.length - 1, active + 1)); }
  else if (e.key === "ArrowUp") { e.preventDefault(); setActive(Math.max(0, active - 1)); }
  else if (e.key === "Enter") { e.preventDefault(); if (active >= 0) choose(active); }
  else if (e.key === "Escape") {
    e.preventDefault();
    if (!list.hidden) close(); else { input.value = ""; input.blur(); document.body.classList.remove("search-open"); }
  }
});

// "/" focuses search from anywhere (unless typing in a field)
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !/input|textarea|select/i.test(document.activeElement?.tagName || "")) {
    e.preventDefault();
    document.body.classList.add("search-open");
    input.focus();
    input.select();
  }
});

document.querySelector('[data-action="toggle-search"]').addEventListener("click", () => {
  const on = document.body.classList.toggle("search-open");
  if (on) input.focus();
});
