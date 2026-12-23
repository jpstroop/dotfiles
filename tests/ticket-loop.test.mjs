import { deepEqual } from "node:assert/strict";
import { doesNotMatch } from "node:assert/strict";
import { equal } from "node:assert/strict";
import { match } from "node:assert/strict";
import { rejects } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const SOURCE = readFileSync(join(import.meta.dirname, "../workflows/ticket-loop.js"), "utf8");
const AsyncFunction = (async () => {}).constructor;
const body = new AsyncFunction("args", "agent", "parallel", "log", SOURCE.replace(/^export /, ""));

const OPENED = { pr: 7, branch: "topic", summary: "Wrote it", docs: [], split: [] };
const APPROVED = { verdict: "APPROVE", summary: "Good", findings: [] };
const FIXED = { summary: "Fixed it", rebuttals: [], docs: [] };
const DOCUMENTED = { summary: "Updated the README", rebuttals: [], questions: ["Which name?"] };
const README = { file: "README.md", facts: "the option is now --all" };
const finding = (severity = "blocking", area = "code", problem = "It breaks") => ({
  severity,
  area,
  location: "src/a.ts:1",
  problem,
  fix: "Mend it",
});
const changes = (...findings) => ({ verdict: "CHANGES_REQUESTED", summary: "Not yet", findings });

const JAVASCRIPT = { engineer: "javascript-engineer", gates: "npm run gates" };
const PYTHON = { engineer: "python-engineer", gates: "pdm run gates" };
const choosing = (ofRepo, ofTicket = {}, more = {}) => ({
  repos: [{ repo: "demo", dir: "/work/demo", ...ofRepo, tickets: [{ number: 5, ...ofTicket }] }],
  scratch: "/scratch",
  ...more,
});
const argsFor = (ticket, more) => choosing(JAVASCRIPT, ticket, more);

function assertSchema(schema) {
  if (schema.type === "array") assertSchema(schema.items);
  if (schema.type !== "object") return;
  const names = Object.keys(schema.properties);
  deepEqual((schema.required ?? []).filter((name) => !names.includes(name)), []);
  Object.values(schema.properties).forEach(assertSchema);
}

async function run(args, answers = []) {
  const left = [...answers];
  const calls = [];
  const logs = [];
  const agent = async (prompt, opts) => {
    assertSchema(opts.schema);
    calls.push({ prompt, ...opts });
    if (!left.length) throw new Error(`no answer ready for ${opts.label}`);
    const next = left.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  const parallel = (thunks) => Promise.all(thunks.map((thunk) => thunk().catch(() => null)));
  const results = JSON.parse(JSON.stringify(await body(args, agent, parallel, (text) => logs.push(text))));
  equal(left.length, 0, `${left.length} answers never asked for`);
  return { results, result: results[0], calls, logs, labels: calls.map((call) => call.label) };
}

const resume = ({ engineer, gates, pr, branch, history }, more = {}) =>
  choosing({}, { engineer, gates, pr, branch, history, ...more });

test("takes a ticket from writing through fixes to approval", async () => {
  const rebuttals = [{ finding: "1", evidence: "a test" }];
  const { result, labels, calls } = await run(argsFor(), [
    { ...OPENED, docs: [README] },
    DOCUMENTED,
    changes(finding(), finding("should-fix", "docs", "Wrong name")),
    { ...FIXED, rebuttals },
    { ...DOCUMENTED, questions: [] },
    APPROVED,
  ]);
  deepEqual(labels, [
    "Write demo#5",
    "Document demo#7",
    "Review demo#7 r1",
    "Fix demo#7 r1",
    "Fix docs demo#7 r1",
    "Review demo#7 r2",
  ]);
  equal(result.approved, true);
  equal(result.failed, null);
  deepEqual([result.pr, result.branch, result.ticket], [7, "topic", 5]);
  deepEqual(result.questions, ["Which name?"]);
  match(calls[1].prompt, /README\.md: the option is now --all/);
  doesNotMatch(calls[2].prompt, /This is round/);
  match(calls[3].prompt, /It breaks/);
  doesNotMatch(calls[3].prompt, /Wrong name/);
  match(calls[4].prompt, /Wrong name/);
  match(calls[5].prompt, /Round 1 findings:[\s\S]*Rebutted with evidence:\n- 1: a test/);
  doesNotMatch(calls[5].prompt, /Round 0/);
});

test("stops after the last round with the findings still to answer", async () => {
  const { result } = await run(argsFor({}, { maxRounds: 1 }), [OPENED, changes(finding())]);
  equal(result.approved, false);
  equal(result.failed, null);
  match(result.logEntry, /Not approved after 1 rounds; left open for Jon/);
  const next = await run(resume(result), [FIXED, APPROVED]);
  deepEqual(next.labels, ["Fix demo#7 r1", "Review demo#7 r2"]);
});

test("a docs-only ticket goes to the documentation writer", async () => {
  const opened = { pr: 7, branch: "topic", summary: "Wrote the guide", questions: ["Who reads it?"] };
  const { result, calls } = await run(argsFor({ docsOnly: true }), [opened, APPROVED]);
  equal(calls[0].agentType, "documentation-writer");
  equal(result.approved, true);
  deepEqual(result.questions, ["Who reads it?"]);
  match(result.logEntry, /Documentation writer, round 1:\*\* Wrote the guide/);
});

test("9: an engineer who dies before opening anything still leaves a full result", async () => {
  for (const death of [null, new Error("out of budget")]) {
    const { result } = await run(argsFor(), [death]);
    deepEqual(Object.keys(result).sort(), [
      "approved",
      "base",
      "branch",
      "dir",
      "engineer",
      "failed",
      "gates",
      "history",
      "logEntry",
      "pr",
      "questions",
      "repo",
      "split",
      "ticket",
    ]);
    equal(result.approved, false);
    match(result.failed, death ? /out of budget/ : /the engineer died/);
    match(result.logEntry, /ticket #5 \(no pull request\)[\s\S]*Stopped: /);
    const again = await run(resume(result), [OPENED, APPROVED]);
    equal(again.result.approved, true);
  }
});

test("9: when the first documentation update dies, the next run does it and then reviews", async () => {
  const { result } = await run(argsFor(), [{ ...OPENED, docs: [README] }, null]);
  deepEqual([result.pr, result.branch], [7, "topic"]);
  match(result.failed, /the documentation writer died/);
  match(result.logEntry, /Engineer, round 1:\*\* Wrote it/);
  const next = await run(resume(result), [DOCUMENTED, APPROVED]);
  deepEqual(next.labels, ["Document demo#7", "Review demo#7 r1"]);
  match(next.calls[0].prompt, /README\.md: the option is now --all/);
});

test("9: when the reviewer dies, the next run goes straight to review", async () => {
  const { result } = await run(argsFor(), [
    { ...OPENED, docs: [README] },
    DOCUMENTED,
    changes(finding(), finding("nit", "docs")),
    { ...FIXED, docs: [README] },
    DOCUMENTED,
    null,
  ]);
  match(result.failed, /the reviewer died/);
  deepEqual(result.questions, ["Which name?", "Which name?"]);
  match(result.logEntry, /Reviewer, round 1: CHANGES REQUESTED[\s\S]*Engineer, round 2[\s\S]*Questions for Jon/);
  const next = await run(resume(result), [APPROVED]);
  deepEqual(next.labels, ["Review demo#7 r2"]);
  match(next.calls[0].prompt, /Round 1 findings/);
});

test("9: when a fix dies, the next run does the fix", async () => {
  const { result } = await run(argsFor(), [OPENED, changes(finding()), null]);
  equal(result.history.length, 1);
  const next = await run(resume(result), [FIXED, APPROVED]);
  deepEqual(next.labels, ["Fix demo#7 r1", "Review demo#7 r2"]);
});

test("9: when only the documentation fix dies, the next run does only that", async () => {
  const rebuttals = [{ finding: "1", evidence: "a test" }];
  const { result } = await run(argsFor(), [
    OPENED,
    changes(finding(), finding("should-fix", "docs", "Wrong name")),
    { ...FIXED, rebuttals, docs: [README] },
    null,
  ]);
  match(result.logEntry, /Engineer, round 2:\*\* Fixed it[\s\S]*Rebuttals:\*\* 1: a test/);
  const next = await run(resume(result), [DOCUMENTED, APPROVED]);
  deepEqual(next.labels, ["Fix docs demo#7 r1", "Review demo#7 r2"]);
  match(next.calls[0].prompt, /README\.md: the option is now --all[\s\S]*Wrong name/);
  match(next.calls[1].prompt, /- 1: a test/);
});

test("9: one repository's failure doesn't disturb another", async () => {
  const args = argsFor();
  args.repos.push({ ...args.repos[0], repo: "other" });
  const agent = async (prompt, { label }) => {
    if (label.includes("other")) return null;
    return label.startsWith("Write") ? OPENED : APPROVED;
  };
  const results = await body(args, agent, (thunks) => Promise.all(thunks.map((f) => f())), () => {});
  deepEqual(
    results.map((r) => [r.repo, r.approved]),
    [
      ["demo", true],
      ["other", false],
    ],
  );
});

test("10: the engineer can propose a split instead of a pull request", async () => {
  const split = [
    { title: "Read the file", scope: "the reader" },
    { title: "Show it", scope: "the view" },
  ];
  for (const none of [{}, { pr: 0, branch: "" }]) {
    const answer = { summary: "A series on this ticket", docs: [], split, ...none };
    const { result, calls } = await run(argsFor(), [answer]);
    match(calls[0].prompt, /600 changed lines[\s\S]*return the proposed split/);
    equal(calls[0].schema.required.includes("pr"), false);
    deepEqual(result.split, split);
    deepEqual([result.pr, result.approved, result.failed], [null, false, null]);
    match(result.logEntry, /A series on this ticket[\s\S]*1\. Read the file: the reader\n2\. Show it/);
  }
});

test("10: neither a pull request nor a split is a failure", async () => {
  const { result } = await run(argsFor(), [{ summary: "Nothing", docs: [], split: [] }]);
  match(result.failed, /the engineer returned no pull request/);
});

test("10: a pull request that comes with a split stops the run", async () => {
  const split = [{ title: "The rest", scope: "the view" }];
  const { result, labels } = await run(argsFor(), [{ ...OPENED, docs: [README], split }]);
  deepEqual(labels, ["Write demo#5"]);
  deepEqual([result.pr, result.branch, result.approved], [7, "topic", false]);
  deepEqual(result.split, split);
  match(result.failed, /opened PR #7 and proposed a split as well/);
  deepEqual(result.history.at(-1).docs, [README]);
});

test("10: one of a series ends Part of the ticket, for every agent", async () => {
  const answers = [OPENED, changes(finding()), FIXED, APPROVED];
  const part = await run(argsFor({ part: true }), answers);
  const [write, review, fix] = part.calls.map((call) => call.prompt);
  match(write, /ending "Part of #5\."/);
  match(write, /one of a series/);
  match(review, /one of a series[\s\S]*ends "Part of #5\."/);
  for (const prompt of [write, review, fix]) doesNotMatch(prompt, /Closes #/);

  const whole = await run(argsFor(), answers);
  match(whole.calls[0].prompt, /ending "Closes #5\."/);
  for (const { prompt } of whole.calls) doesNotMatch(prompt, /one of a series/);

  const opened = { pr: 7, branch: "topic", summary: "Wrote", questions: [] };
  const docs = await run(argsFor({ part: true, docsOnly: true }), [opened, APPROVED]);
  match(docs.calls[0].prompt, /ending "Part of #5\."/);
  match(docs.calls[0].prompt, /one of a series/);
});

test("14: a ticket goes into main unless it names a feature branch", async () => {
  const answers = [{ ...OPENED, docs: [README] }, DOCUMENTED, changes(finding()), FIXED, APPROVED];
  const plain = await run(argsFor(), answers);
  const [write, docs, review] = plain.calls.map((call) => call.prompt);
  match(write, /Start from an up-to-date main on a new branch \(git switch main && git pull --ff-only && git switch -c <short-name>\)\./);
  match(write, /open a PR with gh pr create: /);
  match(write, /\(squash merges make them the commit on main\)/);
  match(docs, /git diff main\.\.\.HEAD/);
  for (const prompt of [write, docs, review]) doesNotMatch(prompt, /feature branch|--base/);
  equal(plain.result.base, "main");

  const named = await run(argsFor({ base: "main" }), answers);
  deepEqual(
    named.calls.map((call) => call.prompt),
    plain.calls.map((call) => call.prompt),
  );
  equal(named.result.base, "main");
});

test("14: a ticket on a feature branch branches from it, opens into it, and is reviewed against it", async () => {
  const answers = [{ ...OPENED, docs: [README] }, DOCUMENTED, changes(finding("blocking", "docs")), DOCUMENTED, APPROVED];
  const { calls, result } = await run(argsFor({ base: "feature/fences" }), answers);
  const [write, docs, review, docsFix] = calls.map((call) => call.prompt);
  match(write, /up-to-date feature\/fences, the feature branch[\s\S]*\(git fetch origin && git switch feature\/fences && git pull --ff-only && git switch -c <short-name>\)/);
  match(write, /open a PR into feature\/fences with gh pr create --base feature\/fences: /);
  match(write, /\(squash merges make them the commit on feature\/fences\)/);
  doesNotMatch(write, /up-to-date main|commit on main/);
  for (const prompt of [docs, docsFix]) match(prompt, /git diff feature\/fences\.\.\.HEAD/);
  match(review, /merges into the feature branch feature\/fences, not main; review its diff against feature\/fences\./);
  equal(result.base, "feature/fences");

  const opened = { pr: 7, branch: "topic", summary: "Wrote", questions: [] };
  const alone = await run(argsFor({ base: "feature/fences", docsOnly: true }), [opened, APPROVED]);
  match(alone.calls[0].prompt, /git switch feature\/fences[\s\S]*git diff feature\/fences\.\.\.HEAD[\s\S]*gh pr create --base feature\/fences/);
});

const JAVASCRIPT_ONLY = [
  / A comment from the lint work may list exemptions in eslint\.config\.js that this ticket should remove; remove them\.\n/,
  /"Generated with" lines; comments TSDoc only \(plus Whelan citations and INTERPRETATION markers where the project uses them\)\.\n/,
  /\n- If package\.json has an e2e script, run npm run build and npx playwright test --project=chrome --project=firefox before finishing\.\n/,
  /no reader would notice\. TSDoc, --help text, labels and messages are yours/,
];
const EVERY_STEP = [
  { ...OPENED, docs: [README] },
  DOCUMENTED,
  changes(finding(), finding("nit", "docs")),
  FIXED,
  DOCUMENTED,
  APPROVED,
];
const promptsOf = ({ calls }) => calls.map((call) => call.prompt);

function assertChosen({ calls }, engineer, gates) {
  deepEqual(
    calls.map((call) => call.agentType),
    [engineer, "documentation-writer", "code-reviewer", engineer, "documentation-writer", "code-reviewer"],
  );
  const [write, docs, , fix, docsFix] = calls.map((call) => call.prompt);
  for (const prompt of [write, fix]) equal(prompt.includes(`\n- Run ${gates} on its own and check it passed before each commit; never`), true);
  for (const prompt of [docs, docsFix]) equal(prompt.includes(`\n- Run ${gates} on its own, if the project has it, and check it passed`), true);
}

const picked = (choice) => ({ settled: true, ...choice, reason: "The ticket changes its scripts." });
const withoutChoose = ({ calls: [first, ...rest] }) => {
  equal(first.phase, "Choose");
  return { calls: rest };
};

test("18: Choose picks the engineer and gates from the ticket, and changes nothing", async () => {
  for (const choice of [JAVASCRIPT, PYTHON]) {
    const chosen = await run(choosing({}), [picked(choice), ...EVERY_STEP]);
    const [first] = chosen.calls;
    equal(first.label, "Choose demo#5");
    equal("agentType" in first, false);
    match(first.prompt, /jpstroop\/demo#5 in \/work\/demo[\s\S]*Only read: change no file/);
    match(first.prompt, /\*-engineer\.md files in ~\/\.claude\/agents/);
    doesNotMatch(first.prompt, /already given|Notes for|findings on code/);
    assertChosen(withoutChoose(chosen), choice.engineer, choice.gates);
    deepEqual([chosen.result.engineer, chosen.result.gates], [choice.engineer, choice.gates]);
    const line = `${choice.engineer} chosen, checking with ${choice.gates}: The ticket changes its scripts.`;
    equal(chosen.logs[0], `demo#5: ${line}`);
    equal(chosen.result.logEntry.includes(`**Choice:** ${line}\n`), true);
    const given = await run(choosing(choice), EVERY_STEP);
    deepEqual(promptsOf(given), promptsOf(withoutChoose(chosen)));
    doesNotMatch(given.result.logEntry, /Choice/);
  }
});

test("18: Choose takes a single full-check script as it is, and leaves out the slower suites", async () => {
  const { calls } = await run(choosing({}), [picked(JAVASCRIPT), OPENED, APPROVED]);
  const [{ prompt, schema }] = calls;
  match(prompt, /has a single script for its full check, such as npm run gates or pdm run gates, the command is exactly that script, with nothing added\./);
  match(prompt, /Only without such a script does the command come from what its CI or README runs\./);
  match(prompt, /Never add slower suites that run separately, such as browser or integration tests, even when CI or the repository's rules run them too\./);
  match(schema.properties.gates.description, /the single full-check script with nothing added[\s\S]*never the slower suites that run separately/);
});

test("18: Choose hears the notes and the owner's rulings", async () => {
  const args = choosing({}, { notes: "Only the Python half.", decisions: "Keep the old name." });
  const { calls } = await run(args, [picked(PYTHON), OPENED, APPROVED]);
  match(calls[0].prompt, /Only the Python half\.[\s\S]*Keep the old name\./);
});

test("18: the run stops before anything is written when Choose can't tell", async () => {
  const reason = "The ticket needs two languages' engineers.";
  const cases = [
    [{ settled: false, reason }, /can't be settled: The ticket needs two languages' engineers$/],
    [{ settled: false, ...PYTHON, reason }, /can't be settled: The ticket needs two/],
    [{ settled: false, ...PYTHON, reason: "" }, /came back without reason/],
    [{ ...picked(PYTHON), engineer: undefined }, /came back without engineer/],
    [{ ...picked(PYTHON), gates: " " }, /came back without gates/],
    [{ settled: true, reason: "" }, /came back without engineer or gates or reason/],
    [null, /the step that chooses the engineer died/],
  ];
  for (const [answer, failed] of cases) {
    const { result, labels } = await run(choosing({}), [answer]);
    deepEqual(labels, ["Choose demo#5"]);
    match(result.failed, failed);
    match(result.logEntry, /no pull request[\s\S]*Stopped: /);
    deepEqual([result.engineer, result.gates, result.pr, result.approved], [null, null, null, false]);
    const again = await run(resume(result), [picked(PYTHON), OPENED, APPROVED]);
    equal(again.result.approved, true);
  }
});

test("18: anything else in the choice leaves the run's own state alone", async () => {
  const clean = await run(choosing({}), [picked(PYTHON), OPENED, APPROVED]);
  const extra = {
    pr: 99,
    branch: "other",
    split: [{ title: "Half", scope: "Some" }],
    history: [{ round: 4, findings: [finding()], rebuttals: [] }],
    rounds: [{ round: 4, rebuttals: [] }],
    questions: ["Whose?"],
    r: { repo: "elsewhere", dir: "/elsewhere" },
    t: { number: 6 },
  };
  const { result, calls, labels } = await run(choosing({}), [{ ...picked(PYTHON), ...extra }, OPENED, APPROVED]);
  deepEqual(labels, ["Choose demo#5", "Write demo#5", "Review demo#7 r1"]);
  deepEqual(promptsOf({ calls }), promptsOf(clean));
  deepEqual(result, clean.result);
});

test("18: with one of engineer and gates given, Choose settles only the other", async () => {
  const other = { engineer: "go-engineer", gates: "make check" };
  for (const place of [(given) => choosing(given), (given) => choosing({}, given)]) {
    const engineer = await run(place({ engineer: "python-engineer" }), [picked(other), ...EVERY_STEP]);
    match(engineer.calls[0].prompt, /already given: python-engineer\. Keep it/);
    assertChosen(withoutChoose(engineer), "python-engineer", "make check");
    const gates = await run(place({ gates: "node --test" }), [picked(JAVASCRIPT), ...EVERY_STEP]);
    match(gates.calls[0].prompt, /already given: node --test\. Keep it/);
    assertChosen(withoutChoose(gates), "javascript-engineer", "node --test");
  }
  const stopped = await run(choosing({ engineer: "python-engineer" }), [{ settled: false, reason: "No check." }]);
  deepEqual([stopped.result.engineer, stopped.result.gates], ["python-engineer", null]);
  const partial = await run(choosing({ gates: "make check" }), [
    { settled: true, engineer: "python-engineer", reason: "It's Python" },
    ...EVERY_STEP,
  ]);
  assertChosen(withoutChoose(partial), "python-engineer", "make check");
});

test("18: a ticket's engineer and gates each override the repo's", async () => {
  const both = await run(choosing({ engineer: "go-engineer", gates: "make check" }, PYTHON), EVERY_STEP);
  assertChosen(both, "python-engineer", "pdm run gates");
  const engineer = await run(choosing(JAVASCRIPT, { engineer: "python-engineer" }), EVERY_STEP);
  assertChosen(engineer, "python-engineer", "npm run gates");
  const gates = await run(choosing(PYTHON, { gates: "make check" }), EVERY_STEP);
  assertChosen(gates, "python-engineer", "make check");
});

test("18: a later run on the pull request keeps the choice without choosing again", async () => {
  const { result } = await run(choosing({}), [picked(PYTHON), OPENED, changes(finding()), null]);
  const { calls, labels } = await run(resume(result), [FIXED, APPROVED]);
  deepEqual(labels, ["Fix demo#7 r1", "Review demo#7 r2"]);
  equal(calls[0].agentType, "python-engineer");
  match(calls[0].prompt, /Run pdm run gates on its own/);
  const lost = await run(resume({ ...result, engineer: undefined, gates: undefined }), [picked(PYTHON), FIXED, APPROVED]);
  deepEqual(lost.labels, ["Choose demo#5", ...labels]);
});

test("18: only javascript-engineer gets the lines that only make sense in JavaScript", async () => {
  const javascript = promptsOf(await run(choosing({ ...JAVASCRIPT, gates: "node --test" }), EVERY_STEP));
  for (const prompt of [javascript[0], javascript[3]]) for (const line of JAVASCRIPT_ONLY) match(prompt, line);
  const python = promptsOf(await run(choosing(PYTHON), EVERY_STEP));
  for (const prompt of python) doesNotMatch(prompt, /TSDoc|eslint|playwright|package\.json|npm|Whelan/i);
  for (const prompt of [python[0], python[3]]) {
    match(prompt, /\n- Read the ticket and its comments with gh\.\n- Unless/);
    match(prompt, /"Generated with" lines\.\n- Never force-push/);
    match(prompt, /no reader would notice\. Doc comments, --help text, labels and messages are yours/);
  }
});

const DOCS_OPENED = { pr: 7, branch: "topic", summary: "Wrote", questions: [] };

test("18: a docs-only ticket skips Choose, and runs the gates given or the project's own check", async () => {
  const plain = await run(choosing({}, { docsOnly: true }), [DOCS_OPENED, APPROVED]);
  deepEqual(plain.labels, ["Document demo#5", "Review demo#7 r1"]);
  match(plain.calls[0].prompt, /\n- Run the project's own full check on its own, if it has one, and check it passed before each commit\.\n/);
  deepEqual([plain.result.engineer, plain.result.gates], [null, null]);
  const given = await run(choosing({ gates: "make check" }, { docsOnly: true }), [DOCS_OPENED, APPROVED]);
  match(given.calls[0].prompt, /\n- Run make check on its own, if the project has it, and check it passed/);
});

test("18: a finding on code in a docs-only ticket has Choose pick who fixes it", async () => {
  const args = choosing({}, { docsOnly: true });
  const { calls, labels, result } = await run(args, [DOCS_OPENED, changes(finding()), picked(PYTHON), FIXED, APPROVED]);
  deepEqual(labels, ["Document demo#5", "Review demo#7 r1", "Choose demo#5", "Fix demo#7 r1", "Review demo#7 r2"]);
  match(calls[2].prompt, /findings on code\. Choose for the work of fixing them:\n1\. .*It breaks/);
  equal(calls[3].agentType, "python-engineer");
  deepEqual([result.engineer, result.gates], ["python-engineer", "pdm run gates"]);
});

test("18: an engineer or gates that is empty or not text is a bad argument", async () => {
  for (const value of ["", " ", 5, false, ["a"]])
    for (const name of ["engineer", "gates"]) {
      const problem = `${name} that is empty or not text`;
      await rejects(run(choosing({ [name]: value })), { message: `Bad arguments: demo has ${problem}` });
      await rejects(run(choosing({}, { [name]: value })), { message: `Bad arguments: demo#5 has ${problem}` });
    }
});

test("11: an approval with a finding open counts as changes requested", async () => {
  for (const severity of ["blocking", "should-fix"]) {
    const mixed = { ...APPROVED, findings: [finding(severity)] };
    const { result, labels } = await run(argsFor(), [OPENED, mixed, FIXED, APPROVED]);
    deepEqual(labels.slice(2), ["Fix demo#7 r1", "Review demo#7 r2"]);
    equal(result.approved, true);
    match(result.logEntry, /round 1: CHANGES REQUESTED.*taken as changes requested/);
  }
});

test("11: an approval with only nits stands", async () => {
  const { result } = await run(argsFor(), [OPENED, { ...APPROVED, findings: [finding("nit")] }]);
  equal(result.approved, true);
});

test("11: a request for changes without findings stops the run", async () => {
  const { result } = await run(argsFor(), [OPENED, changes()]);
  equal(result.approved, false);
  match(result.failed, /without any findings/);
  const next = await run(resume(result), [APPROVED]);
  deepEqual(next.labels, ["Review demo#7 r1"]);
});

test("12: the owner's rulings reach every agent", async () => {
  const decisions = "Keep the old name.";
  const code = await run(argsFor({ decisions }), [
    { ...OPENED, docs: [README] },
    DOCUMENTED,
    changes(finding()),
    FIXED,
    APPROVED,
  ]);
  const opened = { pr: 7, branch: "topic", summary: "Wrote", questions: [] };
  const docs = await run(argsFor({ decisions, docsOnly: true }), [opened, APPROVED]);
  for (const { prompt } of [...code.calls, ...docs.calls]) match(prompt, /Keep the old name\./);
});

test("13: a pull request needs its branch, and a branch or history its pull request", async () => {
  await rejects(run(argsFor({ pr: 7 })), /demo#5 has a pr without its branch/);
  await rejects(run(argsFor({ branch: "topic" })), /branch or history without its pr/);
  await rejects(run(argsFor({ history: [{}] })), /branch or history without its pr/);
  const { result } = await run(argsFor(), [{ ...OPENED, branch: undefined }]);
  equal(result.pr, 7);
  match(result.failed, /PR #7 came back without its branch/);
});

test("13: an approval isn't logged as a merge", async () => {
  const { result, logs } = await run(argsFor({ pr: 7, branch: "topic" }), [APPROVED]);
  doesNotMatch(result.logEntry + logs.join(), /merged/i);
  match(result.logEntry, /Approved; ready for the lead to merge/);
});

test("13: bad arguments stop the run before any agent starts", async () => {
  const [demo] = argsFor().repos;
  const cases = [
    [undefined, /repos is missing or empty; scratch is missing/],
    [JSON.stringify(argsFor()), /repos is missing/],
    [{ ...argsFor(), repos: [] }, /repos is missing or empty/],
    [{ ...argsFor(), scratch: undefined }, /scratch is missing/],
    [{ ...argsFor(), maxRounds: 0 }, /maxRounds/],
    [{ ...argsFor(), repos: [{ ...demo, dir: "" }] }, /needs repo and dir/],
    [{ ...argsFor(), repos: [{ ...demo, repo: 5 }] }, /needs repo and dir/],
    [{ ...argsFor(), repos: [{ ...demo, dir: 5 }] }, /needs repo and dir/],
    [argsFor({ number: -1 }), /ticket without a number above 0/],
    [argsFor({ number: "5" }), /ticket without a number above 0/],
    [argsFor({ pr: "7", branch: "topic" }), /demo#5 has a pr that isn't a number above 0/],
    [argsFor({ pr: 0 }), /demo#5 has a pr that isn't a number above 0/],
    [argsFor({ pr: 7, branch: "topic", history: {} }), /demo#5 has a history that isn't a list/],
    ...["", 5, "-x", "a b", "a;b"].map((base) => [argsFor({ base }), /demo#5 has a base that isn't a branch name/]),
    [{ ...argsFor(), repos: [{ ...demo, tickets: [] }] }, /demo has no tickets/],
    [{ ...argsFor(), repos: [{ ...demo, tickets: undefined }] }, /demo has no tickets/],
    [{ ...argsFor(), repos: [{ ...demo, tickets: [{}] }] }, /ticket without a number/],
    [{ ...argsFor(), repos: [demo, { ...demo, repo: "Demo" }] }, /Demo is listed twice/],
  ];
  for (const [args, reason] of cases) await rejects(run(args), reason);
});

test("13: a malformed history entry is named by repo, ticket and place", async () => {
  const good = { round: 1, findings: [finding()], rebuttals: [] };
  const without = (name) => ({ ...good, [name]: undefined });
  const withFinding = (more) => ({ ...good, findings: [finding(), { ...finding(), ...more }] });
  const cases = [
    [null, " must be an object"],
    ["round 2", " must be an object"],
    [[], " must be an object"],
    [without("round"), ".round is missing"],
    [without("findings"), ".findings is missing"],
    [without("rebuttals"), ".rebuttals is missing"],
    [{ ...good, round: "1" }, ".round must be a whole number, 0 or above"],
    [{ ...good, round: 1.5 }, ".round must be a whole number, 0 or above"],
    [{ ...good, round: -1 }, ".round must be a whole number, 0 or above"],
    [{ ...good, findings: {} }, ".findings must be a list"],
    [{ ...good, findings: ["It breaks"] }, ".findings[0] must be an object"],
    [withFinding({ severity: "major" }), ".findings[1].severity must be blocking or should-fix or nit"],
    [withFinding({ area: undefined }), ".findings[1].area is missing"],
    [withFinding({ fix: 5 }), ".findings[1].fix must be text"],
    [{ ...good, rebuttals: "none" }, ".rebuttals must be a list"],
    [{ ...good, rebuttals: [{ finding: "1" }] }, ".rebuttals[0].evidence is missing"],
    [{ ...good, docs: null }, ".docs must be a list"],
    [{ ...good, docs: ["README.md"] }, ".docs[0] must be an object"],
    [{ ...good, fixed: "yes" }, ".fixed must be true"],
    [{ ...good, documented: 1 }, ".documented must be true"],
    [{ ...good, findings: [] }, " is round 1 but has no findings"],
    [{ ...good, round: 0 }, " is round 0, before any review, but has findings"],
  ];
  for (const [entry, problem] of cases) {
    const args = argsFor({ pr: 7, branch: "topic", history: [good, entry] });
    await rejects(run(args), { message: `Bad arguments: demo#5: history[1]${problem}` });
  }
});

test("13: every problem in a history is reported at once", async () => {
  const history = [{ round: 0, findings: [] }, 5];
  await rejects(run(argsFor({ pr: 7, branch: "topic", history })), {
    message: "Bad arguments: demo#5: history[0].rebuttals is missing; demo#5: history[1] must be an object",
  });
});

test("13: a history with empty words, as an agent may leave them, is still good", async () => {
  const blank = { severity: "nit", area: "code", location: "", problem: "", fix: "" };
  const { result } = await run(argsFor(), [OPENED, changes(blank), null]);
  const next = await run(resume(result), [{ ...FIXED, rebuttals: [{ finding: "", evidence: "" }] }, null]);
  const last = await run(resume(next.result), [APPROVED]);
  equal(last.result.approved, true);
});

test("13: arguments no longer used are ignored", async () => {
  const more = { mergeScript: "/a/merge_pr.sh", logPath: "/a/log.md" };
  const { result } = await run(argsFor({}, more), [OPENED, APPROVED]);
  equal(result.approved, true);
  doesNotMatch(SOURCE, /mergeScript|logPath/);
});

test("meta comes first and is a pure literal", () => {
  match(SOURCE, /^export const meta = \{/);
  const literal = SOURCE.slice(SOURCE.indexOf("{"), SOURCE.indexOf("\n}\n") + 2);
  equal(new Function(`return ${literal}`)().name, "ticket-loop");
  doesNotMatch(literal, /`|\.\.\./);
});

test("8: meta says when a ticket's base names a feature branch", () => {
  const literal = SOURCE.slice(SOURCE.indexOf("{"), SOURCE.indexOf("\n}\n") + 2);
  const { description } = new Function(`return ${literal}`)();
  match(description, /a ticket's base names the feature branch its pull request goes into \(main when left out\)/i);
  match(description, /when a ticket needs several pull requests and the steps between them would leave main half done/);
});

test("18: meta says how the engineer and gates are chosen", () => {
  const literal = SOURCE.slice(SOURCE.indexOf("{"), SOURCE.indexOf("\n}\n") + 2);
  const { description, whenToUse, phases } = new Function(`return ${literal}`)();
  match(description, /first step chooses the engineer and the command it checks its work with/);
  match(description, /give engineer and gates on a repo, or on a ticket to override the repo's/);
  equal(phases[0].title, "Choose");
  doesNotMatch(whenToUse + JSON.stringify(phases), /javascript-engineer/);
});
