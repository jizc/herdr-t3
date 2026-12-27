// My work assistant, a Claude Code session in its own repo: the bell in the tab bar opens it in a panel beside the work.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { checking, focused, hc, nextCommand, notify, panes, props, readTextFile, run, settings, terminals, theme, watchFolder, writeTextFile } from "herdr";
import { LABEL, plan, running, workday } from "./open.js";
import { greeting, isQuestion, items, known, mark, plain } from "./day.js";
import { arrange, dock, docked, fitTop, hasPanel, isFull, isOpen } from "./dock.js";
import { button, ghostButton } from "./button.js";
import { glow, tip } from "./tip.js";

const FOLDER = "D:\\GitHub\\jizc\\assistant";
const PERSON = "Jan Ivar", NAME = "Assistant";
const dayPage = (day) => `${FOLDER}\\Days\\${day}.md`;
const DAY = 86_400_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// A plan line, and the most the plan takes from the conversation before it scrolls.
const LINE = 22, TOP_MAX = 240;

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
      // The key and the bell reach every shown copy, so the one that always shows does the work: the tab bar goes away on Home.
      cx.spawn(async (cx) => { for (;;) await this.handle(await nextCommand(), cx); });
    }
    if ((this.part === "top" || this.part === "side") && !checking()) {
      cx.spawn((cx) => this.read(cx));
      for (const part of ["Days", "Memory"]) cx.spawn(async (cx) => { for (;;) { this.watches[part] = watchFolder(`${FOLDER}\\${part}`); await this.watches[part].catch(() => cx.sleep(10_000)); await this.read(cx); } });
      // The greeting and the day turn with the clock.
      cx.timer.every(60_000, (cx) => { if (this.day !== workday(Date.now())) cx.spawn((cx) => this.read(cx)); else cx.notify(); });
    }
  }

  async close() { for (const watch of Object.values(this.watches)) watch.cancel(); }

  // The bell and its key: open it, go to it, and from inside it, back to the work.
  async handle(command, cx) {
    if (command === "close") return this.leave();
    if (command === "fill") { arrange({ open: true, full: !isFull() }); return this.go(assistant()?.address); }
    if (command !== "open") return;
    const next = plan(terminals(), Date.now());
    if (isOpen() && next.show && focused()?.terminal === next.show) return this.leave();
    this.back = focused()?.pane ?? this.back;
    arrange({ open: true, full: isFull() });
    if (!next.start) return this.go(next.show);
    this.wanted = true;
    const label = `${LABEL}=${workday(Date.now())}`;
    const made = await core(["run", "--bg", "--keep", "--no-parent", "--cwd", FOLDER, "--label", label, "--", "claude", "Good morning"], `Couldn't start ${NAME}`);
    if (!made) return;
    for (const terminal of next.end) run("terminal.kill", { terminal });
    cx.spawn(async (cx) => {
      await cx.sleep(3000);
      if (terminals().some((t) => t.address === made.address && t.state === "live")) return;
      notify({ title: `${NAME} didn't start`, body: (await hc(["read", made.address, "--lines", "3"])).stdout.trim(), level: "error" });
    });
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
  follow(cx) {
    const own = assistant()?.address ?? null, pane = focused()?.pane ?? null;
    if (isFull() && pane && pane !== this.pane) cx.spawn(async () => arrange({ open: true }));
    this.pane = pane;
    if (!own) return;
    if (docked() !== own) {
      if (this.docking || !hasPanel()) return;
      this.docking = true;
      // Whatever came of it, a later draw looks again: another save may have come in between.
      cx.spawn(async () => { await dock(own).catch(() => {}); this.docking = false; });
    } else if (this.wanted) {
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

  async set(item, state, cx) {
    const file = dayPage(this.day), page = await readTextFile(file), next = page && mark(page, item.line, state);
    if (next) await writeTextFile(file, next, page).catch(() => {});
    await this.read(cx);
  }

  async say(item, word, cx) {
    const own = assistant();
    if (own && await core(["send", own.address, `${word}: ${plain(item.text)}`], `Couldn't tell ${NAME}`)) await this.set(item, "going", cx);
  }

  render(cx) {
    const t = theme();
    if (this.part === "keys") { if (!checking()) this.follow(cx); return div(); }
    if (this.part === "button") return this.bell(t);
    if (this.part === "top") return this.top(t);
    return v_flex().id("assistant-side").size_full().bg(t.surface).border_l(1).border_color(t.border).overflow_y_scrollbar().child(this.today(t).px(16).py(12));
  }

  bell(t) {
    const status = assistant()?.status, open = isOpen(), waiting = !open && (status === "blocked" || status === "done");
    const label = waiting ? `${NAME}: has something for you` : NAME, id = "assistant-open";
    const bell = button(t, id, { icon: "mods/assistant/icons/bell.svg", label, on: open, hot: this.hot === id, color: waiting ? t[status] : undefined })
      .on_hover(glow(this, id)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("assistant.open"));
    return h_flex().size_full().bg(t.chrome).items_center().justify_center().child(tip(this, t, id, label, bell, { action: "assistant.open", below: true }));
  }

  // The title row, and under it the plan; filling the window, the plan has a column of its own.
  top(t) {
    const full = isFull(), now = new Date(), boxes = items(this.page).filter((i) => i.state !== "note"), done = boxes.filter((i) => i.state === "done").length;
    const icon = (id, name, label, command) => tip(this, t, id, label, ghostButton(this, t, id, { icon: `mods/assistant/icons/${name}.svg`, label, act: () => run(command) }), { below: true });
    const title = h_flex().h(36).pl(16).pr(8).gap(8).items_center().text_size(12).text_color(t.muted)
      .child(svg("mods/assistant/icons/bell.svg").size(14).flex_none().text_color(t.accent))
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child(`${greeting(now.getHours())}, ${PERSON}`))
      .child(div().flex_1().min_w(0).truncate().child(`${WEEKDAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}`))
      .when(boxes.length > 0, (el) => el.child(div().flex_none().child(`${done} of ${boxes.length} done`)))
      .when(!assistant(), (el) => el.child(button(t, "assistant-start", { text: "Start a session", variant: "primary", act: () => run("assistant.open") })))
      .child(h_flex().gap(4).flex_none()
        .child(icon("assistant-fill", full ? "minimize-2" : "maximize-2", full ? "Beside the work" : "Fill the window", "assistant.fill"))
        .child(icon("assistant-close", "x", "Close", "assistant.close")));
    return v_flex().size_full().bg(t.surface).border_b(1).border_color(t.border).child(v_flex().id("assistant-top-scroll").size_full().overflow_y_scrollbar()
      .child(v_flex().id("assistant-top").flex_none().child(title).when(!full, (el) => el.child(this.today(t).px(16).pb(8)))
        .on_size_change((size, cx) => {
          const px = Math.min(TOP_MAX, Math.ceil(size.height / (Number(settings().zoom) || 1)) + 1);
          if (px !== this.high) { this.high = px; cx.spawn(async () => fitTop(this.at, px)); }
        })));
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
          ? [act("Yes", "outline"), act("No", "outline")] : [act("Start", item === first ? "primary" : "outline")])));
    };
    if (list.length) return v_flex().children(list.map(row));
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