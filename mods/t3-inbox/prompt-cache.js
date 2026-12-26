// How long an agent's prompt cache stays warm: a reply before it runs out reads the conversation from the cache, one after it
// pays to write it all again. Claude Code's status line writes it on the agent's own terminal after each answer, as
// `claude.cache=<expires ms>:<ttl ms>:<tokens>` (docs/internals/storage.md).
export function promptCache(terminal, now) {
  const [expires, ttl, tokens] = (terminal?.labels?.["claude.cache"] ?? "").split(":").map(Number);
  if (!(expires > 0) || !(ttl > 0)) return null;
  // Its last half and last fifth, where the timer in Claude Code's status line (ccstatusline) changes color too.
  const left = (expires - now) / ttl;
  return { expires, tokens: tokens > 0 ? tokens : null, state: left <= 0 ? "cold" : left <= 0.2 ? "ending" : left <= 0.5 ? "cooling" : "warm" };
}
