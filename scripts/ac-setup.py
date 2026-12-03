"""Pair MoodHub with a Midea WiFi AC (one time). Run it yourself in a terminal:

    .venv/bin/python scripts/ac-setup.py AC_IP

Newer Midea ACs only talk on the LAN after a one-time token/key handshake, and the key comes from
the Midea cloud. This logs in to *your* SmartHome app account (email + password typed here, never
saved), fetches the key for your AC, checks it works, and stores ip/id/token/key in config.json.
After this, MoodHub controls the AC locally; the cloud isn't used again.
"""
import asyncio
import getpass
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from msmart.cloud import CloudError, SmartHomeCloud  # noqa: E402
from msmart.discover import Discover  # noqa: E402
from msmart.lan import AuthenticationError, Security  # noqa: E402

from moodhub import config as cfgmod  # noqa: E402

REGIONS = ("US", "DE", "KR")


async def main(ip: str) -> int:
    print(f"Looking for the AC at {ip} ...")
    devs = await Discover.discover(target=ip, auto_connect=False)
    if not devs:
        print("No Midea device answered. Is the AC plugged in and on WiFi?")
        return 1
    dev = devs[0]
    print(f"Found it (id {dev.id}, protocol v{dev.version}).")

    cfg = cfgmod.load()
    if dev.version == 3:
        account = input("SmartHome app email: ").strip()
        password = getpass.getpass("SmartHome app password (not shown, not saved): ")
        token = key = None
        for region in REGIONS:
            cloud = SmartHomeCloud(region, account=account, password=password)
            try:
                await cloud.login()
            except CloudError as e:
                print(f"  login ({region}) failed: {e}")
                continue
            for endian in ("little", "big"):
                udpid = Security.udpid(dev.id.to_bytes(6, endian)).hex()
                try:
                    t, k = await cloud.get_token(udpid, dev.id)
                    await dev.authenticate(t, k)
                    token, key = t, k
                    break
                except (CloudError, AuthenticationError):
                    continue
            if token:
                break
        if not token:
            print("Couldn't get a working key. Check the email/password, and that the AC is in your SmartHome app.")
            return 1
        cfg.ac.token, cfg.ac.key = token, key

    await dev.refresh()
    print(f"Connected ✓  power {'on' if dev.power_state else 'off'}, set to {dev.target_temperature}°C, "
          f"room {dev.indoor_temperature}°C")
    cfg.ac.ip, cfg.ac.port, cfg.ac.device_id = ip, dev.port, dev.id
    cfgmod.save(cfg)
    print("Saved to config.json. Tell Claude it's paired.")
    return 0


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("Usage: .venv/bin/python scripts/ac-setup.py AC_IP   (find the AC's IP in your router's device list)")
    sys.exit(asyncio.run(main(sys.argv[1])))
