// The space menu's Set icon dialog, as T3's project icon: an image in the space's repo. A combobox lists the
// repo's images (likeliest icons first) and filters as you type; Browse… opens the system's picker in the repo;
// a file dropped on the dialog works too. The header previews the pick. Enter or Save sets it for the project
// (every space on that repo), Esc or Cancel closes, Reset goes back to the project's favicon or its monogram.
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Popup } from "gpui-base";
import { props, closeOverlay, theme, spaces, panes, settings } from "herdr";
import { projectMark, iconSetting, setCustomIcon, clearCustomIcon, repoImages, previewIcon, canBrowse, browseIcon, thumbnails } from "./project.js";

// What the dialog's overlay is opened at: as tall as its content, with the list over it in its own layer.
export const ICON_DIALOG = { width: 460, height: 182 };
const SHOWN = 100; // rows the list draws at most; typing narrows the rest

const spaceOf = () => spaces().find((s) => s.id === props().iconFor);
const close = () => closeOverlay(props().overlay);

export function iconInit(view, cx) {
  Object.assign(view, { text: "", error: null, busy: false, root: null, chosen: null, files: null, open: false, at: 0, preview: null, browsing: false,
    thumbs: {}, thumbing: false });
  view.input = InputState.new({ value: "", placeholder: "Search the repo's images, or a path" });
  view.input.on("change", (_e, cx) => {
    view.text = view.input.value();
    view.error = null;
    view.preview = null;
    if (!view.picking) { view.open = true; view.at = 0; view.filtering = true; }
    cx.notify();
  });
  view.input.on("submit", (_e, cx) => {
    const hit = view.open && matches(view)[view.at];
    if (hit) pick(view, hit, cx);
    else apply(view, view.text, cx);
  });
  view.inputFocused = true;
  view.input.on("focus", (_e, cx) => { view.inputFocused = true; cx.notify(); });
  view.input.on("blur", (_e, cx) => { view.inputFocused = false; cx.notify(); });
  view.input.focus();
  cx.timer.after(600, () => view.input.focus());
  view.handle = cx.focus_handle();
  const s = spaceOf();
  if (!s) return;
  cx.spawn(async (cx) => {
    const { root, chosen } = await iconSetting(s, panes()).catch(() => ({ root: null, chosen: null }));
    view.root = root ?? null;
    view.chosen = chosen ?? null;
    if (chosen && !view.text) setText(view, chosen);
    cx.notify();
    view.files = (await repoImages(s, panes()).catch(() => null))?.files ?? [];
    cx.notify();
  });
}

function setText(view, text) {
  view.picking = true; // a value set here isn't typing: it leaves the list closed and unfiltered
  view.filtering = false;
  view.text = text;
  view.input.set_value(text);
  view.input.set_selected_range({ start: text.length, end: text.length });
  view.picking = false;
}

// The repo's images matching every word typed, in the list's order.
function matches(view) {
  // Only what was typed filters: a value picked or set already shows the whole list.
  const words = !view.filtering ? [] : view.text.toLowerCase().split(/[\s\/\\]+/).filter(Boolean);
  const files = view.files ?? [];
  return words.length ? files.filter((f) => { const l = f.toLowerCase(); return words.every((w) => l.includes(w)); }) : files;
}

function pick(view, file, cx) {
  setText(view, file);
  view.open = false;
  view.error = null;
  view.input.focus();
  showPreview(view, file, cx);
  cx.notify();
}

function showPreview(view, path, cx) {
  const s = spaceOf();
  if (!s) return;
  view.preview = null;
  cx.spawn(async (cx) => {
    const shown = await previewIcon(s, path, panes()).catch(() => null);
    if (view.text === path) { view.preview = shown; cx.notify(); }
  });
}

// A path from outside (the picker, a drop): shown relative to the repo when it's in it.
function fromOutside(view, path, cx) {
  const top = (view.root ?? "").replace(/\\/g, "/").replace(/\/+$/, "") + "/";
  const flat = path.replace(/\\/g, "/");
  const inside = view.root && flat.toLowerCase().startsWith(top.toLowerCase());
  setText(view, inside ? flat.slice(top.length) : path);
  view.open = false;
  view.error = inside ? null : `Pick an image inside ${view.root}`;
  if (inside) showPreview(view, flat.slice(top.length), cx);
  cx.notify();
}

function apply(view, path, cx) {
  const s = spaceOf();
  if (view.busy || !s || !path.trim()) return;
  view.busy = true;
  view.error = null;
  view.open = false;
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      await setCustomIcon(s, path, panes());
      close();
    } catch (e) {
      view.error = e?.message ?? String(e);
    }
    view.busy = false;
    cx.notify();
  });
}

// Thumbnails for the rows shown that have none yet, a batch at a time; the next draw asks for the next batch.
function loadThumbs(view, shown, cx) {
  const s = spaceOf();
  const want = shown.filter((f) => !(f in view.thumbs)).slice(0, 40);
  if (view.thumbing || !s || !want.length) return;
  view.thumbing = true;
  cx.spawn(async (cx) => {
    const got = await thumbnails(s, want, panes()).catch(() => Object.fromEntries(want.map((f) => [f, null])));
    Object.assign(view.thumbs, got);
    view.thumbing = false;
    cx.notify();
  });
}

export function iconRender(view, cx) {
  const t = theme();
  const s = spaceOf();
  const zoom = Number(settings()?.zoom) || 1;
  const button = (bid, text, primary, action) => h_flex().id(bid).h(32).px(14).flex_none().items_center().rounded(8)
    .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
    .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer()
    .hover((st) => st.opacity(0.88)).on_click(action).child(text);
  const found = matches(view);
  view.at = Math.min(view.at, Math.max(found.length - 1, 0));

  const shown = found.slice(0, SHOWN);
  if (view.open) loadThumbs(view, shown, cx);
  // Each row's thumbnail as the Spaces list draws a mark: 18px, a quarter rounded; a plain glyph until it's copied,
  // or for one too big to preview.
  const thumb = (f) => view.thumbs[f]
    ? image(view.thumbs[f]).size(18).flex_none().rounded(4.5)
    : h_flex().size(18).flex_none().items_center().justify_center().rounded(4.5).bg(t.raised)
      .child(svg("mods/t3-menu/icons/image.svg").size(12).text_color(t.dim));
  // The rows scroll in a box as tall as they are, at most nine and a bit: a scroller in a max_h panel has no
  // height of its own and draws nothing.
  const rowsH = Math.min(shown.length * 30 + (found.length > SHOWN ? 24 : 0), 264);
  const list = v_flex().id("icon-list").w(view.fieldW ?? 320).mt(4).p(4).rounded(8)
    .bg(t.popover).border_1().border_color(t.border).shadow_lg().text_size(12.5)
    .on_mouse_down_out((_e, cx) => { if (!view.overField) { view.open = false; cx.notify(); } })
    .when(view.files === null, (el) => el.child(div().px(8).py(6).text_color(t.dim).child("Looking for images…")))
    .when(view.files !== null && !found.length, (el) => el.child(div().px(8).py(6).text_color(t.dim)
      .child(view.files.length ? "No image matches" : "No images in this repo")))
    .when(shown.length > 0, (el) => el.child(v_flex().id("icon-rows").h(rowsH).flex_none().overflow_y_scrollbar()
      .children(shown.map((f, i) => {
        const cut = f.lastIndexOf("/");
        return h_flex().id(`icon-file-${i}`).h(30).px(6).gap(8).flex_none().items_center().rounded(4)
          .when(i === view.at, (row) => row.bg(t.hover).aria_active_descendant())
          .role("list_box_option").aria_selected(f === view.text).accessibility_label(f)
          .on_hover((on, cx) => { if (on && view.at !== i) { view.at = i; cx.notify(); } })
          .on_click((_e, cx) => pick(view, f, cx))
          .child(thumb(f))
          .child(div().flex_none().text_color(t.foreground).child(f.slice(cut + 1)))
          .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(cut > 0 ? f.slice(0, cut) : ""));
      }))
      .when(found.length > SHOWN, (el) => el.child(div().px(6).py(4).flex_none().text_size(11.5).text_color(t.dim).child(`${found.length - SHOWN} more: type to narrow`)))));

  const field = h_flex().id("icon-field").flex_1().min_w(0).h(34).pl(10).pr(4).gap(4).items_center().rounded(8)
    .border_1().border_color(view.inputFocused ? t.accent : t.input).bg(t.background)
    .on_size_change((size) => { view.fieldW = size.width / zoom; })
    .on_hover((on) => { view.overField = on; })
    .on_key_down((e, cx) => {
      if (e.key === "down" || e.key === "up") {
        if (!view.open) view.open = true;
        else if (found.length) view.at = (view.at + (e.key === "down" ? 1 : found.length - 1)) % Math.min(found.length, SHOWN);
      } else if (e.key === "escape" && view.open) view.open = false;
      else return;
      cx.stop_propagation();
      cx.notify();
    })
    .child(Input.new(view.input).flex_1().min_w(0).h(32).text_size(12.8).text_color(t.foreground))
    .child(h_flex().id("icon-toggle").size(26).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
      .hover((st) => st.bg(t.hover)).role("button").accessibility_label(view.open ? "Hide images" : "Show images")
      .on_click((_e, cx) => { view.open = !view.open; view.input.focus(); cx.notify(); })
      .child(svg("mods/t3-menu/icons/chevron-down.svg").size(14).text_color(t.muted)));

  const browse = s && canBrowse(s) && button("icon-browse", view.browsing ? "Browsing…" : "Browse…", false, (_e, cx) => {
    if (view.browsing) return;
    view.browsing = true;
    view.open = false;
    cx.notify();
    cx.spawn(async (cx) => {
      const path = await browseIcon(s, panes()).catch(() => null);
      view.browsing = false;
      if (path) fromOutside(view, path, cx);
      cx.notify();
    });
  });

  const mark = view.preview
    ? image(view.preview).size(28).flex_none().rounded(7)
    : projectMark("mods/t3-menu", s ?? { name: "" }, 28, t, panes());

  return v_flex().id("icon-dialog").track_focus(view.handle).size_full().p(18).gap(12).bg(t.popover).text_color(t.foreground)
    .on_key_down((e, cx) => { if (e.key === "escape") { close(); cx.stop_propagation(); } })
    .on_drop((e, cx) => { if (e.paths?.length) fromOutside(view, e.paths[0], cx); })
    .child(h_flex().items_center().gap(10)
      .child(mark)
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(15).font_semibold().child(`Icon for ${s?.name ?? "space"}`))
        .child(div().truncate().text_size(11.5).text_color(t.dim).child(view.root ?? "Finding the repo…")))
      .child(div().text_size(11).text_color(t.dim).child("Esc")))
    .child(v_flex().gap(6)
      .child(h_flex().gap(8).items_center()
        .child(Popup.new("icon-popup", field).flex_1().min_w(0).when(view.open, (el) => el.content(list)))
        .when(Boolean(browse), (el) => el.child(browse)))
      .child(div().truncate().text_size(11.5).text_color(view.error ? t.blocked : t.dim)
        .child(view.error ?? (view.busy ? "Checking…" : view.files ? `${view.files.length} image${view.files.length === 1 ? "" : "s"} in the repo · or drop one here` : "SVG, PNG, JPEG, GIF, WebP or ICO"))))
    .child(h_flex().gap(8).items_center()
      .when(Boolean(view.chosen), (el) => el.child(button("icon-reset", "Reset", false, () => { if (s) clearCustomIcon(s, panes()).catch(() => {}); close(); })))
      .child(div().flex_1())
      .child(button("icon-cancel", "Cancel", false, close))
      .child(button("icon-save", "Save", true, (_e, cx) => apply(view, view.text, cx))));
}