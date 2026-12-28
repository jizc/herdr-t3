// The assistant's place in the layout: a panel beside the work and beside Home, where the tab bar and its row are gone, or all of
// its own window (layouts/assistant.json). Spaces and Inbox never list its terminal, as it has none of Herdr's labels.
import { appHome, layout, readTextFile, run, shared, writeTextFile } from "herdr";

const PLACES = [{ main: "work-main", at: "" }, { main: "home-surface", at: "home-" }];

function node(id, from = /** @type {any} */ (layout())) {
  if (!from || from.id === id) return from ?? null;
  for (const child of from.children ?? []) { const found = node(id, child); if (found) return found; }
  return null;
}

const shown = (id) => { const n = node(id); return Boolean(n && !n.hidden); };
function show(id, on) {
  const n = node(id);
  if (n && Boolean(n.hidden) === on) run(on ? "layout.show" : "layout.hide", { id });
}

export const isOpen = () => shown("assistant-panel");
/** Filling the window, with the work put away. */
export const isFull = () => isOpen() && !shown("work-main");
/** False for a moment while an update has replaced the mods and not yet the layout. */
export const hasRoom = () => Boolean(node("assistant-body"));
export const docked = () => node("assistant-terminal")?.content?.terminal ?? null;

/** Filling the window, the plan leaves the top for a column of its own. */
export function arrange({ open, full = false }) {
  for (const { main, at } of PLACES) {
    show(main, !(open && full));
    show(`${at}assistant-side`, full);
    show(`${at}assistant-panel`, open);
  }
}

/** Herdr takes a terminal's block out of the layout when its program ends, so each new one brings its own. None: only take it out. */
export async function dock(address) {
  const file = `${appHome()}/layouts/${shared("layout")}.json`, before = await readTextFile(file), saved = JSON.parse(before);
  for (const { at } of PLACES) {
    const id = `${at}assistant-terminal`, body = node(`${at}assistant-body`, saved);
    if (body) body.children = [...(address ? [{ id, type: "block", content: { terminal: address }, padding: [0, 8] }] : []), ...body.children.filter((n) => n.id !== id)];
  }
  const after = JSON.stringify(saved, null, 2);
  if (after !== before) await writeTextFile(file, after, before);
}

/** How high the top is, and making it as high as what it holds. */
export const topPx = (at) => node(`${at}assistant-top`)?.size?.px;
export const fitTop = (at, px) => run("layout.resize", { id: `${at}assistant-top`, px });