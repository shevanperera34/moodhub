# MoodHub

Phone app to control WiZ bulbs, Amazon Fire TV (YouTube) and a Midea AC from a laptop server.

- Setting up on the user's laptop? Follow `docs/SETUP_WITH_CLAUDE.md` step by step.
- User has different devices (other bulbs, TV, AC, plugs)? Follow `docs/ADAPT_WITH_CLAUDE.md`.
- Run tests: `python -m pytest -q` (fake bulb + fake adb; no devices needed).
- Run server: `python -m moodhub` (port 8000). Config: `config.json` (git-ignored).
- Code: `moodhub/wiz.py` bulbs, `moodhub/firetv.py` TV via adb, `moodhub/app.py` API (backend). Phone UI is separate in `ui/` (see `ui/README.md`).
- Starts empty: no moods, no 3D model. User wants a 3D preview of their home? Follow `docs/MAKE_3D_HOME.md` (model goes to `ui/assets/apartment.glb`, git-ignored).
