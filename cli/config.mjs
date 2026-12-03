// config.json in the project root (gitignored): settings, plus the hot cue calibration that engine/cues/calibrate.py saves.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import prompts from "prompts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = path.join(root, "config.json");

export const DEFAULTS = {
  musicFolder: "",
  syncPlaylistFolder: "",
  suggestedPlaylistFolder: "!Rekordbox Tools", // playlist analysis saves suggested orders here ("" = top level)
  audioExtensions: ["mp3", "wav", "aiff", "aif", "flac", "m4a"],
  sync: { defaultMode: "add" },
  ignorePlaylists: [], // rekordbox playlists and playlist folders: hidden everywhere, never changed by sync
  ignoreFolders: [], // folders inside the music folder (relative to it): left out of sync and the health report
  backupBeforeWrite: "ask",
  keepBackups: 10,
  keyNotation: "camelot",
  setTime: { lastTrackEnd: "D" },
  flow: { maxBpmJumpPct: 4 },
  cues: { minConfidence: 0.6 },
  rekordboxDir: process.platform === "win32" ? "~/AppData/Roaming/Pioneer/rekordbox" : "~/Library/Pioneer/rekordbox",
};

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const merge = (a, b) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])]
  .map((k) => [k, isObj(a[k]) && isObj(b[k]) ? merge(a[k], b[k]) : (b[k] ?? a[k])]));

function readFile() {
  return fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
}

export function loadConfig() {
  return merge(DEFAULTS, readFile());
}

// Set one value by dotted key ("sync.defaultMode"), re-reading the file so values saved by Python are kept.
export function setConfig(key, value) {
  const cfg = readFile();
  const parts = key.split(".");
  let o = cfg;
  for (const p of parts.slice(0, -1)) o = isObj(o[p]) ? o[p] : (o[p] = {});
  o[parts.at(-1)] = value;
  fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2) + "\n");
}

// An ignored playlist, or anything inside an ignored playlist folder (Settings → Ignored playlists and folders).
export const isIgnored = (path, ignore = loadConfig().ignorePlaylists) =>
  ignore.some((i) => path === i || path.startsWith(i.replace(/\/$/, "") + "/"));

export const getPath = (cfg, key) => key.split(".").reduce((o, p) => o?.[p], cfg);

export const expandHome = (p) => (p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p);

// Ask for a folder until it exists; returns the absolute path.
export async function askFolder(message, initial, onCancel) {
  const { dir } = await prompts({
    type: "text", name: "dir", message, initial,
    validate: (v) => (fs.existsSync(expandHome(v.trim())) && fs.statSync(expandHome(v.trim())).isDirectory()) || "No folder at that path",
  }, { onCancel });
  return path.resolve(expandHome(dir.trim()));
}

// The music folder, asked for (and saved) the first time it's needed.
export async function ensureMusicFolder(onCancel) {
  const cfg = loadConfig();
  if (cfg.musicFolder && fs.existsSync(cfg.musicFolder)) return cfg.musicFolder;
  if (cfg.musicFolder) console.log(`The music folder ${cfg.musicFolder} doesn't exist any more.`);
  const dir = await askFolder("Where do you keep your music?", cfg.musicFolder || "~/Music", onCancel);
  setConfig("musicFolder", dir);
  console.log(`Saved. Change it any time under Settings.`);
  return dir;
}
