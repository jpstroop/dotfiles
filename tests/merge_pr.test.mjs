import { deepEqual } from "node:assert/strict";
import { doesNotMatch } from "node:assert/strict";
import { equal } from "node:assert/strict";
import { match } from "node:assert/strict";
import { notEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { readFileSync } from "node:fs";
import { rmSync } from "node:fs";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const SCRIPT = join(import.meta.dirname, "../workflows/merge_pr.sh");
const STAND_INS = join(import.meta.dirname, "stand-ins");
const PASSED = { out: [{ name: "gates", bucket: "pass" }] };
const PENDING = { out: [{ name: "gates", bucket: "pending" }] };
const NO_CHECKS = { error: "no checks reported on the 'topic' branch\n", status: 1 };
const REPOSITORY = { name: "demo", owner: { login: "jpstroop" } };

function setUp(t, changes = {}) {
  const root = mkdtempSync(join(tmpdir(), "merge-pr-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const remotes = join(root, "remotes");
  const remote = join(remotes, "jpstroop/demo.git");
  const dir = join(root, "my checkout");
  mkdirSync(home);
  mkdirSync(remote, { recursive: true });
  writeFileSync(
    join(home, ".gitconfig"),
    `[user]\nname = Test\nemail = test@example.com\n[init]\ndefaultBranch = main\n` +
      `[url "${remotes}/"]\ninsteadOf = git@github.com:\ninsteadOf = https://github.com/\n`,
  );
  const env = {
    HOME: home,
    PATH: `${STAND_INS}:${process.env.PATH}`,
    STAND_IN_DIR: root,
    GIT_ALLOW_PROTOCOL: "file",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const gitIn = (folder, ...words) =>
    execFileSync("git", ["-C", folder, ...words], { env, encoding: "utf8", stdio: "pipe" }).trim();
  const git = (...words) => gitIn(dir, ...words);
  const commit = (file, message) => {
    writeFileSync(join(dir, file), message);
    git("add", file);
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  gitIn(remote, "init", "-q", "--bare");
  gitIn(root, "init", "-q", dir);
  git("remote", "add", "origin", "git@github.com:jpstroop/demo.git");
  commit("a", "Start");
  const earlier = commit("b", "Earlier part (#3)\n\nPart of #5.");
  commit("c", "Another ticket (#4)\n\nPart of #55.");
  git("push", "-q", "origin", "main");
  git("switch", "-qc", "topic");
  const head = commit("d", "Do the work\n\nPart of #5.");
  git("push", "-q", "origin", "topic");

  const state = {
    remote,
    checks: [PASSED],
    ...changes,
    details: {
      title: "Do the work",
      body: "It was needed.\n\nPart of #5 is in an earlier one.\n\nCloses #5.",
      state: "OPEN",
      baseRefName: "main",
      headRefName: "topic",
      headRefOid: head,
      commits: [{ oid: head, messageHeadline: "Do the work" }],
      closingIssuesReferences: [{ number: 5, repository: REPOSITORY }],
      ...changes.details,
    },
  };
  writeFileSync(join(root, "state.json"), JSON.stringify(state));

  const read = (file) => (existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : "");
  const calls = (command) =>
    read("calls")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((words) => words.join(" ").startsWith(command));
  return {
    root,
    dir,
    env,
    earlier,
    head,
    git,
    gitIn,
    commit,
    calls,
    sleeps: () => read("sleeps").split("\n").filter(Boolean).length,
    onMain: () => gitIn(remote, "log", "-1", "--format=%B", "main"),
    branches: () => git("branch", "--format=%(refname:short)").split("\n"),
    run: (words = ["demo", "7", dir], cwd = root) => {
      const { status, stdout, stderr } = spawnSync("zsh", [SCRIPT, ...words], { env, cwd, encoding: "utf8" });
      return { status, text: stdout + stderr };
    },
  };
}

function refused(box, result, reason) {
  equal(result.status, 1, result.text);
  match(result.text, /NOT MERGED/);
  match(result.text, reason);
  deepEqual(box.calls("pr merge"), []);
  match(box.onMain(), /^Another ticket/);
}

const commentOf = (box) => box.calls("issue comment")[0].at(-1);

test("merges with the pull request's own title and body, then updates the checkout and the ticket", (t) => {
  const box = setUp(t);
  const { status, text } = box.run();
  equal(status, 0, text);
  equal(
    box.onMain(),
    "Do the work (#7)\n\nIt was needed.\n\nPart of #5 is in an earlier one.\n\nCloses #5.",
  );
  const sha = box.git("rev-parse", "main");
  equal(sha, box.gitIn(join(box.root, "remotes/jpstroop/demo.git"), "rev-parse", "main"));
  deepEqual(box.branches(), ["main"]);
  match(text, new RegExp(`demo#7 merged as ${sha.slice(0, 7)}; local on main`));
  equal(box.calls("pr view").length, 3);
  equal(
    commentOf(box),
    `Done in #7, squash-merged to main as ${sha.slice(0, 7)}, not yet released. Branch commits:\n\n` +
      `- ${box.head.slice(0, 7)} Do the work\n\nEarlier pull requests on this ticket, already on main:\n\n` +
      `- ${box.earlier.slice(0, 7)} Earlier part (#3)`,
  );
});

test("updates main from another branch without leaving it", (t) => {
  const box = setUp(t);
  box.git("switch", "-qc", "other", "main");
  const { status, text } = box.run();
  equal(status, 0, text);
  match(text, /local on other/);
  match(box.git("log", "-1", "--format=%s", "main"), /^Do the work/);
  deepEqual(box.branches(), ["main", "other"]);
});

test("1: refuses when the checks can't be read", (t) => {
  for (const error of ["error connecting to api.github.com\n", "HTTP 401: Bad credentials\n"]) {
    const box = setUp(t, { checks: [{ error, status: 1 }] });
    const result = box.run(["--no-ci", "demo", "7", box.dir]);
    refused(box, result, /couldn't read the checks/);
    match(result.text, new RegExp(error.trim()));
  }
});

test("1: refuses checks that make no sense", (t) => {
  for (const out of ["", "{}", "[{}", "[1]"]) {
    const box = setUp(t, { checks: [{ out }] });
    refused(box, box.run(["--no-ci", "demo", "7", box.dir]), /couldn't understand the checks/);
  }
});

test("1: refuses a pull request with no checks, after a bounded wait", (t) => {
  for (const none of [NO_CHECKS, { out: [] }]) {
    const box = setUp(t, { checks: [none] });
    refused(box, box.run(), /no checks; if the repository has no CI, run again with --no-ci/);
    equal(box.sleeps(), 29);
  }
});

test("1: merges without checks when given --no-ci, and says so", (t) => {
  const box = setUp(t, { checks: [NO_CHECKS] });
  const { status, text } = box.run(["demo", "7", box.dir, "--no-ci"]);
  equal(status, 0, text);
  match(text, /no checks; merging without CI because of --no-ci/);
});

test("1: --no-ci doesn't excuse a failing check", (t) => {
  const box = setUp(t, { checks: [NO_CHECKS, { out: [{ name: "gates", bucket: "fail" }] }] });
  refused(box, box.run(["--no-ci", "demo", "7", box.dir]), /CI failed/);
});

test("1: waits for slow checks to register and finish", (t) => {
  const skipped = { out: [{ name: "gates", bucket: "pass" }, { name: "deploy", bucket: "skipping" }] };
  const box = setUp(t, { checks: [NO_CHECKS, NO_CHECKS, PENDING, skipped] });
  const { status, text } = box.run();
  equal(status, 0, text);
  equal(box.sleeps(), 3);
});

test("1: gives up on checks that never finish", (t) => {
  const box = setUp(t, { checks: [PENDING] });
  refused(box, box.run(), /still running/);
  equal(box.sleeps(), 359);
});

test("2: a failing check is seen whatever its name", (t) => {
  for (const bucket of ["fail", "cancel", "something new"]) {
    const box = setUp(t, {
      checks: [{ out: [{ name: "gates", bucket: "pass" }, { name: "must pass", bucket }] }],
    });
    const result = box.run();
    refused(box, result, /CI failed/);
    match(result.text, /must pass/);
  }
});

test("3: refuses when the pull request can't be read", (t) => {
  const box = setUp(t, { detailsError: { error: "error connecting to api.github.com\n", status: 1 } });
  refused(box, box.run(), /couldn't read demo#7/);
});

test("3: refuses when anything needed is empty or missing", (t) => {
  const cases = [
    [{ title: "" }, /no readable title/],
    [{ body: " \r\n" }, /no readable body/],
    [{ headRefName: "" }, /no readable headRefName/],
    [{ headRefOid: null }, /no readable headRefOid/],
    [{ commits: [] }, /couldn't read the commits/],
    [{ closingIssuesReferences: null }, /couldn't read the tickets/],
  ];
  for (const [details, reason] of cases) {
    const box = setUp(t, { details });
    refused(box, box.run(), reason);
  }
});

test("3: merges with the title, body and tickets as they are once the checks pass", (t) => {
  const box = setUp(t, {
    checks: [PENDING, PASSED],
    laterDetails: { title: "Better title", body: "Part of #5.", closingIssuesReferences: [] },
  });
  const { status, text } = box.run();
  equal(status, 0, text);
  equal(box.onMain(), "Better title (#7)\n\nPart of #5.");
  deepEqual(box.calls("issue comment"), []);
});

test("3: refuses when the pull request changed for the worse during the wait", (t) => {
  const cases = [
    [{ laterDetails: { baseRefName: "other" } }, /merges into other, not main/],
    [{ laterDetails: { state: "CLOSED" } }, /is CLOSED, not open/],
    [{ laterDetails: { body: "" } }, /no readable body/],
    [{ laterDetailsError: { error: "timeout\n", status: 1 } }, /couldn't read demo#7/],
  ];
  for (const [changes, reason] of cases) {
    const box = setUp(t, { checks: [PENDING, PASSED], ...changes });
    refused(box, box.run(), reason);
  }
});

test("6: refuses new commits that arrive during the wait", (t) => {
  for (const checks of [[PENDING, PASSED], [NO_CHECKS]]) {
    const box = setUp(t, { checks, laterDetails: { headRefOid: "0".repeat(40) } });
    refused(box, box.run(["--no-ci", "demo", "7", box.dir]), /new commits since the checks were read/);
  }
});

test("refuses a pull request that isn't open or doesn't merge into main", (t) => {
  const closed = setUp(t, { details: { state: "CLOSED" } });
  refused(closed, closed.run(), /is CLOSED, not open/);
  const stacked = setUp(t, { details: { baseRefName: "other" } });
  refused(stacked, stacked.run(), /merges into other, not main/);
});

const MERGE_COMMIT = "abcdef1".padEnd(40, "0");

function alreadyMerged(box, result, commit) {
  equal(result.status, 3, result.text);
  match(result.text, /ALREADY MERGED: demo#7 was merged before this run/);
  match(result.text, commit);
  doesNotMatch(result.text, /NOT MERGED/);
  deepEqual(box.calls("pr merge"), []);
  deepEqual(box.calls("issue comment"), []);
  deepEqual(box.branches(), ["main", "topic"]);
  equal(box.git("branch", "--show-current"), "topic");
  equal(box.git("rev-parse", "main"), box.git("rev-parse", "topic~1"));
}

test("says a pull request was already merged, and leaves everything alone", (t) => {
  const merged = { state: "MERGED", mergeCommit: { oid: MERGE_COMMIT } };
  for (const more of [{}, { body: "" }, { commits: [] }, { baseRefName: "other" }]) {
    const box = setUp(t, { details: { ...merged, ...more } });
    alreadyMerged(box, box.run(), /as abcdef1;/);
    deepEqual(box.calls("pr checks"), []);
  }
});

test("says so when someone else merges the pull request during the wait", (t) => {
  const laterDetails = { state: "MERGED", mergeCommit: { oid: MERGE_COMMIT } };
  const box = setUp(t, { checks: [PENDING, PASSED], laterDetails });
  alreadyMerged(box, box.run(), /as abcdef1;/);
});

test("says a pull request was already merged even when its merge commit can't be read", (t) => {
  for (const mergeCommit of [null, {}, { oid: "" }]) {
    const box = setUp(t, { details: { state: "MERGED", mergeCommit } });
    alreadyMerged(box, box.run(), /couldn't read the merge commit/);
  }
});

test("4: refuses bad arguments and folders before asking GitHub anything", (t) => {
  const box = setUp(t);
  const plain = join(box.root, "plain");
  mkdirSync(plain);
  const cases = [
    [["demo", "7"], /usage/],
    [["demo", "7", box.dir, "more"], /usage/],
    [["--force", "demo", "7", box.dir], /unknown option --force/],
    [["jpstroop/demo", "7", box.dir], /not a repository name/],
    [["demo", "topic", box.dir], /not a pull request number/],
    [["demo", "7", ""], /not a folder/],
    [["demo", "7", join(box.root, "missing")], /not a folder/],
    [["demo", "7", plain], /not a git checkout/],
    [["other", "7", box.dir], /not a checkout of jpstroop\/other/],
  ];
  for (const [words, reason] of cases) {
    refused(box, box.run(words, box.dir), reason);
  }
  deepEqual(box.calls(""), []);
  deepEqual(box.branches(), ["main", "topic"]);
});

test("4: knows the repository by any of its GitHub addresses, and no other", (t) => {
  const box = setUp(t, { detailsError: { error: "stop here\n", status: 1 } });
  const good = [
    "git@github.com:jpstroop/demo",
    "ssh://git@github.com/jpstroop/demo.git",
    "https://github.com/jpstroop/demo.git",
    "https://someone@github.com/JPStroop/Demo/",
  ];
  const bad = [
    "https://github.com/someone/demo.git",
    "https://example.com/github.com/jpstroop/demo.git",
    "git@github.com:jpstroop/demo-two.git",
    "git@github.com.example.com:jpstroop/demo.git",
  ];
  for (const url of good) {
    box.git("config", "remote.origin.url", url);
    refused(box, box.run(), /couldn't read demo#7/);
  }
  for (const url of bad) {
    box.git("config", "remote.origin.url", url);
    refused(box, box.run(), /not a checkout of jpstroop\/demo/);
  }
});

test("5: comments on the tickets GitHub says it closes, in this repository only", (t) => {
  const box = setUp(t, {
    details: {
      body: "This closes #5 and fixes #6.\n\nCloses #8.",
      closingIssuesReferences: [
        { number: 5, repository: REPOSITORY },
        { number: 6, repository: REPOSITORY },
        { number: 9, repository: { name: "elsewhere", owner: { login: "jpstroop" } } },
        { number: 10, repository: { name: "demo", owner: { login: "someone" } } },
      ],
    },
  });
  const { status, text } = box.run();
  equal(status, 0, text);
  deepEqual(
    box.calls("issue comment").map((words) => words[2]),
    ["5", "6"],
  );
});

test("5: says when it closes no tickets", (t) => {
  const box = setUp(t, { details: { closingIssuesReferences: [] } });
  const { status, text } = box.run();
  equal(status, 0, text);
  match(text, /demo#7 closes no tickets/);
  deepEqual(box.calls("issue comment"), []);
});

test("6: merges only the commit that was checked", (t) => {
  const box = setUp(t);
  box.commit("e", "Pushed while the checks ran");
  box.git("push", "-q", "origin", "topic");
  const { status, text } = box.run();
  equal(status, 1, text);
  match(text, /Head branch was modified/);
  match(text, /NOT MERGED: demo#7 is still OPEN/);
  match(box.onMain(), /^Another ticket/);
  deepEqual(box.branches(), ["main", "topic"]);
});

test("7: shows why a merge failed", (t) => {
  const box = setUp(t, { mergeError: { error: "Pull request is not mergeable\n", status: 1 } });
  const { status, text } = box.run();
  equal(status, 1, text);
  match(text, /Pull request is not mergeable/);
  match(text, /NOT MERGED/);
});

const UNREADABLE = { error: "timeout\n", status: 1 };
const STILL_OPEN = { out: { state: "OPEN", mergeCommit: null } };

test("7: reads the state again when it lags behind the merge", (t) => {
  for (const early of [STILL_OPEN, UNREADABLE, { out: { state: "MERGED", mergeCommit: null } }]) {
    const box = setUp(t, { mergedViews: [early, early, early, early] });
    const { status, text } = box.run();
    equal(status, 0, text);
    match(text, /demo#7 merged as/);
    match(text, /commented on #5/);
    equal(box.sleeps(), 4);
  }
});

test("7: a merge gh accepted but whose state never agrees is unconfirmed", (t) => {
  for (const view of [STILL_OPEN, UNREADABLE]) {
    const box = setUp(t, { mergedViews: Array(5).fill(view) });
    const { status, text } = box.run();
    equal(status, 1, text);
    match(text, /NOT CONFIRMED/);
    doesNotMatch(text, /NOT MERGED/);
    deepEqual(box.calls("issue comment"), []);
  }
});

test("7: a failed merge whose state can't be read is unconfirmed", (t) => {
  const box = setUp(t, { mergedViews: Array(5).fill(UNREADABLE), mergeError: UNREADABLE });
  const { status, text } = box.run();
  equal(status, 1, text);
  match(text, /NOT CONFIRMED/);
});

test("7: says a merge went through when only its commit can't be read", (t) => {
  const view = { out: { state: "MERGED", mergeCommit: null } };
  const { status, text } = setUp(t, { mergedViews: Array(5).fill(view) }).run();
  equal(status, 2, text);
  match(text, /MERGED demo#7, but couldn't read the merge commit/);
});

function mergedButNot(result, reason) {
  equal(result.status, 2, result.text);
  match(result.text, /demo#7 merged as/);
  match(result.text, /THE MERGE WENT THROUGH/);
  match(result.text, reason);
}

test("7: reports an error gh gives after merging", (t) => {
  const box = setUp(t, { afterMerge: { error: "failed to delete remote branch\n", status: 1 } });
  const result = box.run();
  mergedButNot(result, /gh reported an error after merging/);
  match(result.text, /failed to delete remote branch/);
});

test("7: reports a main that can't be brought up to date", (t) => {
  const box = setUp(t);
  box.git("switch", "-q", "main");
  const local = box.commit("z", "Only here");
  mergedButNot(box.run(), /couldn't bring main up to date/);
  equal(box.git("rev-parse", "main"), local);

  const elsewhere = setUp(t);
  elsewhere.git("switch", "-q", "main");
  elsewhere.commit("z", "Only here");
  elsewhere.git("switch", "-qc", "other");
  mergedButNot(elsewhere.run(), /couldn't bring main up to date/);
});

test("7: reports a checkout that can't switch to main", (t) => {
  const box = setUp(t);
  box.git("worktree", "add", "-q", join(box.root, "second"), "main");
  mergedButNot(box.run(), /couldn't switch .* to main/);
});

test("7: reports a failed fetch and leaves the branches alone", (t) => {
  const box = setUp(t);
  box.git("config", "remote.origin.url", "ssh://git@github.com/jpstroop/demo.git");
  mergedButNot(box.run(), /couldn't fetch main/);
  deepEqual(box.branches(), ["main", "topic"]);
});

test("7: reports a failed comment and still makes the others", (t) => {
  const box = setUp(t, {
    commentErrors: { 5: { error: "HTTP 502\n", status: 1 } },
    details: {
      closingIssuesReferences: [
        { number: 5, repository: REPOSITORY },
        { number: 6, repository: REPOSITORY },
      ],
    },
  });
  const result = box.run();
  mergedButNot(result, /couldn't comment on #5/);
  match(result.text, /HTTP 502/);
  match(result.text, /commented on #6/);
});

test("8: keeps a local branch with commits that were never pushed, and says so", (t) => {
  const box = setUp(t);
  const local = box.commit("e", "Not pushed yet");
  const { status, text } = box.run();
  equal(status, 0, text);
  match(text, /kept the local branch topic/);
  equal(box.git("rev-parse", "topic"), local);
  notEqual(local, box.head);
});

test("8: deletes a local branch that is behind the pull request", (t) => {
  const box = setUp(t);
  const behind = box.git("rev-parse", "topic");
  const head = box.commit("e", "Pushed from elsewhere");
  box.git("push", "-q", "origin", "topic");
  box.git("reset", "-q", "--hard", behind);
  const statePath = join(box.root, "state.json");
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  const commits = [...state.details.commits, { oid: head, messageHeadline: "Pushed from elsewhere" }];
  writeFileSync(
    statePath,
    JSON.stringify({ ...state, details: { ...state.details, headRefOid: head, commits } }),
  );
  const { status, text } = box.run();
  equal(status, 0, text);
  deepEqual(box.branches(), ["main"]);
});
