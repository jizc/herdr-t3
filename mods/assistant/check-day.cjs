const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const scope = vm.createContext({});
vm.runInContext(`${fs.readFileSync(`${__dirname}/day.js`, "utf8").replace(/^export /gm, "")}\nthis.day = { items, mark, archive, archiveDone, plain, isQuestion, greeting, known };`, scope);
const same = (got, want, claim) => assert.deepEqual(JSON.parse(JSON.stringify(got)), want, claim);
const { items, mark, archive, archiveDone, plain, isQuestion, greeting, known } = scope.day;

const page = [
  "# Monday 4 January 2027", "", "## Plan", "",
  "- [ ] 🎯 Review [canvas-scripting#3](https://github.com/a/b/pull/3)", "- [/] 🚨 Find the cause of the crash", "- [x] ✨ Move it on the board",
  "- 📌 Tomorrow: CRE-557", "", "## Brief", "", "- [ ] not in the plan", "",
].join("\n");

same(items(page).map((i) => i.state), ["open", "going", "done", "note"], "each box says how far an item is, and only the plan's lines count");
same(items("# Monday\n\n## Brief\n- **Goal:** x"), [], "a page without a plan has no items");
same(items(page.replaceAll("\n", "\r\n")).length, 4, "a page saved with Windows line ends reads the same");

for (const text of [page, page.replaceAll("\n", "\r\n")]) {
  const [first] = items(text), after = mark(text, first.line, "done");
  same(items(after).map((i) => i.state), ["done", "going", "done", "note"], "ticking one leaves the others");
  same(after.replace("- [x] 🎯", "- [ ] 🎯"), text, "and nothing else on the page changes");
}
assert.equal(mark(page, "- [ ] something the assistant has rewritten", "done"), null, "a line that has changed since isn't written over");
assert.equal(mark(page, "- [ ] not in the plan", "done"), null, "a box outside the plan isn't the plan's");

for (const text of [page, page.replaceAll("\n", "\r\n"), page.slice(0, page.indexOf("## Brief"))]) {
  const done = items(text)[2], away = archive(text, done.line, true), again = archive(away, items(away)[0].line, true);
  same(items(away).map((i) => [i.state, i.archived]), [["open", false], ["going", false], ["note", false], ["done", true]], "a line is archived by itself, and the others stay");
  same(items(again).map((i) => i.archived), [false, false, true, true], "the next one joins it");
  same(items(archive(away, done.line, false)).filter((i) => i.archived), [], "and it can come back");
  assert.ok(!archive(away, done.line, false).includes("### Archived"), "an empty archive leaves nothing behind");
  assert.equal(away.split("## Brief")[1], text.split("## Brief")[1], "the rest of the page is untouched");
}
const all = archiveDone(mark(page, items(page)[0].line, "done"));
same(items(all).map((i) => [i.state, i.archived]), [["going", false], ["note", false], ["done", true], ["done", true]], "all that is done goes at once, and what isn't stays");
assert.equal(archive(page, "- [x] something the assistant has rewritten", true), null, "a line that has changed since isn't moved");

assert.equal(plain("🗂️ Close [LineSorter#13](https://x.y/z)?"), "🗂️ Close LineSorter#13?", "the assistant hears the words, not the link");
assert.equal(isQuestion("🗂️ Close [LineSorter#13](https://x.y/z)?"), true, "a question is answered yes or no");
assert.equal(isQuestion("🎯 Review [a](https://x.y/?q)"), false, "a link's own question mark asks nothing");

same([4, 5, 11, 12, 17, 18, 23].map(greeting), ["Good evening", "Good morning", "Good morning", "Good afternoon", "Good afternoon", "Good evening", "Good evening"], "the greeting follows the clock");

const notes = {
  goals: "# Goals\n\n## 1. Canvas scripting\n\n## 2. This assistant\n",
  asks: "# Asks\n\n1. **[CRE-557](https://l/CRE-557), canvas maps.** The most important.\n2. **WB-507.** Later.\n",
  reminders: "# Reminders\n\n- 2027-01-04 09:30: Call the dentist. They open at nine.\n- 2027-01-11: Animated lists.\n",
};
same(known(notes, "2027-01-04"), ["🎯 Canvas scripting", "📌 [CRE-557](https://l/CRE-557), canvas maps", "⏰ Call the dentist"], "before the plan: the goal, the first ask and what is due today");
same(known({ goals: null, asks: null, reminders: null }, "2027-01-04"), [], "with no notes there is nothing to say");
console.log("the day's page gives the plan, a tick changes one box, and the notes fill in until there is a plan");
