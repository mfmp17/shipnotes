import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { latestTag, readCommits, parseGitLog, assertSafeRef, isGitRepo } from "../src/gitlog.js";

let repo;

function git(...args) {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" });
}

function commit(message) {
  git("commit", "--allow-empty", "-m", message);
}

before(() => {
  repo = mkdtempSync(join(tmpdir(), "shipnotes-gitlog-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  git("config", "tag.gpgsign", "false");
});

after(() => {
  rmSync(repo, { recursive: true, force: true });
});

test("latestTag walks the repo's tag history correctly", () => {
  commit("chore: initial commit");
  // No tags at all → null (full history).
  assert.equal(latestTag(repo), null);

  // The only tag points at HEAD → the release has no predecessor → null.
  git("tag", "v1.0.0");
  assert.equal(latestTag(repo), null);

  // HEAD moved past the tag → the tag is the range start.
  commit("feat: add exports");
  commit("fix: handle timeouts");
  assert.equal(latestTag(repo), "v1.0.0");

  // HEAD is tagged again (the tag-push/CI case): the range must start at the
  // previous tag, not collapse to v2.0.0..v2.0.0. Annotated tag on purpose —
  // it must deref to the commit for the comparison to work.
  git("tag", "-a", "v2.0.0", "-m", "release v2");
  assert.equal(latestTag(repo), "v1.0.0");

  // Explicit `to` at a tag behaves the same even when HEAD is elsewhere.
  commit("feat: unreleased work");
  assert.equal(latestTag(repo, "v2.0.0"), "v1.0.0");
  // ...and an untagged `to` still finds the tag before it.
  assert.equal(latestTag(repo), "v2.0.0");
});

test("readCommits returns structured history and honours from..to", () => {
  const all = readCommits({ repo });
  assert.ok(all.length >= 4);
  assert.equal(all[0].subject, "feat: unreleased work");
  assert.match(all[0].hash, /^[0-9a-f]{40}$/);
  assert.equal(all[0].shortHash.length >= 7, true);
  assert.equal(all[0].author, "Test");
  assert.match(all[0].date, /^\d{4}-\d{2}-\d{2}T/);

  const sinceV1 = readCommits({ repo, from: "v1.0.0", to: "HEAD" });
  assert.deepEqual(
    sinceV1.map((c) => c.subject),
    ["feat: unreleased work", "fix: handle timeouts", "feat: add exports"],
  );

  const tagged = readCommits({ repo, from: "v1.0.0", to: "v2.0.0" });
  assert.deepEqual(
    tagged.map((c) => c.subject),
    ["fix: handle timeouts", "feat: add exports"],
  );
});

test("readCommits parses multiline bodies and skips merge commits", () => {
  git("checkout", "-q", "-b", "topic");
  git("commit", "--allow-empty", "-m", "feat: branch work\n\nlong body\nsecond line");
  git("checkout", "-q", "main");
  git("merge", "--no-ff", "topic", "-m", "Merge branch topic");

  const commits = readCommits({ repo, from: "v2.0.0" });
  const subjects = commits.map((c) => c.subject);
  assert.ok(subjects.includes("feat: branch work"));
  assert.ok(subjects.includes("feat: unreleased work"));
  assert.equal(subjects.some((s) => s.startsWith("Merge ")), false);
  const branched = commits.find((c) => c.subject === "feat: branch work");
  assert.equal(branched.body, "long body\nsecond line");
});

test("readCommits returns an empty list for an empty range", () => {
  assert.deepEqual(readCommits({ repo, from: "HEAD", to: "HEAD" }), []);
});

test("readCommits throws on an invalid ref", () => {
  assert.throws(() => readCommits({ repo, to: "does-not-exist" }), /unknown revision|Needed a single revision|bad revision|ambiguous argument/i);
});

test("assertSafeRef rejects option-like and malformed refs", () => {
  for (const ref of ["--output=/tmp/x", "-n", "foo..bar", "has space", "line\nbreak", ""]) {
    assert.throws(() => assertSafeRef(ref, "to"), /invalid|non-empty/, ref);
  }
  assert.equal(assertSafeRef("HEAD~1"), "HEAD~1");
  assert.equal(assertSafeRef("v1.0.0"), "v1.0.0");
});

test("readCommits refuses a --output injection ref and writes no file", () => {
  const dest = join(tmpdir(), `shipnotes-inject-${process.pid}`);
  try {
    assert.throws(() => readCommits({ repo, to: `--output=${dest}` }), /invalid to/);
    assert.equal(existsSync(dest), false);
  } finally {
    rmSync(dest, { force: true });
  }
});

test("parseGitLog drops malformed records and keeps unit separators out of fields", () => {
  const FIELD = "\x1f";
  const RECORD = "\x1e";
  const good = ["a".repeat(40), "abc1234", "Ada", "2026-12-19T00:00:00+00:00", "feat: x", "body"].join(FIELD);
  const parsed = parseGitLog(`${good}${RECORD}\nshort${RECORD}\n`);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].subject, "feat: x");
  assert.equal(parsed[0].body, "body");
  assert.deepEqual(parseGitLog(""), []);
});

test("isGitRepo is false outside a work tree", () => {
  const dir = mkdtempSync(join(tmpdir(), "shipnotes-notgit-"));
  try {
    writeFileSync(join(dir, "readme.txt"), "nope\n");
    assert.equal(isGitRepo(dir), false);
    assert.equal(isGitRepo(repo), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
