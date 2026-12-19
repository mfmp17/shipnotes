import { execFileSync } from "node:child_process";

const FIELD = "\x1f";
const RECORD = "\x1e";

const GIT_OPTS = {
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
  stdio: ["ignore", "pipe", "pipe"],
};

/**
 * Reject refs that git would treat as options or that cannot be a single
 * revision. `--end-of-options` is the second line of defence.
 */
export function assertSafeRef(ref, label = "ref") {
  if (typeof ref !== "string" || ref.length === 0) {
    throw new Error(`${label} must be a non-empty git ref`);
  }
  if (ref.startsWith("-") || ref.includes("..") || /[\0\r\n\s]/.test(ref)) {
    throw new Error(`invalid ${label} "${ref}"`);
  }
  return ref;
}

function git(repo, args) {
  try {
    return execFileSync("git", args, { ...GIT_OPTS, cwd: repo });
  } catch (err) {
    const detail = firstGitLine(err);
    const wrapped = new Error(detail || "git command failed");
    wrapped.cause = err;
    throw wrapped;
  }
}

function firstGitLine(err) {
  const text = String(err?.stderr || err?.message || "");
  return text.split("\n").map((line) => line.trim()).find(Boolean) ?? "";
}

/**
 * Parse `git log --pretty=format:%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1f%b%x1e` output.
 * Malformed records (too few fields) are dropped rather than crashing.
 */
export function parseGitLog(out) {
  return String(out ?? "")
    .split(RECORD)
    .map((rec) => rec.replace(/^\n/, ""))
    .filter((rec) => rec.trim().length > 0)
    .map((rec) => {
      const parts = rec.split(FIELD);
      if (parts.length < 5) return null;
      const [hash, shortHash, author, date, subject, body = ""] = parts;
      if (!hash || !shortHash) return null;
      return {
        hash,
        shortHash,
        author,
        date,
        subject: String(subject ?? "").trim(),
        body: String(body ?? "").trim(),
      };
    })
    .filter(Boolean);
}

/**
 * Read commits from a git repository as structured objects.
 * Range semantics match `git log`: `from..to` when `from` is given,
 * otherwise the full history reachable from `to`.
 */
export function readCommits({ repo = ".", from = null, to = "HEAD" } = {}) {
  assertSafeRef(to, "to");
  if (from) assertSafeRef(from, "from");
  const range = from ? `${from}..${to}` : to;
  const format = ["%H", "%h", "%an", "%aI", "%s", "%b"].join(FIELD);
  const out = git(repo, [
    "log",
    "--no-merges",
    `--pretty=format:${format}${RECORD}`,
    "--end-of-options",
    range,
  ]);
  return parseGitLog(out);
}

/**
 * Most recent tag reachable from `to`, or null if there is none.
 * If `to` itself is tagged (e.g. running right after `git tag v2`, or in CI
 * on a tag push), that tag names the release being described — so the range
 * should start at the tag *before* it, not collapse to nothing.
 */
export function latestTag(repo = ".", to = "HEAD") {
  assertSafeRef(to, "to");
  const tag = describe(repo, to);
  if (tag === null) return null;
  try {
    assertSafeRef(tag, "tag");
  } catch {
    return null;
  }
  if (revision(repo, tag) === revision(repo, to)) {
    return describe(repo, `${to}^`);
  }
  return tag;
}

function describe(repo, ref) {
  try {
    return execFileSync("git", ["describe", "--tags", "--abbrev=0", "--end-of-options", ref], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

function revision(repo, ref) {
  // git rev-parse does not honour --end-of-options (it echoes the flag as a
  // "revision"). Callers must pass a ref that cannot start with "-".
  try {
    return execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

/** True if `path` is inside a git work tree. */
export function isGitRepo(repo = ".") {
  try {
    execFileSync("git", ["rev-parse", "--is-inside-work-tree"], {
      cwd: repo,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}
