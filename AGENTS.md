# Rekordbox Tools

A terminal toolbox for a rekordbox 7 library: hot cue detection, folder-to-playlist sync, playlist analysis and a library health report. Node (ESM) menu in `cli/`, Python 3.11 worker in `engine/`. Runs on macOS and Windows (see the platform notes in [docs/architecture.md](docs/architecture.md)). User-facing behaviour is described in [README.md](README.md).

## The library is real

This code writes to the user's own rekordbox collection (`~/Library/Pioneer/rekordbox/master.db`, or `%APPDATA%\Pioneer\rekordbox\master.db` on Windows), which holds years of hand-set cues and history.

- Never run anything that writes to the live library unless the user asks for that specific write. That includes `npm start` flows with `--yes`, `sync_apply`, `create_playlist`, `write_intensity`, `fix_apply` or `cleanup_apply` with `target: "live"`, `write_cues` with `mode: "db"`, and calling `write_db()`, `sync.apply()`, `playlists.create()`, `comments.write()`, `fix.apply()` or `cleanup.apply()` without a copy's path.
- Test writes against a copy: see [.claude/rules/library-safety.md](.claude/rules/library-safety.md).
- Never delete or edit anything in `backup/`.

## Commands

```bash
npm start                          # the menu (interactive; needs a real terminal)
npm test                           # keys and set time maths only
npm run kinds -- "track title"     # calibrate hot cue slot numbers
npm run colours -- "track title"   # calibrate hot cue colours
```

Setup: `npm install`, `python3.11 -m venv .venv`, `.venv/bin/python -m pip install -r engine/requirements.txt` (`.venv\Scripts\python` on Windows; `cli/worker.mjs` exports the right path and `cli/py.mjs` runs it for npm scripts), plus `ffmpeg` on the PATH.

The menu is built on `prompts` and can't be driven from a non-interactive shell. To check engine behaviour, import the modules from a script, or pipe JSON lines to the worker (see [docs/architecture.md](docs/architecture.md)).

`npm test` doesn't cover detection, intensity features, cue writing, sync, playlist creation, fixing or removing missing tracks, health or the CLI. Say so when a change touches those.

## Docs

| Read | Before changing |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | the CLI/worker boundary, worker commands, config, caches |
| [docs/rekordbox-library.md](docs/rekordbox-library.md) | anything that reads or writes `master.db` or analysis files |
| [docs/cue-detection.md](docs/cue-detection.md) | `engine/cues/` |
| [docs/intensity.md](docs/intensity.md) | `engine/intensity.py`, the rating and ordering in `engine/setlist.py` |

## Conventions

- Keep it small: no build step, no linter config, one npm dependency (`prompts`). Don't add tooling or dependencies without asking.
- Match the existing style: compact modules, a docstring or comment at the top saying what the file is for, comments that explain why.
- Plain British English in user-facing text ("colour", "analyse").
- A change in behaviour, a setting or a flag also updates README.md.
- `config.json`, `out/` and `backup/` are gitignored and hold personal data. Don't commit them or copy their contents into docs.
