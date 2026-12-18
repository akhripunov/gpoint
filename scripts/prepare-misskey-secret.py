#!/usr/bin/env python3
"""Create or validate the private accessory secret on the release host. Never print it."""
import os
import re
import secrets
import stat
from pathlib import Path

path = Path("/opt/gpoint/env/sensitive-detector.env")
SETTINGS = ("GPOINT_SAFETY_PROVIDER=misskey-sensitive-detector\n"
            "GPOINT_SAFETY_URL=http://gpoint-core-sensitive-detector:3009\n"
            "GPOINT_SAFETY_TIMEOUT_MS=60000\n"
            "GPOINT_MISSKEY_ENABLED=false\n"
            "GPOINT_MISSKEY_PUBLICATION_ENABLED=false\n")


def main():
    if not path.parent.is_dir():
        raise SystemExit("private environment directory is absent")
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    except FileExistsError:
        pass
    else:
        with os.fdopen(fd, "w") as stream:
            stream.write("GPOINT_SAFETY_API_KEY=" + secrets.token_hex(32) + "\n" + SETTINGS)
            stream.flush()
            os.fsync(stream.fileno())
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077:
        raise SystemExit("unsafe detector secret file permissions")
    if not re.fullmatch(r"GPOINT_SAFETY_API_KEY=[0-9a-f]{64}\n" + re.escape(SETTINGS), path.read_text()):
        raise SystemExit("invalid detector secret file")
    print("MISSKEY_SECRET=PASS")


if __name__ == "__main__":
    main()
