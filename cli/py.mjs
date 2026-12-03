// Runs the project's venv Python with the given args, so npm scripts work on macOS and Windows alike.
import { spawnSync } from "node:child_process";
import { python } from "./worker.mjs";

const r = spawnSync(python, process.argv.slice(2), { stdio: "inherit" });
if (r.error) { console.error(`Can't run ${python}: ${r.error.message}`); process.exit(1); }
process.exit(r.status ?? 1);
