"""Config models + load/save for config.json."""
from __future__ import annotations

import ipaddress
import json
import re
import threading
from pathlib import Path
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / "config.json"
HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
PKG_RE = re.compile(r"^[A-Za-z0-9_.]+$")
ID_RE = re.compile(r"^[a-z0-9-]{1,40}$")


def _check_ip(v: str) -> str:
    v = v.strip()
    if v:
        ipaddress.IPv4Address(v)  # raises ValueError if bad
    return v


class Light(BaseModel):
    kind: Literal["color", "white", "scene", "off"] = "color"
    color: str = "#ff8c28"
    temp: int = Field(2700, ge=2200, le=6500)
    scene: str = "Relax"
    speed: int = Field(100, ge=10, le=200)
    brightness: int = Field(50, ge=10, le=100)

    @field_validator("color")
    @classmethod
    def _hex(cls, v: str) -> str:
        if not HEX_RE.match(v):
            raise ValueError("color must look like #rrggbb")
        return v.lower()


class TvAction(BaseModel):
    # none = leave TV alone, play = wake + play url, app = wake + open an app (e.g. Netflix),
    # stop = close YouTube, sleep = TV off
    action: Literal["none", "play", "app", "stop", "sleep"] = "none"
    url: str = ""
    app: str = ""  # Android package for action "app", e.g. com.netflix.ninja
    volume: Optional[int] = Field(None, ge=0, le=100)

    @field_validator("app")
    @classmethod
    def _app(cls, v: str) -> str:
        v = v.strip()
        if v and not PKG_RE.match(v):
            raise ValueError("app must be a package name like com.netflix.ninja")
        return v

    @field_validator("url")
    @classmethod
    def _url(cls, v: str) -> str:
        v = v.strip()
        if v and not re.match(r"^https?://", v):
            raise ValueError("url must start with http:// or https://")
        return v


class AcAction(BaseModel):
    # none = leave the AC alone, off = turn it off, set = turn on with this mode / temperature / fan
    action: Literal["none", "off", "set"] = "none"
    mode: Literal["auto", "cool", "dry", "heat", "fan"] = "cool"
    target: float = Field(22, ge=16, le=30)
    fan: Literal["auto", "low", "medium", "high"] = "auto"


class Mode(BaseModel):
    id: str
    name: str = Field(min_length=1, max_length=40)
    emoji: str = Field("✨", max_length=8)
    light: Light = Light()
    per_bulb: dict[str, Light] = {}  # bulb name -> light; bulbs not listed use `light`
    tv: TvAction = TvAction()
    ac: AcAction = AcAction()

    def light_for(self, bulb_name: str) -> Light:
        return self.per_bulb.get(bulb_name, self.light)

    @field_validator("id")
    @classmethod
    def _id(cls, v: str) -> str:
        if not ID_RE.match(v):
            raise ValueError("id must be lowercase letters, digits, dashes")
        return v


# Rooms a bulb can sit in; the UI places it on the plan / 3D view there.
SPOTS = ("living", "office", "dining", "kitchen", "entry")
MAC_RE = re.compile(r"^[0-9a-f]{12}$")


class Bulb(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    ip: str
    mac: str = ""   # lets MoodHub find the bulb again if its IP changes
    spot: str = ""  # one of SPOTS; "" = living room

    @field_validator("mac")
    @classmethod
    def _mac(cls, v: str) -> str:
        v = v.strip().lower().replace(":", "")
        if v and not MAC_RE.match(v):
            raise ValueError("bad bulb mac")
        return v

    @field_validator("spot")
    @classmethod
    def _spot(cls, v: str) -> str:
        if v and v not in SPOTS:
            raise ValueError(f"spot must be one of {', '.join(SPOTS)}")
        return v

    @field_validator("ip")
    @classmethod
    def _ip(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("bulb ip required")
        return _check_ip(v)


class Tv(BaseModel):
    ip: str = ""
    youtube_package: str = "com.amazon.firetv.youtube"
    adb_path: str = ""  # blank = find `adb` on PATH

    @field_validator("ip")
    @classmethod
    def _ip(cls, v: str) -> str:
        return _check_ip(v)

    @field_validator("youtube_package")
    @classmethod
    def _pkg(cls, v: str) -> str:
        v = v.strip()
        if v and not PKG_RE.match(v):
            raise ValueError("bad package name")
        return v


class Ac(BaseModel):
    """Midea WiFi AC, controlled on the LAN. token/key come from scripts/ac-setup.py (never sent to the UI)."""
    ip: str = ""
    port: int = 6444
    device_id: int = 0
    token: str = ""
    key: str = ""

    @field_validator("ip")
    @classmethod
    def _ip(cls, v: str) -> str:
        return _check_ip(v)

    @field_validator("token", "key")
    @classmethod
    def _hex(cls, v: str) -> str:
        v = v.strip().lower()
        if v and not re.fullmatch(r"[0-9a-f]+", v):
            raise ValueError("token/key must be hex")
        return v


class Config(BaseModel):
    bulbs: list[Bulb] = []
    tv: Tv = Tv()
    ac: Ac = Ac()
    modes: list[Mode] = []

    @model_validator(mode="after")
    def _unique_ids(self) -> "Config":
        ids = [m.id for m in self.modes]
        if len(ids) != len(set(ids)):
            raise ValueError("mode ids must be unique")
        names = [b.name for b in self.bulbs]
        if len(names) != len(set(names)):
            raise ValueError("bulb names must be unique")
        return self


# A fresh install starts empty: no bulbs, no TV, no moods. The user (or their Claude) adds them in Setup.
DEFAULT = Config(tv=Tv(ip=""), modes=[])

_lock = threading.Lock()


def load() -> Config:
    with _lock:
        if not CONFIG_PATH.exists():
            CONFIG_PATH.write_text(DEFAULT.model_dump_json(indent=2), encoding="utf-8")
            return DEFAULT.model_copy(deep=True)
        return Config.model_validate(json.loads(CONFIG_PATH.read_text(encoding="utf-8")))


def save(cfg: Config) -> None:
    with _lock:
        tmp = CONFIG_PATH.with_suffix(".json.tmp")
        tmp.write_text(cfg.model_dump_json(indent=2), encoding="utf-8")
        tmp.replace(CONFIG_PATH)
