// The assistant's terminal carries `assistant.day`, the day its session started: the bell writes it, and so does the session's own
// start hook (scripts/session-start.mjs in its repo), as a /clear starts a new day in the same terminal.
export const LABEL = "assistant.day";
// Work past midnight still belongs to the evening before, as in the assistant's own workday().
const DAY_STARTS_AT = 5;
// Claude reports no status until it is up.
const STARTING = 30_000;

const two = (n) => String(n).padStart(2, "0");

export function workday(ms) {
  const at = new Date(ms - DAY_STARTS_AT * 3_600_000);
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

// The assistant that is running now, or null. The label outlives Claude in a terminal Herdr recovered with a shell, so an old one counts only while it reports a status.
export function running(terminals, now) {
  const own = terminals.filter((t) => t.labels?.[LABEL] && t.state === "live" && (t.status || now - t.created_ms < STARTING));
  return own.sort((a, b) => b.labels[LABEL].localeCompare(a.labels[LABEL]) || b.created_ms - a.created_ms)[0] ?? null;
}

// Whether its prompt holds no text, by its screen: the last ❯ and the lines under it, down to the rule. The bird beside it is drawn with
// characters of its own. Anything unclear counts as text.
export function promptIsEmpty(screen) {
  const from = screen.lastIndexOf("❯"), end = screen.indexOf("──", from);
  return from >= 0 && end >= 0 && !screen.slice(from + 1, end).replace(/\u{10EEEE}\p{M}*/gu, "").trim();
}

// Whose turn it is: today's session, or a fresh one in place of what earlier days left. One still working is never ended.
export function plan(terminals, now) {
  const own = running(terminals, now);
  if (own && (own.labels[LABEL] >= workday(now) || own.status === "working")) return { show: own.address };
  return { start: true, end: terminals.filter((t) => t.labels?.[LABEL] && t.state === "live").map((t) => t.address) };
}
