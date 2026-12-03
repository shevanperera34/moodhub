"""WiZ bulb control over local UDP (port 38899). No cloud, no extra deps.

Needs "Allow local communication" ON in the WiZ app (Settings -> Security).
"""
from __future__ import annotations

import ipaddress
import json
import socket
import time

from .config import Light

PORT = 38899

# WiZ built-in dynamic scenes (sceneId).
SCENES = {
    "Ocean": 1, "Romance": 2, "Sunset": 3, "Party": 4, "Fireplace": 5,
    "Cozy": 6, "Forest": 7, "Pastel colors": 8, "Wake up": 9, "Bedtime": 10,
    "Warm white": 11, "Daylight": 12, "Cool white": 13, "Night light": 14,
    "Focus": 15, "Relax": 16, "True colors": 17, "TV time": 18,
    "Plant growth": 19, "Spring": 20, "Summer": 21, "Fall": 22, "Deep dive": 23,
    "Jungle": 24, "Mojito": 25, "Club": 26, "Christmas": 27, "Halloween": 28,
    "Candlelight": 29, "Golden white": 30, "Pulse": 31, "Steampunk": 32,
}


def hex_to_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def light_payload(light: Light) -> dict:
    if light.kind == "off":
        return {"method": "setPilot", "params": {"state": False}}
    params: dict = {"state": True, "dimming": light.brightness}
    if light.kind == "color":
        params["r"], params["g"], params["b"] = hex_to_rgb(light.color)
    elif light.kind == "white":
        params["temp"] = light.temp
    elif light.kind == "scene":
        params["sceneId"] = SCENES.get(light.scene, SCENES["Relax"])
        params["speed"] = light.speed
    return {"method": "setPilot", "params": params}


def send(ip: str, payload: dict, port: int = PORT, timeout: float = 0.7, retries: int = 3) -> dict | None:
    """Send one command, wait for reply. UDP can drop, so retry."""
    data = json.dumps(payload).encode()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.settimeout(timeout)
        for _ in range(retries):
            try:
                s.sendto(data, (ip, port))
                deadline = time.monotonic() + timeout
                while time.monotonic() < deadline:
                    raw, addr = s.recvfrom(4096)
                    if addr[0] != ip:
                        continue
                    msg = json.loads(raw)
                    if msg.get("method") == payload["method"]:
                        return msg
            except (socket.timeout, json.JSONDecodeError):
                continue
            except OSError:
                return None  # network unreachable etc.
    return None


def set_light(ip: str, light: Light, port: int = PORT) -> bool:
    reply = send(ip, light_payload(light), port=port)
    return bool(reply and reply.get("result", {}).get("success"))


def get_state(ip: str, port: int = PORT) -> dict | None:
    reply = send(ip, {"method": "getPilot", "params": {}}, port=port, retries=2)
    return reply.get("result") if reply else None


def identify(ip: str, port: int = PORT) -> bool:
    """Flash a bulb a few times so you can tell which one it is, then put it back how it was."""
    before = get_state(ip, port=port)
    if before is None:
        return False
    for on in (False, True, False, True, False, True):
        send(ip, {"method": "setPilot", "params": {"state": on, "dimming": 100}} if on
             else {"method": "setPilot", "params": {"state": False}}, port=port, retries=1)
        time.sleep(0.35)
    keep = {k: before[k] for k in ("state", "dimming", "r", "g", "b", "temp", "sceneId", "speed") if k in before}
    if keep.get("sceneId") == 0:
        keep.pop("sceneId")
    send(ip, {"method": "setPilot", "params": keep}, port=port)
    return True


def local_ip() -> str:
    """LAN IP of this machine (no packets actually sent)."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.255.255.255", 1))
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def discover(timeout: float = 2.5, port: int = PORT) -> list[dict]:
    """Broadcast getPilot; every WiZ bulb on the LAN answers."""
    targets = ["255.255.255.255"]
    me = local_ip()
    if not me.startswith("127."):
        targets.append(str(ipaddress.IPv4Network(f"{me}/24", strict=False).broadcast_address))

    found: dict[str, dict] = {}
    payload = json.dumps({"method": "getPilot", "params": {}}).encode()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        s.settimeout(0.3)
        deadline = time.monotonic() + timeout
        next_send = 0.0
        while time.monotonic() < deadline:
            if time.monotonic() >= next_send:
                for t in targets:
                    try:
                        s.sendto(payload, (t, port))
                    except OSError:
                        pass
                next_send = time.monotonic() + 0.8
            try:
                raw, addr = s.recvfrom(4096)
                msg = json.loads(raw)
            except (socket.timeout, json.JSONDecodeError, OSError):
                continue
            res = msg.get("result") or {}
            if "mac" in res:
                found[addr[0]] = {"ip": addr[0], "mac": res["mac"], "on": res.get("state")}
    return sorted(found.values(), key=lambda b: tuple(int(x) for x in b["ip"].split(".")))
