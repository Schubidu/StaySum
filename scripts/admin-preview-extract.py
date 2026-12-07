"""Extract only bounded regular build files into a fresh trusted directory."""

import re
import shutil
import stat
import sys
import zipfile
from pathlib import Path

BUILD_FILE = re.compile(r"(?:bundle/(?:index\.js|assets/[\w.-]+\.js)|assets/(?:[\w.-]+/)*[\w.-]+\.(?:js|css|woff2?|png|jpg|webp|svg|ico))", re.ASCII)


def extract(archive, target, kind):
    with zipfile.ZipFile(archive) as source:
        entries = source.infolist()
        files = set()
        total = 0
        if not entries or len(entries) > 512:
            raise ValueError("Invalid preview archive file count")
        for entry in entries:
            name = entry.filename
            parts = name.rstrip("/").split("/")
            mode = stat.S_IFMT(entry.external_attr >> 16)
            if (entry.orig_filename != name or len(name) > 240
                    or any(not part or part in (".", "..") for part in parts)
                    or mode not in (0, stat.S_IFDIR if entry.is_dir() else stat.S_IFREG)):
                raise ValueError("Unsafe preview archive entry")
            if entry.is_dir() and kind == "bundle" and name in ("bundle/", "bundle/assets/", "assets/", "assets/assets/"):
                continue
            if (name in files or entry.is_dir()
                    or not (BUILD_FILE.fullmatch(name) if kind == "bundle" else name == "client.json")):
                raise ValueError("Unexpected preview archive file")
            total += entry.file_size
            if total > (24 * 1024 * 1024 if kind == "bundle" else 1024):
                raise ValueError("Preview archive exceeds size limit")
            files.add(name)
        if kind == "bundle" and ("bundle/index.js" not in files or not any(name.startswith("assets/") for name in files)):
            raise ValueError("Incomplete preview bundle")
        target.mkdir(mode=0o700)
        for name in files:
            output = target / name
            output.parent.mkdir(parents=True, exist_ok=True)
            with source.open(name) as contents, output.open("xb") as destination:
                shutil.copyfileobj(contents, destination)


if __name__ == "__main__":
    try:
        extract(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
    except (ValueError, OSError, zipfile.BadZipFile, RuntimeError, NotImplementedError):
        sys.exit("Rejected preview archive")
