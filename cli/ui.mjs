import { spawn } from "node:child_process";
import prompts from "prompts";
import { isIgnored, loadConfig } from "./config.mjs";

// Playlists, without the ones ignored in Settings.
async function playlistsShown(w) {
  return (await w.call("list_playlists")).filter((p) => !isIgnored(p.path));
}

// rekordbox must be closed to copy or write its library. Returns false if the user gives up.
export async function waitForRekordboxClosed(w, onCancel) {
  while ((await w.call("preflight")).rekordboxRunning) {
    const { ok } = await prompts({ type: "confirm", name: "ok", message: "rekordbox is open. Quit it, then continue?", initial: true }, { onCancel });
    if (!ok) return false;
  }
  return true;
}

// Offer a backup of the library (default yes). `yes` takes the answer without asking; otherwise the
// backupBeforeWrite setting decides: "ask", "always" or "never".
// Returns the backup path, null for no backup, or false if the user gave up waiting for rekordbox to close.
export async function offerBackup(w, onCancel, { yes = null } = {}) {
  const setting = loadConfig().backupBeforeWrite;
  const want = yes ?? (setting !== "ask" ? setting === "always" : (await prompts({ type: "confirm", name: "ok", message: "Create a backup of your rekordbox library first?", initial: true }, { onCancel })).ok);
  if (!want) return null;
  if (!(await waitForRekordboxClosed(w, onCancel))) return false; // copying an open library can give a broken backup
  console.log("Backing up…");
  const path = await w.call("backup");
  console.log(`Backup: ${path}`);
  return path;
}

// Multiselect of playlists, or the given names/paths resolved to ids. Returns playlist ids.
export async function pickPlaylists(w, onCancel, names = []) {
  const playlists = await playlistsShown(w);
  for (const n of names) {
    const hit = (await w.call("list_playlists")).find((x) => x.path === n || x.name === n);
    if (hit && isIgnored(hit.path)) throw new Error(`"${hit.path}" is ignored in Settings → Ignored playlists and folders.`);
  }
  if (!names.length) {
    const r = await prompts({
      type: "multiselect", name: "ids", message: "Playlists", instructions: false, min: 1,
      choices: playlists.map((p) => ({ title: `${p.path} (${p.trackCount})`, value: p.id })),
    }, { onCancel });
    return r.ids;
  }
  return names.map((n) => {
    const p = playlists.find((x) => x.path === n || x.name === n);
    if (!p) throw new Error(`No playlist "${n}"`);
    return p.id;
  });
}

// ---- terminal colour and tables
const esc = (c) => (process.stdout.isTTY ? `\x1b[${c}m` : "");
export const c = {
  bold: (s) => `${esc(1)}${s}${esc(22)}`,
  dim: (s) => `${esc(2)}${s}${esc(22)}`,
  yellow: (s) => `${esc(33)}${s}${esc(39)}`,
  green: (s) => `${esc(32)}${s}${esc(39)}`,
  red: (s) => `${esc(31)}${s}${esc(39)}`,
  // background and text from hex colours ("#rrggbb")
  hex: (s, bg, fg = "#ffffff") => {
    if (!bg) return s;
    const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(";");
    return `${esc(`48;2;${rgb(bg)}`)}${esc(`38;2;${rgb(fg.length === 4 ? "#" + [...fg.slice(1)].map((x) => x + x).join("") : fg)}`)}${s}${esc(0)}`;
  },
};
const visible = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, "");
const width = (s) => [...visible(s)].length;
const truncate = (s, n) => ([...s].length > n ? [...s].slice(0, n - 1).join("") + "…" : s);

// Print a table. cols: [{title, align: "left"|"right", flex: true}] (one flex column shrinks to fit the terminal);
// rows: arrays of cell strings (may hold colour codes, except in the flex column).
export function table(cols, rows) {
  const w = cols.map((col, i) => Math.max(width(col.title), ...rows.map((r) => width(r[i] ?? ""))));
  const flex = cols.findIndex((col) => col.flex);
  const total = w.reduce((a, b) => a + b, 0) + 2 * (cols.length - 1);
  const room = (process.stdout.columns || 120) - 1;
  if (flex >= 0 && total > room) w[flex] = Math.max(12, w[flex] - (total - room));
  const cell = (s, i) => {
    let v = String(s ?? "");
    if (i === flex) v = truncate(v, w[i]);
    const pad = " ".repeat(Math.max(0, w[i] - width(v)));
    return cols[i].align === "right" ? pad + v : v + pad;
  };
  console.log(c.bold(cols.map((col, i) => cell(col.title, i)).join("  ")));
  for (const r of rows) console.log(r.map(cell).join("  "));
}

export const mmss = (s) => {
  s = Math.round(s || 0);
  const m = Math.floor(s / 60) % 60, h = Math.floor(s / 3600), ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
};

// Pick one playlist from the list.
export async function pickPlaylist(w, onCancel, message = "Playlist") {
  const playlists = await playlistsShown(w);
  const { p } = await prompts({
    type: "autocomplete", name: "p", message, limit: 20,
    choices: playlists.map((p) => ({ title: `${p.path} (${p.trackCount})`, value: p })),
    suggest: (input, choices) => Promise.resolve(choices.filter((ch) => ch.title.toLowerCase().includes(input.toLowerCase()))),
  }, { onCancel });
  return p;
}

// Open a file in its default app (a report in the browser).
export function openFile(file) {
  const [cmd, args] = process.platform === "win32" ? ["explorer.exe", [file]] : ["open", [file]];
  spawn(cmd, args, { stdio: "ignore", detached: true }).unref();
}

// The command that puts a backup of the library back in place.
export function restoreCommand(backupPath, rekordboxDir) {
  return process.platform === "win32"
    ? `robocopy "${backupPath}\\Library-Pioneer\\rekordbox" "${rekordboxDir}" /MIR`
    : `rsync -a --delete "${backupPath}/Library-Pioneer/rekordbox/" "${rekordboxDir}/"`;
}
