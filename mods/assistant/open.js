// The assistant's session labels its own terminal `assistant.day` with the day it started (scripts/session-start.mjs in its repo).
const LABEL = "assistant.day";
// Work past midnight still belongs to the evening before, as in the assistant's own workday().
const DAY_STARTS_AT = 5;

const two = (n) => String(n).padStart(2, "0");

export function workday(ms) {
  const at = new Date(ms - DAY_STARTS_AT * 3_600_000);
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

// The assistant that is running now, or null. The label outlives Claude in its shell, so only a terminal that reports a status counts.
export function running(terminals) {
  const own = terminals.filter((t) => t.labels?.[LABEL] && t.state === "live" && t.status);
  return own.sort((a, b) => b.labels[LABEL].localeCompare(a.labels[LABEL]) || b.created_ms - a.created_ms)[0] ?? null;
}

// What opening it does: go to today's session, or start a fresh one. One still working from an earlier day is never ended.
export function plan(terminals, now) {
  const own = running(terminals);
  if (!own) return { start: true };
  if (own.labels[LABEL] >= workday(now) || own.status === "working") return { focus: own.address };
  return { start: true, space: own.labels["herdr.space"], close: own.labels["herdr.tab"] };
}
