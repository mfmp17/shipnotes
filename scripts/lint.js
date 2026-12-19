#!/usr/bin/env node
// Zero-dependency lint: syntax-check every JS file and reject a few unsafe
// patterns (shell-invoking child_process helpers, eval).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const SKIP = new Set(["node_modules", ".git", ".demo-tmp", ".site-tmp", ".demo-preview"]);

const files = [];
walk(root);

let failed = 0;
for (const file of files) {
  const rel = relative(root, file);
  const check = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (check.status !== 0) {
    failed++;
    process.stderr.write(check.stderr || `${rel}: syntax error\n`);
    continue;
  }
  const src = readFileSync(file, "utf8");
  if (/\bexecSync\s*\(/.test(src) || /\bexec\s*\(/.test(src)) {
    failed++;
    process.stderr.write(`${rel}: use execFileSync/spawnSync with an argv array, not a shell string\n`);
  }
  if (/\beval\s*\(/.test(src) || /\bnew Function\s*\(/.test(src)) {
    failed++;
    process.stderr.write(`${rel}: eval/Function constructors are not allowed\n`);
  }
}

if (failed) {
  process.stderr.write(`lint: ${failed} problem(s)\n`);
  process.exit(1);
}
process.stdout.write(`lint: ${files.length} file(s) ok\n`);

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) walk(path);
    else if (name.endsWith(".js")) files.push(path);
  }
}
