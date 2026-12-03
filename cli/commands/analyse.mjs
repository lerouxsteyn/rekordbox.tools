// Playlist analysis: BPM, key, length, cues, intensity and flow per track, average BPM, the set time, and a suggested
// order (intensity arc, harmonic keys, small BPM jumps) that can be saved as a new playlist in rekordbox.
import prompts from "prompts";
import { loadConfig } from "../config.mjs";
import { c, mmss, offerBackup, openFile, pickPlaylist, restoreCommand, table, waitForRekordboxClosed } from "../ui.mjs";
import { intensityPill } from "./intensity.mjs";

const intensity = intensityPill;

export async function run(w, onCancel) {
  const cfg = loadConfig();
  const pl = await pickPlaylist(w, onCancel);

  // intensity: rate it (and write it to the rekordbox comments, under this playlist's name), only rate it, or skip it
  // and order by keys first, then BPM, as before intensity existed
  const { mode } = await prompts({
    type: "select", name: "mode", message: "Intensity",
    choices: [
      { title: "Rate intensity and write it to the rekordbox comments", value: "write", description: `as "${pl.name}": 1–5; replaces any other comment text` },
      { title: "Rate intensity, don't write it", value: "rate" },
      { title: "Don't rate intensity (order by keys, then BPM)", value: "none" },
    ],
  }, { onCancel });
  const rate = mode !== "none";
  if (rate) {
    // one call per track so there's progress to show; tracks already rated for this playlist in their comment are
    // not analysed again, and features are cached after the first time
    const tracks = await w.call("list_tracks", { playlistIds: [pl.id] });
    const todo = tracks.filter((t) => t.intensityTags[pl.name] == null).map((t) => t.contentId);
    if (todo.length < tracks.length) console.log(c.dim(`${tracks.length - todo.length} of ${tracks.length} tracks already have their "${pl.name}" rating in the comment.`));
    for (const [n, id] of todo.entries()) {
      if (process.stdout.isTTY) process.stdout.write(`\rRating intensity ${n + 1}/${todo.length}…`);
      await w.call("intensity", { contentId: id });
    }
    if (process.stdout.isTTY && todo.length) process.stdout.write("\r\x1b[K");
  }

  const d = await w.call("playlist_details", {
    playlistId: pl.id, name: pl.path, lastTrackEnd: cfg.setTime.lastTrackEnd,
    maxBpmJumpPct: cfg.flow.maxBpmJumpPct, keyNotation: cfg.keyNotation, rateIntensity: rate, tagName: pl.name,
  });
  if (!d.tracks.length) { console.log("That playlist is empty."); return; }
  const key = (t) => (cfg.keyNotation === "musical" ? t.musical : t.camelot) ?? "?";
  const keyPill = (t) => c.hex(` ${key(t).padEnd(3)} `, t.keyColour, t.keyText);
  const label = (t) => `${t.artist} – ${t.title}`;

  console.log(`\n${c.bold(pl.path)}\n`);
  table(
    [{ title: "#", align: "right" }, { title: "Track", flex: true }, ...(d.rated ? [{ title: "Int" }] : []), { title: "BPM", align: "right" }, { title: "Key" },
      { title: "Length", align: "right" }, { title: "Cues" }, ...(d.setTime != null ? [{ title: "In at", align: "right" }] : []), { title: "Flow" }],
    d.tracks.map((t, i) => {
      const f = t.flow;
      const flow = f ? [f.keyClash && c.yellow("⚠ key"), f.bpmJump && c.yellow(`⚠ ${f.bpmJumpPct}% BPM`)].filter(Boolean).join(" ") : "";
      return [String(i + 1), label(t), ...(d.rated ? [intensity(t)] : []), t.bpm.toFixed(1), keyPill(t), mmss(t.length),
        t.hasCues ? c.green("✓") : c.red("✗"), ...(d.setTime != null ? [mmss(t.setMixIn)] : []), flow];
    }),
  );

  console.log(`\n${d.tracks.length} tracks · ${mmss(d.totalLength)} total length · average BPM ${c.bold(d.avgBpm ?? "–")}`);
  if (d.setTime != null) {
    console.log(`Estimated set time: ${c.bold(mmss(d.setTime))} at ${d.avgBpm} BPM (first track from A, the rest from B, last track to ${d.lastTrackEnd === "end" ? "the end" : "D"}). "In at" is when each track starts mixing in.`);
  } else {
    console.log(`Set time needs hot cues A–D on ${d.missingCues.length} of ${d.tracks.length} tracks:`);
    for (const i of d.missingCues.slice(0, 10)) console.log(c.dim(`  ${i + 1}. ${label(d.tracks[i])}`));
    if (d.missingCues.length > 10) console.log(c.dim(`  … and ${d.missingCues.length - 10} more`));
  }
  if (d.clashes) console.log(`${d.clashes} transition(s) flagged: a clashing key, or a BPM jump above ${cfg.flow.maxBpmJumpPct}%.`);

  if (d.suggestedOrder) {
    console.log(d.byIntensity
      ? `\nSuggested order (builds from 1 to 5 by ¾ of the way through, then eases back to about 3; keys harmonic, BPM jumps small):`
      : `\nSuggested order (harmonic first, then closest BPM${d.rated ? "; too few tracks could be rated for intensity" : ""}):`);
    d.suggestedOrder.forEach((i, n) => {
      const t = d.tracks[i];
      console.log(`  ${String(n + 1).padStart(2)}. ${d.byIntensity ? intensity(t) + " " : ""}${keyPill(t)} ${t.bpm.toFixed(1)}  ${label(t)}`);
    });
  }
  if (d.unrated.length) {
    console.log(c.yellow(`\nLeft out of the suggested order (no intensity rating):`));
    for (const i of d.unrated) console.log(c.dim(`  ${label(d.tracks[i])} (${d.tracks[i].unratedReason})`));
  }

  console.log(`\nReport: ${d.html}`);
  const { open } = await prompts({ type: "confirm", name: "open", message: "Open the report in your browser?", initial: true }, { onCancel });
  if (open) openFile(d.html);

  // the writes: comments (when chosen before the analysis) and the new playlist (asked now), with one backup
  const ratings = mode === "write" ? d.toWrite : {};
  const newPlaylist = d.suggestedOrder ? await askPlaylist(w, onCancel, cfg, pl) : null;
  if (!Object.keys(ratings).length && !newPlaylist) return;

  if (!(await waitForRekordboxClosed(w, onCancel))) { console.log("Nothing written."); return; }
  const backupPath = await offerBackup(w, onCancel);
  if (backupPath === false) { console.log("Nothing written."); return; }

  const n = Object.keys(ratings).length;
  if (n) {
    const req = { name: pl.name, ratings };
    console.log(`Rehearsing the intensity comments on a copy of the library…`);
    await w.call("write_intensity", { ...req, target: "rehearsal" });
    console.log(`Writing intensity to ${n} comment${n === 1 ? "" : "s"}…`);
    const r = await w.call("write_intensity", { ...req, target: "live" });
    console.log(c.green(`Done and read back OK: "${pl.name}" intensity in ${r.written} comment${r.written === 1 ? "" : "s"}.`));
  }
  if (newPlaylist) {
    const req = { ...newPlaylist, contentIds: d.suggestedOrder.map((i) => d.tracks[i].contentId) };
    console.log("Rehearsing the new playlist on a copy of the library…");
    await w.call("create_playlist", { ...req, target: "rehearsal" });
    console.log("Writing the playlist to rekordbox…");
    const r = await w.call("create_playlist", { ...req, target: "live" });
    console.log(c.green(`Done and read back OK: "${r.path}" with ${r.tracks} tracks${r.createdFolders ? ` (playlist folder created)` : ""}.`));
  }
  const pre = await w.call("preflight");
  console.log(`Backup: ${backupPath ?? "none"}${backupPath ? `\nTo undo: quit rekordbox, then  ${restoreCommand(backupPath, pre.rekordboxDir)}` : ""}`);
}

// Whether to save the suggested order as a new playlist, and where: {folder, name}, or null. The folder is from
// Settings (created when missing); the name is the source playlist's, unless that's taken in the folder.
async function askPlaylist(w, onCancel, cfg, pl) {
  const folder = cfg.suggestedPlaylistFolder;
  const where = folder ? `"${folder}"` : "the top level";
  const { ok } = await prompts({ type: "confirm", name: "ok", message: `Create the suggested order as a playlist in rekordbox (in ${where})?`, initial: false }, { onCancel });
  if (!ok) return null;
  let name = pl.name;
  for (;;) {
    const why = await w.call("playlist_check", { folder, name });
    if (!why) return { folder, name };
    if (why.includes("not a playlist folder")) { console.log(c.red(`Can't create it: ${why}. Change the folder under Settings.`)); return null; }
    console.log(c.yellow(`${why[0].toUpperCase()}${why.slice(1)}.`));
    name = (await prompts({ type: "text", name: "v", message: "Name for the new playlist", initial: `${pl.name} (2)` }, { onCancel })).v.trim();
  }
}
