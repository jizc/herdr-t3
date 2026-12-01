// The space menu's Set color dialog. A pick is kept in shared KEY.tint ({ [space id]: "#rrggbb" }), which
// t3-spaces, t3-agents and t3-inbox read. Presets apply at once; below them a custom color: hue, strength and
// lightness sliders in OKLCH (perceptual, so every hue at one lightness looks equally light), a hex field, and
// Random. The sliders' ranges and Random's are kept to the band the presets sit in, so neither can reach a
// muddy, neon or washed-out color; a typed hex is taken as is.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, Slider, SliderTrack, SliderIndicator, SliderThumb, SliderState } from "gpui-base";
import { props, closeOverlay, theme, spaces, shared, setShared } from "herdr";
import { KEY } from "./store.js";
import { alpha } from "./color.js";

export const COLOR_DIALOG = { width: 380, height: 352 };
const SWATCHES = [
  ["Red", "#e5484d"], ["Orange", "#f76b15"], ["Amber", "#f5b000"], ["Green", "#46a758"], ["Teal", "#12a594"],
  ["Cyan", "#00a2c7"], ["Blue", "#3e63dd"], ["Violet", "#8e4ec6"], ["Pink", "#d6409f"], ["Brown", "#ad7f58"],
];
// Slider ranges, in hundredths for L and C. Random draws from the inner band.
/** @type {[number, number]} */ const L_RANGE = [50, 85];
/** @type {[number, number]} */ const C_RANGE = [4, 20];
/** @type {[number, number]} */ const RANDOM_L = [0.6, 0.75];
/** @type {[number, number]} */ const RANDOM_C = [0.11, 0.17];
const SEGMENTS = 30;

// --- OKLCH <-> sRGB (Björn Ottosson's OKLab) ---
const toLinear = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const toGamma = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);

function oklchToRgb(L, C, H) {
  const h = (H * Math.PI) / 180, a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(toGamma);
}

const inGamut = (rgb) => rgb.every((v) => v >= -0.0005 && v <= 1.0005);

// The color, its strength lowered until sRGB can show it (a strong yellow at low lightness doesn't exist).
function oklchToHex(L, C, H) {
  let rgb = oklchToRgb(L, C, H);
  if (!inGamut(rgb)) {
    let lo = 0, hi = C;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToRgb(L, mid, H))) lo = mid; else hi = mid;
    }
    rgb = oklchToRgb(L, lo, H);
  }
  return "#" + rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
}

function hexToOklch(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(A, B), H: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };
const rand = ([lo, hi]) => lo + Math.random() * (hi - lo);

// A pleasant color unlike the other spaces': lightness and strength from the presets' band, and of a few random
// hues, the one farthest from every hue already in use (so two spaces rarely come out alike).
function randomColor(id, current) {
  const used = Object.entries(shared(KEY.tint) ?? {}).filter(([k]) => k !== id).map(([, c]) => hexToOklch(c))
    .filter((c) => c.C > 0.03).map((c) => c.H);
  if (current) used.push(hexToOklch(current).H);
  let best = null, bestGap = -1;
  for (let i = 0; i < 12; i++) {
    const h = Math.random() * 360;
    const gap = used.length ? Math.min(...used.map((u) => hueGap(u, h))) : 180;
    if (gap > bestGap) { best = h; bestGap = gap; }
  }
  return oklchToHex(rand(RANDOM_L), rand(RANDOM_C), best);
}

// --- the dialog ---
const close = () => closeOverlay(props().overlay);
const valid = (text) => /^#?[0-9a-f]{6}$/i.test(text.trim());
const norm = (text) => "#" + text.trim().replace(/^#/, "").toLowerCase();

function save(color) {
  const id = props().colorFor;
  const all = { ...(shared(KEY.tint) ?? {}) };
  if (color) all[id] = color;
  else delete all[id];
  setShared(KEY.tint, all);
  close();
}

const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));

// Shows `hex` as the draft: in the field (unless it's being typed there) and on the sliders.
function setDraft(view, hex, cx, { fromField = false } = {}) {
  view.draft = hex;
  const { L, C, H } = hexToOklch(hex);
  view.syncing = true;
  // A gray has no hue: keep the slider where it was.
  if (C > 0.01) view.h.set_value(Math.round(H));
  view.c.set_value(clamp(Math.round(C * 100), C_RANGE));
  view.l.set_value(clamp(Math.round(L * 100), L_RANGE));
  if (!fromField) view.hex.set_value(hex);
  view.syncing = false;
  cx?.notify();
}

// The sliders moved: the draft is what they say now.
function fromSliders(view, cx) {
  if (view.syncing) return;
  view.draft = oklchToHex(view.l.value() / 100, view.c.value() / 100, view.h.value());
  view.syncing = true;
  view.hex.set_value(view.draft);
  view.syncing = false;
  cx.notify();
}

export function colorInit(view, cx) {
  const id = props().colorFor;
  const now = (shared(KEY.tint) ?? {})[id] ?? null;
  view.h = SliderState.new({ min: 0, max: 359, step: 1, value: 200 });
  view.c = SliderState.new({ min: C_RANGE[0], max: C_RANGE[1], step: 1, value: 14 });
  view.l = SliderState.new({ min: L_RANGE[0], max: L_RANGE[1], step: 1, value: 68 });
  for (const s of [view.h, view.c, view.l]) s.on("change", (_v, cx) => fromSliders(view, cx));
  view.hex = InputState.new({ placeholder: "#rrggbb" });
  view.hex.on("change", (_e, cx) => {
    if (view.syncing) return;
    const text = view.hex.value();
    if (valid(text)) setDraft(view, norm(text), cx, { fromField: true });
    else cx.notify();
  });
  view.hex.on("submit", () => { if (valid(view.hex.value())) save(norm(view.hex.value())); });
  view.hexFocused = false;
  view.hex.on("focus", (_e, cx) => { view.hexFocused = true; cx.notify(); });
  view.hex.on("blur", (_e, cx) => { view.hexFocused = false; cx.notify(); });
  setDraft(view, now ?? randomColor(id, null));
  view.handle = cx.focus_handle();
  view.handle.focus();
}

// A slider whose groove shows what each position would give.
function slider(state, id, label, stops, draft, t) {
  return v_flex().gap(4)
    .child(div().text_size(11).text_color(t.dim).child(label))
    .child(Slider.new(state).w_full().child(
      SliderTrack.new(state).flex().items_center().h(18).w_full().cursor_pointer().child(
        SliderIndicator.new(state).relative().flex().items_center().w_full().h(10)
          .child(h_flex().absolute().left(0).right(0).top(0).bottom(0).rounded(5).overflow_hidden()
            .children(stops.map((c, i) => div().id(`${id}-${i}`).flex_1().h_full().bg(c))))
          .child(SliderThumb.new(state).id(`${id}-thumb`).size(16).ml(-8).rounded_full().bg(draft).border(2).border_color("#ffffff")
            .shadow_sm()))));
}

export function colorRender(view) {
  const t = theme();
  const id = props().colorFor;
  const space = spaces().find((s) => s.id === id);
  const now = (shared(KEY.tint) ?? {})[id] ?? null;
  const swatch = (label, color) => div().id(`sw-${label}`).size(24).flex_none().rounded_full()
    .role("button").accessibility_label(label).cursor_pointer()
    .bg(color ?? t.surface)
    .border(2).border_color(now === color ? t.foreground : color ? alpha(color, "00") : t.input)
    .hover((s) => s.border_color(t.muted))
    .when(!color, (el) => el.flex().items_center().justify_center().text_size(12).text_color(t.dim).child("∅"))
    .on_click(() => save(color));
  const button = (bid, text, primary, action, icon) => h_flex().id(bid).h(30).px(12).gap(6).flex_none().items_center().rounded(8)
    .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
    .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer()
    .role("button").accessibility_label(text)
    .hover((st) => st.opacity(0.88)).on_click(action)
    .when(Boolean(icon), (el) => el.child(svg(icon).size(13).flex_none()))
    .child(text);

  const H = view.h.value(), C = view.c.value() / 100, L = view.l.value() / 100;
  const steps = (n, f) => Array.from({ length: n }, (_, i) => f(i / (n - 1)));
  const hues = steps(SEGMENTS, (x) => oklchToHex(L, C, x * 359));
  const strengths = steps(SEGMENTS, (x) => oklchToHex(L, (C_RANGE[0] + x * (C_RANGE[1] - C_RANGE[0])) / 100, H));
  const lights = steps(SEGMENTS, (x) => oklchToHex((L_RANGE[0] + x * (L_RANGE[1] - L_RANGE[0])) / 100, C, H));
  const typedBad = !view.hexFocused ? false : !valid(view.hex.value()) && view.hex.value().trim() !== "";

  return v_flex().id("color").track_focus(view.handle).size_full().p(16).gap(12).bg(t.popover).text_size(13).text_color(t.foreground)
    .on_key_down((e, cx) => { if (e.key === "escape") { close(); cx.stop_propagation(); } })
    .child(h_flex().items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().child(`Color for ${space?.name ?? "space"}`))
      .child(div().text_size(11).text_color(t.dim).child("Esc")))
    .child(h_flex().gap(6).items_center().flex_wrap()
      .child(swatch("None", null))
      .children(SWATCHES.map(([label, color]) => swatch(label, color))))
    .child(div().h(1).bg(t.border))
    .child(slider(view.h, "hue", "Hue", hues, view.draft, t))
    .child(slider(view.c, "strength", "Strength", strengths, view.draft, t))
    .child(slider(view.l, "lightness", "Lightness", lights, view.draft, t))
    .child(h_flex().gap(8).items_center()
      .child(div().size(30).flex_none().rounded(8).bg(view.draft).border_1().border_color(t.input))
      .child(h_flex().id("hex-field").w(104).flex_none().h(30).px(8).items_center().rounded(8)
        .border_1().border_color(typedBad ? t.blocked : view.hexFocused ? t.accent : t.input).bg(t.background)
        .child(Input.new(view.hex).w_full().h(28).text_size(12.5).font_family("JetBrains Mono").text_color(t.foreground)))
      .child(button("color-random", "Random", false, (_e, cx) => setDraft(view, randomColor(id, view.draft), cx), "mods/t3-menu/icons/dices.svg"))
      .child(div().flex_1())
      .child(button("color-save", "Save", true, () => save(view.draft))));
}