const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const scope = vm.createContext({});
vm.runInContext(fs.readFileSync(`${__dirname}/open.js`, "utf8").replace(/^export /gm, ""), scope);
const plan = (terminals, now) => JSON.parse(JSON.stringify(scope.plan(terminals, now)));

const at = (day, hour) => new Date(2027, 0, day, hour).getTime();
const session = (day, status, address = "t1") =>
  ({ address, state: "live", status, created_ms: 0, labels: { "assistant.day": `2027-01-0${day}`, "herdr.space": "s", "herdr.tab": address } });

assert.deepEqual(plan([], at(4, 9)), { start: true }, "with no assistant it starts one");
assert.deepEqual(plan([session(4, "idle")], at(4, 17)), { focus: "t1" }, "today's session is gone to, not replaced");
assert.deepEqual(plan([session(4, "idle")], at(5, 1)), { focus: "t1" }, "past midnight is still the evening before");
assert.deepEqual(plan([session(4, "idle")], at(5, 9)), { start: true, space: "s", close: "t1" }, "the next day a fresh one takes its place");
assert.deepEqual(plan([session(4, "working")], at(5, 9)), { focus: "t1" }, "one still working is never ended");
assert.deepEqual(plan([session(4, null)], at(4, 17)), { start: true }, "Claude ended and left its label on the shell: a new one starts");
assert.deepEqual(plan([session(4, "idle", "t1"), session(5, "idle", "t2")], at(5, 9)), { focus: "t2" }, "of two, the one started last is the assistant");
console.log("the bell goes to today's assistant, starts a fresh one the next day, and never ends one that is working");
