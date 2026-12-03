# Architecture

```text
cli/index.mjs ── prompts, tables
      │  JSON lines over stdin/stdout (cli/worker.mjs)
engine/worker.py ── one request at a time
      ├── rekordbox.py   reads (from a copy), analysis files
      ├── sync.py        folders → playlists (plan, apply)
      ├── cues/          decode → detect → points → write / report / plot
      ├── intensity.py   intensity features of one track
      ├── playlist.py    analysis table and report (setlist.py: rating, order; keys.py)
      ├── playlists.py   create a playlist (the suggested order)
      ├── comments.py    intensity ratings in the comment field (read, write)
      ├── health.py      health report
      ├── fix.py         find missing files again; relocate, repoint or replace (health)
      ├── cleanup.py     remove missing tracks that are in no playlist (health)
      ├── safety.py      rekordbox running? backups, pruning
      └── pages.py       shared HTML report design
```

The CLI owns interaction and decisions; the engine owns all library, audio and report work.

## Protocol

Request: `{"id": 1, "cmd": "preflight", ...args}`. Reply: `{"id": 1, "ok": true, "result": ...}` or `{"id": 1, "ok": false, "error": "...", "trace": "..."}`. The CLI shows only `error`. (The docstring in `worker.py` mentions progress events; none are sent.)

To call the worker by hand:

```bash
echo '{"id":1,"cmd":"preflight"}' | .venv/bin/python -I engine/worker.py
```

| Command | Does | Changes |
| --- | --- | --- |
| `preflight` | rekordbox running, calibration state, library folder | nothing |
| `list_playlists`, `playlist_tree`, `list_tracks` | library listings | nothing |
| `music_folders` | folder tree of the music folder | nothing |
| `analyse` | detect one track's cues | cache, plot |
| `write_cues` | CSV and report; XML or database by `mode` (`dry`, `xml`, `db`) | `out/`; **library** when `db` |
| `intensity` | one track's intensity features | cache |
| `playlist_details` | playlist analysis, intensity ratings, suggested order and HTML report | `out/reports` |
| `playlist_intensity` | one playlist's intensity ratings and what to write, without a report (Analyse intensity) | nothing |
| `playlist_check` | why a playlist name can't be used in a folder, or null | nothing |
| `write_intensity` | `target: "rehearsal"` or `"live"`: `{contentId: 1-5}` into the comments under the playlist's name | copy, or **library** |
| `create_playlist` | `target: "rehearsal"` or `"live"`: folder (if missing) and playlist in the given order | copy, or **library** |
| `health` | health report | `out/reports` |
| `sync_plan` | compare music folder with playlists | nothing |
| `sync_apply` | `target: "rehearsal"` or `"live"` | copy, or **library** |
| `backup` | copy the library folders to `backup/<timestamp>/` | `backup/` |
| `fix_apply` | `target: "rehearsal"` or `"live"`: every recommended fix for missing files (`fix.py`) | copy, or **library** |
| `cleanup_apply` | `target: "rehearsal"` or `"live"`: remove tracks with a missing file that are in no playlist (`cleanup.py`) | copy, or **library** |
| `prune_backups` | delete old backups | **deletes** from `backup/` |
| `calibrate_kinds`, `calibrate_colours` | learn from one track | `config.json` |

`write_cues` only knows tracks analysed by the same worker process (`RESULTS` is in memory).

## State on disk

| Path | Holds |
| --- | --- |
| `config.json` | settings (written by Node) and calibration `hotcueKinds`, `hotcueColours` (written by Python) |
| `out/cache/master.copy.db` | the worker's read copy, retaken when the live `master.db` or its `-wal` changes |
| `out/cache/cache.json`, `plots/` | detection results, keyed by detector hash, track, file mtime and beat grid |
| `out/cache/intensity.json` | intensity features, keyed the same way by a hash of `intensity.py` |
| `out/reports/` | CSV, XML and HTML output; never cleaned up |
| `backup/` | library backups |

`rekordboxDir` is read once when the engine imports, so changing it needs a restart.

## Hot cue flags

`--playlist` (repeatable), `--mode db|dry|xml`, `--sample N`, `--seed N` (default 1), `--tracks id,id`, `--include-low` (also write tracks marked "needs review"), `--yes`, `--overwrite`.

## Platform

Platform differences (macOS / Windows): the venv Python (`cli/worker.mjs`), the default `rekordboxDir` (`cli/config.mjs`, `engine/config.py`), backup sources and the running check (`engine/safety.py`; `pgrep` is macOS only, pyrekordbox's psutil lookup runs everywhere), opening reports and the restore command (`openFile`, `restoreCommand` in `cli/ui.mjs`). rekordbox stores track paths with forward slashes on Windows too, so `sync.norm` turns backslashes into `/` before comparing.
