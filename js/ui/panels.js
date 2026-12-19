/* Drawer (left / bottom sheet) and dossier (right / bottom sheet) management. */
import { isMobile } from "../map.js";

const drawer = document.getElementById("drawer");
const drawerTitle = document.getElementById("drawer-title");
const drawerKicker = document.getElementById("drawer-kicker");
const drawerBody = document.getElementById("drawer-body");
const dossier = document.getElementById("dossier");
const dossierTitle = document.getElementById("dossier-title");
const dossierKicker = document.getElementById("dossier-kicker");
const dossierBody = document.getElementById("dossier-body");
const dossierActions = document.getElementById("dossier-actions");
const railButtons = [...document.querySelectorAll(".rail-btn")];

// Panel renderers build content with optional sections (cond ? el : null); skip the empties.
[drawerBody, dossierBody].forEach((el) => {
  const append = el.append.bind(el);
  el.append = (...kids) => append(...kids.flat().filter((k) => k != null && k !== false));
});

const panels = new Map();
let currentPanel = null;
let dossierCleanup = null;
let dossierKey = null;

/** registerPanel(id, { title, kicker, render(body) → cleanup? }) */
export function registerPanel(id, def) { panels.set(id, def); }

let panelCleanup = null;
export function openPanel(id) {
  const def = panels.get(id);
  if (!def) return;
  if (isMobile()) closeDossier();
  panelCleanup?.(); panelCleanup = null;
  currentPanel = id;
  drawerTitle.textContent = def.title;
  drawerKicker.textContent = def.kicker || "";
  drawerBody.replaceChildren();
  drawerBody.scrollTop = 0;
  drawer.hidden = false;
  drawer.classList.remove("is-collapsed", "is-expanded");
  document.body.classList.add("drawer-open");
  railButtons.forEach((b) => b.setAttribute("aria-expanded", String(b.dataset.panel === id)));
  panelCleanup = def.render(drawerBody) || null;
}

export function refreshPanel(id) { if (currentPanel === id && !drawer.hidden) openPanelKeepScroll(id); }
function openPanelKeepScroll(id) {
  const top = drawerBody.scrollTop;
  const openDetails = [...drawerBody.querySelectorAll("details[open]")].map((d) => d.dataset.key);
  openPanel(id);
  openDetails.forEach((k) => { const d = drawerBody.querySelector(`details[data-key="${CSS.escape(k || "")}"]`); if (d) d.open = true; });
  drawerBody.scrollTop = top;
}

export function closePanel() {
  panelCleanup?.(); panelCleanup = null;
  drawer.hidden = true;
  currentPanel = null;
  document.body.classList.remove("drawer-open");
  railButtons.forEach((b) => b.setAttribute("aria-expanded", "false"));
}
export const activePanel = () => (drawer.hidden ? null : currentPanel);

export function togglePanel(id) { activePanel() === id ? closePanel() : openPanel(id); }

/**
 * openDossier({ key, kicker, title, actions: [el], render(body) → cleanup?, onClose })
 * `key` identifies what is shown so callers can refresh or avoid re-rendering.
 */
export function openDossier({ key, kicker = "", title, actions = [], render, onClose }) {
  dossierCleanup?.();
  dossierKey = key;
  // Two sheets plus the map don't fit on phones or narrow desktops
  if (!drawer.hidden && (isMobile() || window.innerWidth < 1200)) closePanel();
  dossierKicker.innerHTML = kicker;
  dossierTitle.textContent = title;
  dossierActions.replaceChildren(...actions);
  dossierBody.replaceChildren();
  dossierBody.scrollTop = 0;
  dossier.hidden = false;
  dossier.classList.remove("is-collapsed", "is-expanded");
  document.body.classList.add("dossier-open");
  const cleanup = render(dossierBody);
  dossierCleanup = () => { if (typeof cleanup === "function") cleanup(); onClose?.(); dossierCleanup = null; };
}
export function closeDossier() {
  if (dossier.hidden) return;
  dossierCleanup?.();
  dossier.hidden = true;
  dossierKey = null;
  document.body.classList.remove("dossier-open");
}
export const currentDossier = () => (dossier.hidden ? null : dossierKey);
export function setDossierTitle(title) { dossierTitle.textContent = title; }

/* ---------- Wiring ---------- */
railButtons.forEach((b) => b.addEventListener("click", () => togglePanel(b.dataset.panel)));
document.querySelector('[data-action="close-drawer"]').addEventListener("click", closePanel);
document.querySelector('[data-action="close-dossier"]').addEventListener("click", closeDossier);

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  if (document.activeElement?.id === "search") return;
  if (!dossier.hidden) { closeDossier(); e.preventDefault(); }
  else if (!drawer.hidden) {
    const id = currentPanel;
    closePanel();
    document.querySelector(`.rail-btn[data-panel="${id}"]`)?.focus();
    e.preventDefault();
  }
});

/* ---------- Mobile bottom-sheet gesture: drag the grip to collapse / expand / dismiss ---------- */
function enableSheetDrag(sheet, close) {
  const grip = sheet.querySelector(".sheet-grip");
  let startY = 0, startH = 0, dragging = false;
  grip.addEventListener("pointerdown", (e) => {
    if (!isMobile()) return;
    dragging = true; startY = e.clientY; startH = sheet.offsetHeight;
    grip.setPointerCapture(e.pointerId);
    sheet.style.transition = "none";
  });
  grip.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const h = Math.max(60, startH - (e.clientY - startY));
    sheet.style.height = h + "px";
  });
  const end = (e) => {
    if (!dragging) return;
    dragging = false;
    sheet.style.transition = ""; sheet.style.height = "";
    const dy = e.clientY - startY;
    if (Math.abs(dy) < 6) { // tap toggles
      sheet.classList.toggle("is-expanded", !sheet.classList.contains("is-expanded") && !sheet.classList.contains("is-collapsed"));
      sheet.classList.remove("is-collapsed");
      return;
    }
    if (dy > 0) {
      if (sheet.classList.contains("is-expanded")) sheet.classList.remove("is-expanded");
      else if (sheet.classList.contains("is-collapsed") || dy > 220) close();
      else sheet.classList.add("is-collapsed");
    } else {
      if (sheet.classList.contains("is-collapsed")) sheet.classList.remove("is-collapsed");
      else sheet.classList.add("is-expanded");
    }
  };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
}
enableSheetDrag(drawer, closePanel);
enableSheetDrag(dossier, closeDossier);

/* ---------- Small DOM helpers shared by panels ---------- */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
export const icon = (id, cls = "icon") => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("class", cls); s.setAttribute("aria-hidden", "true");
  const u = document.createElementNS("http://www.w3.org/2000/svg", "use");
  u.setAttribute("href", "#" + id);
  s.append(u);
  return s;
};
export const iconHTML = (id, cls = "icon") => `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;

export function section(title, meta, ...children) {
  return h("section", { class: "sec" },
    h("div", { class: "sec-head" }, h("h3", { class: "sec-title" }, title), meta ? h("span", { class: "sec-meta" }, meta) : null),
    ...children);
}
export function stateBox(title, text, { error = false } = {}) {
  return h("div", { class: "state" + (error ? " state-error" : ""), role: error ? "alert" : null }, h("strong", {}, title), h("span", {}, text));
}
export const skeleton = (n = 3) => h("div", { "aria-busy": "true", "aria-label": "Loading" }, ...Array.from({ length: n }, (_, i) => h("div", { class: "skeleton" + (i === 0 ? " lg" : "") })));

export function externalLink(href, text) {
  const a = h("a", { class: "link", href, target: "_blank", rel: "noopener" }, text, icon("i-external"));
  a.setAttribute("aria-label", `${text} (opens in a new tab)`);
  return a;
}

export const KIND_LABEL = { live: "Live", reference: "Reference", static: "Static", historical: "Historical", model: "Model", cached: "Cached", stale: "Cached", error: "Unavailable", unavailable: "Unavailable", planned: "Not integrated" };
export const badge = (kind, text) => h("span", { class: `badge badge-${kind}` }, text || KIND_LABEL[kind] || kind);

let toastTimer = 0;
export function toast(text) {
  const t = document.getElementById("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
}
