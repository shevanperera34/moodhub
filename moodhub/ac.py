"""Midea WiFi AC control on the LAN (via msmart-ng). Pair once with scripts/ac-setup.py."""
from __future__ import annotations

import asyncio
import threading

from msmart.device import AirConditioner as _AC

from .config import Ac

MODES = {"auto": _AC.OperationalMode.AUTO, "cool": _AC.OperationalMode.COOL, "dry": _AC.OperationalMode.DRY,
         "heat": _AC.OperationalMode.HEAT, "fan": _AC.OperationalMode.FAN_ONLY}
FANS = {"auto": _AC.FanSpeed.AUTO, "low": _AC.FanSpeed.LOW, "medium": _AC.FanSpeed.MEDIUM,
        "high": _AC.FanSpeed.HIGH}


class AcError(Exception):
    pass


# msmart is asyncio; run it on one background loop so the device (and its session key) is reused.
_loop = asyncio.new_event_loop()
threading.Thread(target=_loop.run_forever, daemon=True, name="moodhub-ac").start()
_dev: dict = {"key": None, "dev": None}


def _run(coro, timeout: float = 12):
    try:
        return asyncio.run_coroutine_threadsafe(coro, _loop).result(timeout)
    except AcError:
        raise
    except Exception as e:  # network errors, auth expiry, timeouts
        _dev["dev"] = None  # reconnect next time
        raise AcError(f"AC didn't answer ({type(e).__name__})") from e


async def _device(cfg: Ac) -> _AC:
    if not cfg.ip or not cfg.device_id:
        raise AcError("AC not paired yet. Run scripts/ac-setup.py")
    key = (cfg.ip, cfg.port, cfg.device_id, cfg.token)
    if _dev["key"] != key or _dev["dev"] is None:
        dev = _AC(ip=cfg.ip, device_id=cfg.device_id, port=cfg.port)
        if cfg.token:
            await dev.authenticate(cfg.token, cfg.key)
        _dev.update(key=key, dev=dev)
    return _dev["dev"]


def _state(dev: _AC) -> dict:
    mode = next((k for k, v in MODES.items() if v == dev.operational_mode), "auto")
    fan = next((k for k, v in FANS.items() if v == dev.fan_speed), "auto")
    return {"paired": True, "online": dev.online, "power": bool(dev.power_state), "mode": mode, "fan": fan,
            "target": dev.target_temperature, "indoor": dev.indoor_temperature,
            "min": dev.min_target_temperature, "max": dev.max_target_temperature}


def get_state(cfg: Ac) -> dict:
    async def go():
        dev = await _device(cfg)
        await dev.refresh()
        return _state(dev)
    return _run(go())


def apply(cfg: Ac, power: bool | None = None, mode: str | None = None,
          target: float | None = None, fan: str | None = None) -> dict:
    """Change only what's given; everything else stays as the AC has it."""
    async def go():
        dev = await _device(cfg)
        await dev.refresh()  # start from the AC's real state (someone may have used its remote)
        if power is not None:
            dev.power_state = power
        if mode is not None:
            dev.operational_mode = MODES[mode]
        if target is not None:
            dev.target_temperature = max(dev.min_target_temperature, min(dev.max_target_temperature, target))
        if fan is not None:
            dev.fan_speed = FANS[fan]
        await dev.apply()
        return _state(dev)
    return _run(go())
