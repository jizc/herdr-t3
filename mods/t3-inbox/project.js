// A space's mark, as T3 Code's sidebar draws a project (ProjectFavicon): the project's own icon (an image in
// its repo chosen by hand, else a well-known favicon), else a monogram tinted with a color its name picks.
import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, exec, readTextFile, appHome, settings, shared, setShared, spaces, panes, run } from "herdr";
import { createHash } from "crypto";
import * as fs from "fs/promises";
import { KEY } from "./store.js";
import { windowsHere, psQuote, powershell } from "./windows.js";
import { alpha } from "./color.js";
import { prepareSpace } from "./space-arrival.js";

// T3's project colors in its order, each as Tailwind's 400 (dark themes) and 600 (light).
const PALETTE = [
  ["#9ca3af", "#4b5563"], ["#f87171", "#dc2626"], ["#fb923c", "#ea580c"], ["#fbbf24", "#d97706"],
  ["#facc15", "#ca8a04"], ["#a3e635", "#65a30d"], ["#4ade80", "#16a34a"], ["#34d399", "#059669"],
  ["#2dd4bf", "#0d9488"], ["#22d3ee", "#0891b2"], ["#38bdf8", "#0284c7"], ["#60a5fa", "#2563eb"],
  ["#818cf8", "#4f46e5"], ["#a78bfa", "#7c3aed"], ["#c084fc", "#9333ea"], ["#e879f9", "#c026d3"],
  ["#f472b6", "#db2777"], ["#fb7185", "#e11d48"],
];

// The name's first letter or digit, capitalized: one glyph, where T3 spells two (a CJK pair only fits
// squeezed). A name without letters or digits (home's "~") spells nothing.
function monogram(name) {
  const first = name.normalize("NFKC").match(/[\p{L}\p{N}]/u)?.[0];
  return first ? [...first.toUpperCase()][0] : "";
}

// As T3: the name, folded, hashed into the palette, so a name has one color everywhere.
export function monogramColor(name, dark) {
  const seed = name.normalize("NFKC").trim().toLocaleLowerCase("en-US") || "project";
  let i = 0;
  for (const g of seed) i = (i * 31 + g.codePointAt(0)) % PALETTE.length;
  return PALETTE[i][dark ? 0 : 1];
}

function isDark(t) {
  const hex = /^#([0-9a-f]{6})/i.exec(t.background ?? "");
  if (!hex) return true;
  const n = parseInt(hex[1], 16);
  return (n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 128;
}

// Each list panes() gave, indexed once, as a draw asks about every space (tree.js byParent): each tab's first pane with a
// folder, and what every mark of that draw reads alike, the known icons and checkouts and the letters' font. Herdr gives a
// new list each call, so a list never outlives its draw.
const draws = new WeakMap();
function drawOf(ps) {
  let d = draws.get(ps);
  if (!d) {
    d = { first: new Map(), icons: undefined, font: undefined, checkouts: undefined, mains: undefined, due: undefined };
    let i = 0;
    for (const p of ps) { if (p.cwd && !d.first.has(p.tab)) d.first.set(p.tab, { i, cwd: p.cwd }); i++; }
    draws.set(ps, d);
  }
  return d;
}

// `ps`: panes(), read once by the caller's draw (each read copies every pane). `follow`: drawn beside a mod that keeps looking
// (t3-spaces, t3-inbox), so it asks only where no one has answered yet.
// Choices made before the keys took the layout's names, moved once. Derived keys (shown tints, checkouts) are rebuilt.
let migrated = false;
export function migrateKeys() {
  if (migrated) return;
  migrated = true;
  for (const [now, was] of [[KEY.customIcons, "space.customIcons"], [KEY.tint, "space.tint"]]) {
    const old = shared(was);
    if (old && !shared(now)) setShared(now, old);
  }
}

export function projectMark(mod, s, size, t, ps, follow) {
  migrateKeys();
  // In the inbox, a worktree space wears the mark of the space on its main checkout.
  if (s?.id && mod === "mods/t3-inbox") s = mainSpace(s, ps);
  const icon = s && projectIcon(s, ps, follow);
  if (icon) return image(icon).size(size).flex_none().rounded(size / 4);
  const text = monogram(s?.name ?? "");
  // Nothing to spell: T3's plain folder.
  if (!text) return h_flex().size(size).flex_none().items_center().justify_center()
    .child(svg(`${mod}/icons/folder.svg`).size(size).text_color(t.dim));
  const color = monogramColor(s.name, isDark(t));
  // As T3's ProjectMonogram.
  return h_flex().size(size).flex_none().rounded(size / 4).bg(alpha(color, "24")).items_center().justify_center()
    .font_family(fontOf(ps)).font_bold().text_size(size * 8.25 / 16).text_color(color)
    .child(text);
}

// T3's well-known places (ProjectFaviconResolver), less the .icns ones an image here can't be; frontend/public is ours,
// not T3's.
const PLACES = ["favicon.svg", "favicon.ico", "favicon.png", "public/favicon.svg", "public/favicon.ico", "public/favicon.png",
  "web/public/favicon.svg", "web/public/favicon.ico", "web/public/favicon.png", "app/favicon.ico", "app/favicon.png",
  "app/icon.svg", "app/icon.png", "app/icon.ico", "src/favicon.ico", "src/favicon.svg", "src/app/favicon.ico", "src/app/icon.svg",
  "src/app/icon.png", "assets/icon.svg", "assets/icon.png", "assets/logo.svg", "assets/logo.png", ".idea/icon.svg",
  "frontend/public/favicon.svg", "frontend/public/favicon.ico", "frontend/public/favicon.png"];
// Then the pages that may link one.
const PAGES = ["index.html", "public/index.html", "app/routes/__root.tsx", "src/routes/__root.tsx", "app/root.tsx", "src/root.tsx",
  "src/index.html", "web/index.html"];
// Last, below what a page links: Flutter's default.
const FLUTTER_ICON = "web/favicon.png";

const ICON_EXTS = new Set([".svg", ".png", ".ico", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);
const extOf = (path) => {
  const dot = path.lastIndexOf(".");
  return dot > path.lastIndexOf("/") ? path.slice(dot).toLowerCase() : "";
};
// Herdr's exec finds no sh on Windows, so PowerShell works this computer's files there (windows.js).
const local = (on) => !on && windowsHere();

// A folder's repository: its top and whether it's a linked worktree, null outside one. Here it's read from the .git files
// in this process (a git process can take a second on a busy machine, and menus drew without its rows meanwhile); another
// machine's is asked of git there. A worktree's .git is a file naming its git dir, which has a commondir; a submodule's has none.
export async function repoAt(folder, on) {
  if (on) {
    const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"], { cwd: folder, on });
    const lines = (r.stdout ?? "").trim().split(/\r?\n/).map((s) => s.trim());
    if (r.code !== 0 || lines.length !== 2 || !lines[0] || !lines[1]) return null;
    return { top: lines[0], linked: lines[1] !== `${lines[0]}/.git` };
  }
  const read = (path) => readTextFile(path).catch(() => null);
  let dir = String(folder ?? "").replace(/\\/g, "/").replace(/\/+$/, "").replace(/^[a-z]:/, (d) => d.toUpperCase());
  for (let n = 0; dir && n < 64; n++) {
    if (await read(`${dir}/.git/HEAD`)) return { top: dir, linked: false };
    const link = (await read(`${dir}/.git`))?.match(/^gitdir:\s*(.+)$/m)?.[1]?.trim();
    if (link) {
      const gitdir = /^([a-z]:)?\//i.test(link) ? link : `${dir}/${link}`;
      return { top: dir, linked: Boolean(await read(`${gitdir}/commondir`)) };
    }
    const up = dir.replace(/\/[^/]*$/, "");
    if (!up || up === dir) break;
    dir = up;
  }
  return null;
}

// The project a folder is in: its repo's top, as T3's project root, else the folder.
async function rootOf(on, dir) {
  return (await repoAt(dir, on).catch(() => null))?.top || dir;
}

// The first of these paths (in the root) that is a file.
async function first(on, root, paths) {
  if (!paths.length) return null;
  const r = local(on)
    ? await powershell(`foreach ($f in @(${paths.map(psQuote).join(",")})) { if (Test-Path -LiteralPath (Join-Path ${psQuote(root)} $f) -PathType Leaf) { $f; break } }`)
    : await exec("sh", ["-c", 'for f; do [ -f "$f" ] && { printf %s "$f"; exit; }; done', "sh", ...paths], { cwd: root, on });
  return r.stdout.trim() || null;
}

async function readBase64(on, root, path) {
  const r = local(on)
    ? await powershell(`[Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path ${psQuote(root)} ${psQuote(path)})))`)
    : await exec("sh", ["-c", 'base64 < "$1"', "sh", path], { cwd: root, on });
  return r.code === 0 ? r.stdout : null;
}

// An icon, as base64, copied under the app's folder (images show only from there). Named by its content: a
// changed icon is a new file, so nothing keeps showing the old one.
// Herdr's fs.writeFile and createHash take text only: given bytes, they write and hash nothing. So the base64
// is hashed and written as text, then a shell here decodes it into the image.
async function keep(base64, ext) {
  base64 = base64.replace(/\s+/g, "");
  if (!base64) return null;
  const name = `cache/t3-icons/${createHash("sha256").update(base64).digest("hex").slice(0, 16)}${ext}`;
  const file = `${appHome()}/${name}`;
  if (await fs.exists(file)) return name;
  await fs.mkdir(`${appHome()}/cache/t3-icons`, { recursive: true });
  const text = `${file}.b64`;
  await fs.writeFile(text, base64);
  const r = windowsHere()
    ? await powershell(`[IO.File]::WriteAllBytes(${psQuote(file)}, [Convert]::FromBase64String([IO.File]::ReadAllText(${psQuote(text)})))`)
    : await exec("sh", ["-c", 'base64 -d < "$1" > "$2"', "sh", text, file]);
  await fs.unlink(text).catch(() => {});
  if (r.code !== 0) {
    await fs.unlink(file).catch(() => {});
    return null;
  }
  return name;
}

// As T3: an HTML <link rel="icon" href>, else a route's { rel: "icon", href }.
function linkedIcon(source) {
  const html = /<link\b(?=[^>]*\brel=["'](?:icon|shortcut icon)["'])(?=[^>]*\bhref=["']([^"'?#]+))[^>]*>/i.exec(source);
  if (html) return html[1];
  for (const run of source.split("}")) {
    if (!/\brel\s*:\s*["'](?:icon|shortcut icon)["']/i.test(run)) continue;
    const href = /\bhref\s*:\s*["']([^"'?#]+)/i.exec(run);
    if (href) return href[1];
  }
  return null;
}

// Each folder's project top (its repo's, as T3's project root, else the folder) and the first well-known place there,
// NUL-separated: one command for all of them, as each command Herdr starts forks its whole process.
const ICON_SCAN = `for d; do top=$(cd "$d" 2>/dev/null && git --no-optional-locks -c core.fsmonitor=false rev-parse --show-toplevel 2>/dev/null)
  [ -n "$top" ] || top=$d; hit=
  for f in ${PLACES.join(" ")}; do [ -f "$top/$f" ] && { hit=$f; break; }; done
  last=; [ -f "$top/${FLUTTER_ICON}" ] && last=${FLUTTER_ICON}
  printf '%s\\0%s\\0%s\\0' "$top" "$hit" "$last"; done`;

// The icon of the project each folder is in, copied under the app's folder (images show only from there); null if it has
// none, undefined if it couldn't be read. All through exec and readTextFile, so another machine's space works the same.
async function lookUpAll(on, dirs) {
  // This Windows computer has no sh: each folder on its own, through PowerShell.
  if (local(on)) return Promise.all(dirs.map(async (dir) => {
    const root = await rootOf(on, dir);
    return finishLook(on, root, await first(on, root, PLACES), await first(on, root, [FLUTTER_ICON]));
  }).map((p) => p.catch(() => undefined)));
  const out = (await exec("sh", ["-c", ICON_SCAN, "sh", ...dirs], { on })).stdout.split("\0");
  return Promise.all(dirs.map((dir, i) => finishLook(on, out[3 * i] || dir, out[3 * i + 1] || null, out[3 * i + 2] || null)
    .catch(() => undefined)));
}

async function finishLook(on, root, hit, fallback) {
  // An image chosen for the project wins, as T3's project icon setting; gone from the repo, the usual places do.
  const chosen = (shared(KEY.customIcons) ?? {})[JSON.stringify([on, root])];
  const mine = chosen && await first(on, root, [chosen]);
  if (mine) hit = mine;
  for (const page of PAGES) {
    if (hit) break;
    const link = linkedIcon((await readTextFile(`${root}/${page}`, { on })) ?? ""), href = link?.replace(/^\//, "");
    // Inside the folder only, as T3 keeps it.
    if (!href || href.split("/").includes("..")) continue;
    // A page in a subfolder is a Vite root, as T3 has it: a relative href is in that folder, an absolute one in its public/.
    const dir = page.endsWith(".html") && page.includes("/") ? page.slice(0, page.lastIndexOf("/")) : null;
    hit = await first(on, root, [`public/${href}`, href, ...(dir ? [link.startsWith("/") ? `${dir}/public/${href}` : `${dir}/${href}`] : [])]);
  }
  hit ||= fallback;
  if (!hit) return null;
  const ext = extOf(hit);
  if (!ICON_EXTS.has(ext)) return null;
  const base64 = await readBase64(on, root, hit);
  return base64 && keep(base64, ext);
}

// Where a space is now, as t3-spaces has it: its first terminal's live folder, else where it was made.
export function placeOf(s, ps) {
  if (!ps) return s.folder;
  const { first } = drawOf(ps);
  let hit;
  for (const c of s.tabs ?? []) { const f = first.get(c.id); if (f && (!hit || f.i < hit.i)) hit = f; }
  return hit?.cwd || s.folder;
}

// A terminal tab where the space is now, as its mark and folder say: Herdr's tab.new alone starts where the space was made.
export const newTab = (s) => {
  prepareSpace(s.id);
  return run("tab.new", { space: s.id, folder: placeOf(s, panes()) });
};

// Shared KEY.spaceIcons: [machine, folder] -> the copy's path or null, so every mod shows what one found.
// shortcut: folders with an icon that no space uses any more stay listed; prune them if the list ever grows noticeably.
const looked = () => (globalThis.t3ProjectLooked ??= new Map()); // [machine, folder] -> when any copy last looked
const lastIcon = new Map(); // space -> its icon where it last had an answer
// Shared KEY.customIcons as last seen, and how many times it has changed since; each place's count when it last looked.
let chosenStamp = null, chosenEpoch = 0;
const epochOf = new Map();
const iconKey = (s, ps) => JSON.stringify([s.machine ?? null, placeOf(s, ps)]);
const iconsOf = (ps) => (ps ? drawOf(ps).icons ??= shared(KEY.spaceIcons) ?? {} : shared(KEY.spaceIcons) ?? {});
const fontOf = (ps) => (ps ? drawOf(ps).font ??= settings().font_family ?? "JetBrains Mono" : settings().font_family ?? "JetBrains Mono");
function projectIcon(s, ps, follow) {
  const folder = placeOf(s, ps);
  if (!folder) return null;
  const key = iconKey(s, ps), icons = iconsOf(ps), known = icons[key] ?? null;
  if (checking()) return known;
  const seen = looked();
  // A project icon chosen or reset: every place looks again once, followed or not.
  const stamp = JSON.stringify(shared(KEY.customIcons) ?? {});
  if (chosenStamp === null) chosenStamp = stamp;
  else if (stamp !== chosenStamp) { chosenStamp = stamp; chosenEpoch++; }
  if (!epochOf.has(key)) epochOf.set(key, chosenEpoch);
  const rechoose = epochOf.get(key) !== chosenEpoch;
  // As T3's cache: a missing icon is looked for again sooner than a found one.
  const stale = !seen.has(key) || Date.now() - seen.get(key) > (known ? 600000 : 60000);
  if (rechoose || (stale && !(follow && key in icons))) {
    epochOf.set(key, chosenEpoch);
    seen.set(key, Date.now());
    lookLater(s.machine ?? null, key, folder);
  }
  // Until a place new to it answers (a cd), the space keeps the icon it had, not a flash of its letter.
  if (!(key in icons)) return lastIcon.get(s.id) ?? null;
  lastIcon.set(s.id, known);
  return known;
}

// machine -> key -> folder, due since its last scan. One scan at a time on each machine; what comes due meanwhile waits for it.
const iconsDue = new Map(), iconScans = new Set();
function lookLater(on, key, folder) {
  if (!iconsDue.has(on)) iconsDue.set(on, new Map());
  iconsDue.get(on).set(key, folder);
  if (iconScans.has(on)) return;
  iconScans.add(on);
  // After the draw, so the scan takes every place it found due.
  Promise.resolve().then(() => scanIcons(on));
}

async function scanIcons(on) {
  const batch = [...iconsDue.get(on)];
  iconsDue.delete(on);
  try {
    const found = await lookUpAll(on, batch.map(([, folder]) => folder));
    publishIcons(batch.map(([key], i) => [key, found[i]]).filter(([, icon]) => icon !== undefined));
  } catch {} // a machine away, no sh: the next look tries again
  if (iconsDue.has(on)) scanIcons(on);
  else iconScans.delete(on);
}

function publishIcons(found) {
  const all = shared(KEY.spaceIcons) ?? {};
  if (found.every(([key, icon]) => all[key] === icon)) return;
  // Each folder a terminal passes through would otherwise stay listed as having none.
  const ps = panes(), used = new Set(spaces().map((x) => iconKey(x, ps)));
  setShared(KEY.spaceIcons, { ...Object.fromEntries(Object.entries(all).filter(([k, icon]) => icon || used.has(k))), ...Object.fromEntries(found) });
}

// Shared KEY.customIcons: [machine, repo root] -> an image's path in that repo, chosen by hand (the space
// menu's Set icon, or an image from the repo dropped on the space). As T3, an image in the project only.
const ICON_TYPES = [...ICON_EXTS];
export const isIconFile = (path) => ICON_TYPES.includes(extOf(path));

// A space's project and the image chosen for it: { key, root, chosen }.
export async function iconSetting(s, ps) {
  const on = s.machine ?? null;
  const root = await rootOf(on, placeOf(s, ps));
  const key = JSON.stringify([on, root]);
  return { key, root, chosen: (shared(KEY.customIcons) ?? {})[key] ?? null };
}

// A path in the space's repo, relative or absolute. Throws with a message for the person when it isn't an
// image in the repo.
export async function setCustomIcon(s, path, ps) {
  const { key, root } = await iconSetting(s, ps);
  path = path.trim().replace(/^["']|["']$/g, "").replace(/\\/g, "/");
  const top = root.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
  const fold = (p) => (local(s.machine ?? null) ? p.toLowerCase() : p);
  if (/^([a-z]:)?\//i.test(path)) {
    if (!fold(path).startsWith(fold(top))) throw new Error(`Pick an image inside ${root}`);
    path = path.slice(top.length);
  }
  path = path.replace(/^\.\//, "");
  if (!path || path.split("/").includes("..")) throw new Error(`Pick an image inside ${root}`);
  if (!isIconFile(path)) throw new Error(`Not an image: use ${ICON_TYPES.map((x) => x.slice(1).toUpperCase()).join(", ")}`);
  if (!(await first(s.machine ?? null, root, [path]))) throw new Error(`No file ${path} in ${root}`);
  setShared(KEY.customIcons, { ...(shared(KEY.customIcons) ?? {}), [key]: path });
}

// Every image in the space's repo (tracked or new, not ignored), likeliest icons first: a name saying icon, logo,
// favicon or brand, then the shallowest. { root, files }.
const LIKELY = /(^|[\/._-])(favicon|icon|logo|brand|app-?icon)[^\/]*$/i;
export async function repoImages(s, ps) {
  const on = s.machine ?? null;
  const root = await rootOf(on, placeOf(s, ps));
  const r = await exec("git", ["ls-files", "-co", "--exclude-standard", "--", ...ICON_TYPES.map((x) => `:(icase)*${x}`)], { cwd: root, on });
  const files = r.code === 0 ? [...new Set(r.stdout.split("\n").map((f) => f.trim()).filter(Boolean))] : [];
  const depth = (f) => f.split("/").length;
  files.sort((a, b) => (Number(LIKELY.test(b)) - Number(LIKELY.test(a))) || depth(a) - depth(b) || a.length - b.length || a.localeCompare(b));
  return { root, files };
}

// An image in the space's repo, copied to show before it's chosen; null if it can't be read.
export async function previewIcon(s, path, ps) {
  const on = s.machine ?? null;
  const root = await rootOf(on, placeOf(s, ps));
  const base64 = await readBase64(on, root, path);
  return base64 && keep(base64, extOf(path));
}

// Thumbnails for images in the space's repo, as the list shows them: path -> its copy, or null (too big to
// preview, gone). One shell per batch, not per file: a repo can hold hundreds. Copies are named "t" and the
// file's own hash, beside the icons'.
const THUMB_MAX = 2 * 1024 * 1024;
export async function thumbnails(s, paths, ps) {
  const on = s.machine ?? null;
  const root = await rootOf(on, placeOf(s, ps));
  const dir = `${appHome()}/cache/t3-icons`;
  await fs.mkdir(dir, { recursive: true });
  const out = Object.fromEntries(paths.map((p) => [p, null]));
  const take = (stdout) => {
    for (const line of stdout.split("\n")) {
      const [path, name] = line.trim().split("\t");
      if (path in out && name) out[path] = `cache/t3-icons/${name}`;
    }
  };
  if (local(on)) {
    take((await powershell(`$root = ${psQuote(root)}; $dir = ${psQuote(dir)};` +
      ` foreach ($f in @(${paths.map(psQuote).join(",")})) { $p = Join-Path $root $f; $i = Get-Item -LiteralPath $p -ErrorAction SilentlyContinue;` +
      ` if (-not $i -or $i.Length -gt ${THUMB_MAX}) { continue }; $h = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.Substring(0, 16).ToLower();` +
      ` $n = "t$h" + $i.Extension.ToLower(); $d = Join-Path $dir $n; if (-not (Test-Path -LiteralPath $d)) { Copy-Item -LiteralPath $p -Destination $d }; "$f\`t$n" }`)).stdout);
  } else if (!on) {
    take((await exec("sh", ["-c", `dir="$1"; shift; for f; do [ -f "$f" ] && [ "$(wc -c < "$f")" -le ${THUMB_MAX} ] || continue;` +
      ' h=$({ sha256sum "$f" 2>/dev/null || shasum -a 256 "$f"; } | cut -c1-16); e=$(printf %s "${f##*.}" | tr A-Z a-z);' +
      ' [ -f "$dir/t$h.$e" ] || cp "$f" "$dir/t$h.$e"; printf "%s\\t%s\\n" "$f" "t$h.$e"; done', "sh", dir, ...paths], { cwd: root })).stdout);
  } else {
    // Another machine's: its bytes come over as base64, one line each, and are kept here as an icon is.
    const r = await exec("sh", ["-c", `for f; do [ -f "$f" ] && [ "$(wc -c < "$f")" -le ${THUMB_MAX} ] || continue; printf "%s\\t" "$f"; base64 < "$f" | tr -d "\\n"; echo; done`, "sh", ...paths], { cwd: root, on });
    for (const line of r.stdout.split("\n")) {
      const [path, base64] = line.split("\t");
      if (path in out && base64) out[path] = await keep(base64, extOf(path)).catch(() => null);
    }
  }
  return out;
}

// The system's file picker, opened in the space's repo: the chosen file's path, or null. On this computer only.
export const canBrowse = (s) => !s.machine;
export async function browseIcon(s, ps) {
  const root = await rootOf(null, placeOf(s, ps));
  const types = ICON_TYPES.map((x) => `*${x}`).join(";");
  if (windowsHere()) {
    // An owner kept on top, so the picker opens in front of Herdr rather than behind it.
    const r = await powershell(
      "Add-Type -AssemblyName System.Windows.Forms; $o = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false };" +
      ` $d = New-Object System.Windows.Forms.OpenFileDialog -Property @{ Title = 'Choose an icon'; InitialDirectory = ${psQuote(root.replace(/\//g, "\\"))}; Filter = ${psQuote(`Images|${types}`)} };` +
      " if ($d.ShowDialog($o) -eq 'OK') { $d.FileName }", { sta: true });
    return r.stdout.trim() || null;
  }
  const mac = await exec("sh", ["-c", "command -v osascript"]).catch(() => null);
  const r = mac?.code === 0
    ? await exec("osascript", ["-e", `POSIX path of (choose file with prompt "Choose an icon" of type {"public.image"} default location (POSIX file "${root.replace(/"/g, '\\"')}"))`])
    : await exec("zenity", ["--file-selection", "--title=Choose an icon", `--filename=${root}/`, `--file-filter=Images | ${types.replace(/;/g, " ")}`]);
  return r.code === 0 ? r.stdout.trim() || null : null;
}

export async function clearCustomIcon(s, ps) {
  const { key } = await iconSetting(s, ps);
  const { [key]: _, ...rest } = shared(KEY.customIcons) ?? {};
  setShared(KEY.customIcons, rest);
}


// Shared KEY.checkouts: [machine, folder] -> { common, linked } (its repo's .git folder; a worktree's is
// another checkout's), null when not a repo. A worktree space wears the mark of the space on its main checkout,
// as t3-spaces nests it there. Looked up here, not read from t3-spaces: that list may not run while the inbox shows.
const checked = new Map(); // [machine, folder] -> when this copy last looked
function checkout(s, ps) {
  const folder = placeOf(s, ps);
  if (!folder) return null;
  const d = drawOf(ps), key = iconKey(s, ps);
  if (!checked.has(key) || Date.now() - checked.get(key) > 60000) {
    checked.set(key, Date.now());
    lookAfterDraw(d, s.machine ?? null, key, folder);
  }
  d.checkouts ??= shared(KEY.checkouts) ?? {};
  return d.checkouts[key] ?? null;
}

// Herdr cuts a draw off at 50 ms, and starting a process takes some of them: the places a draw found due are looked at after
// it, one git at a time on each machine.
function lookAfterDraw(d, on, key, folder) {
  if (!d.due) {
    d.due = new Map();
    Promise.resolve().then(() => { for (const [machine, places] of d.due) lookAtCheckouts(machine, places); });
  }
  if (!d.due.has(on)) d.due.set(on, new Map());
  d.due.get(on).set(key, folder);
}

async function lookAtCheckouts(on, places) {
  for (const [key, folder] of places) {
    try {
      const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"], { cwd: folder, on });
      const [common, top] = r.stdout.trim().split(/\r?\n/);
      publishCheckout(key, r.code === 0 && common && top ? { common, linked: common !== `${top}/.git` } : null);
    } catch {} // a machine away: the next look tries again
  }
}

function publishCheckout(key, found) {
  const all = shared(KEY.checkouts) ?? {};
  if (JSON.stringify(all[key] ?? null) === JSON.stringify(found)) return;
  // Each folder a space leaves, and each removed worktree, would otherwise stay listed for every draw to read.
  const ps = panes(), used = new Set(spaces().map((s) => iconKey(s, ps)));
  for (const k of checked.keys()) if (!used.has(k)) checked.delete(k);
  setShared(KEY.checkouts, { ...Object.fromEntries(Object.entries(all).filter(([k]) => used.has(k))), [key]: found });
}

// A space's color on its row: a stripe down the left edge and, selected, a border of it. The stripe is the left border of a
// wider box, so it bends with the row's corners: GPUI caps a radius at half the width, and a 3px box can't be rounded.
// The row must be relative(); its content moves STRIPE right, past the stripe.
export const STRIPE = 5;
export function tintRow(el, on, color, radius) {
  if (!color) return el;
  return el.border(1).border_color(alpha(color, on ? "80" : "00"))
    .child(div().absolute().left(2).top(2).bottom(2).w(10).rounded_l(radius - 3).border_l(3).border_color(alpha(color, "b3")));
}

// A space's color (shared KEY.tint, set from the space menu): its own, else (a worktree) its main checkout's.
export function spaceTint(s, ps) {
  const own = shared(KEY.tint) ?? {};
  return s ? own[s.id] ?? own[mainSpace(s, ps).id] ?? null : null;
}

const repoKey = (s, common) => JSON.stringify([s.machine ?? null, common]);
function mainSpace(s, ps) {
  const mine = checkout(s, ps);
  if (!mine?.linked) return s;
  const d = drawOf(ps);
  if (!d.mains) {
    d.mains = new Map(); // each repository's first space on its main checkout
    for (const o of spaces()) {
      const theirs = checkout(o, ps);
      if (theirs && !theirs.linked && !d.mains.has(repoKey(o, theirs.common))) d.mains.set(repoKey(o, theirs.common), o);
    }
  }
  return d.mains.get(repoKey(s, mine.common)) ?? s;
}
