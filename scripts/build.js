#!/usr/bin/env node
// The CLI is plain ESM — "build" means every published module loads and the
// binary answers --version.

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");

await import("../src/cli.js");
await import("../src/gitlog.js");
await import("../src/group.js");
await import("../src/llm.js");
await import("../src/render.js");
await import("../scripts/action/update-changelog.js");

const run = spawnSync(process.execPath, [join(root, "bin", "shipnotes.js"), "--version"], {
  encoding: "utf8",
});
if (run.status !== 0) {
  process.stderr.write(run.stderr || run.stdout || "shipnotes --version failed\n");
  process.exit(1);
}
const version = run.stdout.trim();
if (!/^\d+\.\d+\.\d+/.test(version)) {
  process.stderr.write(`unexpected --version output: ${JSON.stringify(run.stdout)}\n`);
  process.exit(1);
}
process.stdout.write(`build: modules load, shipnotes ${version}\n`);
