# Adapting MoodHub to other devices — instructions for Claude Code

MoodHub ships with drivers for **WiZ bulbs, Amazon Fire TV and Midea WiFi ACs**. If the user has something
else, your job is to add (or swap in) a driver for their device, keeping the same shape as the existing code.

## 1. Find out if their device can be controlled locally
Ask for the exact brand + model of each device. Then check, in this order:
1. **Local API on the home network** (best: fast, no account). Many WiFi devices have one, e.g. LIFX, Yeelight,
   Govee (LAN API, some models), Shelly, TP-Link Kasa, Philips Hue (via the Hue Bridge), Roku (ECP),
   LG webOS and Samsung Tizen TVs, Android / Google TV (ADB, same as `firetv.py`).
   Look for a maintained Python library first (PyPI), then the maker's developer docs.
2. **Cloud API only** (works, but needs the user's account / API key and internet). Store keys in `config.json`
   only, never in code, and never send them to the UI (see how `app.py` hides `ac.token` / `ac.key`).
3. **Neither** (closed app, Bluetooth only, IR remote only). Tell the user plainly. Options: a bridge such as
   Home Assistant, a smart plug, or an IR blaster with a local API.

Tell the user which case each device is before writing code.

## 2. Add the driver
- Use the existing drivers as templates: `moodhub/wiz.py` (raw UDP), `moodhub/firetv.py` (external binary),
  `moodhub/ac.py` (third-party library). One module per device type, plain functions or a small class.
- Add its settings to `moodhub/config.py` (a pydantic model like `Tv` / `Ac`, with validation) and, if a mode
  should control it, to `Mode` (like `TvAction`).
- Wire it into `moodhub/app.py`: status, the mode activate route, and any Remote endpoints.
- Add a tab/card in the UI (`ui/app.js`, `ui/index.html`) following the existing Remote and Setup sections.
- **Tests:** add a fake for the device in `tests/test_moodhub.py` (see the fake bulb / fake adb) so
  `python -m pytest -q` passes with no hardware. Run it before telling the user it's done.
- Swapping rather than adding (e.g. LIFX instead of WiZ)? Keep the same function names (`set_light`,
  `get_state`, `discover`) so `app.py` barely changes.

## 3. Test on the real device
Run a one-line command against the device first (like the WiZ magenta test in `docs/SETUP_WITH_CLAUDE.md`),
then through the API (`curl -X POST http://127.0.0.1:8000/api/modes/relax/activate`), then on the phone.

## Make the 3D view your home (optional)
Follow `docs/MAKE_3D_HOME.md`. MoodHub ships without a model; the user's own model stays on their computer.

## Rules
- Never commit `config.json`, passwords, API keys, the user's WiFi name, IPs or MAC addresses.
- Ask before installing anything system-wide or signing in to any account on the user's behalf.
- Finish with a short report: what's supported now, what isn't, what the user still needs to do.
