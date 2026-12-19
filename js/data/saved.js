/* Saved locations — persisted in localStorage, no account needed. */
import { prefs } from "../core/net.js";
import { emitEvent } from "../core/store.js";

const KEY = "saved.v1";
let items = prefs.get(KEY, []);
if (!Array.isArray(items)) items = [];

export const savedItems = () => items.slice();
export const isSaved = (id) => items.some((i) => i.id === id);

/** item: { id, kind: "place"|"province"|"volcano", name, sub, lat, lon } */
export function toggleSaved(item) {
  if (isSaved(item.id)) items = items.filter((i) => i.id !== item.id);
  else items = [{ ...item, savedAt: Date.now() }, ...items].slice(0, 50);
  prefs.set(KEY, items);
  emitEvent("saved-changed", items);
  return isSaved(item.id);
}
export function removeSaved(id) {
  items = items.filter((i) => i.id !== id);
  prefs.set(KEY, items);
  emitEvent("saved-changed", items);
}
