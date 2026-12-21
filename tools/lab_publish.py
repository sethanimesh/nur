"""Update only the local test profile, which cannot serve links outside its www directory."""

import shutil
from pathlib import Path

root = Path(__file__).resolve().parents[1]
source = root / "web/dist"
dest = root / ".local/ha/www/nur"
if dest.is_symlink():
    if dest.resolve() != source:
        raise RuntimeError("Unexpected lab symlink")
    dest.unlink()
shutil.copytree(source, dest, dirs_exist_ok=True)
