// Claude Code's plan usage at the foot of the sidebar: a bar per limit (5-hour, weekly, and a model's own weekly such as
// Fable's) with its reset time.
// The 5-hour and weekly numbers come with each answer an agent gets: Claude Code hands them to its status line, which keeps
// them in ~/.claude/cache/rate-limits.json. The rest, a model's own numbers, come from the usage endpoint Claude Code's own
// /usage reads, with Claude Code's login from ~/.claude/.credentials.json: only read, never refreshed (that could sign
// Claude Code out) and never stored.
// After the Command Center layout's cc-usage (github.com/digitaltracer/herdr-plugins), which reads the macOS Keychain.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Popup } from "gpui-base";
import { detailsAt, detailsCard, detailsFor, detailsLine } from "./details.js";
import { checking, home, readTextFile, run, theme } from "herdr";

const EVERY = 60 * 60_000, RETRY = 3 * 60_000, MAX_RETRY = 15 * 60_000;
// Undocumented, as seen: a 429's Retry-After counts an hour from the last ask, even a refused one, and Claude Code's own
// usage read fails meanwhile. Herdr's fetch hands over no headers, so wait out the hour, with some slack.
const LIMITED = 70 * 60_000;
// A limit's row: its name, bar and reset line (about 41px) with room around it, so neighbours don't run together.
const ROW = 56, HEAD = 22, PAD = 20;
const clamp = (n) => Math.max(0, Math.min(100, Number(n)));
const ms = (v) => (typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : v ? Date.parse(v) : null);
const clockTime = (at) => new Date(at).toTimeString().slice(0, 5);

// The two limits every model shares: their names in the status line's file, and their windows in minutes.
const SHARED = { "5-hour": { key: "five_hour", minutes: 300 }, Weekly: { key: "seven_day", minutes: 10080 } };
const statusLine = async () => {
  try { return JSON.parse(await readTextFile(`${home()}/.claude/cache/rate-limits.json`)); } catch { return null; }
};

async function token() {
  const text = await readTextFile(`${home()}/.claude/.credentials.json`).catch(() => null);
  if (!text) throw new Error("Claude Code isn't signed in");
  const oauth = JSON.parse(text).claudeAiOauth ?? {};
  if (!oauth.accessToken || (oauth.expiresAt ?? 0) <= Date.now()) throw new Error("Login expired: open Claude Code to renew it");
  return oauth.accessToken;
}

async function usage() {
  const res = await fetch("https://api.anthropic.com/api/oauth/usage", {
    headers: { Authorization: `Bearer ${await token()}`, "anthropic-beta": "oauth-2025-04-20", "User-Agent": "herdr-claude-usage" },
  });
  if (!res.ok) {
    const e = /** @type {Error & { limited?: boolean }} */ (new Error(res.status === 401 ? "Login expired: open Claude Code to renew it"
      : res.status === 429 ? "Rate limited" : `Usage unavailable (${res.status})`));
    e.limited = res.status === 429;
    throw e;
  }
  const u = /** @type {any} */ (await res.json());
  // `limits` lists every window, a model's own weekly one included (kind weekly_scoped, its model's name in scope).
  if (Array.isArray(u.limits)) {
    const order = { session: 0, weekly_all: 1, weekly_scoped: 2 };
    const label = (l) => l.kind === "session" ? "5-hour" : l.kind === "weekly_all" ? "Weekly"
      : `${l.scope?.model?.display_name ?? l.scope?.surface ?? "Scoped"} weekly`;
    // `weekly_scoped_shares`: how many points of the weekly limit each model's use took, by its index in `limits`.
    const parts = (u.weekly_scoped_shares ?? []).map((s) => ({ name: u.limits[s.limit_index]?.scope?.model?.display_name, used: Number(s.used_percent_of_weekly) }))
      .filter((p) => p.name && Number.isFinite(p.used) && p.used > 0);
    return u.limits.filter((l) => l.kind in order && Number.isFinite(Number(l.percent)))
      .sort((a, b) => order[a.kind] - order[b.kind])
      .map((l) => ({ label: label(l), used: clamp(l.percent), resetsAt: ms(l.resets_at), minutes: l.kind === "session" ? 300 : 10080, parts: l.kind === "weekly_all" ? parts : [] }));
  }
  return [["5-hour", u.five_hour], ["Weekly", u.seven_day]]
    .filter(([, w]) => w && Number.isFinite(Number(w.utilization)))
    .map(([label, w]) => ({ label, used: clamp(w.utilization), resetsAt: ms(w.resets_at), minutes: label === "5-hour" ? 300 : 10080 }));
}

// As T3 Code's pace: how much of the window has gone by, and whether use runs ahead of it, more than 5 points either way.
function pace(w) {
  if (!w.resetsAt || !w.minutes) return null;
  const length = w.minutes * 60_000;
  const elapsed = Math.max(0, Math.min(1, (length - (w.resetsAt - Date.now())) / length));
  const gap = w.used - elapsed * 100;
  return { elapsed: elapsed * 100, word: gap > 5 ? "ahead of pace" : gap < -5 ? "under pace" : "on pace", icon: gap > 5 ? "trending-up" : gap < -5 ? "trending-down" : "gauge" };
}

// The hover card's reset line, as T3 Code's: "Resets in 20h 19m · tomorrow at 11:59".
function resetsCard(at) {
  const left = at - Date.now();
  if (left <= 0) return "Resetting now";
  const m = Math.round(left / 60_000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  const span = d ? `${d}d ${h}h` : h ? `${h}h ${mm}m` : `${mm}m`;
  const when = new Date(at), time = when.toTimeString().slice(0, 5), today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const day = when.toDateString() === today.toDateString() ? "today" : when.toDateString() === tomorrow.toDateString() ? "tomorrow"
    : `on ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][when.getDay()]}`;
  return `Resets in ${span} · ${day} at ${time}`;
}

// "resets in 25m", "resets at 14:20" (today), "resets on Mon 02:29" (another day).
function resets(at) {
  if (!at) return "";
  const m = Math.round((at - Date.now()) / 60_000);
  if (m <= 0) return "resetting now";
  if (m < 60) return `resets in ${m}m`;
  const d = new Date(at), time = d.toTimeString().slice(0, 5);
  if (d.toDateString() === new Date().toDateString()) return `resets at ${time}`;
  return `resets on ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${time}`;
}

// The last answer and when it came, kept across reloads (each install restarts the mod): a restart shows the numbers at once
// and asks only when they're due.
const SAVED = "claude-usage.saved";
const saved = () => { try { return JSON.parse(localStorage.getItem(SAVED) ?? "null"); } catch { return null; } };

export default class ClaudeUsage extends View {
  init(_props, cx) {
    const s = saved();
    this.windows = s?.windows ?? [];
    this.error = s?.error ?? null;
    this.limited = Boolean(s?.limited);
    this.failures = s?.failures ?? 0;
    this.last = s?.last ?? 0;
    this.live = null;
    this.busy = false;
    // The hover card's state, as details.js keeps it.
    this.hovered = null;
    this.details = null;
    this.detailsOut = null;
    if (checking()) return;
    this.tick(cx);
    cx.timer.every(60_000, (cx) => this.tick(cx));
  }

  // Each minute: the reset times move on, the status line's numbers are read, and a due fetch goes out.
  tick(cx) {
    cx.spawn(async (cx) => { this.live = await statusLine(); cx.notify(); });
    if (Date.now() >= this.due()) this.load(cx);
  }

  // The limits as last heard of, from the endpoint or the status line. A window that has run out is empty until either says
  // otherwise.
  limits() {
    const shared = Object.entries(SHARED).map(([label, { key, minutes }]) => {
      const asked = this.windows.find((w) => w.label === label), live = this.live?.[key];
      if (!live || (asked?.at ?? 0) >= live.at) return asked;
      const later = live.resetsAt - (asked?.resetsAt ?? 0);
      if (later < -60_000) return asked;
      // Within one window use only grows, and the endpoint may have counted use from elsewhere.
      return later > 60_000 ? { label, minutes, used: clamp(live.used), resetsAt: live.resetsAt, parts: [] }
        : { ...asked, used: Math.max(asked.used, clamp(live.used)) };
    }).filter(Boolean);
    return [...shared, ...this.windows.filter((w) => !(w.label in SHARED))]
      .map((w) => w.resetsAt && w.resetsAt <= Date.now() ? { ...w, used: 0, resetsAt: null, parts: [] } : w);
  }

  // When to ask next. Any failure but a rate limit is retried after 3, 6, 12, then 15 minutes.
  due() {
    if (this.limited) return this.last + LIMITED;
    return this.last + (this.failures ? Math.min(RETRY * 2 ** (this.failures - 1), MAX_RETRY) : EVERY);
  }

  // A click asks again, at most twice a minute and never during a rate limit.
  load(cx, forced = false) {
    const now = Date.now();
    if (this.busy || (forced && now < (this.limited ? this.due() : this.last + 30_000))) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const at = Date.now();
        this.windows = (await usage()).map((w) => ({ ...w, at }));
        this.error = null;
        this.limited = false;
        this.failures = 0;
      } catch (e) {
        // The numbers it had stay up: a failure says so beside them.
        this.failures++;
        this.error = e?.message ?? String(e);
        this.limited = Boolean(e?.limited);
      }
      this.last = Date.now();
      this.busy = false;
      localStorage.setItem(SAVED, JSON.stringify({ windows: this.windows, error: this.error, limited: this.limited, failures: this.failures, last: this.last }));
      cx.notify();
    });
  }

  render(cx) {
    const t = theme();
    // The block fits its rows: a limit that appears or goes resizes it.
    // No title: only a line for an error or the first load, and only while there is one.
    const limits = this.limits();
    const note = this.limited ? `Rate limited: next try at ${clockTime(this.due())}` : this.error ?? (limits.length ? null : "Loading Claude usage…");
    const height = PAD + (note ? HEAD : 0) + limits.length * ROW;
    if (!checking() && height !== this.height) {
      this.height = height;
      cx.spawn(async () => { run("layout.resize", { id: "claude-usage", px: height }); });
    }
    // Name and percentage (what you glance at), the bar, then when it frees up. Amber when ahead of pace (from 70% when
    // there's no pace to go by), red from 90% whatever the pace.
    // The weekly bar leads with each model's share of it, in the accent color, named on the line under it.
    const bar = (w, key) => {
      // Pace: a tick where even spending would be by now, and a word beside the percentage; ahead of it is amber.
      const p = pace(w);
      const ahead = p ? p.word === "ahead of pace" : w.used >= 70;
      const color = w.used >= 90 ? t.blocked : ahead ? t.working : t.muted;
      const parts = (w.parts ?? []).map((p) => ({ ...p, used: Math.min(p.used, w.used) }));
      const rest = Math.max(0, w.used - parts.reduce((n, p) => n + p.used, 0));
      const segments = [...parts.map((p) => ({ used: p.used, color: t.accent })), { used: rest, color }].filter((s) => s.used > 0);
      const fill = segments.length ? segments : [{ used: 2, color }];
      // Hovered, a card as the Inbox's beside the sidebar: what's left, the pace, when it resets.
      const up = this.details === key || this.detailsOut === key;
      const icon = (name, color = t.muted) => svg(`mods/claude-usage/icons/${name}.svg`).size(12).flex_none().text_color(color);
      const card = () => detailsCard(this, t, key, `${w.label}: ${Math.round(100 - w.used)}% left`, [
        p && detailsLine(t, icon(p.icon, p.word === "ahead of pace" ? t.working : t.muted),
          `${p.word[0].toUpperCase()}${p.word.slice(1)} · ${Math.round(100 - p.elapsed)}% of the window left`),
        w.resetsAt && detailsLine(t, icon("clock"), resetsCard(w.resetsAt)),
        ...parts.map((part) => detailsLine(t, div().size(8).mx(2).flex_none().rounded(4).bg(t.accent), `${part.name}: ${Math.round(part.used)}% of the weekly limit`)),
        !this.limited && detailsLine(t, icon("rotate-cw"), "Click to refresh"),
      ]).ml(10);
      const hover = (on, cx) => {
        if (on) { this.hovered = key; detailsFor(this, key, cx); }
        else if (this.hovered === key) { this.hovered = null; detailsFor(this, null, cx); }
        cx.notify();
      };
      // Lit while hovered or while its card is up, as an Inbox row.
      return v_flex().id(key).relative().h(ROW).px(8).rounded(6).justify_center().gap(4)
        .when(up || this.hovered === key, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover))
        .on_hover(hover).on_mouse_move((e) => detailsAt(this, key, e))
        .child(Popup.new(`details-${key}`, div()).absolute().top(-1).right(-1).size(1).when(up, (pop) => pop.content(card())))
        .child(h_flex().justify_between().text_size(11.5)
          .child(div().text_color(t.muted).child(w.label))
          .child(h_flex().gap(6).items_center()
            .when(Boolean(p), (el) => el.child(div().text_size(10.5).text_color(p.word === "ahead of pace" ? t.working : t.dim).child(p.word)))
            .child(div().font_medium().text_color(color === t.muted ? t.foreground : color).child(`${Math.round(w.used)}%`))))
        .child(h_flex().relative().h(5).w_full().rounded(3).bg(t.raised)
          .children(fill.map((s, i) => div().h(5).bg(s.color).w(`${s.used}%`)
            .when(i === 0, (el) => el.rounded_l(3)).when(i === fill.length - 1, (el) => el.rounded_r(3))))
          .when(Boolean(p), (el) => el.child(div().absolute().top(-3).h(11).w(2).ml(-1).rounded(1).bg(t.foreground)
            .left(`${Math.max(1, Math.min(99, p.elapsed))}%`))))
        .child(h_flex().gap(5).items_center().text_size(10.5).text_color(t.dim).min_w(0)
          .children(parts.map((p) => h_flex().gap(4).items_center().flex_none()
            .child(div().size(6).rounded(3).bg(t.accent))
            .child(div().text_color(t.muted).child(`${p.name} ${Math.round(p.used)}%`))
            .child(div().child("·"))))
          .when(Boolean(w.resetsAt), (el) => el.child(div().min_w(0).truncate().child(resets(w.resetsAt)))));
    };
    return v_flex().id("claude-usage").size_full().px(6).py(10).bg(t.chrome).border_t(1).border_color(t.border)
      .role("button").accessibility_label("Refresh Claude usage")
      .on_click((_e, cx) => this.load(cx, true))
      .when(Boolean(note), (el) => el.child(h_flex().h(HEAD).px(8).items_center().min_w(0).text_size(10.5)
        .child(div().min_w(0).truncate().text_color(this.error && !this.limited ? t.blocked : t.dim).child(note))))
      .children(limits.map((w, n) => bar(w, `claude-${n}`)));
  }
}
