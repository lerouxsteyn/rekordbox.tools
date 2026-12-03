// Back up the rekordbox library on demand: the same copy that's offered before every write, into backup/<date>.
import { c, restoreCommand, waitForRekordboxClosed } from "../ui.mjs";

export async function run(w, onCancel) {
  // copying an open library can give a broken backup
  if (!(await waitForRekordboxClosed(w, onCancel))) { console.log("No backup made."); return; }
  console.log("Backing up…");
  const path = await w.call("backup");
  const pre = await w.call("preflight");
  console.log(c.green(`Backup: ${path}`));
  console.log(`To restore it: quit rekordbox, then  ${restoreCommand(path, pre.rekordboxDir)}`);
  console.log(c.dim("Old backups are offered for deletion by the library health report (Settings → Backups to keep when pruning)."));
}
