"""Install Xiaomi's pinned Home Assistant integration on a household server."""

import argparse
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

# Official release https://github.com/XiaoMi/ha_xiaomi_home/releases/tag/v0.5.0
VERSION = "v0.5.0"
DIGEST = "fa093245846a1118c4b1d751dbe1e6298ceeccc66734ac830c062091e09496e3"


def install(config: Path, archive: Path) -> None:
    components = config / "custom_components"
    if not components.is_dir() or not (config / ".storage/http").is_file():
        raise ValueError("Expected the server's existing Home Assistant config directory")
    target = components / "xiaomi_home"
    if target.exists() or target.is_symlink():
        raise FileExistsError("Xiaomi Home is already installed. Review upgrades separately.")
    if hashlib.sha256(archive.read_bytes()).hexdigest() != DIGEST:
        raise ValueError("Release checksum mismatch")
    with TemporaryDirectory(dir=components) as work, ZipFile(archive) as zf:
        stage = Path(work) / "xiaomi_home"
        manifest = json.loads(zf.read("manifest.json"))
        if manifest["version"] != VERSION or manifest["domain"] != "xiaomi_home":
            raise ValueError("Unexpected Xiaomi Home release")
        zf.extractall(stage)
        stage.rename(target)
    print(f"Installed Xiaomi Home {VERSION}. Restart Home Assistant to load it.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", type=Path)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    install(args.config, args.archive)
