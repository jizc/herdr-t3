// What a shell script does elsewhere, done on this Windows computer: Herdr's exec finds no sh (or cp, find, ls) here, so
// PowerShell does it. The one place this layout's mods run PowerShell from. Each stand-in answers as the script it replaces,
// so callers parse one shape. UTF-8 out, so names keep their letters.
import { exec, appHome } from "herdr";

/** This computer is Windows: its paths start with a drive. */
export const windowsHere = () => /^[a-z]:/i.test(appHome());
/** A folder on this computer, and this computer is Windows. */
export const localWindows = (path, on) => !on && /^[a-z]:/i.test(path ?? "");
/** A PowerShell string literal of `text`. */
export const psQuote = (text) => `'${String(text).replace(/'/g, "''")}'`;
/** Runs `command` in PowerShell, UTF-8 out. `opts`: exec's (cwd); `sta`, for a window's own thread (a file picker). */
export const powershell = (command, opts = {}) => exec("powershell", ["-NoProfile", "-NonInteractive", ...(opts.sta ? ["-STA"] : []), "-Command",
  `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${command}`], opts);
// The listings below fail as their scripts do: a folder that's gone is an error, not an empty list.
const psRun = (command, opts = {}) => powershell(`$ErrorActionPreference = 'Stop'; ${command}`, opts);

/** file-listing.js LIST's answer for `dir`: a kind (d or f) and a name, each ended by NUL, .git left out; fails when it's gone. */
export const listFolder = (dir) => psRun(`Get-ChildItem -LiteralPath ${psQuote(dir)} -Force | Where-Object { $_.Name -ne '.git' } | ForEach-Object { [Console]::Out.Write($(if ($_.PSIsContainer) { 'd' } else { 'f' }) + [char]0 + $_.Name + [char]0) }`);

/** model.js IGNORED's answer for `dir`: the entries there Git ignores, NUL-ended, a folder with its slash. Asked as arguments,
 *  200 at a time (a command line's limit): Windows PowerShell's pipe into git adds a byte-order mark that matches nothing. */
export async function ignoredIn(dir) {
  const r = await psRun(`$n = @(Get-ChildItem -LiteralPath ${psQuote(dir)} -Force | Where-Object { $_.Name -ne '.git' } | ForEach-Object { if ($_.PSIsContainer) { $_.Name + '/' } else { $_.Name } }); for ($i = 0; $i -lt $n.Count; $i += 200) { git -c core.quotePath=false check-ignore -- $n[$i..([Math]::Min($i + 199, $n.Count - 1))] }; exit 0`, { cwd: dir });
  return { ...r, stdout: r.stdout.split(/\r?\n/).filter(Boolean).map((p) => `${p}\0`).join("") };
}

/** cp's: the file at `from` copied to `to`. */
export const copyFile = (from, to) => psRun(`Copy-Item -LiteralPath ${psQuote(from)} -Destination ${psQuote(to)} -Force`);

/** find's, outside Git: every file under `root`, its path from there with forward slashes, .git skipped, `max` at most. */
export const listFiles = (root, max) => psRun(`$r = (Resolve-Path -LiteralPath ${psQuote(root)}).Path.TrimEnd([char]92) + [char]92; Get-ChildItem -LiteralPath $r -Recurse -File -Force | ForEach-Object { $_.FullName.Substring($r.Length).Replace([char]92, '/') } | Where-Object { $_ -notmatch '(^|/)[.]git(/|$)' } | Select-Object -First ${max} | ForEach-Object { [Console]::Out.Write($_ + [char]10) }`);

// Git starts in a tenth of PowerShell's time, more so on a busy machine: in a repository, a folder's entries come from it.
const lsFiles = (cwd, args) => exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "ls-files", "-z", ...args, "--", "."], { cwd });

/** LIST's and IGNORED's answers for `dir` together, from three Git reads at once: what's tracked, what's new, what's ignored
 *  (a whole ignored folder as one entry). Outside a repository, or under an ignored folder, PowerShell's listing and no marks. */
export async function listFolderFast(dir, underIgnored = false) {
  const reads = underIgnored ? [] : await Promise.all([[ "-c"], ["-o", "--directory", "--exclude-standard"], ["-o", "-i", "--directory", "--exclude-standard"]]
    .map((args) => lsFiles(dir, args).catch(() => null)));
  if (underIgnored || reads.some((r) => r?.code !== 0)) return { list: await listFolder(dir), ignored: null };
  const kinds = new Map(), ignored = [];
  reads.forEach((r, i) => {
    for (const p of r.stdout.split("\0")) {
      if (!p) continue;
      const at = p.indexOf("/"), name = at < 0 ? p : p.slice(0, at), folder = at >= 0;
      kinds.set(name, kinds.get(name) || folder);
      // Only an entry of this folder is marked, not one somewhere under a folder here.
      if (i === 2 && (at < 0 || at === p.length - 1)) ignored.push(folder ? `${name}/` : name);
    }
  });
  const list = [...kinds].map(([name, folder]) => `${folder ? "d" : "f"}\0${name}\0`).join("");
  return { list: { code: 0, stdout: list, stderr: "" }, ignored: { code: 0, stdout: ignored.map((p) => `${p}\0`).join(""), stderr: "" } };
}

/** `[ -d dir ]`'s: 0 when the folder is there, 1 when not. */
export const folderThere = (dir) => psRun(`if (Test-Path -LiteralPath ${psQuote(dir)} -PathType Container) { exit 0 } else { exit 1 }`);

/** ls's: the folders in `dir`, one per line. */
export const listFolders = (dir) => powershell(`Get-ChildItem -LiteralPath ${psQuote(dir)} -Directory -Name`);
