"""Tests with a fake WiZ bulb (UDP) and a fake `adb` binary. No real devices needed."""
import json
import os
import socket
import stat
import threading

import pytest

from moodhub import wiz
from moodhub.config import Config, Light, Mode, TvAction
from moodhub.firetv import FireTV, TvError, normalize_youtube


class FakeBulb:
    def __init__(self):
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.bind(("127.0.0.1", 0))
        self.port = self.sock.getsockname()[1]
        self.received = []
        self.state = {"mac": "a8bb50aabbcc", "state": False, "dimming": 50}
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        while True:
            try:
                raw, addr = self.sock.recvfrom(4096)
            except OSError:
                return
            msg = json.loads(raw)
            self.received.append(msg)
            if msg["method"] == "setPilot":
                self.state.update(msg["params"])
                reply = {"method": "setPilot", "env": "pro", "result": {"success": True}}
            else:
                reply = {"method": "getPilot", "env": "pro", "result": self.state}
            self.sock.sendto(json.dumps(reply).encode(), addr)

    def close(self):
        self.sock.close()


@pytest.fixture
def bulb():
    b = FakeBulb()
    yield b
    b.close()


def test_payloads():
    assert wiz.light_payload(Light(kind="color", color="#ff8000", brightness=30))["params"] == \
        {"state": True, "dimming": 30, "r": 255, "g": 128, "b": 0}
    assert wiz.light_payload(Light(kind="white", temp=4000, brightness=80))["params"]["temp"] == 4000
    p = wiz.light_payload(Light(kind="scene", scene="Party", speed=150))["params"]
    assert p["sceneId"] == 4 and p["speed"] == 150
    assert wiz.light_payload(Light(kind="off")) == {"method": "setPilot", "params": {"state": False}}


def test_set_and_get(bulb):
    assert wiz.set_light("127.0.0.1", Light(kind="color", color="#00ff00", brightness=40), port=bulb.port)
    assert bulb.state["g"] == 255 and bulb.state["state"] is True
    st = wiz.get_state("127.0.0.1", port=bulb.port)
    assert st["dimming"] == 40


def test_unreachable_bulb_returns_false():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]  # bound but never replies
    try:
        assert wiz.send("127.0.0.1", {"method": "getPilot", "params": {}}, port=port, timeout=0.1, retries=2) is None
    finally:
        s.close()


def test_config_validation():
    with pytest.raises(ValueError):
        Light(color="red")
    with pytest.raises(ValueError):
        TvAction(action="play", url="javascript:alert(1)")
    with pytest.raises(ValueError):
        Config.model_validate({"bulbs": [{"name": "x", "ip": "not-an-ip"}]})
    with pytest.raises(ValueError):
        Config(modes=[Mode(id="a", name="A"), Mode(id="a", name="B")])


def test_normalize_youtube():
    assert normalize_youtube("https://youtu.be/abc123?si=x") == "https://www.youtube.com/watch?v=abc123"
    assert normalize_youtube("https://www.youtube.com/shorts/xyz") == "https://www.youtube.com/watch?v=xyz"
    assert normalize_youtube("https://youtu.be/abc?list=PL1") == "https://www.youtube.com/watch?v=abc&list=PL1"
    u = "https://www.youtube.com/watch?v=abc&list=PL1"
    assert normalize_youtube(u) == u


@pytest.fixture
def fake_adb(tmp_path):
    """Fake adb: logs args, answers like a connected, asleep Fire TV."""
    log = tmp_path / "adb.log"
    script = tmp_path / "adb"
    script.write_text(f"""#!/bin/sh
printf '%s\\n' "$*" >> {log}
case "$*" in
  connect*) echo "connected to $2" ;;
  *get-state*) echo device ;;
  *mWakefulness*) echo "  mWakefulness=Asleep" ;;
  *STREAM_MUSIC*) printf -- '- STREAM_MUSIC:\n   Max: 100\n   streamVolume:10\n' ;;
esac
""")
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    return script, log


def test_firetv_play(fake_adb, monkeypatch):
    script, log = fake_adb
    monkeypatch.setattr("moodhub.firetv.time.sleep", lambda s: None)
    tv = FireTV("192.168.1.60", adb_path=str(script))
    tv.connect()
    tv.wake()
    tv.set_volume(12)
    tv.play("https://youtu.be/abc?list=PL1")
    lines = log.read_text().splitlines()
    assert "connect 192.168.1.60:5555" in lines
    assert any("KEYCODE_WAKEUP" in l for l in lines)
    assert any("volume --stream 3 --set 12" in l for l in lines)
    play = [l for l in lines if "am start" in l][0]
    assert "'https://www.youtube.com/watch?v=abc&list=PL1'" in play  # quoted for the TV shell
    assert play.endswith("com.amazon.firetv.youtube")


def test_firetv_open_app(fake_adb):
    script, log = fake_adb
    FireTV("192.168.1.60", adb_path=str(script)).open_app("com.netflix.ninja")
    assert any("monkey -p com.netflix.ninja" in l for l in log.read_text().splitlines())
    with pytest.raises(ValueError):
        TvAction(action="app", app="com.x; reboot")


def test_firetv_fast_volume_and_media_keys(fake_adb):
    script, log = fake_adb
    tv = FireTV("192.168.1.60", adb_path=str(script))
    assert tv.get_volume() == (10, 100)
    assert tv.step_volume(4) == 14
    tv.key("play_pause")
    lines = log.read_text().splitlines()
    assert any("--set 14" in l for l in lines)
    assert any("media_session dispatch play-pause" in l for l in lines)
    assert not any("input keyevent" in l for l in lines)  # the slow path is not used for these


def test_firetv_errors(tmp_path):
    with pytest.raises(TvError):
        FireTV("")
    bad = tmp_path / "adb"
    bad.write_text("#!/bin/sh\necho 'failed to connect to 1.2.3.4:5555'\n")
    bad.chmod(0o755)
    with pytest.raises(TvError, match="Cannot reach TV"):
        FireTV("1.2.3.4", adb_path=str(bad)).connect()


def test_api_flow(bulb, fake_adb, tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from moodhub import app as appmod
    from moodhub import config as cfgmod

    script, log = fake_adb
    monkeypatch.setattr(cfgmod, "CONFIG_PATH", tmp_path / "config.json")
    monkeypatch.setattr("moodhub.firetv.time.sleep", lambda s: None)
    real_set, real_get = wiz.set_light, wiz.get_state
    monkeypatch.setattr(wiz, "set_light", lambda ip, light: real_set(ip, light, port=bulb.port))
    monkeypatch.setattr(wiz, "get_state", lambda ip: real_get(ip, port=bulb.port))

    c = TestClient(appmod.app)
    cfg = c.get("/api/config").json()
    assert "Party" in cfg.pop("scenes")
    cfg["bulbs"] = [{"name": "Lamp", "ip": "127.0.0.1"}]
    cfg["tv"]["ip"] = "192.168.1.60"
    cfg["tv"]["adb_path"] = str(script)
    assert cfg["modes"] == []  # fresh installs start with no moods
    cfg["modes"] = [
        {"id": "relax", "name": "Relax", "emoji": "🌙", "light": {"kind": "color", "color": "#ff8c28", "brightness": 30},
         "tv": {"action": "play", "url": "https://www.youtube.com/watch?v=jfKfPfyJRdk", "volume": 10}},
        {"id": "movie", "name": "Movie", "emoji": "🎬", "light": {"kind": "color", "color": "#1e3cff", "brightness": 10},
         "tv": {"action": "app", "app": "com.netflix.ninja"}},
        {"id": "off", "name": "All Off", "emoji": "⏻", "light": {"kind": "off"}, "tv": {"action": "sleep"}},
    ]
    assert c.put("/api/config", json=cfg).status_code == 200
    cfg = c.get("/api/config").json(); cfg.pop("scenes")

    r = c.post("/api/modes/relax/activate").json()
    assert r["lights"] == [{"name": "Lamp", "ok": True}]
    assert r["tv"]["ok"], r["tv"]
    assert bulb.state["r"] == 255 and bulb.state["dimming"] == 30
    assert any("jfKfPfyJRdk" in l for l in log.read_text().splitlines())

    st = c.get("/api/status").json()
    assert st["active_mode"] == "relax" and st["bulbs"][0]["online"]

    c.post("/api/modes/off/activate")
    assert bulb.state["state"] is False
    assert any("KEYCODE_SLEEP" in l for l in log.read_text().splitlines())

    cfg["bulbs"].append({"name": "Desk", "ip": "127.0.0.2"})  # unreachable; just needs its own light
    movie = next(m for m in cfg["modes"] if m["id"] == "movie")
    movie["per_bulb"] = {"Lamp": {"kind": "color", "color": "#00ff00", "brightness": 20}}
    assert c.put("/api/config", json=cfg).status_code == 200
    r = c.post("/api/modes/movie/activate").json()
    assert bulb.state["g"] == 255 and bulb.state["dimming"] == 20  # Lamp used its own light
    assert r["tv"] == {"ok": True, "message": "App opened"}
    assert any("monkey -p com.netflix.ninja" in l for l in log.read_text().splitlines())

    r = c.post("/api/lights", json={"light": {"kind": "color", "color": "#0000ff", "brightness": 70},
                                    "bulbs": ["Lamp"]}).json()
    assert [l["name"] for l in r["lights"]] == ["Lamp"]  # only the chosen bulb
    assert bulb.state["b"] == 255 and bulb.state["dimming"] == 70

    assert c.post("/api/modes/nope/activate").status_code == 404
    assert c.post("/api/tv/key", json={"key": "rm -rf"}).status_code == 422
    bad = dict(cfg, bulbs=[{"name": "x", "ip": "999.1.1.1"}])
    assert c.put("/api/config", json=bad).status_code == 422
    assert c.get("/").status_code == 200


def test_identify_restores_state(bulb):
    bulb.state.update({"state": True, "r": 10, "g": 20, "b": 30, "dimming": 40})
    assert wiz.identify("127.0.0.1", port=bulb.port)
    assert sum(1 for m in bulb.received if m["params"].get("state") is False) >= 3  # it flashed
    assert bulb.state["state"] is True and bulb.state["r"] == 10 and bulb.state["dimming"] == 40


def test_bulb_mac_spot_validation():
    from moodhub.config import Bulb
    assert Bulb(name="K", ip="192.168.1.5", mac="A8:BB:50:AA:BB:CC", spot="kitchen").mac == "a8bb50aabbcc"
    with pytest.raises(ValueError):
        Bulb(name="K", ip="192.168.1.5", spot="garage")
    with pytest.raises(ValueError):
        Config(bulbs=[Bulb(name="K", ip="192.168.1.5"), Bulb(name="K", ip="192.168.1.6")])


def test_discover_fixes_moved_bulb(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from moodhub import app as appmod
    from moodhub import config as cfgmod
    from moodhub.config import Bulb

    monkeypatch.setattr(cfgmod, "CONFIG_PATH", tmp_path / "config.json")
    cfgmod.save(Config(bulbs=[Bulb(name="Lamp", ip="192.168.1.5", mac="a8bb50aabbcc"),
                              Bulb(name="Desk", ip="192.168.1.6")]))
    monkeypatch.setattr(wiz, "discover", lambda timeout=2.5: [
        {"ip": "192.168.1.9", "mac": "a8bb50aabbcc", "on": True},   # Lamp moved
        {"ip": "192.168.1.6", "mac": "a8bb50000006", "on": True},   # Desk: learn its mac
        {"ip": "192.168.1.7", "mac": "a8bb50000007", "on": False},  # new
    ])
    r = TestClient(appmod.app).post("/api/lights/discover").json()
    assert [f["added_as"] for f in r["found"]] == ["Lamp", "Desk", None]
    bulbs = {b.name: b for b in cfgmod.load().bulbs}
    assert bulbs["Lamp"].ip == "192.168.1.9" and bulbs["Desk"].mac == "a8bb50000006"


def test_mode_runs_ac_and_hides_keys(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from moodhub import ac as acmod
    from moodhub import app as appmod
    from moodhub import config as cfgmod
    from moodhub.config import Ac, AcAction

    monkeypatch.setattr(cfgmod, "CONFIG_PATH", tmp_path / "config.json")
    cfg = Config(ac=Ac(ip="192.168.1.30", device_id=123, token="ab", key="cd"),
                 modes=[Mode(id="cool", name="Cool", tv=TvAction(action="none"),
                             ac=AcAction(action="set", mode="cool", target=21, fan="low"))])
    cfgmod.save(cfg)
    calls = []
    monkeypatch.setattr(acmod, "apply", lambda a, **kw: calls.append(kw) or {"paired": True})
    monkeypatch.setattr(wiz, "set_light", lambda ip, light: True)
    c = TestClient(appmod.app)

    r = c.post("/api/modes/cool/activate").json()
    assert r["ac"]["ok"] and calls == [{"power": True, "mode": "cool", "target": 21, "fan": "low"}]

    ui_cfg = c.get("/api/config").json()
    assert "token" not in ui_cfg["ac"] and "key" not in ui_cfg["ac"]
    ui_cfg.pop("scenes")
    assert c.put("/api/config", json=ui_cfg).status_code == 200  # UI save keeps the pairing
    assert cfgmod.load().ac.token == "ab"
    assert c.post("/api/ac", json={"target": 40}).status_code == 422


def test_ui_files_revalidate():
    from fastapi.testclient import TestClient

    from moodhub import app as appmod
    r = TestClient(appmod.app).get("/app.js")
    assert r.status_code == 200 and r.headers["cache-control"] == "no-cache"

