const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(`${__dirname}/pulls.js`, "utf8").replace(/^import .*;\r?\n/gm, "").replace(/^export /gm, "");
const clock = { now: 0 };
function load(answer) {
  const calls = [], context = vm.createContext({
    Date: { now: () => clock.now },
    checking: () => false,
    exec: async (command, args, options) => { calls.push([command, args, options]); return answer(); },
  });
  vm.runInContext(source, context);
  return { calls, context };
}
const place = { machine: null, cwd: "/repo", branch: "feat/x" };
const json = (list) => ({ code: 0, stdout: JSON.stringify(list) });

// A look that never settles ends the process with nothing left to run: that's a failure, not a pass.
process.exitCode = 1;
(async () => {
  const { context } = load(() => json([]));
  const pick = (list) => JSON.parse(JSON.stringify(context.pickPull(list)));
  assert.deepEqual(pick([
    { number: 3, url: "u3", state: "MERGED", isCrossRepository: false },
    { number: 4, url: "u4", state: "OPEN", isCrossRepository: true },
    { number: 2, url: "u2", state: "OPEN", isCrossRepository: false },
  ]), { number: 2, url: "u2", state: "OPEN", draft: false, review: null }, "an open pull from this repository wins; a fork's same-named branch is not ours");
  assert.deepEqual(pick([{ number: 3, url: "u3", state: "MERGED", isCrossRepository: false }]), { number: 3, url: "u3", state: "MERGED", draft: false, review: null }, "a merged pull still links");
  const stage = (p) => context.pullStage(context.pickPull([{ number: 1, url: "u", state: "OPEN", isCrossRepository: false, ...p }]));
  assert.equal(stage({ isDraft: true, reviewDecision: "APPROVED" }), "draft", "a draft is a draft whatever its reviews say");
  assert.equal(stage({ reviewDecision: "REVIEW_REQUIRED" }), "review");
  assert.equal(stage({ reviewDecision: "" }), "review", "a repo without required reviews waits for review too");
  assert.equal(stage({ reviewDecision: "APPROVED" }), "approved");
  assert.equal(stage({ reviewDecision: "CHANGES_REQUESTED" }), "changes");
  assert.equal(stage({ state: "MERGED", isDraft: false, reviewDecision: "APPROVED" }), "merged", "merged outranks its review");
  assert.equal(stage({ state: "CLOSED", isDraft: true }), "closed");
  assert.equal(context.pickPull([{ number: 4, url: "u4", state: "OPEN", isCrossRepository: true }]), null);

  const hit = load(() => json([{ number: 7, url: "https://github.com/o/r/pull/7", state: "OPEN", isCrossRepository: false }]));
  const [a, b] = await Promise.all([hit.context.ensurePull(place), hit.context.ensurePull(place)]);
  assert.equal(a.url, "https://github.com/o/r/pull/7");
  assert.equal(b, a);
  await hit.context.ensurePull(place);
  assert.equal(hit.calls.length, 1, "looks under way and fresh answers are shared: gh runs once");
  assert.deepEqual(JSON.parse(JSON.stringify(hit.calls[0][1])).slice(0, 4), ["pr", "list", "--head", "feat/x"]);
  assert.equal(hit.context.knownPull(place).number, 7);
  assert.equal(hit.context.knownPull({ ...place, machine: "box" }), undefined, "another machine's same folder is another place");

  const off = load(() => ({ code: 1, stdout: "", stderr: "not a GitHub repo" }));
  assert.equal(await off.context.ensurePull(place), null, "gh failing means no pull, not an error");
  await off.context.ensurePull(place);
  assert.equal(off.calls.length, 1, "a failed look is remembered too, so it isn't asked again every draw");
  assert.equal(await off.context.ensurePull({ ...place, branch: null }), null);
  assert.equal(off.calls.length, 1, "a detached checkout has no pull to look for");
  // A mod reload strands a look under way: its promise never settles, and it mustn't hold up every look after it.
  let answers = 0;
  const stuck = load(() => (answers++ === 0 ? new Promise(() => {}) : json([{ number: 9, url: "u9", state: "OPEN", isCrossRepository: false }])));
  stuck.context.ensurePull(place);
  clock.now += 60_000;
  assert.equal((await stuck.context.ensurePull(place))?.number, 9, "a look that never answered is asked again");
  const cx = { spawn: (fn) => fn({ notify() {} }) };
  stuck.context.ensurePull({ ...place, branch: "other" });
  clock.now += 60_000;
  const before = stuck.calls.length;
  stuck.context.refreshPulls([{ ...place, branch: "third" }], cx);
  assert.equal(stuck.calls.length, before + 1, "a stranded look elsewhere doesn't stop the Inbox's next one");

  // A branch with no pull yet gets one when it's opened: none is asked again sooner than a pull found.
  const none = load(() => json([]));
  await none.context.ensurePull(place);
  clock.now += 61_000;
  await none.context.ensurePull(place);
  assert.equal(none.calls.length, 2, "no pull is asked again after a minute");
  console.log("ok: pull choice, shared looks, places apart, failures remembered, stranded looks given up, no pull asked again sooner");
  process.exitCode = 0;
})().catch((e) => { console.error(e); process.exitCode = 1; });
