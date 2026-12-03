// Analyse playlists and set hot cues A–E.
import prompts from "prompts";
import { loadConfig } from "../config.mjs";
import { offerBackup, pickPlaylists, restoreCommand, waitForRekordboxClosed } from "../ui.mjs";

// seeded shuffle (mulberry32)
function rng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const bb = (c) => (c ? `${c.bar}.${c.beatInBar}` : "–");

export async function run(w, opt, onCancel) {
  console.log("Loading library…");
  const chosen = await pickPlaylists(w, onCancel, opt.playlist);

  // offer a backup as soon as the playlists are chosen, in every mode. --yes takes the safe answer (not needed for a dry run).
  const backupPath = await offerBackup(w, onCancel, {
    yes: opt.yes ? opt.mode !== "dry" : null,
  });
  if (backupPath === false) return;

  let mode = opt.mode;
  if (!mode) {
    mode = (
      await prompts(
        {
          type: "select",
          name: "mode",
          message: "Mode",
          choices: [
            {
              title:
                "Write to rekordbox library (default; rekordbox must be closed when writing)",
              value: "db",
            },
            { title: "Dry run (report and timestamps only)", value: "dry" },
            { title: "XML file (import in rekordbox by hand)", value: "xml" },
          ],
        },
        { onCancel },
      )
    ).mode;
  }

  if (mode === "db" && !(await w.call("preflight")).kindsConfirmed) {
    throw new Error(
      `Hot cue slot numbers aren't confirmed yet: run  npm run kinds -- "<track title>"  first.`,
    );
  }

  let tracks = await w.call("list_tracks", { playlistIds: chosen });
  const playlistNames = {};
  if (opt.ids.length)
    tracks = tracks.filter((t) => opt.ids.includes(t.contentId));
  const missingFiles = tracks.filter((t) => !t.exists).length;
  const noGrid = tracks.filter((t) => t.exists && !t.hasGrid).length;
  let todo = tracks.filter((t) => t.exists && t.hasGrid);
  if (opt.sample) {
    const r = rng(opt.seed);
    todo = todo
      .map((t) => [r(), t])
      .sort((a, b) => a[0] - b[0])
      .slice(0, opt.sample)
      .map((x) => x[1]);
  }
  console.log(
    `${tracks.length} tracks, ${missingFiles} missing files, ${noGrid} without a grid.`,
  );

  // more than one hot cue means someone set them (rekordbox only adds one, on the first beat): ask before replacing
  const handSet =
    mode === "dry" ? [] : todo.filter((t) => t.existingCues.length > 1);
  if (handSet.length) {
    const cueList = (t) =>
      t.existingCues.map((c) => "ABCDEFGH"[c.slot] ?? "?").join("");
    let keep = new Set(handSet);
    if (opt.overwrite) keep = new Set();
    else if (!opt.yes) {
      console.log(
        `\n${handSet.length} of these tracks already have more than one hot cue:`,
      );
      for (const t of handSet.slice(0, 15))
        console.log(`  - ${t.artist} – ${t.title}  (${cueList(t)})`);
      if (handSet.length > 15)
        console.log(`  … and ${handSet.length - 15} more`);
      const { how } = await prompts(
        {
          type: "select",
          name: "how",
          message: "Tracks that already have hot cues",
          choices: [
            { title: "Skip them (keep their hot cues)", value: "skip" },
            { title: "Overwrite hot cues A–E on all of them", value: "all" },
            { title: "Choose which to overwrite", value: "pick" },
          ],
        },
        { onCancel },
      );
      if (how === "all") keep = new Set();
      if (how === "pick") {
        const { ids } = await prompts(
          {
            type: "multiselect",
            name: "ids",
            message: "Overwrite which?",
            instructions: false,
            hint: "space to tick, enter to go",
            choices: handSet.map((t) => ({
              title: `${t.artist} – ${t.title}  (${cueList(t)})`,
              value: t.contentId,
            })),
          },
          { onCancel },
        );
        keep = new Set(
          handSet.filter((t) => !(ids ?? []).includes(t.contentId)),
        );
      }
    }
    todo = todo.filter((t) => !keep.has(t));
    if (keep.size)
      console.log(
        `Skipping ${keep.size} track(s) that already have hot cues${opt.yes && !opt.overwrite ? " (--overwrite to include them)" : ""}.`,
      );
  }
  const replacing = todo.filter((t) =>
    t.existingCues.some((c) => c.slot <= 4),
  ).length;
  console.log(
    `Analysing ${todo.length} track(s)${replacing && mode !== "dry" ? `; existing hot cues in A–E are replaced on ${replacing} of them` : ""}.`,
  );
  if (!opt.yes && mode !== "dry") {
    const { ok } = await prompts(
      {
        type: "confirm",
        name: "ok",
        message: `Continue (${mode})?`,
        initial: true,
      },
      { onCancel },
    );
    if (!ok) return;
  }

  const results = [];
  for (const [i, t] of todo.entries()) {
    const label = `[${i + 1}/${todo.length}] ${t.artist} – ${t.title}`;
    try {
      const r = await w.call("analyse", {
        contentId: t.contentId,
        minConfidence: loadConfig().cues.minConfidence,
      });
      results.push(r);
      const c = Object.fromEntries(r.cues.map((x) => [x.num, x]));
      console.log(
        `${label} … mix in ${bb(c[1])} → ${bb(c[2])}, mix out ${bb(c[3])} → ${bb(c[4])}${c[5] ? ` → ${bb(c[5])}` : ""} (${r.confidence})${r.status === "ok" ? "" : " [" + r.status + "]"}`,
      );
    } catch (e) {
      results.push({ ...t, status: "skipped", reason: e.message, cues: [] });
      console.log(`${label} … ERROR ${e.message}`);
    }
  }
  for (const t of tracks.filter((t) => !t.exists || !t.hasGrid)) {
    results.push({
      ...t,
      status: "skipped",
      reason: t.exists ? "no beat grid" : "file missing",
      cues: [],
    });
  }

  const analysed = results.filter((r) => r.contentId && r.cues);
  // the database can only be written with rekordbox closed: wait for it rather than throw the analysis away
  if (mode === "db" && !(await waitForRekordboxClosed(w, onCancel))) {
    console.log("Nothing written.");
    return;
  }
  let out;
  try {
    out = await w.call("write_cues", {
      mode,
      contentIds: analysed.map((r) => r.contentId),
      includeLow: opt.includeLow,
      playlistNames,
    });
  } catch (e) {
    throw new Error("Write failed: " + e.message);
  }

  console.log("\nHot cues (slot · time · bar.beat):");
  for (const r of analysed.filter((r) => r.cues.length)) {
    console.log(`${r.artist} – ${r.title} [${r.status}, ${r.confidence}]`);
    for (const c of r.cues)
      console.log(
        `   ${c.letter}  ${Math.floor(c.time / 60)}:${(c.time % 60).toFixed(3).padStart(6, "0")}  ${bb(c)}`,
      );
  }
  const review = analysed.filter((r) => r.status === "review");
  console.log(
    `\nWritten: ${out.written}   Needs review: ${review.length}   Skipped: ${out.skipped.length}`,
  );
  for (const s of out.skipped) console.log(`  - ${s.title}: ${s.reason}`);
  console.log(`CSV:    ${out.csv}\nReport: ${out.report}`);
  if (out.xml)
    console.log(
      `XML:    ${out.xml}\nBackup: ${backupPath ?? "none"}\nImport it in rekordbox: Preferences → Advanced → Database → rekordbox xml, then All Tracks → select → Import to Collection.`,
    );
  const pre = await w.call("preflight");
  if (mode === "db" && out.written)
    console.log(
      `Backup: ${backupPath ?? "none"}\nWritten to the rekordbox library and read back OK. Open rekordbox and check hot cues A–E.${pre.coloured ? "" : "\nCues are uncoloured; to colour them see: npm run colours"}${backupPath ? `\nTo undo: quit rekordbox, then  ${restoreCommand(backupPath, pre.rekordboxDir)}` : ""}`,
    );
}
