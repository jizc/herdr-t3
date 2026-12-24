const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { elements, find, fire, strings, bundle } = require("./check-kit.js");

const el = elements(), MINUTE = 60_000, clock = { now: Date.parse("2026-01-01T12:00:00Z") }, store = {};
class Clock extends Date { constructor(...a) { super(...(a.length ? a : [clock.now])); } static now() { return clock.now; } }
let status = 200, asks = 0, live = null;
const at = (time) => Date.parse(`2026-01-01T${time}:00Z`), WEEK = "2026-01-05T12:00:00Z";
const answer = { limits: [
  { kind: "session", percent: 10, resets_at: "2026-01-01T15:00:00Z" }, { kind: "weekly_all", percent: 20, resets_at: WEEK },
  { kind: "weekly_scoped", percent: 5, resets_at: WEEK, scope: { model: { display_name: "Fable" } } }] };

// A mod as a start or reload makes it: only `store` outlives it. `minutes(n)` runs its minute timer n times.
function open() {
  let tick = () => {}, work = /** @type {Promise<any>} */ (Promise.resolve());
  const cx = { notify() {}, spawn: (fn) => { work = Promise.all([work, fn(cx)]); }, timer: { every: (_ms, fn) => { tick = fn; return { cancel() {} }; }, after: () => ({ cancel() {} }) } };
  const scope = vm.createContext({
    View: class {}, div: el, svg: (src) => el("svg", src), h_flex: el, v_flex: el, Popup: { new: () => el("popup") }, Date: Clock,
    theme: () => ({ foreground: "#ffffff" }), checking: () => false, home: () => "/home", run() {},
    readTextFile: async (path) => JSON.stringify(path.endsWith("rate-limits.json") ? live : { claudeAiOauth: { accessToken: "t", expiresAt: clock.now + 600 * MINUTE } }),
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    fetch: async () => { asks++; return { ok: status === 200, status, json: async () => answer }; },
  });
  vm.runInContext(bundle((file) => fs.readFileSync(`${__dirname}/${file}`, "utf8")), scope);
  const view = new scope.Mod();
  view.init({}, cx);
  return {
    settled: () => work,
    shown: () => ["claude-0", "claude-1", "claude-2"].map((id) => { const texts = strings(find(view.render(cx), id)); return [texts[0], texts.find((s) => /^\d+%$/.test(s))].join(" "); }),
    click: async () => { fire(find(view.render(cx), "claude-usage"), "on_click", {}, cx); await work; },
    minutes: async (n) => { for (let i = 0; i < n; i++) { clock.now += MINUTE; tick(cx); await work; } },
  };
}

// A run that never settles ends the process with nothing left to do: that's a failure, not a pass.
process.exitCode = 1;
(async () => {
  // The endpoint's 429 lasts an hour from the last ask, so an ask during it keeps the limit going for good.
  status = 429;
  const first = open();
  await first.settled();
  assert.equal(asks, 1);
  await first.minutes(30);
  await first.click();
  assert.equal(asks, 1, "neither the timer nor a click asks during a rate limit");
  const reloaded = open();
  await reloaded.settled();
  await reloaded.minutes(30);
  assert.equal(asks, 1, "nor does a reload");
  status = 200;
  await reloaded.minutes(10);
  assert.equal(asks, 2, "it asks again once the hour is over");
  await reloaded.click();
  assert.equal(asks, 2, "a click right after an answer waits");
  clock.now += MINUTE;
  await reloaded.click();
  assert.equal(asks, 3, "with the limit gone a click asks again");

  // What the agents' answers say of the shared limits shows without an ask; a model's own is the endpoint's alone.
  assert.deepEqual(reloaded.shown(), ["5-hour 10%", "Weekly 20%", "Fable weekly 5%"]);
  const read = clock.now;
  live = { five_hour: { used: 34, resetsAt: at("15:00"), at: read + 1 }, seven_day: { used: 12, resetsAt: Date.parse(WEEK), at: read - MINUTE } };
  await reloaded.minutes(1);
  assert.deepEqual(reloaded.shown(), ["5-hour 34%", "Weekly 20%", "Fable weekly 5%"], "the newer reading of each limit shows");
  assert.equal(asks, 3);
  live = { five_hour: { used: 4, resetsAt: at("20:00"), at: read + 2 } };
  await reloaded.minutes(1);
  assert.equal(reloaded.shown()[0], "5-hour 4%", "a new window starts over");
  live = null;
  status = 500;
  clock.now = at("15:01");
  await reloaded.minutes(1);
  assert.equal(reloaded.shown()[0], "5-hour 0%", "a window that ran out doesn't keep its old number");
  console.log("ok: no ask during a rate limit, by timer, click or reload; the newest reading of each limit shows");
  process.exitCode = 0;
})().catch((e) => { console.error(e); process.exitCode = 1; });
