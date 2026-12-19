import { deepEqual } from "node:assert/strict";
import { equal } from "node:assert/strict";
import { match } from "node:assert/strict";
import { notEqual } from "node:assert/strict";
import { ok } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync } from "node:fs";
import { existsSync } from "node:fs";
import { lstatSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { readFileSync } from "node:fs";
import { readdirSync } from "node:fs";
import { readlinkSync } from "node:fs";
import { rmSync } from "node:fs";
import { symlinkSync } from "node:fs";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const SCRIPTS = [
  { file: "install.sh", shell: "bash" },
  { file: "update.sh", shell: "zsh" },
];
const KINDS = ["agents", "workflows", "rules"];
const FUNCTION = /\nlink_claude_dir\(\) \{\n[\s\S]*?\n\}\n/;

function preamble(file) {
  const text = readFileSync(join(import.meta.dirname, "..", file), "utf8");
  const found = FUNCTION.exec(text);
  ok(found, `${file} defines link_claude_dir`);
  return text.slice(0, found.index + found[0].length);
}

function setUp(t) {
  const root = mkdtempSync(join(tmpdir(), "link-claude-dir-"));
  t.after(() => {
    spawnSync("chmod", ["-R", "u+rwx", root]);
    rmSync(root, { recursive: true, force: true });
  });
  const home = join(root, "home");
  const repo = join(home, "dotfiles");
  const claude = join(home, ".claude");
  for (const kind of KINDS) {
    mkdirSync(join(repo, kind), { recursive: true });
    writeFileSync(join(repo, kind, `${kind}-one.md`), kind);
  }
  return { root, home, repo, claude };
}

function link({ root, home }, shell, file, kinds = KINDS) {
  const script = join(root, `run-${file}`);
  const calls = kinds.map((kind) => `link_claude_dir ${kind}\n`).join("");
  writeFileSync(script, `${preamble(file)}\n${calls}`);
  return spawnSync(shell, [script], {
    env: { HOME: home, PATH: process.env.PATH },
    encoding: "utf8",
  });
}

function succeeds(result) {
  equal(result.status, 0, result.stderr);
  equal(result.stderr, "");
  return result.stdout;
}

function linksFolder({ repo, claude }, kind) {
  ok(lstatSync(join(claude, kind)).isSymbolicLink());
  equal(readlinkSync(join(claude, kind)), join(repo, kind));
}

test("both scripts carry the same link_claude_dir", () => {
  const [install, update] = SCRIPTS.map(({ file }) => FUNCTION.exec(preamble(file))?.[0]);
  equal(install, update);
});

for (const { file, shell } of SCRIPTS) {
  test(`${file}: a fresh home gets a link to each folder`, (t) => {
    const home = setUp(t);
    equal(succeeds(link(home, shell, file)), "");
    for (const kind of KINDS) linksFolder(home, kind);
    deepEqual(readdirSync(home.claude).sort(), [...KINDS].sort());
    equal(readFileSync(join(home.claude, "rules", "rules-one.md"), "utf8"), "rules");
  });

  test(`${file}: a folder of links into the repo, stale ones too, becomes a link`, (t) => {
    const home = setUp(t);
    const folder = join(home.claude, "agents");
    mkdirSync(folder, { recursive: true });
    symlinkSync(join(home.repo, "agents", "agents-one.md"), join(folder, "agents-one.md"));
    symlinkSync(join(home.repo, "agents", "renamed.md"), join(folder, "renamed.md"));
    equal(succeeds(link(home, shell, file, ["agents"])), "");
    linksFolder(home, "agents");
    deepEqual(readdirSync(home.claude), ["agents"]);
    ok(existsSync(join(home.repo, "agents", "agents-one.md")));
  });

  test(`${file}: a folder with a stray real file is backed up, not lost`, (t) => {
    const home = setUp(t);
    const folder = join(home.claude, "agents");
    mkdirSync(folder, { recursive: true });
    symlinkSync(join(home.repo, "agents", "agents-one.md"), join(folder, "agents-one.md"));
    writeFileSync(join(folder, "mine.md"), "my own agent");
    const out = succeeds(link(home, shell, file, ["agents"]));
    match(out, /Existing ~\/\.claude\/agents backed up to .*\/\.claude\/agents\.bak\n/);
    linksFolder(home, "agents");
    equal(readFileSync(join(home.claude, "agents.bak", "mine.md"), "utf8"), "my own agent");
    ok(lstatSync(join(home.claude, "agents.bak", "agents-one.md")).isSymbolicLink());
  });

  test(`${file}: a folder link that is already there is left alone`, (t) => {
    const home = setUp(t);
    mkdirSync(home.claude);
    symlinkSync(join(home.repo, "agents"), join(home.claude, "agents"));
    const before = lstatSync(join(home.claude, "agents")).ino;
    equal(succeeds(link(home, shell, file, ["agents"])), "");
    equal(lstatSync(join(home.claude, "agents")).ino, before);
    deepEqual(readdirSync(home.claude), ["agents"]);
  });

  test(`${file}: a second run after a backup changes nothing`, (t) => {
    const home = setUp(t);
    mkdirSync(join(home.claude, "rules"), { recursive: true });
    writeFileSync(join(home.claude, "rules", "mine.md"), "mine");
    succeeds(link(home, shell, file, ["rules"]));
    equal(succeeds(link(home, shell, file, ["rules"])), "");
    deepEqual(readdirSync(home.claude).sort(), ["rules", "rules.bak"]);
  });

  test(`${file}: an earlier backup is kept and the next one gets a new name`, (t) => {
    const home = setUp(t);
    mkdirSync(join(home.claude, "rules.bak"), { recursive: true });
    writeFileSync(join(home.claude, "rules.bak", "old.md"), "old");
    writeFileSync(join(home.claude, "rules.bak.1"), "older");
    mkdirSync(join(home.claude, "rules"));
    writeFileSync(join(home.claude, "rules", "new.md"), "new");
    match(succeeds(link(home, shell, file, ["rules"])), /backed up to .*\/rules\.bak\.2\n/);
    linksFolder(home, "rules");
    deepEqual(readdirSync(join(home.claude, "rules.bak")), ["old.md"]);
    equal(readFileSync(join(home.claude, "rules.bak.1"), "utf8"), "older");
    equal(readFileSync(join(home.claude, "rules.bak.2", "new.md"), "utf8"), "new");
  });

  for (const [what, make] of [
    ["a hidden file", (folder) => writeFileSync(join(folder, ".DS_Store"), "x")],
    ["a subfolder", (folder) => mkdirSync(join(folder, "nested"))],
    ["a link outside the repo", (folder, home) => symlinkSync(home.root, join(folder, "out"))],
    [
      "a link into a folder whose name only starts the same",
      (folder, home) => symlinkSync(join(home.repo, "agents-old", "x.md"), join(folder, "x.md")),
    ],
  ]) {
    test(`${file}: a folder holding ${what} is backed up`, (t) => {
      const home = setUp(t);
      const folder = join(home.claude, "agents");
      mkdirSync(folder, { recursive: true });
      make(folder, home);
      match(succeeds(link(home, shell, file, ["agents"])), /backed up to .*\/agents\.bak\n/);
      linksFolder(home, "agents");
      equal(readdirSync(join(home.claude, "agents.bak")).length, 1);
    });
  }

  test(`${file}: a real file where the folder goes is backed up`, (t) => {
    const home = setUp(t);
    mkdirSync(home.claude);
    writeFileSync(join(home.claude, "workflows"), "a file");
    match(succeeds(link(home, shell, file, ["workflows"])), /backed up to .*\/workflows\.bak\n/);
    linksFolder(home, "workflows");
    equal(readFileSync(join(home.claude, "workflows.bak"), "utf8"), "a file");
  });

  test(`${file}: a link to somewhere else is replaced and named`, (t) => {
    const home = setUp(t);
    const elsewhere = join(home.root, "elsewhere");
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "kept.md"), "kept");
    mkdirSync(home.claude);
    symlinkSync(elsewhere, join(home.claude, "agents"));
    const out = succeeds(link(home, shell, file, ["agents"]));
    ok(out.includes(`Replaced ~/.claude/agents, which linked to ${elsewhere}\n`));
    linksFolder(home, "agents");
    equal(readFileSync(join(elsewhere, "kept.md"), "utf8"), "kept");
  });

  test(`${file}: a folder it cannot read stops the script and stays`, (t) => {
    const home = setUp(t);
    const folder = join(home.claude, "agents");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "mine.md"), "mine");
    chmodSync(folder, 0o000);
    const result = link(home, shell, file, ["agents"]);
    notEqual(result.status, 0);
    match(result.stderr, /Permission denied/);
    chmodSync(folder, 0o755);
    ok(lstatSync(folder).isDirectory());
    equal(readFileSync(join(folder, "mine.md"), "utf8"), "mine");
  });
}
