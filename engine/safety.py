"""Guards around writing to the library: is rekordbox open, and backups."""
import os, shutil, subprocess, sys, time
from pathlib import Path

import rekordbox as L

# rekordbox's settings live beside the library: ~/Library/Application Support on macOS, %APPDATA% on Windows.
# The backup folder names stay the same on both, so the undo command finds them.
APP_SUPPORT = Path.home() / ("AppData/Roaming/Pioneer" if os.name == "nt" else "Library/Application Support/Pioneer")
BACKUP_SOURCES = {
    "Library-Pioneer/rekordbox": L.RB_DIR,
    "ApplicationSupport-Pioneer/rekordbox6": APP_SUPPORT / "rekordbox6",
    "ApplicationSupport-Pioneer/rekordboxAgent": APP_SUPPORT / "rekordboxAgent",
}


def rekordbox_running():
    """True if the rekordbox app is open. On macOS checks the process path as well as the name; everywhere, pyrekordbox's own lookup."""
    if sys.platform == "darwin" and subprocess.run(["pgrep", "-f", "rekordbox.app/Contents/MacOS/rekordbox$"], capture_output=True).returncode == 0:
        return True
    from pyrekordbox.utils import get_rekordbox_pid
    return bool(get_rekordbox_pid())


def backup():
    dst = L.ROOT / "backup" / time.strftime("%Y-%m-%d_%H%M%S")
    for rel, src in BACKUP_SOURCES.items():
        if src.exists():
            shutil.copytree(src, dst / rel, symlinks=True)
    return str(dst)


def list_backups():
    """Backup folders, oldest first (their names are timestamps)."""
    d = L.ROOT / "backup"
    return sorted(p for p in d.iterdir() if p.is_dir()) if d.exists() else []


def prune_backups(keep):
    """Delete all but the newest `keep` backups. Returns the deleted paths."""
    old = list_backups()[:-keep] if keep > 0 else []
    for p in old:
        shutil.rmtree(p)
    return [str(p) for p in old]
