# MoodHub UI

Plain HTML/CSS/JS, no build step. Talks to the backend only through `/api/*` (see `moodhub/app.py`).

| File | What |
|---|---|
| `index.html` | Layout: Modes, Remote, Setup tabs |
| `style.css` | Look and feel |
| `app.js` | Calls the API and renders everything |
| `config.js` | Where the API lives (`window.MOODHUB_API`) |
| `scene3d.js` | 3D preview on the Modes tab (three.js, lights the model per mode) |
| `house.js` | Simple 2D home plan (used when there's no 3D) |
| `outside.js` | Night view outside the windows in the 3D scene |
| `manifest.webmanifest`, `icon.svg` | Lets the app be added to the phone's home screen |
| `assets/apartment.glb` | Your home's 3D model. Not included: make one with `docs/MAKE_3D_HOME.md` (git-ignored) |
| `vendor/` | three.js 0.170.0 + GLTFLoader + RoomEnvironment, kept local so the app works without internet |

## Modes tab

Full-screen 3D view. Swipe left/right (or arrow keys) to preview a mode on the model; tap **Start** to switch the
real lights + TV. **Panel ▾** drops down the floor plan and all modes as buttons.

## The 3D model

MoodHub ships without one, so the Modes tab shows a "Want a preview of your setup?" button that explains how to
make yours. `docs/MAKE_3D_HOME.md` has the full steps (Claude builds it in Blender and exports it with
`blender/export_glb.py` to `assets/apartment.glb`). Lamps are matched to bulbs by the `bulb` property, same names as
in Setup; an empty named `eye` sets where the eye-level view starts.

## Editing

**Simplest:** the backend serves this folder straight from disk. Edit a file, refresh the phone. No restart.

**Separate dev server** (e.g. on another machine, or with your own tooling):
1. Set `window.MOODHUB_API = "http://192.168.1.23:8000";` in `config.js` (the laptop running the backend).
2. `python3 -m http.server 5173 -d ui` and open http://localhost:5173.
3. The backend only accepts browser calls from origins listed in `MOODHUB_CORS`
   (default `http://localhost:5173,http://127.0.0.1:5173`). Add others like
   `MOODHUB_CORS=http://localhost:5173,http://192.168.1.40:5173 ./run.sh`.

Run the backend API-only (UI hosted elsewhere): `MOODHUB_UI= ./run.sh`.
