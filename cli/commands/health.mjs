// Library health report: only reads, except pruning old backups and fixing missing files, each when asked.
import prompts from "prompts";
import { loadConfig } from "../config.mjs";
import { c, offerBackup, openFile, restoreCommand, waitForRekordboxClosed } from "../ui.mjs";

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export async function run(w, onCancel) {
  const cfg = loadConfig();
  console.log("Checking the library…");
  const r = await w.call("health", { musicFolder: cfg.musicFolder, audioExtensions: cfg.audioExtensions, keepBackups: cfg.keepBackups, ignore: cfg.ignorePlaylists, ignoreFolders: cfg.ignoreFolders });
  console.log(`\n${c.bold("Library health")} (${r.total} tracks)\n`);
  const line = (n, label) => console.log(`${n ? c.yellow(String(n).padStart(5)) : c.green("    ✓")}  ${label}`);
  for (const [id, label] of r.issues) line(r.counts[id], label);
  if (cfg.musicFolder) line(r.counts.newFiles, `Files in your music folder that rekordbox doesn't have (${r.newFileFolders} folders)`);
  else console.log(c.dim("        Set a music folder in Settings to also find moved files and files rekordbox doesn't have."));
  line(r.prune.length, `Backups beyond the newest ${r.keepBackups}`);
  if (r.worstPlaylists.length) {
    console.log(`\n${c.bold("Playlists with the most issues")} ${c.dim("(not counting missing hot cues)")}`);
    for (const [p, n] of r.worstPlaylists) console.log(`  ${String(n).padStart(4)}  ${p}`);
  }
  const f = r.fix;
  const fixes = f.relocate + f.repoint + f.replace;
  if (fixes || f.orphans || f.differs || f.unfound) {
    console.log(`\n${c.bold("Missing files")}`);
    if (f.relocate) console.log(`  ${plural(f.relocate, "track")} found under a new name or folder: point ${f.relocate === 1 ? "it" : "them"} at the file (keeps hot cues and history)`);
    if (f.repoint) console.log(`  ${plural(f.repoint, "track")} found, but rekordbox already has the file as another track: point ${plural(f.entries, "playlist entry", "playlist entries")} at that track, in place`);
    if (f.replace) console.log(`  ${plural(f.replace, "track")} found only as another version (a re-download, another format): add ${f.replace === 1 ? "it" : "them"} as new tracks and point ${plural(f.replaceEntries, "playlist entry", "playlist entries")} at ${f.replace === 1 ? "it" : "them"} (${f.replace === 1 ? "it needs" : "they need"} analysing; no hot cues yet)`);
    if (f.notTopLevel) console.log(c.dim(`  (${f.notTopLevel} of these were only found outside the top-level folders, e.g. in a set or archive folder)`));
    if (r.removable) console.log(`  ${plural(r.removable, "track")} with a missing file ${r.removable === 1 ? "is" : "are"} in no playlist: they can be removed from rekordbox`);
    if (f.differs) console.log(c.dim(`  ${plural(f.differs, "track")} in no playlist found only as another version: add with Sync folders to playlists if wanted`));
    if (f.unfound) console.log(c.dim(`  ${plural(f.unfound, "track")} not found anywhere in the music folder`));
  }
  console.log(`\nFull report, organised by playlist: ${r.html}`);

  if (r.prune.length) {
    const { ok } = await prompts({ type: "confirm", name: "ok", message: `Delete the ${r.prune.length} oldest backup(s), keeping the newest ${cfg.keepBackups}?`, initial: false }, { onCancel });
    if (ok) console.log(`Deleted ${(await w.call("prune_backups", { keep: cfg.keepBackups })).length} backup(s).`);
  }
  const { open } = await prompts({ type: "confirm", name: "open", message: "Open the full report in your browser?", initial: true }, { onCancel });
  if (open) openFile(r.html);
  if (fixes || r.removable) await applyChanges(w, onCancel, cfg, fixes, r.removable, f.repoint);
}

// Ask about both changes first, then one rekordbox check and backup: the fixes for missing files, then removing
// missing tracks that are in no playlist (planned again after the fixes, which can leave old entries in none).
async function applyChanges(w, onCancel, cfg, fixes, removable, repoints) {
  const ask = (message) => prompts({ type: "confirm", name: "ok", message, initial: false }, { onCancel }).then((x) => x.ok);
  const doFix = fixes > 0 && await ask(`Apply the ${plural(fixes, "fix", "fixes")} for missing files? (listed in the report; no playlist changes length or order)`);
  const more = doFix && repoints ? `, plus the ${plural(repoints, "old entry", "old entries")} the fixes take out of playlists` : "";
  const doRemove = (removable > 0 || (doFix && repoints > 0)) && await ask(`Remove ${plural(removable, "track")} with a missing file that ${removable === 1 ? "is" : "are"} in no playlist${more} from rekordbox? (with their cues and history entries; files and sampler sounds are kept)`);
  if (!doFix && !doRemove) return;
  if (!(await waitForRekordboxClosed(w, onCancel))) { console.log("Nothing written."); return; }
  const backupPath = await offerBackup(w, onCancel);
  if (backupPath === false) { console.log("Nothing written."); return; }

  if (doFix) {
    const req = { musicFolder: cfg.musicFolder, audioExtensions: cfg.audioExtensions, ignoreFolders: cfg.ignoreFolders };
    console.log("Rehearsing the fixes on a copy of the library…");
    await w.call("fix_apply", { ...req, target: "rehearsal" });
    console.log("Writing the fixes to rekordbox…");
    const s = await w.call("fix_apply", { ...req, target: "live" });
    console.log(c.green(`Done and read back OK: ${plural(s.relocated, "track")} pointed at ${s.relocated === 1 ? "its file" : "their files"}, ${plural(s.added, "new track")} added, ${plural(s.entries, "playlist entry", "playlist entries")} pointed at the track that has the file. Every playlist kept its length and order.`));
    if (s.added) console.log(`The ${plural(s.added, "new track")} need${s.added === 1 ? "s" : ""} analysing: in rekordbox, select ${s.added === 1 ? "it" : "them"} (sort the collection by Date Added), right-click → Analyze Track.`);
  }
  if (doRemove) {
    console.log("Rehearsing the removal on a copy of the library…");
    await w.call("cleanup_apply", { target: "rehearsal" });
    console.log("Removing from rekordbox…");
    const s = await w.call("cleanup_apply", { target: "live" });
    const linked = Object.values(s.linked).reduce((a, b) => a + b, 0);
    console.log(c.green(`Done and read back OK: ${plural(s.tracks, "track")} removed from the collection, with ${plural(linked, "linked row")} (cues, history entries, analysis records). Playlists unchanged.`));
  }
  const pre = await w.call("preflight");
  console.log(`Backup: ${backupPath ?? "none"}${backupPath ? `\nTo undo: quit rekordbox, then  ${restoreCommand(backupPath, pre.rekordboxDir)}` : ""}`);
}
