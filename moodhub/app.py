"""MoodHub server: one API for WiZ lights + Fire TV. Also serves the UI from ui/ if present."""
from __future__ import annotations

import os
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import ac as acmod
from . import config as cfgmod
from . import wiz
from .config import AcAction, Config, Light, TvAction
from .firetv import KEYS, FireTV, TvError

# UI lives in its own folder; point MOODHUB_UI elsewhere, or at "" to run API-only.
UI = os.environ.get("MOODHUB_UI", str(Path(__file__).resolve().parent.parent / "ui"))
# Browser origins allowed to call the API when the UI is served separately (comma-separated).
CORS = os.environ.get("MOODHUB_CORS", "http://localhost:5173,http://127.0.0.1:5173")
app = FastAPI(title="MoodHub")
app.add_middleware(CORSMiddleware, allow_origins=[o for o in CORS.split(",") if o],
                   allow_methods=["*"], allow_headers=["*"])
pool = ThreadPoolExecutor(max_workers=8)
state = {"active_mode": None, "healed_at": 0.0}
HEAL_EVERY = 60  # seconds between re-discovery attempts for offline bulbs


def _tv(cfg: Config) -> FireTV:
    try:
        return FireTV(cfg.tv.ip, cfg.tv.youtube_package, cfg.tv.adb_path)
    except TvError as e:
        raise HTTPException(400, str(e))


def _apply_lights(cfg: Config, light: Light, names: list[str] | None = None,
                  per_bulb: dict[str, Light] | None = None) -> list[dict]:
    bulbs = [b for b in cfg.bulbs if not names or b.name in names]
    per_bulb = per_bulb or {}
    futs = [(b, pool.submit(wiz.set_light, b.ip, per_bulb.get(b.name, light))) for b in bulbs]
    return [{"name": b.name, "ok": f.result()} for b, f in futs]


def _run_tv(cfg: Config, tv: TvAction) -> dict:
    if tv.action == "none":
        return {"ok": True, "message": "TV unchanged"}
    try:
        t = FireTV(cfg.tv.ip, cfg.tv.youtube_package, cfg.tv.adb_path)
        t.connect()
        if tv.action == "sleep":
            t.sleep()
            return {"ok": True, "message": "TV off"}
        if tv.action == "stop":
            t.stop_youtube()
            return {"ok": True, "message": "YouTube closed"}
        # play
        t.wake()
        if tv.volume is not None:
            t.set_volume(tv.volume)
        if tv.action == "app":
            if not tv.app:
                return {"ok": True, "message": "TV on (no app set for this mode)"}
            t.open_app(tv.app)
            return {"ok": True, "message": "App opened"}
        if not tv.url:
            return {"ok": True, "message": "TV on (no video set for this mode)"}
        t.play(tv.url)
        return {"ok": True, "message": "Playing"}
    except TvError as e:
        return {"ok": False, "message": str(e)}


def _run_ac(cfg: Config, a: AcAction) -> dict:
    if a.action == "none" or not cfg.ac.device_id:
        return {"ok": True, "message": "AC unchanged"}
    try:
        if a.action == "off":
            acmod.apply(cfg.ac, power=False)
            return {"ok": True, "message": "AC off"}
        acmod.apply(cfg.ac, power=True, mode=a.mode, target=a.target, fan=a.fan)
        return {"ok": True, "message": f"AC {a.mode} {a.target:g}°"}
    except acmod.AcError as e:
        return {"ok": False, "message": str(e)}


# ---------- config ----------

@app.get("/api/config")
def get_config():
    data = cfgmod.load().model_dump(exclude={"ac": {"token", "key"}})
    data["scenes"] = list(wiz.SCENES)
    return data


@app.put("/api/config")
def put_config(cfg: Config):
    cfg.ac = cfgmod.load().ac  # AC pairing is set by scripts/ac-setup.py, not the UI
    cfgmod.save(cfg)
    return {"ok": True}


# ---------- status ----------

@app.get("/api/status")
def status():
    cfg = cfgmod.load()
    futs = [(b, pool.submit(wiz.get_state, b.ip)) for b in cfg.bulbs]
    states = {b.name: f.result() for b, f in futs}
    if any(st is None for st in states.values()) and _heal(cfg):
        states = {b.name: states[b.name] or wiz.get_state(b.ip) for b in cfg.bulbs}
    bulbs = []
    for b in cfg.bulbs:
        st = states[b.name]
        bulbs.append({"name": b.name, "ip": b.ip, "online": st is not None,
                      "on": bool(st and st.get("state"))})
    return {"bulbs": bulbs, "active_mode": state["active_mode"], "server_ip": wiz.local_ip()}


# ---------- modes ----------

@app.post("/api/modes/{mode_id}/activate")
def activate(mode_id: str):
    cfg = cfgmod.load()
    mode = next((m for m in cfg.modes if m.id == mode_id), None)
    if not mode:
        raise HTTPException(404, "mode not found")
    tv_fut = pool.submit(_run_tv, cfg, mode.tv)  # TV is slow; start it first
    ac_fut = pool.submit(_run_ac, cfg, mode.ac)
    lights = _apply_lights(cfg, mode.light, per_bulb=mode.per_bulb)
    tv, ac = tv_fut.result(), ac_fut.result()
    state["active_mode"] = mode.id
    return {"mode": mode.id, "lights": lights, "tv": tv, "ac": ac}


# ---------- lights ----------

class LightReq(BaseModel):
    light: Light
    bulbs: list[str] | None = None  # bulb names; None = all


@app.post("/api/lights")
def set_lights(req: LightReq):
    state["active_mode"] = None
    return {"lights": _apply_lights(cfgmod.load(), req.light, req.bulbs)}


def _match_found(cfg: Config, found: list[dict]) -> bool:
    """Update bulbs whose IP changed (matched by MAC) and fill in missing MACs. True if cfg changed."""
    by_mac = {f["mac"]: f["ip"] for f in found}
    by_ip = {f["ip"]: f["mac"] for f in found}
    changed = False
    for b in cfg.bulbs:
        if b.mac and b.mac in by_mac and by_mac[b.mac] != b.ip:
            b.ip, changed = by_mac[b.mac], True
        elif not b.mac and b.ip in by_ip:
            b.mac, changed = by_ip[b.ip], True
    return changed


def _heal(cfg: Config) -> bool:
    """Some bulb didn't answer: maybe the router gave it a new IP. Look for it by MAC (at most once a minute)."""
    if time.monotonic() - state["healed_at"] < HEAL_EVERY or not any(b.mac for b in cfg.bulbs):
        return False
    state["healed_at"] = time.monotonic()
    if _match_found(cfg, wiz.discover(timeout=1.5)):
        cfgmod.save(cfg)
        return True
    return False


@app.post("/api/lights/discover")
def discover():
    found = wiz.discover()
    cfg = cfgmod.load()
    if _match_found(cfg, found):
        cfgmod.save(cfg)
    known = {b.mac: b.name for b in cfg.bulbs if b.mac} | {b.ip: b.name for b in cfg.bulbs}
    for f in found:
        f["added_as"] = known.get(f["mac"]) or known.get(f["ip"])
    return {"found": found, "spots": list(cfgmod.SPOTS)}


class IdentifyReq(BaseModel):
    ip: str


@app.post("/api/lights/identify")
def identify(req: IdentifyReq):
    try:
        ip = cfgmod._check_ip(req.ip)
    except ValueError:
        raise HTTPException(400, "bad ip")
    if not ip or not wiz.identify(ip):
        raise HTTPException(504, "That bulb didn't answer")
    return {"ok": True}


# ---------- tv ----------

class PlayReq(BaseModel):
    url: str


class VolReq(BaseModel):
    level: int = Field(ge=0, le=100)


class KeyReq(BaseModel):
    key: str


class VolStepReq(BaseModel):
    delta: int = Field(ge=-50, le=50)


def _tv_call(fn):
    try:
        return {"ok": True, "message": fn() or "done"}
    except TvError as e:
        raise HTTPException(502, str(e))


@app.post("/api/tv/connect")
def tv_connect():
    t = _tv(cfgmod.load())
    return _tv_call(t.connect)


@app.post("/api/tv/play")
def tv_play(req: PlayReq):
    try:
        TvAction(action="play", url=req.url)
    except ValueError as e:
        raise HTTPException(422, str(e))
    t = _tv(cfgmod.load())
    return _tv_call(lambda: (t.connect(), t.wake(), t.play(req.url))[-1])


@app.post("/api/tv/volume")
def tv_volume(req: VolReq):
    t = _tv(cfgmod.load())
    return _tv_call(lambda: (t.connect(), t.set_volume(req.level))[-1])


@app.post("/api/tv/key")
def tv_key(req: KeyReq):
    if req.key not in KEYS:
        raise HTTPException(422, "unknown key")
    t = _tv(cfgmod.load())
    if req.key in ("vol_up", "vol_down"):  # fast path, same as /api/tv/volume/step
        return tv_volume_step(VolStepReq(delta=2 if req.key == "vol_up" else -2))
    return _tv_call(lambda: t.key(req.key))  # shell() reconnects by itself if the TV dropped


@app.post("/api/tv/volume/step")
def tv_volume_step(req: VolStepReq):
    t = _tv(cfgmod.load())
    try:
        return {"ok": True, "level": t.step_volume(req.delta)}
    except TvError as e:
        raise HTTPException(502, str(e))


@app.get("/api/tv/volume")
def tv_volume_get():
    t = _tv(cfgmod.load())
    try:
        v = t.get_volume()
    except TvError as e:
        raise HTTPException(502, str(e))
    return {"level": v[0] if v else None, "max": v[1] if v else None}


# ---------- ac ----------

class AcReq(BaseModel):
    power: bool | None = None
    mode: Literal["auto", "cool", "dry", "heat", "fan"] | None = None
    target: float | None = Field(None, ge=16, le=30)
    fan: Literal["auto", "low", "medium", "high"] | None = None


@app.get("/api/ac")
def ac_state():
    cfg = cfgmod.load()
    if not cfg.ac.device_id:
        return {"paired": False}
    try:
        return acmod.get_state(cfg.ac)
    except acmod.AcError as e:
        raise HTTPException(502, str(e))


@app.post("/api/ac")
def ac_set(req: AcReq):
    cfg = cfgmod.load()
    if not cfg.ac.device_id:
        raise HTTPException(400, "AC not paired yet. Run scripts/ac-setup.py")
    try:
        return acmod.apply(cfg.ac, **req.model_dump())
    except acmod.AcError as e:
        raise HTTPException(502, str(e))


@app.middleware("http")
async def _revalidate_ui(request, call_next):
    # UI files change often while you edit them; make browsers check for a newer copy every load
    # (an unchanged file is just a quick 304) instead of mixing cached old and new files.
    resp = await call_next(request)
    if not request.url.path.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-cache"
    return resp


if UI and Path(UI).is_dir():
    app.mount("/", StaticFiles(directory=UI, html=True), name="ui")


def main() -> None:
    import argparse

    import uvicorn

    ap = argparse.ArgumentParser(description="MoodHub server")
    ap.add_argument("--port", type=int, default=8000)
    args = ap.parse_args()
    cfgmod.load()  # create config.json on first run
    print(f"\n  MoodHub running. On your phone open:  http://{wiz.local_ip()}:{args.port}\n")
    uvicorn.run(app, host="0.0.0.0", port=args.port, log_level="warning")

