# MoodHub

**One tap on your phone, and your whole room changes.** MoodHub turns your phone into one remote for your smart lights, TV and AC, and links them into moods: tap "Movie night" and the lights dim, the TV opens Netflix and the AC cools down, all at once.

It runs on a laptop at home. No subscription, no hub to buy, no cloud account. It's free.

**You don't need to know how to code.** Your own Claude (Anthropic's AI) can set it up for you, step by step, and change it to fit your devices.

---

## Get started (no tech experience needed)

**What you need**
- Smart lights. **WiZ** WiFi bulbs work straight away.
- A TV with an **Amazon Fire TV** stick (optional).
- A **Midea** WiFi AC (optional).
- A laptop (Mac or Windows) that stays at home and on while you use MoodHub.
- **Claude Code**, Claude's assistant for your computer. You need a Claude plan that includes it; see [claude.com/claude-code](https://claude.com/claude-code) for how to get it.

Different brands? That's fine, see "Got different devices?" below.

**Steps**
1. **Download MoodHub.** At the top of this page, click the green **Code** button → **Download ZIP**. Unzip it somewhere easy, like your Documents folder.
2. **Open Claude Code in that folder.** (Claude Code's own instructions show how to open it in a folder.)
3. **Paste this message to Claude:**
   > Set up MoodHub on this laptop. Follow docs/SETUP_WITH_CLAUDE.md. I'm not technical, so explain each step simply and tell me when I need to do something.
4. **Do the bits Claude asks for.** Mostly: tap a setting in the WiZ app, and press OK on a popup on your TV. Claude does the rest. It takes about 20–30 minutes.
5. **Open MoodHub on your phone.** Claude gives you a link like `http://192.168.1.23:8000`. Open it on your phone (same WiFi), then add it to your home screen: iPhone: Share → *Add to Home Screen*. Android: ⋮ → *Add to Home screen*.
6. **Make your moods.** MoodHub starts empty, so you choose what you want. Claude helps you make your first ones during setup. Later, use the **Setup** tab in the app, or just ask Claude, e.g. *"Make me a Sunday morning mood: bright warm light and my jazz playlist on the TV."*
7. **Optional: see your home in 3D.** In the app, tap **Want a preview of your setup? → Show me how**. Claude builds a 3D model of your place from a few photos, and each mood lights it up.

**Got different devices?** Ask Claude to adapt MoodHub: *"I have [your bulbs / TV / AC]. Follow docs/ADAPT_WITH_CLAUDE.md and make MoodHub work with them."* Most WiFi devices can be added as long as they can be controlled over the network. Claude checks yours first and tells you honestly if one can't. Bluetooth-only or remote-control-only (infrared) devices need an extra bridge.

**Mood ideas** (not included, make the ones you like)

| Mood | Lights | TV |
|---|---|---|
| 🌙 Relax | warm amber, 30% | a lofi video |
| 🎯 Focus | cool white, 90% | nothing, or a focus playlist |
| 🎬 Movie night | dim blue, 10% | opens Netflix |
| 🎉 Party | WiZ "Party" scene | a playlist |
| 🎄 Christmas | WiZ "Christmas" scene | a Christmas video |
| ⏻ All off | off | TV off |

---

## More detail (for people who want it)

### What it controls
| Device | How | Notes |
|---|---|---|
| **WiZ** smart bulbs | Local WiFi (UDP 38899) | Colour, brightness, scenes, a remote per light. Turn on "Allow local communication" in the WiZ app |
| **Amazon Fire TV** | ADB over WiFi (5555) | Opens YouTube videos and playlists, any app, volume, power. Needs Developer Options; newer Fire TVs on Vega OS don't support it |
| **Midea** WiFi AC | Local LAN (6444) | On/off, mode, fan, temperature, after a one-time pairing (`scripts/ac-setup.py`) |

```
Phone (browser)  ──WiFi──►  Laptop (MoodHub server)
                               ├─ UDP 38899 ──► WiZ bulbs
                               ├─ ADB 5555 ───► Fire TV ──► YouTube
                               └─ LAN 6444 ───► Midea AC
```
Everything stays on your home WiFi.

### The app
- **Modes:** swipe through your moods and tap **Start**. With a 3D model of your home, each mood previews on it first; there's also a walk mode and a top-down floor plan.
- **Remote:** control any light, the TV and the AC directly.
- **Setup:** find bulbs, connect the TV, and create or edit moods.

### How it's built
Python (FastAPI) backend in `moodhub/`, a plain HTML/CSS/JS + three.js phone app in `ui/` (no build step), and an optional Blender model of your home (`docs/MAKE_3D_HOME.md`). Guides written for Claude are in `docs/`.

## Manual setup (no Claude, ~15 min)

### 1. Laptop: install
- **Python 3.10+** — https://www.python.org/downloads/ (Windows: tick "Add to PATH").
- **adb** (Android platform-tools):
  - Mac: `brew install android-platform-tools`
  - Windows: `winget install Google.PlatformTools` (or download from developer.android.com/tools/releases/platform-tools and add folder to PATH)
  - Check: `adb version`
- Get this code: `git clone https://github.com/shevanperera34/moodhub.git && cd moodhub`

### 2. WiZ bulbs
1. WiZ app → set up both bulbs on home WiFi (2.4 GHz).
2. WiZ app → **Settings → Security → Allow local communication → ON**. (Required.)

### 3. Fire TV
Menu name differs by version: **Device & Software** (newer) or **My Fire TV** (older).
1. **Settings → Device & Software → About** → highlight the TV name → press OK **7 times** → "You are now a developer".
2. Back → **Developer Options → ADB debugging → ON**.
3. **Device & Software → About → Network** → note the **IP address**. (Or: **Network** → highlight your WiFi → press **Play/Pause**.)
4. No Developer Options after 7 clicks? TV may run Vega OS (no ADB support). Lights still work; TV control won't.

### 4. Router (recommended)
Give the bulbs, TV and laptop **reserved / static IPs** (router app → DHCP reservation). Otherwise IPs can change and MoodHub loses them.

### 5. Run
- Mac/Linux: `./run.sh`
- Windows: double-click `run.bat` (allow Python through firewall on **Private** networks when asked)

It prints something like:
```
MoodHub running. On your phone open:  http://192.168.1.23:8000
```

### 6. Phone
1. Open that URL (phone on same WiFi).
2. **Setup** tab → **Find bulbs** → add them → name them.
3. Enter **TV IP** → **Save & test TV** → on the TV, a popup "Allow USB debugging?" appears → tick **Always allow** → OK. Tap Save & test again.
4. **Setup** tab → **New mood** → pick colours, a YouTube link, etc. → **Save setup**. Repeat for each mood you want.
5. Add to home screen: iPhone Safari → Share → *Add to Home Screen*. Android Chrome → ⋮ → *Add to Home screen*.

---

## Tips
- **Playlists**: use a link with both a video and list, e.g. `https://www.youtube.com/watch?v=VIDEO&list=PLAYLIST`, so it autoplays. `youtu.be` and Shorts links are converted automatically.
- **Volume** in a mode is the Fire TV media volume (0–100-ish, TV-dependent). Leave blank to keep current volume.
- **Ads**: without YouTube Premium, ads can interrupt.
- **Laptop must stay awake** while you use it. Disable sleep when plugged in. Later: move to a Raspberry Pi — same code, `./run.sh`.

## Troubleshooting
| Problem | Fix |
|---|---|
| Find bulbs finds nothing | Same WiFi? "Allow local communication" on? Try adding by IP (WiZ app → bulb → Settings → Device info). Some guest/mesh networks block broadcast. |
| Red dots top-right | Bulb offline / IP changed. Reserve IPs in router. |
| "TV needs approval" | Accept popup on TV. Missed it? Toggle ADB debugging off/on, retry. |
| "adb not found" | Install platform-tools; or set full path in Setup → Fire TV → Advanced. |
| Video won't open | Find YouTube app package: `adb connect TV_IP && adb shell pm list packages \| grep -i youtube` → put it in Setup → Advanced. Blank = let Fire TV choose. |
| Phone can't open URL | Laptop firewall: allow Python / port 8000 on private network. |
| TV wakes slowly | Fire TV → Settings → Display & Audio → Power → enable quick start / "Wake on network" if offered. |

## Security
No login. Anyone on your home WiFi can open the app. Do not port-forward it to the internet.

## Dev
```
pip install -r requirements.txt pytest httpx
python -m pytest -q          # uses fake bulb + fake adb, no devices needed
python -m moodhub --port 8000
```
Config is saved in `config.json` (git-ignored).

Code: `moodhub/wiz.py` (bulbs), `moodhub/firetv.py` (TV), `moodhub/app.py` (API backend). The phone app is a separate static UI in `ui/` — see `ui/README.md`.

## License
[MIT](LICENSE). Use it, change it, share it.
