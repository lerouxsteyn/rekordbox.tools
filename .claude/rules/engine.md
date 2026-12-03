---
paths:
  - "engine/**"
  - "tests/**"
---

# Python engine

- Run with `.venv/bin/python` (`.venv\Scripts\python` on Windows). The worker and tests run with `-I`, so `engine/` is put on `sys.path` explicitly and modules import each other flat (`import config, keys`; `from cues import ...`).
- The worker's stdout is the JSON protocol. Don't `print()` in code the worker imports; use stderr.
- `pyrekordbox` is pinned to 0.5.0 and `sync.py` / `write.py` depend on its internals. Don't upgrade it without retesting writes on a copy.
- Its `add_content`, `add_artist`, `add_album`, `add_genre` and `remove_from_playlist` are deliberately not used (see the comment above `_new_row` in `sync.py`).
- Close every `MasterDatabase` with `rekordbox.close_db(db)`, which also disposes the engine. `db.close()` alone keeps the file open and makes later copies over the same path read stale data.
- IDs are strings. Compare and store them with `str(...)`.
- Compare file paths in NFC with `sync.norm`: macOS returns decomposed names.
- Skip soft-deleted rows (`rb_local_deleted == 0`) when scanning the collection.
- Ignored playlists use `rekordbox.is_ignored` here and `isIgnored` in `cli/config.mjs`. Keep the two the same.
- HTML reports go through `pages.py` (shared light and dark design). Escape every library string with `html.escape`.
- Keep `keys.py` and `setlist.py` free of library and audio imports, so `npm test` runs without them. Add a hand-worked assert to `tests/test_tools.py` when changing their maths.
