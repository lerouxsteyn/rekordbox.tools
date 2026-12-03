// Analyse intensity: rate the tracks of one or more playlists 1-5 (each playlist on its own scale), and optionally
// write the ratings to the rekordbox comments under each playlist's name.
import prompts from "prompts";
import { c, offerBackup, pickPlaylists, restoreCommand, table, waitForRekordboxClosed } from "../ui.mjs";

// same colours as the HTML report: 1 soft and cool to 5 banging and hot
export const INT_COLOURS = { 1: ["#3d7fc4", "#ffffff"], 2: ["#3aa39a", "#ffffff"], 3: ["#e3b43c", "#111111"], 4: ["#ea7f36", "#111111"], 5: ["#d4433b", "#ffffff"] };
export const intensityPill = (t) => (t.intensity == null ? c.dim(" – ") : c.hex(` ${t.intensity} `, ...INT_COLOURS[t.intensity]));

export async function run(w, onCancel) {
  const ids = await pickPlaylists(w, onCancel);
  const all = await w.call("list_playlists");
  const pls = ids.map((id) => all.find((p) => p.id === id));

  const { write } = await prompts({
    type: "select", name: "write", message: "Intensity",
    choices: [
      { title: "Rate intensity and write it to the rekordbox comments", value: true, description: `as "Playlist name": 1–5; replaces any other comment text` },
      { title: "Rate intensity, don't write it", value: false },
    ],
  }, { onCancel });

  // a comment holds one rating per playlist name, so two picked playlists with the same name would share it
  const names = pls.map((p) => p.name);
  const dupes = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  if (write && dupes.length) console.log(c.yellow(`Playlists with the same name share one rating in the comments: ${dupes.join(", ")}. The first one rated keeps it.`));

  // analyse every track that some picked playlist still needs, once, with progress (cached afterwards)
  const todo = new Set();
  let already = 0;
  for (const p of pls) {
    for (const t of await w.call("list_tracks", { playlistIds: [p.id] })) {
      if (t.intensityTags[p.name] == null) todo.add(t.contentId);
      else already++;
    }
  }
  if (already) console.log(c.dim(`${already} track${already === 1 ? " is" : "s are"} already rated in the comments for the playlist${pls.length === 1 ? "" : "s"} picked.`));
  for (const [n, id] of [...todo].entries()) {
    if (process.stdout.isTTY) process.stdout.write(`\rRating intensity ${n + 1}/${todo.size}…`);
    await w.call("intensity", { contentId: id });
  }
  if (process.stdout.isTTY && todo.size) process.stdout.write("\r\x1b[K");

  // the ratings, one table per playlist
  const writes = [];
  for (const p of pls) {
    const r = await w.call("playlist_intensity", { playlistId: p.id, tagName: p.name });
    console.log(`\n${c.bold(p.path)}`);
    if (!r.tracks.length) { console.log(c.dim("Empty.")); continue; }
    table(
      [{ title: "#", align: "right" }, { title: "Track", flex: true }, { title: "Int" }, { title: "BPM", align: "right" }, { title: "" }],
      r.tracks.map((t, i) => [String(i + 1), `${t.artist} – ${t.title}`, intensityPill(t), t.bpm.toFixed(1),
        t.writtenIntensity != null ? c.dim("in comment") : t.intensity == null ? c.yellow(t.unratedReason) : ""]),
    );
    const counts = [1, 2, 3, 4, 5].map((v) => `${v}: ${r.tracks.filter((t) => t.intensity === v).length}`).join("  ");
    console.log(c.dim(counts));
    if (write && Object.keys(r.toWrite).length) writes.push({ name: p.name, ratings: r.toWrite });
  }

  if (!write) return;
  if (!writes.length) { console.log("\nNothing new to write: every rated track already has its rating in the comment."); return; }

  const total = writes.reduce((n, x) => n + Object.keys(x.ratings).length, 0);
  console.log(`\nThis will write ${total} rating${total === 1 ? "" : "s"} to the rekordbox comments (replacing any other text in them).`);
  if (!(await waitForRekordboxClosed(w, onCancel))) { console.log("Nothing written."); return; }
  const backupPath = await offerBackup(w, onCancel);
  if (backupPath === false) { console.log("Nothing written."); return; }

  for (const x of writes) {
    console.log(`Rehearsing "${x.name}" on a copy of the library…`);
    await w.call("write_intensity", { ...x, target: "rehearsal" });
    const r = await w.call("write_intensity", { ...x, target: "live" });
    console.log(c.green(`"${x.name}": ${r.written} comment${r.written === 1 ? "" : "s"} written and read back OK.`));
  }
  const pre = await w.call("preflight");
  console.log(`Backup: ${backupPath ?? "none"}${backupPath ? `\nTo undo: quit rekordbox, then  ${restoreCommand(backupPath, pre.rekordboxDir)}` : ""}`);
}
