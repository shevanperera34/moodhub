"""Fire TV control via ADB over WiFi (needs Android platform-tools `adb`).

Fire TV: Settings -> Device & Software (or My Fire TV) -> Developer Options -> ADB debugging ON.
First connect shows "Allow USB debugging?" on the TV -> tick "Always allow" -> OK.
"""
from __future__ import annotations

import re
import shlex
import shutil
import subprocess
import threading
import time
from urllib.parse import parse_qs, urlparse

KEYS = {
    "home": "KEYCODE_HOME", "back": "KEYCODE_BACK", "play_pause": "KEYCODE_MEDIA_PLAY_PAUSE",
    "vol_up": "KEYCODE_VOLUME_UP", "vol_down": "KEYCODE_VOLUME_DOWN", "mute": "KEYCODE_VOLUME_MUTE",
    "wake": "KEYCODE_WAKEUP", "sleep": "KEYCODE_SLEEP", "next": "KEYCODE_MEDIA_NEXT",
    "up": "KEYCODE_DPAD_UP", "down": "KEYCODE_DPAD_DOWN", "left": "KEYCODE_DPAD_LEFT",
    "right": "KEYCODE_DPAD_RIGHT", "ok": "KEYCODE_DPAD_CENTER",
}


# Media keys go through media_session (~0.1 s); `input keyevent` starts a Java process per call (~3 s on Fire TV).
MEDIA_KEYS = {"play_pause": "play-pause", "next": "next", "mute": "mute"}


class TvError(Exception):
    pass


def normalize_youtube(url: str) -> str:
    """youtu.be/ID and /shorts/ID -> watch?v=ID so the TV app opens it directly."""
    u = urlparse(url)
    host = u.netloc.lower().removeprefix("www.").removeprefix("m.")
    qs = parse_qs(u.query)
    if host == "youtu.be" and u.path.strip("/"):
        vid = u.path.strip("/").split("/")[0]
    elif host.endswith("youtube.com") and u.path.startswith(("/shorts/", "/live/")):
        vid = u.path.split("/")[2]
    else:
        return url
    out = f"https://www.youtube.com/watch?v={vid}"
    if "list" in qs:
        out += f"&list={qs['list'][0]}"
    return out


class FireTV:
    def __init__(self, ip: str, youtube_package: str = "com.amazon.firetv.youtube", adb_path: str = ""):
        if not ip:
            raise TvError("TV IP not set. Add it in Setup tab.")
        self.serial = f"{ip}:5555"
        self.pkg = youtube_package
        self.adb = adb_path or shutil.which("adb") or ""
        if not self.adb:
            raise TvError("`adb` not found. Install Android platform-tools (see README).")

    _lock = threading.Lock()  # one adb command at a time

    def _run(self, *args: str, timeout: float = 15) -> str:
        try:
            with self._lock:
                p = subprocess.run([self.adb, *args], capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            raise TvError("TV did not answer (timeout). Is it on the same WiFi?")
        except FileNotFoundError:
            raise TvError(f"adb not found at {self.adb}")
        return (p.stdout + p.stderr).strip()

    def connect(self) -> str:
        out = self._run("connect", self.serial, timeout=20)
        if "unauthorized" in out or "authenticate" in out:
            raise TvError("TV needs approval: accept 'Allow USB debugging' popup on TV, then retry.")
        if "connected" not in out:
            raise TvError(f"Cannot reach TV: {out or 'no response'}")
        state = self._run("-s", self.serial, "get-state", timeout=10)
        if state != "device":
            if "unauthorized" in state:
                raise TvError("TV needs approval: accept 'Allow USB debugging' popup on TV, then retry.")
            raise TvError(f"TV not ready: {state}")
        return "connected"

    def shell(self, cmd: str) -> str:
        out = self._run("-s", self.serial, "shell", cmd)
        if re.search(r"device .* not found|no devices|offline", out):
            self.connect()
            out = self._run("-s", self.serial, "shell", cmd)
        return out

    def is_awake(self) -> bool:
        out = self.shell("dumpsys power | grep -m1 mWakefulness=")
        return "Awake" in out

    def key(self, name: str) -> None:
        if name not in KEYS:
            raise TvError(f"unknown key {name}")
        if name in MEDIA_KEYS:
            self.shell(f"cmd media_session dispatch {MEDIA_KEYS[name]}")
        else:
            self.shell(f"input keyevent {KEYS[name]}")

    def get_volume(self) -> tuple[int, int] | None:
        """(level, max) of the music stream, or None if the TV doesn't say."""
        out = self.shell("dumpsys audio | grep -A6 -- '- STREAM_MUSIC:'")
        level, top = re.search(r"streamVolume:(\d+)", out), re.search(r"Max: (\d+)", out)
        return (int(level.group(1)), int(top.group(1)) if top else 100) if level else None

    def step_volume(self, delta: int) -> int | None:
        """Move the volume by delta steps; returns the new level if known."""
        cur = self.get_volume()
        if cur is None:  # can't read it: nudge one step at a time instead
            d = "raise" if delta > 0 else "lower"
            self.shell("; ".join([f"cmd media_session volume --stream 3 --adj {d}"] * min(abs(delta), 20)))
            return None
        level = max(0, min(cur[1], cur[0] + delta))
        self.set_volume(level)
        return level

    def wake(self) -> None:
        if not self.is_awake():
            self.key("wake")
            time.sleep(2)  # let TV finish waking before launching apps

    def sleep(self) -> None:
        self.key("sleep")

    def stop_youtube(self) -> None:
        if self.pkg:
            self.shell(f"am force-stop {shlex.quote(self.pkg)}")
        self.key("home")

    def play(self, url: str) -> None:
        url = normalize_youtube(url)
        if self.pkg:
            self.shell(f"am force-stop {shlex.quote(self.pkg)}")  # so new video replaces old
        cmd = f"am start -a android.intent.action.VIEW -d {shlex.quote(url)}"
        if self.pkg:
            cmd += f" {shlex.quote(self.pkg)}"
        out = self.shell(cmd)
        if "Error" in out:
            # package name wrong on this model? let Fire OS pick the app.
            out = self.shell(f"am start -a android.intent.action.VIEW -d {shlex.quote(url)}")
            if "Error" in out:
                raise TvError(f"Could not open video: {out}")

    def open_app(self, pkg: str) -> None:
        out = self.shell(f"monkey -p {shlex.quote(pkg)} -c android.intent.category.LAUNCHER 1")
        if "No activities found" in out or "monkey aborted" in out:
            raise TvError(f"App {pkg} is not installed on the TV")

    def set_volume(self, level: int) -> None:
        level = max(0, min(100, int(level)))
        out = self.shell(f"cmd media_session volume --stream 3 --set {level}")
        if "Unknown" in out or "not found" in out or "Error" in out:
            self.shell(f"media volume --stream 3 --set {level}")  # older Fire OS
