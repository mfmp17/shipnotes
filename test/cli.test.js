import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = join(here, "..", "bin", "shipnotes.js");

let repo;

function git(...args) {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" });
}

function commit(message) {
  git("commit", "--allow-empty", "-m", message);
}

function run(args, extra = {}) {
  return spawnSync(process.execPath, [BIN, ...args], {
    encoding: "utf8",
    env: { ...process.env, ANTHROPIC_API_KEY: "", PATH: process.env.PATH },
    ...extra,
  });
}

before(() => {
  repo = mkdtempSync(join(tmpdir(), "shipnotes-cli-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  git("config", "tag.gpgsign", "false");
  commit("chore: initial commit");
  git("tag", "v1.0.0");
  commit("feat: add CSV export");
  commit("fix: handle timeouts");
});

after(() => {
  rmSync(repo, { recursive: true, force: true });
});

test("missing or unknown commands exit 2", () => {
  const missing = run([]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /missing command/);

  const unknown = run(["publish"]);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown command/);
});

test("help and version succeed without a command", () => {
  const help = run(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /shipnotes generate/);

  const version = run(["--version"]);
  assert.equal(version.status, 0);
  assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+/);
});

test("invalid format and invalid refs exit 2", () => {
  const fmt = run(["generate", "--repo", repo, "--format", "xml", "--no-llm"]);
  assert.equal(fmt.status, 2);
  assert.match(fmt.stderr, /unknown format/);

  const ref = run(["generate", "--repo", repo, "--to=--output=/tmp/shipnotes-cli-inject", "--no-llm"]);
  assert.equal(ref.status, 2);
  assert.match(ref.stderr, /invalid to/);
  assert.equal(existsSync("/tmp/shipnotes-cli-inject"), false);
});

test("unknown --to exits 1 with a git error", () => {
  const out = run(["generate", "--repo", repo, "--to", "does-not-exist", "--no-llm"]);
  assert.equal(out.status, 1);
  assert.match(out.stderr, /git log failed/);
});

test("empty range exits 0 and writes nothing to stdout", () => {
  const out = run(["generate", "--repo", repo, "--since-tag", "HEAD", "--to", "HEAD", "--no-llm"]);
  assert.equal(out.status, 0);
  assert.equal(out.stdout, "");
  assert.match(out.stderr, /no commits in range/);
});

test("internal-only range exits 0 with nothing to publish", () => {
  const only = mkdtempSync(join(tmpdir(), "shipnotes-internal-"));
  try {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: only });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: only });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: only });
    execFileSync("git", ["config", "commit.gpgsign", "false"], { cwd: only });
    execFileSync("git", ["commit", "--allow-empty", "-m", "chore: tidy"], { cwd: only });
    const out = run(["generate", "--repo", only, "--no-llm"]);
    assert.equal(out.status, 0);
    assert.match(out.stderr, /nothing to publish/);
  } finally {
    rmSync(only, { recursive: true, force: true });
  }
});

test("--output writes the notes file", () => {
  const file = join(repo, "NOTES.md");
  const out = run(["generate", "--repo", repo, "--no-llm", "--output", file]);
  assert.equal(out.status, 0);
  const notes = readFileSync(file, "utf8");
  assert.match(notes, /Add CSV export/);
});

test("--output to an unwritable path exits 1", () => {
  const out = run(["generate", "--repo", repo, "--no-llm", "--output", join(repo, "missing-dir", "NOTES.md")]);
  assert.equal(out.status, 1);
  assert.match(out.stderr, /could not write/);
});

test("non-repo path exits 2", () => {
  const dir = mkdtempSync(join(tmpdir(), "shipnotes-notrepo-cli-"));
  try {
    writeFileSync(join(dir, "x"), "x");
    const out = run(["generate", "--repo", dir, "--no-llm"]);
    assert.equal(out.status, 2);
    assert.match(out.stderr, /not a git repository/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
