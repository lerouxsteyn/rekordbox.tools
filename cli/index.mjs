import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { startWorker, python } from "./worker.mjs";
import prompts from "prompts";
import * as cues from "./commands/cues.mjs";
import * as sync from "./commands/sync.mjs";
import * as analyse from "./commands/analyse.mjs";
import * as intensity from "./commands/intensity.mjs";
import * as health from "./commands/health.mjs";
import * as backup from "./commands/backup.mjs";
import * as settings from "./commands/settings.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---- args (the cue tool's flags)
const argv = process.argv.slice(2);
const opt = { playlist: [], mode: null, sample: 0, seed: 1, ids: [], includeLow: false, yes: false, overwrite: false };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--playlist") opt.playlist.push(argv[++i]);
  else if (a === "--mode") opt.mode = argv[++i];
  else if (a === "--sample") opt.sample = Number(argv[++i]);
  else if (a === "--seed") opt.seed = Number(argv[++i]);
  else if (a === "--tracks") opt.ids = argv[++i].split(",");
  else if (a === "--include-low") opt.includeLow = true;
  else if (a === "--yes") opt.yes = true;
  else if (a === "--overwrite") opt.overwrite = true;
}

// ---- environment check
const missing = [];
const win = process.platform === "win32";
if (!fs.existsSync(python)) missing.push(win ? "python3.11 -m venv .venv; .venv\\Scripts\\python -m pip install -r engine/requirements.txt" : "python3.11 -m venv .venv && .venv/bin/python -m pip install -r engine/requirements.txt");
if (spawnSync("ffmpeg", ["-version"]).status !== 0) missing.push(win ? "winget install Gyan.FFmpeg" : "brew install ffmpeg");
if (missing.length) {
  console.error("Setup needed:\n  " + missing.join("\n  "));
  process.exit(1);
}

const w = startWorker();
const onCancel = () => { w.close(); process.exit(130); };

// any cue flag runs the cue tool straight away, as before the menu existed
const cueFlags = argv.length > 0;
const tools = {
  cues: () => cues.run(w, opt, onCancel),
  sync: () => sync.run(w, onCancel),
  analyse: () => analyse.run(w, onCancel),
  intensity: () => intensity.run(w, onCancel),
  health: () => health.run(w, onCancel),
  backup: () => backup.run(w, onCancel),
  settings: () => settings.run(w, onCancel),
};

try {
  if (cueFlags) await tools.cues();
  else {
    for (;;) {
      const { tool } = await prompts({
        type: "select", name: "tool", message: "Rekordbox Tools",
        choices: [
          { title: "Analyse playlists and set hot cues", value: "cues" },
          { title: "Sync folders to playlists", value: "sync" },
          { title: "Playlist analysis", value: "analyse" },
          { title: "Analyse intensity", value: "intensity" },
          { title: "Library health report", value: "health" },
          { title: "Back up rekordbox", value: "backup" },
          { title: "Settings", value: "settings" },
          { title: "Quit", value: "quit" },
        ],
      }, { onCancel });
      if (tool === "quit") break;
      try {
        await tools[tool]();
      } catch (e) {
        console.error(`\n${e.message}`);
      }
      console.log("");
    }
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  w.close();
}
