# 🥁 Rekordbox Tools

A toolbox for your rekordbox library, built for four-on-the-floor dance music. Run `npm start` and pick a tool:

| Tool                                 | What it does                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| 🎯 Analyse playlists and set hot cues | Finds each track's drop and where its bass ends, and writes mix-in and mix-out hot cues A–E                   |
| 📁 Sync folders to playlists          | Mirrors your music folder as rekordbox playlists: new folders, new files, moved files and removed files       |
| 📊 Playlist analysis                  | BPM, key, length and an intensity rating per track, flow, the set time, and a suggested order you can save as a playlist |
| 🔥 Analyse intensity                  | Rates the tracks of one or more playlists 1–5 for intensity, and can write the ratings to the rekordbox comments |
| 🩺 Library health report              | Missing files, likely duplicates, tracks without a key or hot cues, files rekordbox doesn't have, old backups |
| 🛟 Back up rekordbox                  | Copies your rekordbox library and settings into `backup/`, and prints the command to restore it               |
| ⚙️ Settings                          | Your music folder and the options below, plus the hot cue calibration                                         |

Everything that writes to rekordbox waits for rekordbox to be closed, offers a backup first and reads its changes back to check them.

## 📋 Requirements

| Tool      | Version | 🍎 Mac                                  | 🪟 Windows                              |
| --------- | ------- | -------------------------------------- | -------------------------------------- |
| Node.js   | 18+     | `brew install node`                    | `winget install OpenJS.NodeJS.LTS`     |
| Python    | 3.11    | `brew install python@3.11`             | `winget install Python.Python.3.11`    |
| ffmpeg    | any     | `brew install ffmpeg`                  | `winget install Gyan.FFmpeg`           |
| rekordbox | 7       | [rekordbox.com](https://rekordbox.com) | [rekordbox.com](https://rekordbox.com) |

> ⚠️ **Windows:** works too. Use `.venv\Scripts\python` where the steps say `.venv/bin/python`. The library folder defaults to `%APPDATA%\Pioneer\rekordbox`, and backups, the "is rekordbox open" check and the restore command (`robocopy`) all use Windows paths. It's been run on macOS much longer than on Windows.

## 📦 Install

```bash
git clone https://github.com/lerouxsteyn/rekordbox.tools.git
cd rekordbox.tools
npm install
python3.11 -m venv .venv
.venv/bin/python -m pip install -r engine/requirements.txt   # Windows: .venv\Scripts\python -m pip install -r engine/requirements.txt
npm start
```

## 🎯 Analyse playlists and set hot cues

Pick one or more playlists and the tool finds where each track's drop comes in and where its bass ends, then writes five hot cues (A–E) per track, snapped to rekordbox's own beat grid.

| Hot cue | Meaning          | Where                                                   |
| ------- | ---------------- | ------------------------------------------------------- |
| A       | Start mixing in  | 32 bars before B                                        |
| B       | Mix-in drop      | First drop (kick and bass back after a gap), bar 33+    |
| C       | Start mixing out | 32 bars before D                                        |
| D       | Mix-out point    | Last phrase start at least 24 bars before the bass ends |
| E       | After mix-out    | 32 bars after D; left out if that's past the end        |

- Cues come in pairs (A+B, C+D), with E following D. A track is only written when both pairs are found with confidence; otherwise it's marked **needs review** and left as it is. With `--include-low` those tracks are written too: the pairs that were found go in, and the other pair's slots are cleared.
- Cues are unnamed and sit on bar starts.
- Hot cues and hot loops in slots A–E are replaced, including the automatic `1.1Bars` cue rekordbox puts on the first beat. E is cleared on tracks where it's left out. Hot cues F–H and memory cues are left alone.

> ⚠️ **This replaces existing hot cues in A–E.** Tracks that already have more than one hot cue are listed first, and you choose whether to skip them (the default), overwrite them all, or pick which. **Create a small test playlist** (5–10 tracks you don't mind changing; a playlist only points at tracks, so the cues are written to the real ones), run it on that first, and check the cues in rekordbox before running anything bigger. Try a **dry run** first.

🔧 **One-time setup:** writing needs to know how rekordbox numbers hot cue slots. In rekordbox, set hot cues A, B, C, D and E (left to right) on any one track, quit rekordbox, then use **Settings → Calibrate hot cue slots** (or `npm run kinds -- "track title"`).

🎨 Cues are written uncoloured. To colour them, colour five hot cues (A–E) the way you want on one track (for example C yellow, D orange, E red), quit rekordbox, then use **Settings → Calibrate hot cue colours** (or `npm run colours -- "track title"`).

The calibration is saved in `config.json`, which is gitignored because it belongs to your library. On a new machine, calibrate again.

Pick a mode: **Write to library**, **Dry run** (report only) or **XML** (import by hand). Any of these flags skips the menu and runs this tool straight away:

| Flag                  | Does                                                           |
| --------------------- | -------------------------------------------------------------- |
| `--playlist "Name"`   | Skip the picker (repeat for more)                              |
| `--mode db\|dry\|xml` | Skip the mode prompt                                           |
| `--sample 10`         | Only analyse 10 random tracks                                  |
| `--yes`               | Skip the confirmation                                          |
| `--overwrite`         | With `--yes`: also overwrite tracks that already have hot cues |
| `--include-low`       | Also write tracks that need review (only the pairs found)      |

### How detection works

Detection is anchored to rekordbox's beat grid, so the question is never "where is an event?" but "is there a kick on this beat?" and "is there bass between the kicks?". The audio is decoded to mono, band-passed (40–120 Hz for kicks, 40–250 Hz for bass) and turned into an energy envelope. A beat has a kick when the low-band peak at the beat clearly beats the quiet gap later in the same beat. Bass is measured as low-band energy in the gap between kicks, scaled per track.

Bars are then sorted into silence, kick only and kick plus bass (Otsu threshold with hysteresis, so the state doesn't flicker). The mix-in cue goes on the first drop, where kick and bass come back after a gap, at bar 33 or later. The mix-out cue goes on the latest rekordbox phrase start that is at least 24 bars before the bass ends. Both are snapped to bar lines and phrases, the other cue of each pair is placed 32 bars earlier, and any pair below the confidence threshold is dropped. A pair's confidence is how sure its placement is (on a rekordbox phrase, near one, or a fallback), capped by how clearly the kicks line up with the beat grid, so a track whose grid looks wrong isn't written.

## 📁 Sync folders to playlists

The first time, you're asked where you keep your music. Every folder in it that holds audio files mirrors a rekordbox playlist at the same path, and parent folders become playlist folders: `Music/!Sets/Nix 40th` becomes the playlist `Nix 40th` in the playlist folder `!Sets`.

The report lists new folders that aren't in rekordbox yet, and playlists with changes:

- **+ added**: files in the folder that aren't in the playlist. Files rekordbox doesn't have at all are added to the collection, with their tags. Analyse them in rekordbox afterwards (sort the collection by Date Added, select them, right-click → Analyze Track).
- **↻ moved**: a file rekordbox doesn't have that matches a track whose file is missing (same size and type). You choose, each time, whether to **relocate** the existing track to the new file, which keeps its hot cues, beat grid and history, or to add the file as a new track.
- **− not in the folder**: tracks in the playlist whose file isn't in the folder. You choose whether to only add, or also remove these.

Then pick which folders and playlists to sync. The changes are rehearsed on a copy of the library first, then written in one go and read back.

## 📊 Playlist analysis

Pick a playlist, then choose whether to rate intensity, and whether to write it to the rekordbox comments. You get a table of every track with its **intensity** (1–5, when rated), BPM, key (coloured by its place on the Camelot wheel), length and whether it has hot cues A–D. A **Flow** column flags a key that clashes with the previous track, or a BPM jump above the limit in Settings. Below the table: the total length, the average BPM, the estimated set time and a suggested order. The same report is saved as an HTML page.

**Intensity.** 1 is soft and melodic, 5 is banging. Each track's main section (the bars with kick and bass, not the intro or breakdowns) is scored on how pronounced the kick and hi-hats are, how busy the percussion is, how little melody there is, how much the bassline rolls, and its BPM. Each of those scores 1–5 by where the track ranks in the playlist, and their average is stretched so the playlist runs from 1 to 5. So the ratings compare tracks within one playlist: a playlist of bangers still has 1s. The first run takes about 4 seconds a track; the results are cached. Tracks with a missing file or no beat grid aren't rated. Hover a rating in the HTML report for its parts, and press ▶ next to any track to preview it from its drop (hot cue B, or a third of the way in). The browser plays the file from your disk; Chrome can't play AIFF, Safari can. More in [docs/intensity.md](docs/intensity.md).

**Suggested order.** Without intensity: harmonically compatible keys first, then the closest BPM, starting from the playlist's first track (shown only when it differs from the playlist). With intensity, an arc from 1 at the start to 5 three quarters of the way through, easing back to about 3 at the end. A playlist of mostly soft tracks gets a longer warm-up rather than a soft ending. Intensity matters most, then keeping keys harmonic, then small BPM jumps. To keep it from sounding flat, it avoids playing more than three tracks in a row in the same key, moving to a neighbouring key when one fits. Unrated tracks are left out and listed below it. (With fewer than three rated tracks it falls back to keys and BPM only.)

**Intensity in rekordbox comments.** If you chose to write it, each rated track's comment gets its rating for this playlist, named after the playlist: `"Psytech": 3, "Psytrance": 1` for a track rated in two playlists. That way you can see it in rekordbox and on the decks. The comment becomes the tool's own field: any other text in it (usually links and promo notices from the file tags) is replaced. A track that already has a rating for the playlist keeps it and isn't analysed again, whether or not you write this time. To have a track rated again, delete its entry from the comment.

**Saving it.** After the report, you're asked whether to create the suggested order as a playlist in rekordbox. It goes in the playlist folder from Settings (`!Rekordbox Tools` by default, created if it isn't there), named after the original playlist. If that name is taken in the folder, you're asked for another. The comments and the new playlist are written together. As with sync, rekordbox must be closed, one backup is offered, and each write is rehearsed on a copy, then read back.

**Set time.** Each mix is 32 bars: the outgoing track's C → D plays over the incoming track's A → B. So the first track plays A → D, every later track B → D, and the last track ends at D (or plays to the end; see Settings). Every track is pitched to the average BPM (rounded), so a stretch of t seconds in a track lasts t × track BPM ÷ average BPM in the set:

```text
set time = (D₁ − A₁) + Σ (Dᵢ − Bᵢ)   for every track after the first, each scaled to the average BPM
```

The table also shows when each track starts mixing in. The set time needs hot cues A–D on every track.

## 🔥 Analyse intensity

Pick one or more playlists and choose whether to write the ratings to the rekordbox comments. Each playlist is rated on its own scale, exactly as in playlist analysis (see **Intensity** and **Intensity in rekordbox comments** above), and shown as a table with a count per rating. Tracks already rated for a playlist in their comment aren't analysed again, and a track in several picked playlists is analysed once. Picked playlists that share a name share one rating in the comments; the first one rated keeps it. Writing follows the usual routine: rekordbox closed, one backup offered, each playlist's comments rehearsed on a copy, then written and read back.

## 🩺 Library health report

Only reads your library, unless you choose to apply its fixes or remove missing tracks. It lists tracks whose file is missing, likely duplicates (same artist and title, or same size and length), tracks that aren't analysed, have no key or don't have all of hot cues A–D, files in your music folder that rekordbox doesn't have, and backups beyond the number to keep (which it offers to delete). The full lists are saved as an HTML page.

**Fixing missing files.** Each missing file is searched for in the whole music folder (ignored folders included) by its name without the playlist number, so `14 - Artist - Title` is found as `10 - Artist - Title` in another folder. Files of the same type are preferred; failing a name match, the same size and type; failing that, the same first artist and title (from the tags or the file name), so `Artist - Title (Remix).m4a` finds `Artist, Remixer - Title - Remix.mp3`. If there are several matches, a file in a top-level folder of your music folder (your main playlists, not a set or archive folder) always wins, then the same size, then a folder named like the old one. Three kinds of fix:

- **Point the track at the file**, when rekordbox doesn't have the file yet. The track keeps its hot cues, beat grid and history.
- **Point its playlist entries at the track that has the file**, when rekordbox already has it as another track (usually because sync added it as new). Each entry keeps its place, so no playlist changes length or order, even if a track ends up in a playlist twice. The old entry is then in no playlist, ready to be removed (below).
- **Replace it with another version**, when the file found is a re-download (another format or size) that rekordbox doesn't have yet. It's added as a new track and the playlist entries are pointed at it, in place. It needs analysing in rekordbox and starts without hot cues, because the old ones could be slightly off in another encoding.

**Removing missing tracks that are in no playlist.** After the fixes, the health report offers to remove every track whose file is missing and that isn't in any playlist (ignored playlists count as playlists). It removes them the way rekordbox deletes a track: with their hot cues, history entries and analysis records, closing the gaps in history lists. Tracks whose file still exists are kept, and so are rekordbox's built-in sampler sounds. Files on disk are never touched. Another version found for a track that's in no playlist is listed for Sync to add, if you want it. The terminal shows a summary and the report lists every fix (old path → found file). You're asked about the fixes and the removal separately, then rekordbox must be closed and one backup is offered. Each step is rehearsed on a copy, then written and read back.

## ⚙️ Settings

Saved in `config.json` in the project folder (gitignored).

| Setting                                          | Default                        | What it does                                                                                                                                                |
| ------------------------------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Music folder                                     | asked the first time           | Where your music lives                                                                                                                                      |
| rekordbox playlist folder to sync into           | top level                      | Put the synced playlists inside this playlist folder                                                                                                        |
| Audio file types to sync                         | mp3, wav, aiff, aif, flac, m4a | Files the sync picks up                                                                                                                                     |
| Default sync mode                                | only add                       | Or add and remove                                                                                                                                           |
| Ignored rekordbox playlists and playlist folders | none                           | Hidden everywhere: not offered in the playlist pickers, left out of the health report, never changed by sync. A playlist folder covers everything inside it |
| Ignored folders in your music folder             | none                           | Sync skips them (no playlists made or changed), and the health report doesn't count their files as moved or new. A folder covers everything inside it       |
| Back up before writing                           | ask                            | Ask, always or never                                                                                                                                        |
| Backups to keep when pruning                     | 10                             | Used by the health report                                                                                                                                   |
| Key notation                                     | Camelot                        | Camelot (8A) or musical (Am)                                                                                                                                |
| Set time: last track ends at                     | hot cue D                      | Or the end of the track                                                                                                                                     |
| rekordbox playlist folder for suggested orders  | `!Rekordbox Tools`             | Where playlist analysis saves a suggested order (created when missing; empty = top level; `A/B` for a folder inside a folder)                                |
| Flow: flag BPM jumps above                       | 4%                             |                                                                                                                                                             |
| Hot cues: minimum confidence                     | 0.6                            | Cue pairs below this are skipped, and the track needs review                                                                                                |
| rekordbox library folder                         | `~/Library/Pioneer/rekordbox` (Windows: `~/AppData/Roaming/Pioneer/rekordbox`) | Where rekordbox keeps `master.db`                                                                                                                           |

## 🛟 Backups

Before any write you're offered a backup of your library in `backup/`, and **Back up rekordbox** in the menu makes one whenever you like (rekordbox must be closed). Each backup holds `~/Library/Pioneer/rekordbox` plus rekordbox's settings folders in Application Support (on Windows, `%APPDATA%\Pioneer\rekordbox`, `rekordbox6` and `rekordboxAgent`). After a write or a backup, the tool prints the command to restore it:

```bash
rsync -a --delete "backup/<date>/Library-Pioneer/rekordbox/" ~/Library/Pioneer/rekordbox/
```

On Windows:

```powershell
robocopy "backup\<date>\Library-Pioneer\rekordbox" "$env:APPDATA\Pioneer\rekordbox" /MIR
```

## 🗂️ Project layout

```text
cli/            Node: the menu and prompts (commands/ holds one file per tool)
engine/         Python worker: rekordbox library access, sync, playlist analysis, health, backups, report pages
engine/cues/    the hot cue tool: audio decoding, detection, cue points, writers, calibration
tests/          npm test: keys, set time maths, intensity rating and ordering
out/            generated: cache/ (library copy, analysis cache, plots) and reports/
config.json     your settings and hot cue calibration (gitignored)
```
