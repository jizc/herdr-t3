import { checking, exec, notify, window } from "herdr";

// A branch's pull request, as gh finds it. Kept for this run in globalThis, which every mod shares, so the Inbox's cards and
// the menu's View on GitHub ask gh once per place and branch every PULL_FRESH ms (PULL_NONE while it has none). Each command a mod starts forks the whole app,
// so the Inbox looks one at a time. A pull is { number, url, state, draft, review }; null is none, or gh couldn't say (not installed, not GitHub).
const PULL_FRESH = 5 * 60_000, PULL_NONE = 60_000, PULL_TIMEOUT = 20_000;
// A mod reload strands a look under way: its promise never settles. Past this, it's given up on.
const PULL_STRANDED = PULL_TIMEOUT + 10_000;
const pullStore = () => (globalThis.t3Pulls ??= new Map());
const pullKey = ({ machine, cwd, branch }) => JSON.stringify([machine ?? null, cwd, branch]);
const pullWanted = (place) => Boolean(place?.branch && place.cwd) && !checking();

// Where a pull stands, as its link's colour says it: merged, closed, draft, approved, changes (requested) or review (waiting).
export function pullStage(pull) {
  if (pull.state === "MERGED") return "merged";
  if (pull.state === "CLOSED") return "closed";
  if (pull.draft) return "draft";
  return pull.review === "APPROVED" ? "approved" : pull.review === "CHANGES_REQUESTED" ? "changes" : "review";
}

// An open pull from this repository over a closed or merged one; a fork's branch of the same name is someone else's.
export function pickPull(list) {
  const own = list.filter((p) => !p.isCrossRepository);
  const p = own.find((x) => x.state === "OPEN") ?? own[0];
  return p ? { number: p.number, url: p.url, state: p.state, draft: Boolean(p.isDraft), review: p.reviewDecision || null } : null;
}

async function lookPull({ machine, cwd, branch }) {
  const r = await exec("gh", ["pr", "list", "--head", branch, "--state", "all", "--limit", "10", "--json", "number,url,state,isDraft,reviewDecision,isCrossRepository"],
    { cwd, on: machine ?? null, timeout: PULL_TIMEOUT });
  return r.code === 0 ? pickPull(JSON.parse(r.stdout)) : null;
}

// What's known now, without asking: undefined until a look has landed.
export function knownPull(place) {
  return pullWanted(place) ? pullStore().get(pullKey(place))?.pull : undefined;
}

const pullAsking = (e) => Boolean(e?.asking) && Date.now() - e.since < PULL_STRANDED;
const pullStale = (place) => {
  const e = pullStore().get(pullKey(place));
  return !e || (!pullAsking(e) && e.until <= Date.now());
};

// The pull, looked up again when what's known is older than PULL_FRESH; a look already under way is shared.
export function ensurePull(place) {
  if (!pullWanted(place)) return Promise.resolve(null);
  const key = pullKey(place), known = pullStore().get(key);
  if (pullAsking(known)) return known.asking;
  if (!pullStale(place)) return Promise.resolve(known.pull);
  const entry = { pull: known?.pull, until: 0, asking: null, since: Date.now() };
  // A branch with no pull yet is asked again sooner, so one just opened shows.
  entry.asking = lookPull(place).catch(() => null).then((pull) => {
    Object.assign(entry, { pull, until: Date.now() + (pull ? PULL_FRESH : PULL_NONE), asking: null });
    return pull;
  });
  pullStore().set(key, entry);
  return entry.asking;
}

// In the browser on this computer. explorer.exe exits 1 even on success: only a failure to start matters.
export function openPull(url) {
  const os = window().platform;
  const [cmd, args] = os === "windows" ? ["explorer.exe", [url]] : os === "macos" ? ["open", [url]] : ["xdg-open", [url]];
  exec(cmd, args).catch((e) => notify({ title: "Couldn't open the pull request", body: e?.message ?? String(e), level: "error" }));
}

// For a list that draws many places: starts the first stale one's look unless one is under way; the view draws again when
// it lands, which starts the next.
export function refreshPulls(places, cx) {
  if ([...pullStore().values()].some(pullAsking)) return;
  const next = places.find((p) => pullWanted(p) && pullStale(p));
  if (next) cx.spawn(async (cx) => { await ensurePull(next); cx.notify(); });
}
