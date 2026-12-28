// What the assistant's notes say about today, read without asking it: its plan on the day's page, and until that is there, the goal, the ask and what is due.

/** @typedef {{ line: string, text: string, state: "open" | "going" | "done" | "note", archived: boolean }} Item */

const BOX = { " ": "open", "/": "going", x: "done" };
const PLAN = /^## Plan[ \t]*$/m, ARCHIVED = /^### Archived[ \t]*$/;

// Where the plan's lines start and end in the page, or null.
function section(page) {
  const head = PLAN.exec(page ?? "");
  if (!head) return null;
  const from = head.index + head[0].length, next = page.slice(from).search(/^#{1,2} /m);
  return { from, to: next < 0 ? page.length : from + next };
}

/** The plan: `- [ ]` to do, `- [/]` under way, `- [x]` done, and a line with no box is only to know. Under `### Archived` is what the
 * person has put away. @returns {Item[]} */
export function items(page) {
  const at = section(page);
  if (!at) return [];
  let archived = false;
  return page.slice(at.from, at.to).split(/\r?\n/).flatMap((line) => {
    archived ||= ARCHIVED.test(line);
    const m = /^- (?:\[([ xX/])\] )?(\S.*)$/.exec(line);
    return m ? [{ line, text: m[2].trim(), state: m[1] === undefined ? "note" : BOX[m[1].toLowerCase()], archived }] : [];
  });
}

/** The page with that line's box in `state`, or null when the line has changed since it was read. */
export function mark(page, line, state) {
  const at = section(page), box = Object.keys(BOX).find((k) => BOX[k] === state);
  if (!at) return null;
  const n = page.slice(at.from, at.to).split(/\r?\n/).indexOf(line);
  if (n < 0) return null;
  const start = at.from + page.slice(at.from, at.to).split("\n").slice(0, n).join("\n").length + (n ? 1 : 0);
  return page.slice(0, start) + line.replace(/^- \[.\]/, `- [${box}]`) + page.slice(start + line.length);
}

/** The page with that line put away under `### Archived`, or back among the others; null when the line has changed since it was read. */
export function archive(page, line, away) {
  const at = section(page), eol = page?.includes("\r\n") ? "\r\n" : "\n";
  if (!at) return null;
  const lines = page.slice(at.from, at.to).split(/\r?\n/), n = lines.indexOf(line);
  if (n < 0) return null;
  lines.splice(n, 1);
  const head = lines.findIndex((l) => ARCHIVED.test(l)), kept = (some) => some.filter((l) => l.trim());
  const here = kept(head < 0 ? lines : lines.slice(0, head)), put = kept(head < 0 ? [] : lines.slice(head + 1));
  (away ? put : here).push(line);
  const parts = [here, ...(put.length ? [["### Archived"], put] : [])].filter((part) => part.length).map((part) => part.join(eol));
  return page.slice(0, at.from) + eol + eol + parts.join(eol + eol) + eol + (at.to < page.length ? eol : "") + page.slice(at.to);
}

/** The page with every done line put away. */
export const archiveDone = (page) => items(page).filter((i) => i.state === "done" && !i.archived).reduce((now, i) => archive(now, i.line, true) ?? now, page);

/** The words of a line without its links and marks, as it is said to the assistant. */
export const plain = (text) => text.replace(/\[\[([^\]]+)\]\]/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "").trim();
export const isQuestion = (text) => plain(text).endsWith("?");

export const greeting = (hour) => hour >= 5 && hour < 12 ? "Good morning" : hour >= 12 && hour < 18 ? "Good afternoon" : "Good evening";

/** Until there is a plan: the current goal, the first ask, and the reminders due by `today`. @returns {string[]} */
export function known({ goals, asks, reminders }, today) {
  const goal = /^## 1\. (.+)$/m.exec(goals ?? "")?.[1], ask = /^1\. \*\*(.+?)\*\*/m.exec(asks ?? "")?.[1];
  const due = [...(reminders ?? "").matchAll(/^- (\d{4}-\d{2}-\d{2})[^:]*(?::\d{2})?: (.+)$/gm)].filter((m) => m[1] <= today).map((m) => `⏰ ${m[2].split(/\. (?=[A-Z])/)[0]}`);
  return [goal && `🎯 ${goal.trim()}`, ask && `📌 ${ask.replace(/\.$/, "")}`, ...due].filter(Boolean);
}
