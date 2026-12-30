// My work assistant, a Claude Code session in its own repo: the bird in the tab bar opens it in a panel beside the work, or in a window of its own.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { checking, closeOverlay, exec, focused, hc, nextCommand, notify, panes, props, readTextFile, run, setShared, settings, setWindowTitle, shared, terminals, theme, watchFolder, window, writeTextFile } from "herdr";
import { LABEL, plan, promptIsEmpty, running, workday } from "./open.js";
import { archive, archiveDone, greeting, isQuestion, items, known, mark, plain } from "./day.js";
import { arrange, dock, docked, fitTop, hasRoom, isFull, isOpen, topPx } from "./dock.js";
import { inOwnWindow, isApart, otherIsOpen, setApart, showOther, tellOther } from "./apart.js";
import { button, ghostButton } from "./button.js";
import { glow, tip } from "./tip.js";

const FOLDER = "D:\\GitHub\\jizc\\assistant";
const PERSON = "Jan Ivar", NAME = "Solan";
const dayPage = (day) => `${FOLDER}\\Days\\${day}.md`;
const DAY = 86_400_000, NEWS_EVERY = 180_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// A plan line, the title row, and the most the plan takes from the conversation before it scrolls: in the panel, and as a share of
// its own window. Dragging its edge changes that, though the conversation always keeps CHAT_MIN.
const LINE = 22, TITLE = 36, TOP_MAX = 240, TOP_SHARE = 0.4, CHAT_MIN = 200;
// The height the person dragged it to; ALL when they dragged it to its end, so that a longer plan shows whole as well.
const PLAN_PX = "assistant.planPx", ALL = "all";

const zoom = () => Number(settings().zoom) || 1;

const assistant = () => running(terminals(), Date.now());

async function core(args, problem) {
  const [command, ...rest] = args;
  const r = await hc([command, "--json", ...rest]).catch((e) => ({ code: 1, stdout: "", stderr: String(e?.message ?? e) }));
  if (r.code === 0) return JSON.parse(r.stdout);
  let why = r.stderr || r.stdout;
  try { why = JSON.parse(r.stdout).error.message; } catch { /* the plain text says it */ }
  notify({ title: problem, body: why.trim(), level: "error" });
  return null;
}

export default class Assistant extends View {
  init(given, cx) {
    const p = given ?? props();
    this.part = p?.part;
    this.at = p?.at ?? "";
    this.hot = null;
    this.page = null;
    this.notes = [];
    this.left = null;
    this.watches = {};
    if (this.part === "keys") {
      this.back = null;
      this.wanted = false;
      this.docking = false;
      if (inOwnWindow()) setWindowTitle(NAME);
      // Herdr starts with one window: the assistant's own comes back with it.
      else if (isApart() && !checking()) cx.spawn(async () => { if (!(await otherIsOpen())) showOther(); });
      // Keeps what GitHub says of my PRs at hand, for the note the assistant gets with each message (scripts/news.mjs in its repo).
      if (!inOwnWindow() && !checking()) cx.timer.every(NEWS_EVERY, (cx) => { if (assistant()) cx.spawn(async () => { await exec("node", [`${FOLDER}\\scripts\\news.mjs`, "--refresh"]).catch(() => {}); }); });
      // The key and the bird reach every shown copy, so the one that always shows does the work: the tab bar goes away on Home.
      cx.spawn(async (cx) => { for (;;) await this.handle(await nextCommand(), cx); });
    }
    // Its own window hears of every agent, as each Herdr window does; the main one tells about the others.
    this.others = !this.part && Boolean(p?.action?.name?.startsWith("agent."));
    if (this.others) cx.spawn(async () => closeOverlay(p.overlay));
    if (["title", "top", "side"].includes(this.part) && !checking()) {
      cx.spawn((cx) => this.read(cx));
      for (const part of ["Days", "Memory"]) cx.spawn(async (cx) => { for (;;) { this.watches[part] = watchFolder(`${FOLDER}\\${part}`); await this.watches[part].catch(() => cx.sleep(10_000)); await this.read(cx); } });
      // The greeting and the day turn with the clock.
      cx.timer.every(60_000, (cx) => { if (this.day !== workday(Date.now())) cx.spawn((cx) => this.read(cx)); else cx.notify(); });
    }
  }

  async close() { for (const watch of Object.values(this.watches)) watch.cancel(); }

  // The bird and its key: open it, go to it, and from inside it, back to the work.
  async handle(command, cx) {
    if (command === "close") return this.leave();
    if (command === "fill") { arrange({ open: true, full: !isFull() }); return this.go(assistant()?.address); }
    if (command === "apart") { setApart(true); arrange({ open: false }); return showOther(); }
    if (command === "beside") return this.beside();
    // From a thread's menu, with the thread's address.
    if (command.startsWith("ask:")) {
      // Only the window that shows its terminal can type there.
      if (isApart() && await tellOther(`assistant.${command}`)) return showOther();
      const to = await this.show(cx);
      if (to) cx.spawn((cx) => this.type(to, command.slice(4), cx));
      return;
    }
    if (command === "morning") { cx.spawn((cx) => this.morning(cx)); return; }
    if (command !== "open") return;
    const { show } = plan(terminals(), Date.now());
    if (show && inOwnWindow()) return showOther();
    if (show && !isApart() && isOpen() && focused()?.terminal === show) return this.leave();
    await this.show(cx);
  }

  // Brings it to view where it lives, with a fresh session when the day has none. Its terminal's address, or null when it couldn't start.
  async show(cx) {
    const next = plan(terminals(), Date.now());
    if (isApart()) showOther();
    else if (inOwnWindow()) this.go(next.show);
    else {
      this.back = focused()?.pane ?? this.back;
      arrange({ open: true, full: isFull() });
      if (next.show) this.go(next.show);
      else this.wanted = true;
    }
    return next.show ?? this.start(next.end, cx);
  }

  // Windows says so at every unlock (scripts/morning.ps1 in the assistant's repo). The day's first one starts its session, so that the
  // brief is on its way before anyone rings. Nothing opens, comes forward or takes the keyboard.
  async morning(cx) {
    if (inOwnWindow() || plan(terminals(), Date.now()).show) return;
    // A PC that has just woken may not be online yet, and Claude would start without Linear, Slack and Sentry.
    const online = () => exec("curl", ["-sI", "--max-time", "3", "https://api.anthropic.com"]).then((r) => r.code === 0, () => false);
    for (let tries = 0; tries < 30 && !(await online()); tries++) await cx.sleep(2000);
    const next = plan(terminals(), Date.now());
    if (!next.show) await this.start(next.end, cx);
  }

  // One at a time: an unlock and a ring together get the same session.
  start(end, cx) { return this.starting ??= this.begin(end, cx).finally(() => { this.starting = null; }); }

  async begin(end, cx) {
    const label = `${LABEL}=${workday(Date.now())}`;
    const made = await core(["run", "--bg", "--keep", "--no-parent", "--cwd", FOLDER, "--label", label, "--", "claude", "Good morning"], `Couldn't start ${NAME}`);
    if (!made) return null;
    // Until Herdr lists it, plan() would start another.
    for (let tries = 0; tries < 50 && !terminals().some((t) => t.address === made.address); tries++) await cx.sleep(100);
    for (const terminal of end) run("terminal.kill", { terminal });
    cx.spawn(async (cx) => {
      await cx.sleep(3000);
      if (terminals().some((t) => t.address === made.address && t.state === "live")) return;
      notify({ title: `${NAME} didn't start`, body: (await hc(["read", made.address, "--lines", "3"])).stdout.trim(), level: "error" });
    });
    return made.address;
  }

  // Puts words in its prompt, after what is there, for the person to go on from. A question it has open would take the keys for an
  // answer, and a session that is starting would lose them, so this waits both out.
  // They go the way the person's own typing does, once its terminal has the keyboard: `hc keys` first waits for some 3 s without input,
  // and what they last typed there counts. It is for a terminal this window doesn't show, or that lost the keyboard meanwhile.
  async type(address, words, cx) {
    const press = (...keys) => { for (const key of keys) run("terminal.send_key", { keys: key, terminal: address }); };
    const empty = async () => promptIsEmpty((await hc(["read", address, "--lines", "0"]).catch(() => null))?.stdout ?? "");
    for (let missing = 0, unseen = 0; missing < 120; await cx.sleep(50)) {
      const to = terminals().find((t) => t.address === address && t.state === "live");
      if (!to) missing++;
      else if (!to.status || to.status === "blocked") continue;
      else if (focused()?.terminal === address) {
        if (!(await empty())) {
          // Claude's grey suggestion reads as text, and goes at the first key.
          press("space");
          await cx.sleep(150);
          if (!(await empty())) return press(...words, "space");
          press("backspace");
        }
        return press(...words, "space", "-", ">", "space");
      }
      else if (isApart() || ++unseen > 20) return core(["keys", address, ...(await empty() ? [] : ["space"]), ...words, "space"], `Couldn't tell ${NAME}`);
    }
  }

  // Out of its own window and back into the panel, which only the main window can open.
  async beside() {
    if (!inOwnWindow()) { setApart(false); arrange({ open: true }); return this.go(assistant()?.address); }
    if (await tellOther("assistant.beside")) return run("window.close");
    notify({ title: "The main Herdr window isn't open", body: `Open it, then move ${NAME} back.`, level: "error" });
  }

  // Its terminal takes the keyboard once it is docked; until then draw() keeps the wish.
  go(address) {
    if (!address) return;
    if (docked() === address) run("pane.focus", { terminal: address });
    else this.wanted = true;
  }

  leave() {
    arrange({ open: false });
    if (panes().some((p) => p.pane === this.back)) run("pane.focus", { pane: this.back });
  }

  // Keeps the panel true to what runs: whichever terminal is the assistant is the one docked, and going to other work makes room for it.
  // One window docks it at a time, as a terminal has one size.
  follow(cx) {
    const apart = isApart(), own = apart ? null : assistant()?.address ?? null, pane = focused()?.pane ?? null;
    if (isFull() && pane && pane !== this.pane) cx.spawn(async () => arrange({ open: true }));
    this.pane = pane;
    if (!own && !apart) return;
    if (docked() !== own) {
      if (this.docking || !hasRoom()) return;
      this.docking = true;
      this.wanted ||= inOwnWindow();
      // Whatever came of it, a later draw looks again: another save may have come in between.
      cx.spawn(async () => { await dock(own).catch(() => {}); this.docking = false; });
    } else if (own && this.wanted) {
      this.wanted = false;
      cx.spawn(async () => run("pane.focus", { terminal: own }));
    }
  }

  async read(cx) {
    this.day = workday(Date.now());
    const [page, goals, asks, reminders] = await Promise.all([dayPage(this.day), ...["Goals", "Asks", "Reminders"].map((name) => `${FOLDER}\\Memory\\${name}.md`)]
      .map((file) => readTextFile(file).catch(() => null)));
    this.page = page;
    this.notes = known({ goals, asks, reminders }, this.day);
    this.left = items(page).length ? null : await this.before();
    this.light(cx);
    cx.notify();
  }

  // What the last plan left open, from the days before.
  async before() {
    for (let back = 1; back <= 14; back++) {
      const at = Date.now() - back * DAY, open = items(await readTextFile(dayPage(workday(at))).catch(() => null)).filter((i) => i.state === "open" || i.state === "going");
      if (open.length) return { day: WEEKDAYS[new Date(at).getDay()], open };
    }
    return null;
  }

  // One change to the day's page as it is now: `edit` gives null when the line has changed since.
  async change(edit, cx) {
    const file = dayPage(this.day), page = await readTextFile(file), next = page && edit(page);
    if (next) await writeTextFile(file, next, page).catch(() => {});
    await this.read(cx);
  }

  // A box unticked in the archive is work again, so its line goes back too.
  set(item, state, cx) {
    return this.change((page) => { const back = item.archived ? archive(page, item.line, false) : page; return back && mark(back, item.line, state); }, cx);
  }

  // Putting away what is done is the person's own act: the count it goes to lights up for a moment, whichever copy they pressed in.
  light(cx) {
    const put = items(this.page).filter((i) => i.archived).length, more = put > (this.put ?? put);
    this.put = put;
    if (!more) return;
    this.lit = true;
    cx.timer.after(700, (cx) => { this.lit = false; cx.notify(); });
  }

  async say(item, word, cx) {
    const own = assistant();
    if (own && await core(["send", own.address, `${word}: ${plain(item.text)}`], `Couldn't tell ${NAME}`)) await this.set(item, "going", cx);
  }

  render(cx) {
    const t = theme();
    if (!this.part) return this.others ? div() : this.notice(t);
    if (this.part === "keys") { if (!checking()) this.follow(cx); return div(); }
    if (this.part === "button") return this.bird(t);
    if (this.part === "title") return this.title(t);
    if (this.part === "top") return this.top(t, cx);
    return v_flex().id("assistant-side").size_full().bg(t.surface).border_l(1).border_color(t.border).overflow_y_scrollbar().child(this.today(t).px(16).py(12));
  }

  bird(t) {
    // What it finished shows in its own window, which only that window knows was seen.
    const status = assistant()?.status, open = isOpen(), waiting = !open && (status === "blocked" || (status === "done" && !isApart()));
    const label = waiting ? `${NAME}: has something for you` : NAME, id = "assistant-open";
    const bird = button(t, id, { icon: "mods/assistant/icons/bird.svg", label, on: open, hot: this.hot === id, color: waiting ? t[status] : undefined })
      .on_hover(glow(this, id)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("assistant.open"));
    return h_flex().size_full().bg(t.chrome).items_center().justify_center().child(tip(this, t, id, label, bird, { action: "assistant.open", below: true }));
  }

  // Who, when and how far; in its own window also the title bar.
  title(t) {
    const own = inOwnWindow(), full = isFull(), now = new Date(), boxes = items(this.page).filter((i) => i.state !== "note"), done = boxes.filter((i) => i.state === "done").length;
    const icon = (id, name, label, command) => tip(this, t, id, label, ghostButton(this, t, id, { icon: `mods/assistant/icons/${name}.svg`, label, act: () => run(command) }), { below: true });
    return h_flex().w_full().h(TITLE).pl(16).pr(own ? 0 : 8).gap(8).items_center().text_size(12).text_color(t.muted)
      .child(svg("mods/assistant/icons/bird.svg").size(14).flex_none().text_color(t.accent))
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child(NAME))
      .child(div().flex_1().min_w(0).truncate().child(`${greeting(now.getHours())}, ${PERSON} · ${WEEKDAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}`))
      .when(boxes.length > 0, (el) => el.child(div().flex_none().child(`${done} of ${boxes.length} done`)))
      .when(boxes.some((i) => i.state === "done" && !i.archived), (el) => el.child(tip(this, t, "assistant-archive", "Archive all done", ghostButton(this, t, "assistant-archive",
        { icon: "mods/assistant/icons/archive.svg", label: "Archive all done", size: "micro", act: (cx) => cx.spawn((cx) => this.change(archiveDone, cx)) }), { below: true })))
      .when(Boolean(plan(terminals(), Date.now()).start), (el) => el.child(button(t, "assistant-start", { text: "Start a session", variant: "primary", act: () => run("assistant.open") })
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())))
      .when(own, (el) => el.bg(t.surface).child(icon("assistant-beside", "panel-right", "Beside the work", "assistant.beside")).child(this.caption(t)))
      .when(!own, (el) => el.child(h_flex().gap(4).flex_none()
        .child(icon("assistant-apart", "square-arrow-out-up-right", "In its own window", "assistant.apart"))
        .child(icon("assistant-fill", full ? "minimize-2" : "maximize-2", full ? "Beside the work" : "Fill the window", "assistant.fill"))
        .child(icon("assistant-close", "x", "Close", "assistant.close"))));
  }

  // Windows' own caption buttons, as t3-tabs draws them: 46 screen px wide whatever the zoom, and Close turns red.
  caption(t) {
    const z = zoom(), big = window()?.maximized;
    const one = (id, name, label, command) => {
      const close = id === "window-close";
      return tip(this, t, id, label, div().id(id).w(46 / z).h(TITLE).flex_none().flex().items_center().justify_center()
        .text_color(close && this.hot === id ? "#ffffff" : t.foreground).hover((s) => s.bg(close ? "#c42b1c" : t.hover)).on_hover(glow(this, id))
        .role("button").accessibility_label(label).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run(command))
        .child(svg(`mods/assistant/icons/${name}.svg`).size(16 / z)), { below: true });
    };
    return h_flex().flex_none().child(one("window-minimize", "win-min", "Minimize", "window.minimize"))
      .child(one("window-maximize", big ? "win-restore" : "win-max", big ? "Restore" : "Maximize", "window.maximize"))
      .child(one("window-close", "win-close", "Close", "window.close"));
  }

  // The title row, and under it the plan; filling the window, the plan has a column of its own.
  top(t, cx) {
    this.fit(cx);
    const full = isFull(), hot = this.hot === "assistant-edge" || Boolean(this.drag);
    // The pointer's positions are zoomed px. A release outside the window brings none: the next move without a button ends the drag.
    return v_flex().id("assistant-top").relative().size_full().bg(t.surface).border_b(1).border_color(hot ? t.accent : t.border)
      .when(Boolean(this.drag), (el) => el.cursor_row_resize())
      .on_window_mouse_move((e, cx) => {
        if (!this.drag) return;
        if (e.pressed_button !== "left") return this.drop(cx);
        this.drag.px = Math.round(Math.min(this.holds, this.room(), Math.max(this.least(), this.drag.from + (e.position.y - this.drag.y) / zoom())));
        cx.notify();
      })
      .on_window_mouse_up("left", (_e, cx) => this.drop(cx))
      .when(!inOwnWindow(), (el) => el.child(this.title(t).flex_none()))
      .child(v_flex().id("assistant-top-scroll").flex_1().min_h(0).overflow_y_scrollbar()
        .child(v_flex().id("assistant-plan").flex_none().when(!full, (el) => el.child(this.today(t).px(16).pb(8)))
          .on_size_change((size, cx) => { this.holds = Math.ceil(size.height / zoom()) + 1 + (inOwnWindow() ? 0 : TITLE); this.fit(cx); })))
      .when(!full, (el) => el.child(div().id("assistant-edge").absolute().left(0).right(0).bottom(0).h(6).cursor_row_resize().on_hover(glow(this, "assistant-edge"))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); const from = topPx(this.at); this.drag = { y: e.position.y, from, px: from }; cx.notify(); })));
  }

  room() { return Math.round(globalThis.window.viewport_size().height / zoom()) - CHAT_MIN; }
  least() { return 2 * LINE + (inOwnWindow() ? 0 : TITLE); }

  drop(cx) {
    if (!this.drag) return;
    const { from, px } = this.drag;
    this.drag = null;
    if (px !== from) setShared(PLAN_PX, px >= this.holds ? ALL : px);
    cx.notify();
  }

  fit(cx) {
    if (!this.holds) return;
    const own = shared(PLAN_PX), most = own === ALL ? Infinity : own ?? (inOwnWindow() ? Math.round((this.room() + CHAT_MIN) * TOP_SHARE) : TOP_MAX);
    const px = this.drag?.px ?? Math.min(this.holds, this.room(), most);
    if (px !== topPx(this.at)) cx.spawn(async () => fitTop(this.at, px));
  }

  // The layout of its own window names this mod for notifications: what remains after init() is about the assistant or Herdr itself.
  notice(t) {
    const p = props() ?? {};
    return h_flex().id("assistant-notice").size_full().px(16).gap(12).items_center().bg(t.popover).cursor_pointer().on_click(() => closeOverlay(p.overlay))
      .child(div().size(8).rounded(4).flex_none().bg(p.level === "error" ? t.blocked : t.accent))
      .child(v_flex().flex_1().min_w(0).child(div().truncate().text_size(13).font_semibold().text_color(t.foreground).child(p.title ?? ""))
        .when(Boolean(p.body), (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(p.body))));
  }

  today(t) {
    const own = assistant(), list = items(this.page), first = list.find((i) => i.state === "open");
    const line = (id) => h_flex().id(id).min_h(LINE).gap(8).items_center();
    const words = (id, text, color) => div().flex_1().min_w(0).child(TextView.markdown(id, text).scrollable(false).text_size(13).text_color(color));
    const row = (item, n) => {
      const id = `plan-${n}`, quiet = item.state === "done" || item.state === "note";
      const act = (word, variant) => button(t, `${id}-${word}`, { text: word, size: "micro", variant, act: (cx) => cx.spawn((cx) => this.say(item, word, cx)) });
      return line(id).child(item.state === "note" ? div().size(14).flex_none() : this.box(t, id, item))
        .child(words(`${id}-text`, item.text, quiet ? t.muted : t.foreground).when(item.state === "done", (el) => el.opacity(0.7)))
        .when(Boolean(own) && item.state === "open", (el) => el.child(h_flex().gap(4).flex_none().children(isQuestion(item.text)
          ? [act("Yes", "outline"), act("No", "outline")] : [act("Start", item === first ? "primary" : "outline")])))
        .when(item.state === "done", (el) => {
          const away = !item.archived, label = away ? "Archive" : "Restore", bid = `${id}-archive`;
          return el.child(tip(this, t, bid, label, ghostButton(this, t, bid, { icon: `mods/assistant/icons/${away ? "archive" : "archive-restore"}.svg`, label: `${label}: ${plain(item.text)}`,
            size: "micro", act: (cx) => cx.spawn((cx) => this.change((page) => archive(page, item.line, away), cx)) }), { below: true }));
        });
    };
    if (list.length) {
      const rows = list.map((item, n) => ({ item, n })), put = rows.filter(({ item }) => item.archived), color = this.lit ? t.done : this.hot === "plan-archive" ? t.foreground : t.muted;
      return v_flex().children(rows.filter(({ item }) => !item.archived).map(({ item, n }) => row(item, n)))
        .when(put.length > 0, (el) => el.child(line("plan-archive").cursor_pointer().text_size(12).text_color(color).on_hover(glow(this, "plan-archive"))
          .role("button").accessibility_label(`${this.unfolded ? "Hide" : "Show"} what is archived`).on_click((_e, cx) => { this.unfolded = !this.unfolded; cx.notify(); })
          .child(svg(`mods/assistant/icons/chevron-${this.unfolded ? "down" : "right"}.svg`).size(14).flex_none().text_color(color)).child(`${put.length} archived`))
          .children(this.unfolded ? put.map(({ item, n }) => row(item, n)) : []));
    }
    const before = this.left?.open ?? [];
    return v_flex().children(this.notes.map((text, n) => line(`note-${n}`).child(words(`note-${n}-text`, text, t.foreground))))
      .when(before.length > 0, (el) => el.child(line("left").text_size(12).text_color(t.muted).child(`Left from ${this.left.day}`))
        .children(before.map((item, n) => line(`left-${n}`).child(words(`left-${n}-text`, item.text, t.muted)))));
  }

  // Ticking is the person's own word; a box under way is with the assistant.
  box(t, id, item) {
    const done = item.state === "done", label = done ? "Not done after all" : "Done", hot = this.hot === `${id}-box`;
    return h_flex().id(`${id}-box`).size(14).flex_none().rounded(4).items_center().justify_center().cursor_pointer()
      .role("check_box").accessibility_label(`${label}: ${plain(item.text)}`)
      .when(done, (el) => el.bg(t.done)).when(!done && item.state !== "going", (el) => el.border_1().border_color(hot ? t.foreground : t.dim))
      .on_hover(glow(this, `${id}-box`)).on_click((_e, cx) => cx.spawn((cx) => this.set(item, done ? "open" : "done", cx)))
      .when(done, (el) => el.child(svg("mods/assistant/icons/check.svg").size(10).text_color(t.background)))
      .when(item.state === "going", (el) => el.child(svg("mods/assistant/icons/circle-dashed.svg").size(14).text_color(hot ? t.foreground : t.working)));
  }
}