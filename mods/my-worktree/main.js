// New worktree: a new branch from a base you pick, or a pull request to review.
// Props: { space?, folder?, machine?, action?: "new" | "pr", tab?, argv? }. Opened bare (mod.open), it uses the active space.
// Built from Herdr's shipped `worktree` mod; Open and Remove worktree still use that one.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, ScrollHandle } from "gpui-base";
import * as fs from "fs/promises";
import { alpha } from "./color.js";
import { run, props, closeOverlay, theme, spaces, panes, focused, exec, home, appHome, readTextFile, shared, setShared } from "herdr";

// The last base picked per repo (its main checkout), so the next worktree starts from it again.
const BASES = "my-worktree.bases";
const ROW = 28;
const PR_ROW = 48;
// PR authors' GitHub pictures, kept in the app home because image paths resolve there; refetched after a week.
const AVATARS = "cache/my-worktree-avatars";
const AVATARS_FETCHED = "my-worktree.avatars";
const AVATAR_MAX_AGE = 7 * 86_400_000;
const AVATAR = 16;
// gh names an app author app/<slug>; GitHub serves its picture as <slug>[bot].
const avatarName = (author) => author?.is_bot ? `${author.login.replace(/^app\//, "")}[bot]` : author?.login;
const avatarPath = (name) => `${AVATARS}/${name.replace(/[^A-Za-z0-9-]/g, "_")}.png`;

// Where a space is now: its first terminal's live folder, else where it was made.
function place(s, all = panes()) {
  if (!s) return null;
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return all.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || null;
}

// The mod owns this preference; paths belong to the space's machine, not the app.
async function root(userHome) {
  const raw = await readTextFile(`${appHome()}/settings.json`);
  const directory = (raw === null ? {} : JSON.parse(raw))?.worktrees?.directory ?? "~/.herdr/worktrees";
  if (typeof directory !== "string" || !directory.trim()) throw new Error("worktrees.directory must be a non-empty path.");
  let path = directory.replace(/\\/g, "/");
  if (path === "~" || path.startsWith("~/")) path = userHome.replace(/\\/g, "/").replace(/\/$/, "") + path.slice(1);
  if (!path.startsWith("/") && !/^[A-Za-z]:\//.test(path)) throw new Error("worktrees.directory must be an absolute path or start with ~/.");
  return path.replace(/\/+$/, "");
}
// Home as ~ (git says C:/Users/x where Windows says C:\Users\x).
const tilde = (path, userHome) => {
  const [p, h] = [path, userHome].map((s) => s.replace(/\\/g, "/"));
  return p.startsWith(h) ? `~${p.slice(h.length)}` : path;
};
const slug = (branch) => {
  const normalized = branch.normalize("NFC");
  const name = normalized.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "");
  if (name) return name;
  // Hash the original name so symbol-only branches do not share a folder.
  let hash = 2166136261;
  for (const char of normalized) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return `branch-${(hash >>> 0).toString(16).padStart(8, "0")}`;
};
const ago = (s) => {
  const d = Date.now() / 1000 - s;
  return d < 3600 ? `${Math.max(1, Math.round(d / 60))}m` : d < 86400 ? `${Math.round(d / 3600)}h` : d < 86400 * 60 ? `${Math.round(d / 86400)}d` : `${Math.round(d / 86400 / 30)}mo`;
};

// Every checkout of a repo (`git worktree list`), the main one first, then
// the most recently committed: { path, branch, main, at }.
async function checkouts(repo, on) {
  const list = await git(repo.main, ["worktree", "list", "--porcelain"], on);
  if (!list.ok) return [];
  const refs = await git(repo.main, ["for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "refs/heads"], on);
  const when = new Map(refs.out.split("\n").map((l) => l.split("\t")).map(([b, at]) => [b, Number(at) || 0]));
  const out = [];
  for (const block of list.out.split(/\n\n+/)) {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (!path || lines.some((l) => l === "bare" || l.startsWith("prunable"))) continue;
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "") ?? null;
    out.push({ path, branch, main: out.length === 0, at: branch ? (when.get(branch) ?? 0) : 0 });
  }
  return out.sort((a, b) => b.main - a.main || b.at - a.at);
}

// The space showing a checkout: its first terminal is in it (the deepest checkout wins).
function spaceOf(path, all, on, spaceList, paneList) {
  const inside = (p, dir) => p === dir || p.startsWith(dir + "/");
  return spaceList.find((s) => (s.machine ?? null) === (on ?? null) && (() => {
    const at = place(s, paneList)?.replace(/\\/g, "/");
    if (!at || !inside(at, path)) return false;
    return !all.some((c) => c.path !== path && c.path.length > path.length && inside(at, c.path));
  })());
}

async function git(cwd, args, on, timeout) {
  const r = await exec("git", args, { cwd, on, ...(timeout === undefined ? {} : { timeout }) });
  return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? r.stdout ?? "").trim() };
}


// The repo a folder belongs to: its main checkout and name, and whether
// the folder is itself a linked worktree. null outside git.
async function repoOf(folder, on) {
  const top = await git(folder, ["rev-parse", "--show-toplevel"], on);
  const common = await git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"], on);
  if (!top.ok || !common.ok) return null;
  const main = common.out.endsWith("/.git") ? common.out.slice(0, -5) : common.out;
  return { top: top.out, main, name: main.split("/").pop(), linked: main !== top.out };
}

// Local and remote branches, newest commit first: { name, remote, at }.
async function branches(repo, on) {
  const r = await git(repo.main, ["for-each-ref", "--sort=-committerdate", "--format=%(refname)%09%(refname:short)%09%(committerdate:unix)", "refs/heads", "refs/remotes"], on);
  if (!r.ok) return [];
  return r.out.split("\n").filter(Boolean).map((l) => l.split("\t"))
    .filter(([ref]) => !ref.endsWith("/HEAD"))
    .map(([ref, name, at]) => ({ name, remote: ref.startsWith("refs/remotes/"), at: Number(at) || 0 }));
}

export default class MyWorktree extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.mode = ["pr", "existing"].includes(p.action) ? p.action : "new";
    this.on = this.space()?.machine;
    this.userHome = this.on ? null : home();
    this.repo = undefined; // undefined: looking, null: not in git
    this.list = []; // checkouts
    this.bases = [];
    this.base = null;
    this.text = p.branch ?? "";
    this.baseOpen = false;
    this.baseFilter = "";
    this.baseAt = 0;
    this.prs = undefined; // undefined: loading, null: failed
    this.avatars = new Set(); // author names whose picture is on disk
    this.prFilter = "";
    this.prAt = 0;
    this.exFilter = "";
    this.exAt = 0;
    this.busy = false;
    this.error = "";
    this.inputAt = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.baseScroll = ScrollHandle.new();
    this.prScroll = ScrollHandle.new();
    this.exScroll = ScrollHandle.new();
    const field = (name, placeholder, value, submit) => {
      const input = InputState.new({ value, placeholder });
      input.on("change", (_e, cx) => {
        this[name] = input.value();
        this.error = "";
        if (name === "baseFilter") this.baseAt = 0;
        if (name === "prFilter") this.prAt = 0;
        if (name === "exFilter") this.exAt = 0;
        cx.notify();
      });
      input.on("submit", (_e, cx) => submit(cx));
      input.on("focus", (_e, cx) => { this.inputAt = name; cx.notify(); });
      input.on("blur", (_e, cx) => { if (this.inputAt === name) this.inputAt = null; cx.notify(); });
      return input;
    };
    this.branchInput = field("text", "branch name", this.text, (cx) => this.go(cx));
    this.baseInput = field("baseFilter", "filter branches", "", (cx) => this.pickBase(this.shownBases()[this.baseAt], cx));
    this.exInput = field("exFilter", "filter branches", "", (cx) => this.go(cx));
    this.prInput = field("prFilter", "filter by number, title, author or branch", "", (cx) => this.go(cx));
    cx.spawn(async (cx) => {
      try {
        if (this.on) {
          let result;
          try { result = await exec("sh", ["-c", 'printf %s "$HOME"'], { on: this.on }); } catch {}
          if (!result || result.code !== 0 || !result.stdout.trim()) result = await exec("powershell.exe", ["-NoProfile", "-Command", "[Console]::Write($HOME)"], { on: this.on });
          if (result.code !== 0 || !result.stdout.trim()) throw new Error("Could not find the remote home folder.");
          this.userHome = result.stdout.trim().replace(/\\/g, "/");
        }
        this.root = await root(this.userHome);
        this.folder = p.folder || (p.space ? null : focused()?.cwd) || place(this.space()) || this.userHome;
        const repo = await repoOf(this.folder, this.on);
        if (repo) {
          const remotes = (await git(repo.main, ["remote"], this.on)).out.split("\n").filter(Boolean);
          this.remote = remotes.includes("origin") ? "origin" : remotes[0] ?? null;
          this.current = (await git(repo.top, ["rev-parse", "--abbrev-ref", "HEAD"], this.on)).out || null;
          if (this.current === "HEAD") this.current = null;
          const head = this.remote ? await git(repo.main, ["symbolic-ref", "--short", `refs/remotes/${this.remote}/HEAD`], this.on) : { ok: false };
          this.list = await checkouts(repo, this.on);
          this.bases = await branches(repo, this.on);
          const has = (name) => name && this.bases.some((b) => b.name === name);
          this.defaultBase = head.ok ? head.out : [`${this.remote}/main`, `${this.remote}/master`].find(has) ?? null;
          const last = shared(BASES)?.[repo.main];
          this.base = [last, this.defaultBase, this.current].find(has) ?? this.bases[0]?.name ?? null;
        }
        this.repo = repo;
        cx.notify();
        // The inputs mount once loading is done: move the keyboard there now.
        this.handle.focus();
        cx.timer.after(100, () => this.focusMode());
        if (!repo) return;
        if (this.remote) this.fetching = this.fetch(cx);
        await this.loadPrs(cx);
      } catch (error) { this.repo = null; this.error = String(error); cx.notify(); }
    });
  }

  space() {
    const p = props() ?? {};
    const id = p.space ?? (p.folder ? null : spaces().find((s) => s.active)?.id);
    return spaces().find((s) => s.id === id) ?? (p.folder ? { folder: p.folder, machine: p.machine ?? null, name: "" } : undefined);
  }

  close() {
    closeOverlay(props().overlay);
  }

  focusMode() {
    (this.mode === "pr" ? this.prInput : this.mode === "existing" ? this.exInput : this.baseOpen ? this.baseInput : this.branchInput).focus();
  }

  // Fresh remote branches, so a new branch starts from what's on the remote now.
  async fetch(cx) {
    this.fetchBusy = true;
    cx.notify();
    const r = await git(this.repo.main, ["fetch", this.remote, "--prune"], this.on, 120_000).catch(() => ({ ok: false }));
    if (r.ok) this.bases = await branches(this.repo, this.on);
    this.fetchBusy = false;
    cx.notify();
  }

  async loadPrs(cx) {
    this.prs = undefined;
    this.prError = "";
    cx.notify();
    try {
      const r = await exec("gh", ["pr", "list", "--state", "open", "--limit", "100", "--json", "number,title,headRefName,author,isDraft,isCrossRepository,updatedAt"], { cwd: this.repo.top, on: this.on, timeout: 60_000 });
      if (r.code === 0) this.prs = JSON.parse(r.stdout);
      else { this.prs = null; this.prError = (r.stderr || r.stdout || "gh pr list failed.").trim(); }
    } catch (error) { this.prs = null; this.prError = `Couldn't run gh: ${error}`; }
    this.prAt = 0;
    cx.notify();
    if (Array.isArray(this.prs)) await this.loadAvatars(cx);
  }

  async loadAvatars(cx) {
    const names = [...new Set(this.prs.map((pr) => avatarName(pr.author)).filter(Boolean))];
    // A picture on disk shows at once, even one due a refetch: people rarely change theirs.
    await Promise.all(names.map(async (n) => { if (await fs.exists(`${appHome()}/${avatarPath(n)}`).catch(() => false)) this.avatars.add(n); }));
    cx.notify();
    // Shared, not localStorage: Herdr keeps a localStorage per mod and props, and each space opens this with its own props.
    const fetched = shared(AVATARS_FETCHED) ?? {};
    const stale = names.filter((n) => !this.avatars.has(n) || !(Date.now() - (fetched[n] ?? 0) < AVATAR_MAX_AGE));
    if (!stale.length) return;
    const got = {};
    // curl runs here, not on the space's machine: the pictures belong to this app home.
    await Promise.all(stale.map(async (n) => {
      const r = await exec("curl", ["-gsfL", "--max-time", "15", "--create-dirs", "-o", `${appHome()}/${avatarPath(n)}`, `https://avatars.githubusercontent.com/${n}?s=40`], { timeout: 20_000 }).catch(() => null);
      if (r?.code !== 0) return;
      got[n] = Date.now();
      this.avatars.add(n);
    }));
    if (Object.keys(got).length) setShared(AVATARS_FETCHED, { ...(shared(AVATARS_FETCHED) ?? {}), ...got });
    cx.notify();
  }

  avatar(author, t) {
    const name = avatarName(author);
    return this.avatars.has(name) ? image(avatarPath(name)).size(AVATAR).flex_none().rounded_full()
      : div().size(AVATAR).flex_none().rounded_full().bg(t.hover);
  }

  setMode(mode, cx) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.error = "";
    this.focusMode();
    cx.notify();
  }

  toggleBase(cx) {
    this.baseOpen = !this.baseOpen;
    if (this.baseOpen) {
      this.baseFilter = "";
      this.baseInput.set_value("");
      this.baseAt = Math.max(0, this.shownBases().findIndex((b) => b.name === this.base));
      this.baseScroll.scroll_to_item(this.baseAt);
    }
    this.focusMode();
    cx.notify();
  }

  pickBase(b, cx) {
    if (!b) return;
    this.base = b.name;
    this.baseOpen = false;
    this.focusMode();
    cx.notify();
  }

  // The default branch, the current one and the last pick first, then the newest.
  shownBases() {
    const f = this.baseFilter.trim().toLowerCase();
    const rank = (b) => (b.name === this.defaultBase ? 0 : b.name === this.current ? 1 : 2);
    return this.bases.filter((b) => !f || b.name.toLowerCase().includes(f)).sort((a, b) => rank(a) - rank(b) || b.at - a.at);
  }

  // Branches to check out as they are: local ones, and remote ones with no local branch yet (checking one out tracks it).
  shownExisting() {
    const f = this.exFilter.trim().toLowerCase();
    const prefix = this.remote ? `${this.remote}/` : null;
    const local = new Set(this.bases.filter((b) => !b.remote).map((b) => b.name));
    const rows = [];
    for (const b of this.bases) {
      if (!b.remote) rows.push({ name: b.name, local: true, at: b.at });
      else if (prefix && b.name.startsWith(prefix) && !local.has(b.name.slice(prefix.length))) rows.push({ name: b.name.slice(prefix.length), local: false, at: b.at });
    }
    return rows.filter((r) => !f || r.name.toLowerCase().includes(f)).sort((a, b) => b.at - a.at);
  }

  shownPrs() {
    const f = this.prFilter.trim().toLowerCase().replace(/^#/, "");
    return (this.prs ?? []).filter((pr) => !f || `${pr.number} ${pr.title} ${pr.author?.login ?? ""} ${pr.headRefName}`.toLowerCase().includes(f));
  }

  // A fork's PR has no branch here: it gets pr/<number>.
  prBranch(pr) {
    return pr.isCrossRepository ? `pr/${pr.number}` : pr.headRefName;
  }

  // What the typed branch name will do: go to its checkout, check it out, track the remote one, or start a new one.
  plan() {
    const branch = this.text.trim();
    if (!branch) return { kind: "none" };
    const there = this.list.find((c) => c.branch === branch);
    if (there) return { kind: "open", path: there.path };
    if (this.bases.some((b) => !b.remote && b.name === branch)) return { kind: "local" };
    if (this.remote && this.bases.some((b) => b.remote && b.name === `${this.remote}/${branch}`)) return { kind: "track" };
    return { kind: "new" };
  }

  openPath(path) {
    const s = spaceOf(path, this.list, this.on, spaces(), panes());
    if (s) run("space.select", { id: s.id });
    else { const p = props(); run("space.new", { folder: path, machine: this.on ?? "", tab: p.tab, argv: p.argv }); }
  }

  go(cx) {
    if (this.busy || !this.repo) return;
    cx.spawn(async (cx) => this.work(cx));
  }

  async work(cx) {
    if (this.busy || !this.repo) return;
    this.busy = true;
    this.error = "";
    cx.notify();
    try { this.error = this.mode === "pr" ? await this.review(this.shownPrs()[this.prAt]) : this.mode === "existing" ? await this.checkout(this.shownExisting()[this.exAt]) : await this.create(); }
    catch (error) { this.error = String(error); }
    this.busy = false;
    if (!this.error) this.close();
    cx.notify();
  }

  async create() {
    const branch = this.text.trim();
    if (!branch) return "Type a branch name.";
    if (!(await git(this.repo.main, ["check-ref-format", "--branch", branch], this.on)).ok) return `${branch} is not a valid branch name.`;
    // Wait for the fetch: a branch may have arrived on the remote, and the base should be fresh.
    if (this.fetching) await this.fetching;
    const plan = this.plan();
    if (plan.kind === "open") { this.openPath(plan.path); return ""; }
    const path = `${this.root}/${this.repo.name}/${slug(branch)}`;
    let add;
    if (plan.kind === "local") add = ["worktree", "add", path, branch];
    else if (plan.kind === "track") add = ["worktree", "add", "--track", "-b", branch, path, `${this.remote}/${branch}`];
    else {
      if (!this.base) return "Pick a branch to start from.";
      // --no-track: a branch made from origin/develop must not push to develop.
      add = ["worktree", "add", "--no-track", "-b", branch, path, this.base];
    }
    const r = await git(this.repo.top, add, this.on, 600_000);
    if (!r.ok) return r.err || "git worktree add failed.";
    if (plan.kind === "new") setShared(BASES, { ...(shared(BASES) ?? {}), [this.repo.main]: this.base });
    const p = props();
    // Leave spaces unnamed so they follow the checkout folder and nest under the repo.
    run("space.new", { folder: path, machine: this.on ?? "", tab: p.tab, argv: p.argv });
    return "";
  }

  async checkout(row) {
    if (!row) return "Pick a branch.";
    const there = this.list.find((c) => c.branch === row.name);
    if (there) { this.openPath(there.path); return ""; }
    const path = `${this.root}/${this.repo.name}/${slug(row.name)}`;
    const add = row.local ? ["worktree", "add", path, row.name] : ["worktree", "add", "--track", "-b", row.name, path, `${this.remote}/${row.name}`];
    const r = await git(this.repo.top, add, this.on, 600_000);
    if (!r.ok) return r.err || "git worktree add failed.";
    const p = props();
    run("space.new", { folder: path, machine: this.on ?? "", tab: p.tab, argv: p.argv });
    return "";
  }

  async review(pr) {
    if (!pr) return "Pick a pull request.";
    if (!this.remote) return "This repository has no remote.";
    if (this.fetching) await this.fetching;
    const branch = this.prBranch(pr);
    const fork = pr.isCrossRepository;
    const tracking = `refs/remotes/${this.remote}/${branch}`;
    const update = (cwd) => git(cwd, ["merge", "--ff-only", fork ? "FETCH_HEAD" : `${this.remote}/${branch}`], this.on, 120_000);
    const there = this.list.find((c) => c.branch === branch);
    if (there) {
      // Bring it up to date when that's a fast-forward; a checkout with local work stays as it is.
      const f = await git(this.repo.main, ["fetch", this.remote, fork ? `pull/${pr.number}/head` : `+refs/heads/${branch}:${tracking}`], this.on, 120_000);
      if (f.ok) await update(there.path);
      this.openPath(there.path);
      return "";
    }
    const path = `${this.root}/${this.repo.name}/${slug(branch)}`;
    const local = (await git(this.repo.main, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], this.on)).ok;
    const f = await git(this.repo.main, ["fetch", this.remote, fork ? `+pull/${pr.number}/head:refs/heads/${branch}` : `+refs/heads/${branch}:${tracking}`], this.on, 120_000);
    if (!f.ok) return f.err || "git fetch failed.";
    const add = fork || local ? ["worktree", "add", path, branch] : ["worktree", "add", "--track", "-b", branch, path, `${this.remote}/${branch}`];
    const r = await git(this.repo.top, add, this.on, 600_000);
    if (!r.ok) return r.err || "git worktree add failed.";
    if (local && !fork) await update(path);
    const p = props();
    run("space.new", { folder: path, machine: this.on ?? "", tab: p.tab, argv: p.argv });
    return "";
  }

  key(e, cx) {
    if (e.key === "escape") {
      if (!this.baseOpen) return this.close();
      this.baseOpen = false;
      this.focusMode();
      cx.stop_propagation();
      return cx.notify();
    }
    if (e.key !== "down" && e.key !== "up") return;
    const step = (at, n) => (at + (e.key === "down" ? 1 : n - 1)) % n;
    if (this.mode === "pr") {
      const n = this.shownPrs().length;
      if (!n) return;
      this.prAt = step(this.prAt, n);
      this.prScroll.scroll_to_item(this.prAt);
    } else if (this.mode === "existing") {
      const n = this.shownExisting().length;
      if (!n) return;
      this.exAt = step(this.exAt, n);
      this.exScroll.scroll_to_item(this.exAt);
    } else if (this.baseOpen) {
      const n = this.shownBases().length;
      if (!n) return;
      this.baseAt = step(this.baseAt, n);
      this.baseScroll.scroll_to_item(this.baseAt);
    } else return;
    cx.stop_propagation();
    cx.notify();
  }

  // UI parts

  field(input, name, t) {
    return Input.new(input).h(32).px(10).items_center().rounded(6).border(1)
      .border_color(this.inputAt === name ? t.accent : t.input).bg(t.background).text_color(t.foreground);
  }

  label(text, t) {
    return div().text_size(11.5).font_medium().text_color(t.muted).child(text);
  }

  tag(text, color, t) {
    return div().flex_none().px(6).rounded(4).text_size(11).bg(alpha(t.foreground, "0d")).text_color(color).child(text);
  }

  button(id, text, primary, enabled, act) {
    const t = theme();
    return h_flex().id(id).flex_none().h(28).px(12).items_center().justify_center().rounded(6).text_size(12.5).font_medium()
      .role("button").accessibility_label(text)
      .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground))
      .when(!primary, (el) => el.border(1).border_color(t.input).text_color(t.foreground))
      .when(!enabled, (el) => el.opacity(0.45))
      .when(enabled, (el) => el.cursor_pointer().hover((s) => (primary ? s.opacity(0.88) : s.bg(t.hover))).on_click((_e, cx) => act(cx)))
      .child(text);
  }

  modes(t) {
    const seg = (mode, text) => {
      const on = this.mode === mode;
      return div().id(`mode-${mode}`).px(10).py(3).rounded(5).text_size(12).cursor_pointer()
        .role("button").accessibility_label(text)
        .when(on, (el) => el.bg(t.selected).text_color(t.foreground))
        .when(!on, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) => this.setMode(mode, cx))
        .child(text);
    };
    return h_flex().flex_none().p(2).gap(2).rounded(7).bg(t.background).border(1).border_color(t.border)
      .child(seg("new", "New branch")).child(seg("existing", "Existing branch")).child(seg("pr", "Review PR"));
  }

  scrollList(id, rows, height, scroll, empty, t) {
    return div().relative().flex_none().h(height)
      .child(v_flex().id(id).size_full().overflow_y_scroll().track_scroll(scroll).children(rows)
        .when(rows.length === 0, (el) => el.child(div().p(8).text_color(t.dim).child(empty))))
      .child(Scrollbar.vertical(id).absolute().inset_0());
  }

  renderNew(el, t) {
    const plan = this.plan();
    const usesBase = plan.kind === "new" || plan.kind === "none";
    const branch = this.text.trim();
    const note = {
      open: "Already checked out: Open goes to its space.",
      local: "That branch exists: it's checked out as it is.",
      track: `Exists on ${this.remote}: the new branch tracks ${this.remote}/${branch}.`,
    }[plan.kind];
    const baseTag = (name) => (name === this.defaultBase ? "default" : name === this.current ? "current" : "");
    const bases = this.shownBases();
    const baseRow = (b, i) => {
      const on = i === this.baseAt;
      return h_flex().id(`base-${i}`).flex_none().h(ROW).px(8).gap(8).items_center().rounded(5).cursor_pointer()
        .when(on, (el) => el.bg(t.selected))
        .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) => this.pickBase(b, cx))
        .child(div().flex_1().min_w(0).truncate().text_color(b.name === this.base ? t.accent : t.foreground).child(b.name))
        .when(Boolean(baseTag(b.name)), (el) => el.child(this.tag(baseTag(b.name), t.muted, t)))
        .when(b.at > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(ago(b.at))));
    };
    const shownRows = Math.max(1, Math.min(bases.length, 6));
    return el
      .child(v_flex().gap(6).child(this.label("Branch", t)).child(this.field(this.branchInput, "text", t))
        .when(Boolean(note), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(note))))
      .child(v_flex().gap(6).when(!usesBase, (el) => el.opacity(0.45))
        .child(h_flex().gap(6).items_center().child(this.label("From", t))
          .when(Boolean(this.fetchBusy), (el) => el.child(div().text_size(11).text_color(t.dim).frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)).child(div().text_size(11).text_color(t.dim).child(`fetching ${this.remote}…`))))
        .child(h_flex().id("base").h(32).px(10).gap(8).items_center().rounded(6).border(1).cursor_pointer()
          .border_color(this.baseOpen ? t.accent : t.input).bg(t.background)
          .role("button").accessibility_label("Branch to start from")
          .on_click((_e, cx) => this.toggleBase(cx))
          .child(svg("mods/my-worktree/icons/git-branch.svg").size(14).flex_none().text_color(t.muted))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(this.base ?? "no branches"))
          .when(Boolean(this.base && baseTag(this.base)), (el) => el.child(this.tag(baseTag(this.base), t.muted, t)))
          .child(div().flex_none().text_color(t.dim).child(this.baseOpen ? "▴" : "▾")))
        .when(this.baseOpen, (el) => el.child(v_flex().gap(4).p(4).rounded(6).border(1).border_color(t.border).bg(t.background)
          .child(this.field(this.baseInput, "baseFilter", t).h(28).border_color(t.border))
          .child(this.scrollList("base-list", bases.map(baseRow), shownRows * ROW, this.baseScroll, "No matching branches.", t)))))
      .child(div().text_size(11.5).text_color(t.dim).truncate()
        .child(plan.kind === "open" ? tilde(plan.path, this.userHome) : `${tilde(this.root, this.userHome)}/${this.repo.name}/${branch ? slug(branch) : "<branch>"}`));
  }

  renderExisting(el, t) {
    const rows = this.shownExisting();
    const row = (b, i) => {
      const on = i === this.exAt;
      const there = this.list.find((c) => c.branch === b.name);
      return h_flex().id(`ex-${i}`).flex_none().h(ROW + 4).px(10).gap(8).items_center().rounded(6).cursor_pointer()
        .when(on, (el) => el.bg(t.selected))
        .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) => { this.exAt = i; cx.notify(); })
        .child(svg("mods/my-worktree/icons/git-branch.svg").size(13).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(b.name))
        .when(b.name === this.current, (el) => el.child(this.tag("current", t.muted, t)))
        .when(!b.local, (el) => el.child(this.tag(this.remote, t.muted, t)))
        .when(Boolean(there), (el) => el.child(this.tag("checked out", t.accent, t)))
        .when(b.at > 0, (el) => el.child(div().flex_none().w(28).text_size(11).text_color(t.dim).child(ago(b.at))));
    };
    const pick = rows[this.exAt];
    return el
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().child(this.field(this.exInput, "exFilter", t)))
        .when(Boolean(this.fetchBusy), (el) => el.child(div().text_size(11).text_color(t.dim).frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)).child(div().text_size(11).text_color(t.dim).child(`fetching ${this.remote}…`))))
      .child(this.scrollList("ex-list", rows.map(row), 9 * (ROW + 4), this.exScroll, "No matching branches.", t))
      .child(div().text_size(11.5).text_color(t.dim).truncate()
        .child(pick ? (this.list.find((c) => c.branch === pick.name) ? tilde(this.list.find((c) => c.branch === pick.name).path, this.userHome) : `${tilde(this.root, this.userHome)}/${this.repo.name}/${slug(pick.name)}`) : ""));
  }

  renderPr(el, t) {
    const prs = this.shownPrs();
    const all = this.prs ?? [];
    const row = (pr, i) => {
      const on = i === this.prAt;
      const there = this.list.find((c) => c.branch === this.prBranch(pr));
      return v_flex().id(`pr-${pr.number}`).flex_none().h(PR_ROW).px(10).justify_center().rounded(7).cursor_pointer()
        .when(on, (el) => el.bg(t.selected))
        .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) => { this.prAt = i; cx.notify(); })
        .child(h_flex().gap(8).items_center()
          .child(div().flex_none().text_color(t.dim).child(`#${pr.number}`))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(pr.title))
          .when(Boolean(pr.isDraft), (el) => el.child(this.tag("draft", t.muted, t)))
          .when(Boolean(there), (el) => el.child(this.tag("checked out", t.accent, t))))
        .child(h_flex().gap(6).items_center().min_w(0)
          .child(this.avatar(pr.author, t))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim)
            .child(`${pr.author?.login ?? "?"} · ${pr.headRefName}${pr.isCrossRepository ? " (fork)" : ""} · ${ago(Date.parse(pr.updatedAt) / 1000)}`)));
    };
    return el
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().child(this.field(this.prInput, "prFilter", t)))
        .child(this.button("pr-refresh", "Refresh", false, this.prs !== undefined, (cx) => cx.spawn(async (cx) => this.loadPrs(cx)))))
      .when(this.prs === undefined, (el) => el.child(div().text_color(t.muted).child("Loading pull requests…")))
      .when(this.prs === null, (el) => el.child(div().text_color(t.blocked).child(this.prError)))
      .when(Array.isArray(this.prs), (el) => el
        .child(div().text_size(11.5).text_color(t.dim).child(prs.length === all.length ? `${all.length} open` : `${prs.length}/${all.length} open`))
        .child(this.scrollList("pr-list", prs.map(row), 5 * PR_ROW, this.prScroll, "No matching pull requests.", t)));
  }

  render(cx) {
    const t = theme();
    const r = this.repo;
    const pr = this.mode === "pr" ? this.shownPrs()[this.prAt] : null;
    const prThere = pr && this.list.some((c) => c.branch === this.prBranch(pr));
    const plan = this.mode === "new" && r ? this.plan() : null;
    const ex = this.mode === "existing" ? this.shownExisting()[this.exAt] : null;
    const exThere = ex && this.list.some((c) => c.branch === ex.name);
    const ready = Boolean(r) && !this.busy && (this.mode === "pr" ? Boolean(pr) : this.mode === "existing" ? Boolean(ex) : plan?.kind !== "none");
    const action = this.mode === "pr"
      ? pr ? `${prThere ? "Open" : "Review"} #${pr.number}` : "Review"
      : this.mode === "existing" ? (exThere ? "Open" : "Check out")
      : plan?.kind === "open" ? "Open" : "Create";
    return v_flex()
      .id("my-worktree")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .p(16)
      .gap(12)
      .bg(t.popover)
      .text_size(13)
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.foreground).child(`New worktree${r ? ` of ${r.name}` : ""}`))
        .child(this.modes(t)))
      .when(r === undefined, (el) => el.child(div().text_color(t.muted).child("…")))
      .when(r === null && !this.error, (el) => el.child(div().text_color(t.muted).child(`${this.folder ? tilde(this.folder, this.userHome ?? "") : "This folder"} is not in a git repository.`)))
      .when(Boolean(r) && this.mode === "new", (el) => this.renderNew(el, t))
      .when(Boolean(r) && this.mode === "existing", (el) => this.renderExisting(el, t))
      .when(Boolean(r) && this.mode === "pr", (el) => this.renderPr(el, t))
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .child(div().flex_1())
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().text_size(11).text_color(t.dim).child(this.busy ? "" : this.mode === "pr" ? "↑↓ choose · ↵ review · esc cancel" : this.mode === "existing" ? "↑↓ choose · ↵ check out · esc cancel" : this.baseOpen ? "↑↓ choose · ↵ pick · esc back" : "↵ create · esc cancel"))
        .when(this.busy, (el) => el.child(div().text_size(11).text_color(t.dim).frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)).child(div().text_size(11).text_color(t.dim).child("working…")))
        .child(this.button("cancel", "Cancel", false, true, () => this.close()))
        .child(this.button("go", action, true, ready, (cx) => this.go(cx))));
  }
}
