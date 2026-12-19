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

function setUp(t, changes = {}, { base = "main" } = {}) {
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
  let started;
  if (base !== "main") {
    git("switch", "-qc", base);
    started = commit("f", "Feature start (#2)\n\nPart of #5.");
    git("push", "-q", "origin", base);
  }
  const baseTip = git("rev-parse", "HEAD");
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
      baseRefName: base,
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
    untouched: gitIn(remote, "rev-parse", "main"),
    started,
    head,
    git,
    gitIn,
    commit,
    calls,
    sleeps: () => read("sleeps").split("\n").filter(Boolean).length,
    onMain: () => gitIn(remote, "log", "-1", "--format=%B", "main"),
    remoteGit: (...words) => gitIn(remote, ...words),
    restate: (details) => {
      const state = JSON.parse(readFileSync(join(root, "state.json"), "utf8"));
      writeFileSync(join(root, "state.json"), JSON.stringify({ ...state, details: { ...state.details, ...details } }));
    },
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
  equal(box.remoteGit("rev-parse", "main"), box.untouched);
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
  match(box.calls("pr merge")[0].join(" "), /--squash .*--subject/);
  deepEqual(box.calls("repo"), []);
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

test("1: merges without checks right away when given --no-ci, and says so", (t) => {
  for (const none of [NO_CHECKS, { out: [] }]) {
    const box = setUp(t, { checks: [none, PASSED] });
    const { status, text } = box.run(["demo", "7", box.dir, "--no-ci"]);
    equal(status, 0, text);
    match(text, /no checks; merging without CI because of --no-ci/);
    equal(box.calls("pr checks").length, 1);
    equal(box.sleeps(), 0);
  }
});

test("1: --no-ci doesn't excuse a failing check", (t) => {
  const FAILED = { out: [{ name: "gates", bucket: "fail" }] };
  for (const checks of [[FAILED], [PENDING, PENDING, FAILED]]) {
    const box = setUp(t, { checks });
    refused(box, box.run(["--no-ci", "demo", "7", box.dir]), /CI failed/);
  }
});

test("1: --no-ci still waits for checks it finds to finish", (t) => {
  const box = setUp(t, { checks: [PENDING, PENDING, PASSED] });
  const { status, text } = box.run(["--no-ci", "demo", "7", box.dir]);
  equal(status, 0, text);
  doesNotMatch(text, /merging without CI/);
  equal(box.sleeps(), 2);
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
    [["demo", "7", box.dir, "--base"], /--base needs a branch name/],
    [["--base", "-x", "demo", "7", box.dir], /'-x' is not a branch name/],
    [["--base", "a b", "demo", "7", box.dir], /'a b' is not a branch name/],
    [["--rebase", "--base", "feature", "demo", "7", box.dir], /--rebase merges only into main/],
    [["--update", "main", "demo", box.dir], /merges main into a feature branch, not into main/],
    [["--update", "feature", "--no-ci", "demo", box.dir], /--update takes no other options/],
    [["--update", "feature", "--rebase", "demo", box.dir], /--update takes no other options/],
    [["--update", "feature", "--base", "x", "demo", box.dir], /--update takes no other options/],
    [["--update", "feature", "demo", "7", box.dir], /usage/],
    [["--update", "feature", "jpstroop/demo", box.dir], /not a repository name/],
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

const FEATURE = { base: "feature" };
const short = (sha) => sha.slice(0, 7);

test("squashes into a feature branch given with --base, and leaves main alone", (t) => {
  const box = setUp(t, { details: { closingIssuesReferences: [] } }, FEATURE);
  const main = box.git("rev-parse", "main");
  const { status, text } = box.run(["--base", "feature", "demo", "7", box.dir]);
  equal(status, 0, text);
  const sha = box.remoteGit("rev-parse", "feature");
  equal(
    box.remoteGit("log", "-1", "--format=%B", "feature"),
    "Do the work (#7)\n\nIt was needed.\n\nPart of #5 is in an earlier one.\n\nCloses #5.",
  );
  equal(box.remoteGit("rev-parse", "main"), main);
  equal(box.git("rev-parse", "main"), main);
  equal(box.git("rev-parse", "feature"), sha);
  deepEqual(box.branches(), ["feature", "main"]);
  match(text, new RegExp(`demo#7 merged as ${short(sha)}; local on feature`));
  match(box.calls("pr merge")[0].join(" "), /--squash .*--subject/);
  equal(
    commentOf(box),
    `Done in #7, squash-merged to the feature branch feature as ${short(sha)}, not on main yet. Branch commits:\n\n` +
      `- ${short(box.head)} Do the work\n\nEarlier pull requests on this ticket, already on feature:\n\n` +
      `- ${short(box.started)} Feature start (#2)\n- ${short(box.earlier)} Earlier part (#3)`,
  );
});

test("a feature branch that isn't checked out here is made locally from GitHub's", (t) => {
  const box = setUp(t, {}, FEATURE);
  box.git("switch", "-q", "main");
  box.git("branch", "-q", "-D", "feature");
  const { status, text } = box.run(["--base", "feature", "demo", "7", box.dir]);
  equal(status, 0, text);
  match(text, /local on main/);
  equal(box.git("rev-parse", "feature"), box.remoteGit("rev-parse", "feature"));
});

test("into a feature branch, comments on the tickets the body closes, as GitHub links none", (t) => {
  const body = "Fixes #6, resolved: #8 and closes jpstroop/elsewhere#9.\n\nPart of #10, see #11.\n\nCloses #5.";
  const box = setUp(t, { details: { body, closingIssuesReferences: [{ number: 6, repository: REPOSITORY }] } }, FEATURE);
  const { status, text } = box.run(["--base", "feature", "demo", "7", box.dir]);
  equal(status, 0, text);
  deepEqual(
    box.calls("issue comment").map((words) => words[2]),
    ["5", "6", "8"],
  );
});

test("into main, only the tickets GitHub links are commented on", (t) => {
  const box = setUp(t, { details: { body: "Closes #8.", closingIssuesReferences: [] } });
  const { status, text } = box.run();
  equal(status, 0, text);
  deepEqual(box.calls("issue comment"), []);
});

test("refuses a pull request whose base isn't the one given", (t) => {
  const intoFeature = setUp(t, {}, FEATURE);
  refused(intoFeature, intoFeature.run(), /merges into feature, not main/);
  const intoMain = setUp(t);
  refused(intoMain, intoMain.run(["--base", "feature", "demo", "7", intoMain.dir]), /merges into main, not feature/);
  const rebased = setUp(t, {}, FEATURE);
  refused(rebased, rebased.run(["--rebase", "demo", "7", rebased.dir]), /merges into feature, not main/);
});

function featureIntoMain(t, changes = {}) {
  const box = setUp(t, changes);
  box.git("switch", "-q", "main");
  box.git("branch", "-q", "-D", "topic");
  box.git("switch", "-qc", "feature");
  const first = box.commit("p", "First part (#8)\n\nPart of #5.");
  box.git("switch", "-q", "main");
  box.commit("q", "Elsewhere (#9)\n\nPart of #5.");
  box.git("push", "-q", "origin", "main");
  const main = box.git("rev-parse", "main");
  box.git("switch", "-q", "feature");
  box.git("merge", "-q", "--no-edit", "main");
  const merge = box.git("rev-parse", "HEAD");
  const last = box.commit("r", "Last part (#10)\n\nCloses #5.");
  box.git("push", "-q", "origin", "feature");
  box.restate({
    title: "Land the feature",
    headRefName: "feature",
    headRefOid: last,
    commits: [
      { oid: first, messageHeadline: "First part (#8)" },
      { oid: merge, messageHeadline: "Merge branch 'main' into feature" },
      { oid: last, messageHeadline: "Last part (#10)" },
    ],
    ...changes.details,
  });
  return { ...box, untouched: main, main, rebase: (more = []) => box.run(["--rebase", ...more, "demo", "7", box.dir]) };
}

test("rebases a feature branch onto main, and lists every commit that landed", (t) => {
  const box = featureIntoMain(t);
  const { status, text } = box.rebase();
  equal(status, 0, text);
  const landed = box.remoteGit("log", "--reverse", "--format=%h %s", `${box.main}..main`).split("\n");
  deepEqual(
    landed.map((line) => line.slice(8)),
    ["First part (#8)", "Last part (#10)"],
  );
  equal(box.remoteGit("log", "-1", "--format=%B", "main"), "Last part (#10)\n\nCloses #5.");
  const merge = box.calls("pr merge")[0];
  match(merge.join(" "), /--rebase --delete-branch --match-head-commit/);
  equal(merge.includes("--subject") || merge.includes("--squash"), false);
  deepEqual(box.branches(), ["main"]);
  match(text, new RegExp(`demo#7 merged as ${landed[1].slice(0, 7)}; local on main`));
  equal(
    commentOf(box),
    `Done in #7, rebase-merged to main, not yet released. Commits now on main:\n\n` +
      landed.map((line) => `- ${line}`).join("\n") +
      `\n\nEarlier pull requests on this ticket, already on main:\n\n` +
      `- ${short(box.main)} Elsewhere (#9)\n- ${short(box.earlier)} Earlier part (#3)`,
  );
  deepEqual(box.calls("repo").map((words) => words.slice(0, 2)), [["repo", "view"]]);
  deepEqual(
    box.calls("").map((words) => words.slice(0, 2).join(" ")).slice(-5, -2),
    ["pr view", "api repos/jpstroop/demo/git/ref/heads/main", "pr merge"],
  );
});

test("lists only the feature's commits when main moved after the feature branch was last pushed", (t) => {
  const box = featureIntoMain(t);
  box.git("switch", "-q", "main");
  const other = box.commit("o", "Other ticket (#11)\n\nCloses #6.");
  box.git("push", "-q", "origin", "main");
  box.git("switch", "-q", "feature");
  const { status, text } = box.rebase();
  equal(status, 0, text);
  const landed = box.remoteGit("log", "--reverse", "--format=%h %s", `${other}..main`).split("\n");
  deepEqual(
    landed.map((line) => line.slice(8)),
    ["First part (#8)", "Last part (#10)"],
  );
  equal(
    commentOf(box).split("\n\nEarlier")[0],
    `Done in #7, rebase-merged to main, not yet released. Commits now on main:\n\n` +
      landed.map((line) => `- ${line}`).join("\n"),
  );
  doesNotMatch(commentOf(box), /Other ticket/);
});

test("--base main with --rebase is the same as --rebase alone", (t) => {
  const box = featureIntoMain(t);
  const { status, text } = box.rebase(["--base", "main"]);
  equal(status, 0, text);
  match(box.onMain(), /^Last part/);
});

test("won't rebase where the repository doesn't allow it, and leaves its settings alone", (t) => {
  const cases = [
    [{ out: { rebaseMergeAllowed: false } }, /jpstroop\/demo doesn't allow rebase merges; turn on "Allow rebase merging"/],
    [{ error: "HTTP 404\n", status: 1 }, /couldn't read whether jpstroop\/demo allows rebase merges/],
    [{ out: "{}" }, /couldn't read whether/],
    [{ out: "nonsense" }, /couldn't read whether/],
  ];
  for (const [repoView, reason] of cases) {
    const box = featureIntoMain(t, { repoView });
    refused(box, box.rebase(), reason);
    deepEqual(box.calls("pr checks"), []);
    deepEqual(box.calls("repo").map((words) => words[1]), ["view"]);
  }
});

test("says why when GitHub refuses the rebase merge itself", (t) => {
  const mergeError = { error: "Merge method rebase merging is not allowed on this repository\n", status: 1 };
  const box = featureIntoMain(t, { mergeError });
  const { status, text } = box.rebase();
  equal(status, 1, text);
  match(text, /rebase merging is not allowed/);
  match(text, /NOT MERGED: demo#7 is still OPEN after gh pr merge failed; see the error above; GitHub rebases only/);
  match(text, /a branch that applies to main without conflicts, in a repository that allows rebase merges/);
  deepEqual(box.calls("issue comment"), []);
});

test("a rebase needs the commit main is on just before merging", (t) => {
  const cases = [
    { error: "gh: Not Found (HTTP 404)\n", status: 1 },
    { out: "{}" },
    { out: "nonsense" },
    { out: { object: { sha: "abc1234" } } },
  ];
  for (const mainRef of cases) {
    const box = featureIntoMain(t, { mainRef });
    refused(box, box.rebase(), /NOT MERGED: couldn't read the commit main is on/);
  }
});

test("a squash merge doesn't read the commit main is on", (t) => {
  const box = setUp(t, { mainRef: { error: "gh: Not Found (HTTP 404)\n", status: 1 } });
  equal(box.run().status, 0);
  deepEqual(box.calls("api"), []);
});

test("a rebase that didn't land on the commit main was on comments on no ticket", (t) => {
  const box = featureIntoMain(t);
  const state = join(box.root, "state.json");
  const sha = box.git("rev-parse", "feature~1^1");
  writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, "utf8")), mainRef: { out: { object: { sha } } } }));
  const result = box.rebase();
  mergedButNot(result, /couldn't list the commits demo#7 put on main; no ticket was commented on/);
  deepEqual(box.calls("issue comment"), []);
});

test("a rebase whose commits can't be listed comments on no ticket", (t) => {
  const box = featureIntoMain(t);
  box.git("config", "remote.origin.url", "ssh://git@github.com/jpstroop/demo.git");
  const result = box.rebase();
  mergedButNot(result, /couldn't list the commits demo#7 put on main; no ticket was commented on/);
  deepEqual(box.calls("issue comment"), []);
});

const update = (box) => box.run(["--update", "feature", "demo", box.dir]);

function mainMoved(box) {
  box.git("switch", "-q", "main");
  const hotfix = box.commit("h", "Hotfix (#12)");
  box.git("push", "-q", "origin", "main");
  return hotfix;
}

test("--update merges main into a feature branch on GitHub, then here", (t) => {
  const box = setUp(t, {}, FEATURE);
  const hotfix = mainMoved(box);
  const feature = box.git("rev-parse", "feature");
  box.git("switch", "-q", "feature");
  const { status, text } = update(box);
  equal(status, 0, text);
  const sha = box.remoteGit("rev-parse", "feature");
  equal(box.remoteGit("log", "-1", "--format=%P %s", "feature"), `${feature} ${hotfix} Merge main into feature`);
  equal(box.git("rev-parse", "feature"), sha);
  match(text, new RegExp(`merged main into feature as ${short(sha)}; local on feature`));
  deepEqual(box.calls(""), [
    [
      ...["api", "-X", "POST", "repos/jpstroop/demo/merges"],
      ...["-f", "base=feature", "-f", "head=main", "-f", "commit_message=Merge main into feature"],
    ],
  ]);
});

test("--update brings the local feature branch along without checking it out", (t) => {
  const box = setUp(t, {}, FEATURE);
  mainMoved(box);
  const { status, text } = update(box);
  equal(status, 0, text);
  match(text, /local on main/);
  equal(box.git("rev-parse", "feature"), box.remoteGit("rev-parse", "feature"));
});

test("--update says when the feature branch already has everything on main", (t) => {
  const box = setUp(t, {}, FEATURE);
  const feature = box.remoteGit("rev-parse", "feature");
  const { status, text } = update(box);
  equal(status, 0, text);
  match(text, /feature already has everything on main; local on topic/);
  equal(box.remoteGit("rev-parse", "feature"), feature);
});

test("--update stops on a conflict or any other error from GitHub", (t) => {
  const cases = [
    [
      { error: "gh: Merge conflict (HTTP 409)\n", status: 1 },
      /main and feature conflict; merge main into feature in a checkout, resolve the conflicts and push/,
    ],
    [{ error: "gh: Not Found (HTTP 404)\n", status: 1 }, /couldn't merge main into feature; see the error above/],
  ];
  for (const [updateError, reason] of cases) {
    const box = setUp(t, { updateError }, FEATURE);
    const feature = box.git("rev-parse", "feature");
    const { status, text } = update(box);
    equal(status, 1, text);
    match(text, /NOT MERGED/);
    match(text, reason);
    match(text, new RegExp(updateError.error.trim().replace(/[()]/g, "\\$&")));
    equal(box.git("rev-parse", "feature"), feature);
  }
});

test("--update reports a merge it can't read, or a local branch it can't bring along", (t) => {
  for (const out of ["{}", "nonsense", { sha: "" }]) {
    const box = setUp(t, { afterUpdate: { out } }, FEATURE);
    mainMoved(box);
    const { status, text } = update(box);
    equal(status, 2, text);
    match(text, /MERGED main into feature, but couldn't read the merge commit; the local checkout was left alone/);
  }
  const box = setUp(t, {}, FEATURE);
  mainMoved(box);
  box.git("switch", "-q", "feature");
  box.commit("l", "Only here");
  const result = update(box);
  equal(result.status, 2, result.text);
  match(result.text, /merged main into feature as/);
  match(result.text, /THE MERGE WENT THROUGH[\s\S]*couldn't bring feature up to date/);

  const offline = setUp(t, {}, FEATURE);
  mainMoved(offline);
  offline.git("config", "remote.origin.url", "ssh://git@github.com/jpstroop/demo.git");
  const unfetched = update(offline);
  equal(unfetched.status, 2, unfetched.text);
  match(unfetched.text, /couldn't fetch feature into/);
});
