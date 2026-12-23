#!/usr/bin/env python3
"""Run on DSH session open: refresh 72h pool, publish to Pages, notify."""

import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATE = ROOT / "state" / "open-refresh-state.json"
LOCK = ROOT / "state" / "open-refresh.lock"
LOG = ROOT / "state" / "open-refresh.log"
MIN_INTERVAL = 10 * 60


def log(msg):
    try:
        with LOG.open("a", encoding="utf-8") as f:
            f.write(datetime.now().strftime("%Y-%m-%d %H:%M:%S") + " " + msg + "\n")
    except Exception:
        pass


def main():
    now = time.time()
    data = {}
    try:
        data = json.loads(STATE.read_text(encoding="utf-8"))
    except Exception:
        pass
    if now - float(data.get("last_started_epoch", 0)) < MIN_INTERVAL:
        return 0
    if LOCK.exists():
        try:
            if now - LOCK.stat().st_mtime < 900:
                return 0
            LOCK.unlink()
        except Exception:
            return 0
    try:
        fd = os.open(str(LOCK), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
    except FileExistsError:
        return 0

    data["last_started_epoch"] = now
    data["last_started"] = datetime.fromtimestamp(now).isoformat(timespec="seconds")
    data["last_status"] = "running"
    STATE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"
    status = "ok"
    detail = {}
    try:
        r1 = subprocess.run(
            [sys.executable, "cloud_update.py"], cwd=ROOT, env=env,
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180,
        )
        m = re.search(r"new:\s+(\d+)\s+total:\s+(\d+)", r1.stdout or "")
        detail["new"] = int(m.group(1)) if m else None
        detail["total"] = int(m.group(2)) if m else None
        log("cloud_update rc=%s %s" % (r1.returncode, (r1.stdout or "").strip().splitlines()[-2:]))
        if r1.returncode != 0:
            status = "cloud_update_failed"
        else:
            stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
            r2 = subprocess.run(
                [sys.executable, "tools/publish.py", "--message",
                 "chore: open refresh " + stamp, "--notify", "--timeout", "120"],
                cwd=ROOT, env=env, capture_output=True, text=True,
                encoding="utf-8", errors="replace", timeout=240,
            )
            log("publish rc=%s %s" % (r2.returncode, (r2.stdout or "").strip().splitlines()[-2:]))
            detail["publish_rc"] = r2.returncode
            if r2.returncode not in (0, 2):
                status = "publish_failed"
    except Exception as exc:
        status = "error"
        log("error: " + repr(exc))
    finally:
        try:
            LOCK.unlink()
        except Exception:
            pass
        data["last_status"] = status
        data["last_finished"] = datetime.now().isoformat(timespec="seconds")
        data["detail"] = detail
        STATE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
