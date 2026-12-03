# Setup — instructions for Claude Code

You are Claude Code running **on the user's own laptop**, on their home WiFi. Your job: get MoodHub
running here so the user's phone can control their lights, TV and (optionally) AC. The code is done and
tested; this is install + connect + verify. Work step by step, verify each step, and tell the user exactly
when they must do something physical (TV popup, phone app toggle, firewall prompt).

If the user's devices are **not** WiZ bulbs / Fire TV / Midea AC, stop here and follow
`docs/ADAPT_WITH_CLAUDE.md` first.

## Context

MoodHub = Python (FastAPI) server in this repo + a separate phone web app (`ui/`).
Tap a "mode" on the phone → bulbs change colour, the TV plays a YouTube video, the AC changes.

How the code talks to devices:
- `moodhub/wiz.py` — raw UDP JSON to WiZ bulbs on port 38899 (`setPilot` / `getPilot`), broadcast discovery.
- `moodhub/firetv.py` — shells out to the `adb` binary (`adb connect TV_IP:5555`, `input keyevent`,
  `am start -a android.intent.action.VIEW -d <youtube url> com.amazon.firetv.youtube`).
- `moodhub/ac.py` — Midea AC over the LAN via `msmart-ng` (needs a one-time pairing, step 6).
- `moodhub/app.py` — API + serves the web app. `python -m moodhub` listens on `0.0.0.0:8000`.
- Config lives in `config.json` at repo root (git-ignored; created on first run).

## Steps

**Who you're talking to:** assume the user has never used a terminal. Explain each step in one or two plain
sentences before doing it, avoid jargon (or explain it once), do the typing yourself, and only ask them to act when
something needs their hands (a TV remote, a phone app, a password prompt). Check in after each step.

### 0. Ask the user first
Ask what they have: how many bulbs (brand), which TV / streaming stick, which AC (if any). Note the answers.
Ask for the WiFi name their devices are on. Don't write it into any committed file.

### 1. Detect OS and install prerequisites
Need: `git`, Python ≥ 3.10, `adb` (Android platform-tools; only if they have a Fire TV).
- macOS: `brew install android-platform-tools` (install Homebrew from brew.sh if missing; ask user first).
- Windows: `winget install Google.PlatformTools` (and `Python.Python.3.12`, `Git.Git` if missing). New shells may be needed for PATH.
- Linux: `sudo apt install adb` (or distro equivalent).
Verify: `adb version`, `python3 --version` (Windows: `py -3 --version`).

### 2. Get the code (skip if you are already inside the repo, e.g. they downloaded the ZIP and opened you in it)
```
git clone https://github.com/shevanperera34/moodhub.git
cd moodhub
```
Create venv + install:
- mac/linux: `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`
- windows: `py -3 -m venv .venv; .venv\Scripts\pip install -r requirements.txt`
Optional sanity check: `pip install pytest httpx` then `python -m pytest -q` (all should pass; uses fakes, no devices).

### 3. Confirm the laptop is on the same network as the devices
Find the laptop's IP (`ipconfig` on Windows, `ipconfig getifaddr en0` on mac, `hostname -I` on Linux).
It must be on the same WiFi as the bulbs and TV (not a guest network). If not, ask the user to switch. Stop until fixed.

### 4. Fire TV via ADB
Prereq on TV (user does it with the remote): **Settings → Device & Software (or My Fire TV) → About → highlight
TV name → press OK 7×** → back → **Developer Options → ADB debugging ON**. Ask user to confirm it's on.
If "Developer Options" never appears, the TV may run Vega OS (no ADB) — tell the user; lights still work, TV control won't.

Get the TV's IP: **Settings → Device & Software → About → Network**. Then (replace TV_IP):
```
adb connect TV_IP:5555
adb devices
```
- First time, TV shows **"Allow USB debugging?"** → tell user: tick **Always allow**, press **OK**. Then re-run `adb connect` / `adb devices`.
- Goal: `TV_IP:5555   device` (not `unauthorized`, not `offline`).
- `failed to connect` / timeout → TV off, ADB debugging off, or different network. Toggle ADB debugging off/on and retry.

Verify control + find the YouTube package:
```
adb -s TV_IP:5555 shell input keyevent KEYCODE_WAKEUP
adb -s TV_IP:5555 shell pm list packages | grep -i youtube     # Windows: | findstr /i youtube
```
If the package is **not** `com.amazon.firetv.youtube`, put the real one in `config.json` → `tv.youtube_package`
(or blank to let Fire OS choose). If no YouTube package exists, tell user to install YouTube from the Fire TV app store.

Test a video:
```
adb -s TV_IP:5555 shell "am start -a android.intent.action.VIEW -d 'https://www.youtube.com/watch?v=jfKfPfyJRdk' com.amazon.firetv.youtube"
```
Ask user: is lofi playing on the TV?

### 5. WiZ bulbs
Prereq (user, in the WiZ phone app): bulbs set up on the home WiFi (2.4 GHz), and
**Settings → Security → Allow local communication → ON**.

Discover (from repo root, using the venv python):
```
python -c "from moodhub import wiz; print(wiz.discover())"
```
Expect one entry per bulb with `ip` + `mac`. If 0: check the WiZ toggle above, that bulbs are powered on
(wall switch on), and try again. If still 0, ask user for bulb IPs (WiZ app → bulb → settings → device info)
or check the router's client list.

Quick test (replace IP):
```
python -c "from moodhub import wiz; from moodhub.config import Light; print(wiz.set_light('BULB_IP', Light(kind='color', color='#ff00ff', brightness=80)))"
```
Should print `True` and the bulb turns magenta.

### 6. Midea AC (optional — skip if none)
Needs the AC already set up in the Midea **SmartHome** (or MSmartHome) app. Find the AC's IP in the router's
device list. The **user** runs this themselves (it asks for their Midea app login; never type it for them):
```
.venv/bin/python scripts/ac-setup.py AC_IP        # Windows: .venv\Scripts\python scripts\ac-setup.py AC_IP
```
It saves the AC to `config.json`. After that, control is local; the cloud isn't used again.

### 7. Write config.json
Run the server once (`python -m moodhub`, then Ctrl+C) to create `config.json`, or set it via Python:
```
python -c "
from moodhub import config as c
cfg = c.load()
cfg.bulbs = [c.Bulb(name='Lamp', ip='BULB_IP_1'), c.Bulb(name='Desk', ip='BULB_IP_2')]
cfg.tv.ip = 'TV_IP'
c.save(cfg); print(cfg.model_dump_json(indent=2))
"
```
Ask the user what to name the bulbs and use those names. (Bulbs and TV IP can also be set in the app's Setup tab.)

### 8. Run the server
- mac/linux: `./run.sh`  windows: `run.bat`  (or `.venv/bin/python -m moodhub`)
It prints `On your phone open: http://LAPTOP_IP:8000`.
- Windows: a firewall prompt appears → tell user to allow on **Private** networks.
- mac: may prompt to allow incoming connections for Python → Allow.
Run it in the background / a separate terminal so you can keep testing.

Check it answers: `curl http://127.0.0.1:8000/api/status` (every bulb `"online": true`).

### 8b. Make their first moods together
MoodHub starts with **no moods**. Ask what they want, offering ideas if they're unsure:
Relax (warm amber ~30%, a lofi video), Focus (cool white ~90%), Movie (dim blue ~10%, open Netflix),
Party (WiZ "Party" scene), All Off (lights off, TV to sleep). Then add them, either in the app's **Setup → New mood**
with the user, or directly:
```
python -c "
from moodhub import config as c
cfg = c.load()
cfg.modes.append(c.Mode(id='relax', name='Relax', emoji='🌙',
    light=c.Light(kind='color', color='#ff8c28', brightness=30),
    tv=c.TvAction(action='play', url='https://www.youtube.com/watch?v=jfKfPfyJRdk', volume=10)))
cfg.modes.append(c.Mode(id='off', name='All Off', emoji='⏻', light=c.Light(kind='off'), tv=c.TvAction(action='sleep')))
c.save(cfg)
"
```
Use their own names, colours and links. Test one: `curl -X POST http://127.0.0.1:8000/api/modes/relax/activate`
(expect every bulb `"ok": true`; ask the user if the room changed).

### 9. Hand over to the user's phone
Give the user the `http://LAPTOP_IP:8000` URL. On the phone (same WiFi): open it →
iPhone Safari Share → **Add to Home Screen** (Android Chrome → ⋮ → Add to Home screen). In the **Setup** tab they
can add and change moods any time, then **Save setup**. Show them where that is.

### 10. Their own 3D home (optional)
The app starts with no 3D model; the Modes tab shows a "Want a preview of your setup?" button instead. If they
want one now, follow `docs/MAKE_3D_HOME.md`. Otherwise tell them the button is there for later.

### 11. Recommend (ask before doing)
- Router DHCP reservation for the TV, bulbs, AC and this laptop — so IPs never change.
- Prevent laptop sleep while plugged in.
- Optional: start MoodHub automatically at login (mac: `./scripts/install-autostart.sh`; Windows: Task Scheduler).

## Rules
- Never commit `config.json` (git-ignored; has local IPs and the AC key) or write the user's WiFi name,
  IPs or MAC addresses into committed files.
- If you change code, run `python -m pytest -q` before committing. Push only if the user asks.
- Finish with a short report: what works, what doesn't, what the user still needs to do.
