"""Music folder <-> rekordbox playlists."""
import os
import unicodedata


def norm(path):
    """Paths compare in NFC: macOS file names come back from the file system decomposed (NFD).
    On Windows they compare with forward slashes, the way rekordbox stores them."""
    p = unicodedata.normalize("NFC", str(path))
    return p.replace(os.sep, "/") if os.sep != "/" else p


def skipped(rel, skip):
    """True for an ignored music folder (Settings), or anything inside one. Paths are relative to the music folder."""
    return any(rel == s or rel.startswith(s.rstrip("/") + "/") for s in skip)


def scan(root, exts, skip=()):
    """{folder path relative to root ("" for root itself, "/"-separated): [absolute file paths, sorted]} for every
    folder that holds audio files directly. Hidden folders, and the folders in `skip` with everything inside them,
    are left out."""
    exts = {"." + e.lower().lstrip(".") for e in exts}
    skip = [norm(s) for s in skip]
    out = {}
    for d, dirs, files in os.walk(root):
        rel_d = os.path.relpath(d, root)
        rel_d = "" if rel_d == "." else norm(rel_d.replace(os.sep, "/"))
        dirs[:] = sorted(x for x in dirs if not x.startswith(".") and not skipped(f"{rel_d}/{norm(x)}".lstrip("/"), skip))
        audio = sorted(os.path.join(d, f) for f in files if not f.startswith(".") and os.path.splitext(f)[1].lower() in exts)
        if audio:
            rel = os.path.relpath(d, root)
            out[norm("" if rel == "." else rel.replace(os.sep, "/"))] = [norm(p) for p in audio]
    return out



def folder_tree(root, exts):
    """Every folder in the music folder that holds audio files, and their parents, as {path, files} (files directly
    inside), relative to root and sorted (for the ignore list in Settings)."""
    out = {}
    for rel, files in scan(root, exts).items():
        if not rel:
            continue
        parts = rel.split("/")
        for i in range(1, len(parts) + 1):
            out.setdefault("/".join(parts[:i]), 0)
        out[rel] = len(files)
    return [{"path": p, "files": n, "parent": any(o.startswith(p + "/") for o in out)} for p, n in sorted(out.items(), key=lambda x: x[0].lower())]

# ---- tags of new files

ID3 = {"title": "TIT2", "artist": "TPE1", "album": "TALB", "genre": "TCON", "tracknumber": "TRCK", "date": "TDRC"}


def read_tags(path):
    """{title, artist, album, genre, trackNo, year, length, bitrate, sampleRate}; the title falls back to the file name."""
    import mutagen
    out = {"title": os.path.splitext(os.path.basename(path))[0]}
    try:
        f = mutagen.File(path, easy=True)
    except Exception:
        f = None
    if f is None:
        return out
    tags = f.tags or {}

    def get(k):
        v = tags.get(k) if k in tags else tags.get(ID3[k]) if ID3[k] in tags else None  # easy keys, or raw ID3 (AIFF, WAV)
        v = getattr(v, "text", v)
        v = v[0] if isinstance(v, list) and v else v
        return str(v).strip() if v not in (None, "", []) else None

    for k in ("title", "artist", "album", "genre"):
        if get(k):
            out[k] = get(k)
    tn = (get("tracknumber") or "").split("/")[0]
    yr = (get("date") or "")[:4]
    out.update(trackNo=int(tn) if tn.isdigit() else None, year=int(yr) if yr.isdigit() else None,
               length=round(getattr(f.info, "length", 0) or 0), bitrate=(getattr(f.info, "bitrate", 0) or 0) // 1000,
               sampleRate=getattr(f.info, "sample_rate", 0) or 0)
    return out


# ---- plan

def plan(db, root, exts, sync_folder="", ignore=(), relocate=True, skip=()):
    """Compare the music folder with the playlists under sync_folder ("" = top level). Each folder holding audio files
    maps to the playlist at the same path; parent folders map to playlist folders.

    A file rekordbox doesn't have that matches a track whose file is missing (same size and type) was moved: with
    `relocate`, that track is pointed at the new path (keeping its cues and analysis) instead of the file being added
    as a new track. Where several missing tracks match, the one already in the playlist wins, then the most hot cues.

    Returns {items: [{path, status: new|existing, playlistId, relocate: [{path, contentId, oldPath, label}],
    add: [{path, contentId|None}], remove: [{songId, contentId, label}]}], unchanged, conflicts: [{path, reason}],
    ignored, skippedFolders, rootFiles, moved}. Existing playlists without changes are only counted. `ignore`: rekordbox
    playlists and folders never changed; `skip`: music folders (relative to root) left out of the scan."""
    from pyrekordbox.masterdb.models import DjmdContent, DjmdSongPlaylist
    import rekordbox as L
    label = lambda c: f'{c.Artist.Name if c.Artist else ""} – {c.Title or os.path.basename(c.FolderPath or "")}'
    folders = scan(root, exts, skip)
    root_files = len(folders.pop("", []))
    collection, missing = {}, {}
    for c in db.query(DjmdContent).filter(DjmdContent.rb_local_deleted == 0).all():
        if not c.FolderPath:
            continue
        collection.setdefault(norm(c.FolderPath), str(c.ID))
        if c.FileSize and not os.path.exists(c.FolderPath):
            missing.setdefault((c.FileSize, os.path.splitext(c.FolderPath)[1].lower()), []).append(c)
    pls, path_of = L._playlist_paths(db)
    by_path = {norm(path_of(p)): p for p in pls.values()}
    prefix = sync_folder.strip("/")
    target = lambda rel: f"{prefix}/{rel}" if prefix else rel
    ignore = {norm(x) for x in ignore}
    items, conflicts, ignored, unchanged, used, moved = [], [], [], 0, set(), 0
    for rel, files in sorted(folders.items(), key=lambda kv: kv[0].lower()):
        tp = target(rel)
        if L.is_ignored(tp, ignore):
            ignored.append(tp); continue
        if any(other.startswith(rel + "/") for other in folders):
            conflicts.append({"path": tp, "reason": "holds audio files and subfolders; rekordbox can't make one item both a playlist and a folder, so its own files are skipped"})
            continue
        parts = tp.split("/")
        bad = next(("/".join(parts[:i]) for i in range(1, len(parts))
                    if "/".join(parts[:i]) in by_path and by_path["/".join(parts[:i])].Attribute != 1), None)
        if bad:
            conflicts.append({"path": tp, "reason": f'"{bad}" is a playlist in rekordbox, not a playlist folder'}); continue
        pl = by_path.get(tp)
        if pl is not None and pl.Attribute != 0:
            conflicts.append({"path": tp, "reason": "is a playlist folder or smart playlist in rekordbox"}); continue
        songs = db.query(DjmdSongPlaylist).filter(DjmdSongPlaylist.PlaylistID == str(pl.ID)).all() if pl is not None else []
        in_pl = {str(s.ContentID) for s in songs}
        reloc, add, wanted = [], [], set()
        for f in files:
            cid = collection.get(f)
            if cid is None and relocate:
                cands = [c for c in missing.get((os.path.getsize(f), os.path.splitext(f)[1].lower()), []) if str(c.ID) not in used]
                if cands:
                    best = max(cands, key=lambda c: (str(c.ID) in in_pl, sum(1 for x in c.Cues if x.Kind)))
                    cid = str(best.ID)
                    used.add(cid)
                    reloc.append({"path": f, "contentId": cid, "oldPath": best.FolderPath, "label": label(best)})
            if cid is not None:
                wanted.add(cid)
            if cid is None or cid not in in_pl:
                add.append({"path": f, "contentId": cid})
        remove = [{"songId": str(s.ID), "contentId": str(s.ContentID), "label": label(s.Content) if s.Content else "?"}
                  for s in songs if str(s.ContentID) not in wanted]
        moved += len(reloc)
        if pl is not None and not (add or remove or reloc):
            unchanged += 1; continue
        items.append({"path": tp, "status": "existing" if pl is not None else "new",
                      "playlistId": str(pl.ID) if pl is not None else None, "relocate": reloc, "add": add, "remove": remove})
    return {"items": items, "unchanged": unchanged, "conflicts": conflicts, "ignored": ignored, "rootFiles": root_files, "moved": moved,
            "skippedFolders": list(skip)}


# ---- database rows
# pyrekordbox's add_content / add_artist / add_album / add_genre give new rows a number as ID where every existing row
# has text, which breaks SQLAlchemy's flush once both are in one session; remove_from_playlist commits part-way.
# These do the same with text IDs and leave the single commit to apply().

def _new_row(db, model, **fields):
    from uuid import uuid4
    row = model.create(ID=str(db.generate_unused_id(model)), UUID=str(uuid4()), **fields)
    db.add(row)
    db.flush()
    return row


def _new_content(db, path, **fields):
    """A collection entry for an audio file, as pyrekordbox's add_content makes it."""
    import datetime
    from pathlib import Path
    from pyrekordbox.masterdb.models import DjmdContent, FileType
    from uuid import uuid4
    p = Path(path)
    id_ = str(db.generate_unused_id(DjmdContent))
    today = datetime.date.today()
    device = db.get_device().first()
    row = DjmdContent.create(
        ID=id_, UUID=str(uuid4()), ContentLink=db.get_menu_items(Name="TRACK").one().rb_local_usn,
        DateCreated=today, StockDate=today, DeviceID=device.ID, MasterDBID=device.MasterDBID, MasterSongID=id_,
        FileNameL=p.name, FileSize=p.stat().st_size, FileType=FileType[p.suffix.lstrip(".").upper()].value,
        FolderPath=str(path), HotCueAutoLoad="on", rb_file_id=str(db.generate_unused_id(DjmdContent, id_field_name="rb_file_id")),
        **fields)
    db.add(row)
    db.flush()
    return row


def add_file(db, path, cache):
    """A new collection entry for an audio file, with its tags. cache: {"artist": {}, "album": {}, "genre": {}},
    shared across one commit so each artist, album and genre is looked up (or made) once."""
    from pyrekordbox.masterdb.models import DjmdAlbum, DjmdArtist, DjmdGenre

    def lookup(kind, name):
        if not name:
            return None
        if name not in cache[kind]:
            model = {"artist": DjmdArtist, "album": DjmdAlbum, "genre": DjmdGenre}[kind]
            row = db.query(model).filter_by(Name=name).first() or _new_row(db, model, Name=name)
            cache[kind][name] = str(row.ID)
        return cache[kind][name]

    t = read_tags(path)
    fields = {"Title": t["title"], "ArtistID": lookup("artist", t.get("artist")), "AlbumID": lookup("album", t.get("album")),
              "GenreID": lookup("genre", t.get("genre")), "Length": t.get("length"), "BitRate": t.get("bitrate"),
              "SampleRate": t.get("sampleRate"), "TrackNo": t.get("trackNo"), "ReleaseYear": t.get("year")}
    return _new_content(db, path, **{k: v for k, v in fields.items() if v})


def _remove_song(db, song_id):
    """Take one entry out of a playlist and close the gap in the track numbers (no commit)."""
    import datetime
    from pyrekordbox.masterdb.models import DjmdSongPlaylist
    song = db.query(DjmdSongPlaylist).filter_by(ID=song_id).one()
    pid, no = song.PlaylistID, song.TrackNo
    db.delete(song)
    db.flush()
    later = db.query(DjmdSongPlaylist).filter(DjmdSongPlaylist.PlaylistID == pid, DjmdSongPlaylist.TrackNo > no).all()
    now = datetime.datetime.now()
    with db.registry.disabled():
        for s in later:
            s.TrackNo -= 1
            s.updated_at = now
    if later:
        db.registry.on_move(later)


# ---- relocating (shared with fix.py)

def relocate_row(c, path):
    """Point a collection entry at a new file, as pyrekordbox's update_content_path does in the database (it also
    reads the analysis files at once, which a rehearsal copy doesn't have; update_anlz_paths does that after the
    commit)."""
    if c.OrgFolderPath and norm(c.OrgFolderPath) == norm(c.FolderPath):
        c.OrgFolderPath = path
    c.FolderPath, c.FileNameL = path, os.path.basename(path)


def update_anlz_paths(db, db_path, relocated):
    """The analysis files hold the file path too: rewrite them for {contentId: path}. Only next to the live library
    (a rehearsal copy has no share/ folder beside it)."""
    from pathlib import Path
    if not relocated or not (Path(db_path).parent / "share").exists():
        return
    for cid, path in relocated.items():
        for anlz_path, anlz in db.read_anlz_files(cid).items():
            anlz.set_path("?/" + path.rsplit("/", 1)[-1] if anlz.get("path").startswith("?/") else path)
            anlz.save(anlz_path)


# ---- apply

def apply(db_path, root, exts, sync_folder, ignore, paths, remove, relocate, skip=()):
    """Sync the playlists at `paths` (from plan) in the database at db_path: relocate moved tracks (with `relocate`),
    create missing playlist folders and playlists, add new files to the collection, add tracks, and remove tracks no
    longer in the folder (with `remove`). One commit; then the analysis files of relocated tracks get the new path,
    and the plan is made again from the written file: every synced playlist must come back with nothing left to do.
    Returns {playlists, created, relocated, addedTracks, newTracks, removedTracks}."""
    from pathlib import Path
    from pyrekordbox import MasterDatabase
    import rekordbox as L
    db = MasterDatabase(db_path, unlock=True)
    want = set(paths)
    stats = {"playlists": 0, "created": 0, "relocated": 0, "addedTracks": 0, "newTracks": 0, "removedTracks": 0}
    relocated = {}
    try:
        p = plan(db, root, exts, sync_folder, ignore, relocate, skip)
        pls, path_of = L._playlist_paths(db)
        by_path = {norm(path_of(x)): x for x in pls.values()}
        cache = {"artist": {}, "album": {}, "genre": {}}

        def ensure(path, folder):
            if path in by_path:
                return by_path[path]
            parent_path, _, name = path.rpartition("/")
            parent = ensure(parent_path, True) if parent_path else None
            pl = db.create_playlist_folder(name, parent=parent) if folder else db.create_playlist(name, parent=parent)
            by_path[path] = pl
            stats["created"] += 1
            return pl

        for item in p["items"]:
            if item["path"] not in want:
                continue
            stats["playlists"] += 1
            pl = ensure(item["path"], False)
            for r in item["relocate"]:
                relocate_row(db.get_content(ID=r["contentId"]), r["path"])
                relocated[r["contentId"]] = r["path"]
                stats["relocated"] += 1
            for a in item["add"]:
                cid = a["contentId"]
                if cid is None:
                    cid = str(add_file(db, a["path"], cache).ID)
                    stats["newTracks"] += 1
                db.add_to_playlist(pl, cid)
                stats["addedTracks"] += 1
            if remove:
                for r in item["remove"]:
                    _remove_song(db, r["songId"])
                    stats["removedTracks"] += 1
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        L.close_db(db)
    db = MasterDatabase(db_path, unlock=True)
    try:
        update_anlz_paths(db, db_path, relocated)
        after = {i["path"]: i for i in plan(db, root, exts, sync_folder, ignore, relocate, skip)["items"]}
    finally:
        L.close_db(db)
    for path in want:
        i = after.get(path)
        if i and (i["add"] or i["relocate"] or (remove and i["remove"])):
            raise RuntimeError(f"read-back mismatch for {path}: {len(i['add'])} still to add, {len(i['relocate'])} to relocate, "
                               f"{len(i['remove'])} to remove")
    return stats
