"""config.json in the project root (gitignored): settings and this library's hot cue calibration.
The Node CLI owns most settings; Python reads only what it needs and saves the calibration."""
import json, os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PATH = ROOT / "config.json"
# rekordbox keeps its library in ~/Library on macOS and in %APPDATA% (AppData/Roaming) on Windows
DEFAULTS = {"rekordboxDir": "~/AppData/Roaming/Pioneer/rekordbox" if os.name == "nt" else "~/Library/Pioneer/rekordbox"}


def load():
    return {**DEFAULTS, **(json.loads(PATH.read_text()) if PATH.exists() else {})}


def get(key):
    return load().get(key)


def set(key, value):
    cfg = json.loads(PATH.read_text()) if PATH.exists() else {}
    cfg[key] = value
    PATH.write_text(json.dumps(cfg, indent=2) + "\n")


def rekordbox_dir():
    return Path(get("rekordboxDir")).expanduser()
