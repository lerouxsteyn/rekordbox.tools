// Sync folders to playlists: each folder in the music folder that holds audio files mirrors a rekordbox playlist.
import prompts from "prompts";
import { ensureMusicFolder, loadConfig } from "../config.mjs";
import { c, offerBackup, restoreCommand, waitForRekordboxClosed } from "../ui.mjs";

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export async function run(w, onCancel) {
  const musicFolder = await ensureMusicFolder(onCancel);
  const cfg = loadConfig();
  const args = { musicFolder, audioExtensions: cfg.audioExtensions, syncPlaylistFolder: cfg.syncPlaylistFolder, ignorePlaylists: cfg.ignorePlaylists, ignoreFolders: cfg.ignoreFolders };
  console.log(`Comparing ${musicFolder} with your playlists${cfg.syncPlaylistFolder ? ` in "${cfg.syncPlaylistFolder}"` : ""}…`);
  let plan = await w.call("sync_plan", { ...args, relocate: true });

  console.log("");
  if (plan.unchanged) console.log(c.dim(`${plural(plan.unchanged, "playlist")} already in sync.`));
  for (const x of plan.conflicts) console.log(c.yellow(`Skipped ${x.path}: ${x.reason}.`));
  if (plan.ignored.length) console.log(c.dim(`Ignored rekordbox playlists (Settings): ${plan.ignored.join(", ")}`));
  if (plan.skippedFolders.length) console.log(c.dim(`Ignored music folders (Settings): ${plan.skippedFolders.join(", ")}`));
  if (plan.rootFiles) console.log(c.dim(`${plural(plan.rootFiles, "file")} directly in the music folder aren't in a folder, so they aren't synced.`));
  if (!plan.items.length) { console.log(c.green("Everything is in sync.")); return; }

  // 1. which playlists: the number of new tracks in brackets, plus moved and removable ones when there are any
  const counts = (i) => [`${i.add.length} new`, i.relocate.length && `${i.relocate.length} moved`,
    i.remove.length && `${i.remove.length} not in the folder`].filter(Boolean).join(", ");
  const { paths } = await prompts({
    type: "multiselect", name: "paths", message: "Playlists to sync", instructions: false, min: 1,
    hint: "space to tick, a to tick all, enter to go", optionsPerPage: Math.max(10, (process.stdout.rows || 30) - 6),
    choices: plan.items.map((i) => ({ title: `${i.path} (${counts(i)})${i.status === "new" ? c.dim("  new playlist") : ""}`, value: i.path })),
  }, { onCancel });

  // 2. moved files among them: point the existing track at the new file (keeps cues and analysis), or add as new
  const picked = () => plan.items.filter((i) => paths.includes(i.path));
  const moved = picked().reduce((n, i) => n + i.relocate.length, 0);
  let relocate = false;
  if (moved) {
    console.log(`\n${c.bold(plural(moved, "file"))} ${moved === 1 ? "looks like a track" : "look like tracks"} rekordbox already has under an old path (same size and type; the old file is missing).`);
    relocate = (await prompts({
      type: "select", name: "v", message: "Moved files",
      choices: [
        { title: "Relocate: point the existing tracks at the new files (keeps hot cues, beat grid and history)", value: true },
        { title: "Add them as new tracks (they need analysing; the old entries stay as missing files)", value: false },
      ],
    }, { onCancel })).v;
    if (!relocate) plan = await w.call("sync_plan", { ...args, relocate: false });
  }
  const newCount = (i) => i.add.filter((a) => !a.contentId).length;

  // 3. tracks in the playlist that aren't in the folder: leave them, or remove them
  const mode = !picked().some((i) => i.remove.length) ? "add" : (await prompts({
    type: "select", name: "v", message: "Tracks in a playlist but not in its folder",
    choices: [{ title: "Leave them (only add)", value: "add" }, { title: "Remove them from the playlist", value: "add-remove" }],
    initial: cfg.sync.defaultMode === "add-remove" ? 1 : 0,
  }, { onCancel })).v;
  const remove = mode === "add-remove";

  const chosen = picked();
  if (!chosen.some((i) => i.add.length || (relocate && i.relocate.length) || (remove && i.remove.length))) {
    console.log("Nothing to change in those playlists."); return;
  }
  const sum = (f) => chosen.reduce((n, i) => n + f(i), 0);
  console.log(`\nThis will ${[
    sum((i) => i.status === "new") && `create ${plural(sum((i) => i.status === "new"), "playlist")}`,
    relocate && sum((i) => i.relocate.length) && `relocate ${plural(sum((i) => i.relocate.length), "moved track")}`,
    `add ${plural(sum((i) => i.add.length), "track")} (${sum(newCount)} new to rekordbox)`,
    remove && sum((i) => i.remove.length) && `remove ${plural(sum((i) => i.remove.length), "track")} from playlists`,
  ].filter(Boolean).join(", ")}.`);
  const { ok } = await prompts({ type: "confirm", name: "ok", message: "Write this to your rekordbox library?", initial: true }, { onCancel });
  if (!ok) return;

  if (!(await waitForRekordboxClosed(w, onCancel))) { console.log("Nothing written."); return; }
  const backupPath = await offerBackup(w, onCancel);
  if (backupPath === false) { console.log("Nothing written."); return; }

  const req = { ...args, paths, remove, relocate };
  console.log("Rehearsing on a copy of the library…");
  await w.call("sync_apply", { ...req, target: "rehearsal" });
  console.log("Writing to rekordbox…");
  const s = await w.call("sync_apply", { ...req, target: "live" });

  console.log(c.green(`\nDone and read back OK: ${plural(s.playlists, "playlist")} synced, ${plural(s.created, "playlist or folder", "playlists and folders")} created, ` +
    `${plural(s.relocated, "track")} relocated, ${plural(s.addedTracks, "track")} added (${s.newTracks} new to rekordbox), ${plural(s.removedTracks, "track")} removed.`));
  if (s.newTracks) console.log(`${plural(s.newTracks, "new track")} still need analysing: in rekordbox, select them (sort the collection by Date Added), right-click → Analyze Track.`);
  const pre = await w.call("preflight");
  console.log(`Backup: ${backupPath ?? "none"}${backupPath ? `\nTo undo: quit rekordbox, then  ${restoreCommand(backupPath, pre.rekordboxDir)}` : ""}`);
}
