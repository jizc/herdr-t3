const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const scope = vm.createContext({});
vm.runInContext(fs.readFileSync(`${__dirname}/open.js`, "utf8").replace(/^export /gm, ""), scope);
const plan = (terminals, now) => JSON.parse(JSON.stringify(scope.plan(terminals, now)));

const at = (day, hour) => new Date(2027, 0, day, hour).getTime();
const session = (day, status, address = "t1", created_ms = 0) => ({ address, state: "live", status, created_ms, labels: { "assistant.day": `2027-01-0${day}` } });

assert.deepEqual(plan([], at(4, 9)), { start: true, end: [] }, "with no assistant it starts one");
assert.deepEqual(plan([session(4, "idle")], at(4, 17)), { show: "t1" }, "today's session is shown, not replaced");
assert.deepEqual(plan([session(4, "idle")], at(5, 1)), { show: "t1" }, "past midnight is still the evening before");
assert.deepEqual(plan([session(4, "idle")], at(5, 9)), { start: true, end: ["t1"] }, "the next day a fresh one takes its place");
assert.deepEqual(plan([session(4, "working")], at(5, 9)), { show: "t1" }, "one still working is never ended");
assert.deepEqual(plan([session(4, null)], at(4, 17)), { start: true, end: ["t1"] }, "Claude ended and left a shell nobody sees: a new one starts and the shell goes");
assert.deepEqual(plan([session(4, null, "t1", at(4, 9))], at(4, 9) + 2000), { show: "t1" }, "a second ring while Claude is starting doesn't start another");
assert.deepEqual(plan([session(4, "idle", "t1"), session(5, "idle", "t2")], at(5, 9)), { show: "t2" }, "of two, the one started last is the assistant");
const prompt = (...lines) => scope.promptIsEmpty(["❯ an earlier message", "● its answer", "────────", ...lines, "────────", "  Opus"].join("\n"));
assert.equal(prompt("❯\u{a0}"), true, "an empty prompt");
assert.equal(prompt("❯\u{a0}      \u{10EEEE}\u{305}\u{30d}\u{10EEEE}\u{305}\u{30e}"), true, "the bird beside it is no text");
assert.equal(prompt("❯\u{a0}about t7"), false, "a draft");
assert.equal(prompt("❯\u{a0}", "  a second line"), false, "a draft whose first line is empty");
assert.equal(scope.promptIsEmpty(""), false, "a screen that couldn't be read");
console.log("the bird shows today's assistant, starts one fresh one the next day, and never ends one that is working");
