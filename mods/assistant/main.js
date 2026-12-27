// The bell in the tab bar: opens my work assistant, a Claude Code session in its own repo.
import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { nextCommand, props, run, spaces, terminals, theme } from "herdr";
import { plan, running } from "./open.js";
import { glow, tip } from "./tip.js";

const FOLDER = "D:\\GitHub\\jizc\\assistant";

export default class Assistant extends View {
  init(given, cx) {
    this.part = (given ?? props())?.part;
    this.hot = null;
    // The key reaches every shown copy, so one that always shows listens: the tab bar goes away on Home.
    if (this.part === "keys") cx.spawn(async () => { for (;;) if ((await nextCommand()) === "open") this.open(); });
  }

  open() {
    const next = plan(terminals(), Date.now());
    if (next.focus) return run("agent.focus", { terminal: next.focus });
    const session = { name: "Assistant", folder: FOLDER, argv: ["claude"], task: "Good morning" };
    const space = spaces().find((s) => s.id === next.space);
    if (!space) return run("space.new", session);
    run("tab.new", { ...session, space: space.id });
    if (next.close) run("tab.close", { id: next.close, confirmed: true });
  }

  render() {
    if (this.part === "keys") return div();
    const t = theme();
    const status = running(terminals())?.status;
    const waiting = status === "blocked" || status === "done";
    const label = waiting ? "Assistant: has something for you" : "Assistant";
    const id = "assistant-open";
    const button = div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6)
      .text_color(waiting ? t[status] : this.hot === id ? t.foreground : t.dim).hover((s) => s.bg(t.hover))
      .on_hover(glow(this, id))
      .role("button").accessibility_label(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => this.open())
      .child(svg("mods/assistant/icons/bell.svg").size(14));
    return h_flex().size_full().bg(t.chrome).items_center().justify_center()
      .child(tip(this, t, id, label, button, { action: "assistant.open", below: true }));
  }
}
