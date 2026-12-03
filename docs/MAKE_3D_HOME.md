# Make a 3D model of the user's home — instructions for Claude Code

The app's Modes tab shows a 3D model of the home with each light glowing in the current mood. MoodHub ships
**without** a model: the user taps "Show me how" in the app and asks you to make one. Your job: build a simple,
clean 3D model of their home in Blender and save it where the app loads it. The user may not be technical. Explain
each step in plain words, ask one question at a time, and tell them when something takes a while.

Aim for "recognisable", not perfect: walls, doors, windows, main furniture as simple shapes, the lamps and the TV in
the right places. A first version should take 20–40 minutes.

## 1. Gather what you need
Ask for (photos help, but a sketch is enough):
- Which rooms to include and roughly how big each is in metres (or feet; convert). Ceiling height (default 2.5 m).
- Where the doors and windows are.
- The main furniture per room (couch, bed, table, desk, TV stand) and roughly where.
- **Each smart light**: where it is and its name in MoodHub's Setup tab (check `config.json` → `bulbs`, or ask).
- **The TV**: which wall and roughly how big.
If photos are attached, use them for layout and colours. Never put the photos themselves into the repo.

## 2. Install Blender (free)
Ask before installing. Use the latest Blender release.
- Mac: `brew install --cask blender` (command: `/Applications/Blender.app/Contents/MacOS/Blender`)
- Windows: `winget install BlenderFoundation.Blender` (command: `blender` from the install folder)
- Linux: the distro package or blender.org
Check with `blender --version` (or the full Mac path).

## 3. Build the model with a script
Write `blender/build_home.py` (a bpy script you run with `blender -b -P blender/build_home.py`) that builds the
home from simple shapes and saves `blender/home.blend`. Conventions the app relies on:

- **Units and axes:** metres. Floor at height 0. Blender is Z-up; the exporter converts to Y-up for the app.
- **Plain geometry** (walls, floors, furniture) needs no properties. Give it simple flat materials with sensible
  colours (light walls, wood or tile floors, fabric for the couch).
- **Custom property `role`** on special objects (Object Properties → Custom Properties, or `obj["role"] = "bulb"`):

| role | What it is | Extra |
|---|---|---|
| `bulb` | A lamp's glowing bulb or shade (small sphere/cone at the light's spot) | also `bulb` = the light's exact name from Setup |
| `tv_screen` | The TV screen (a thin box on the wall) | glows when the TV is on |
| `glass` | Window panes | drawn see-through |
| `ceiling` | Ceilings | hidden in the top-down views |
| `blinds` | Optional: where window blinds hang | the app draws blinds there |
| `curtain` | Optional: curtains | |

- **Eye-level start:** add an empty object named `eye` where a person would stand to look at the main room
  (for example the living room doorway). The phone view starts there and pans slowly.
- Lights without a lamp object still work: the app places them by the room picked in Setup.

## 4. Export it for the app
Save, then export to `ui/assets/apartment.glb` (the file name the app looks for):

    blender -b blender/home.blend -P blender/export_glb.py

The exporter keeps the custom properties. Keep the file small: simple shapes, no high-poly downloads,
no image textures larger than 1024 px. Under 5 MB is ideal for phones.

## 5. Check it
Ask the user to refresh the app on their phone. The "preview your setup" button disappears and their home shows.
Then check together:
- Swipe through the moods: each lamp should glow in the mood's colour. A lamp that never lights means its `bulb`
  property doesn't match the light's name in Setup exactly.
- The TV screen lights up in moods that play something.
- Walk mode (🚶) starts somewhere sensible; move the `eye` empty if not.
Fix, re-export, refresh. Two or three rounds is normal.

## For users who want more
- Open `blender/home.blend` in Blender and change anything: colours, furniture, extra rooms. Re-run the export.
- Rebuild from scratch any time by editing and re-running `blender/build_home.py`.
- The 3D viewer is `ui/scene3d.js` (three.js). For a night city outside the windows, add an empty named
  `outside_view` and tune `ui/outside.js` (floor height, which side the windows face).

## Rules
- `blender/home.blend`, `blender/build_home.py` and `ui/assets/apartment.glb` describe the user's home: they're
  git-ignored on purpose. Don't commit them, and tell the user not to share them publicly if they care about privacy.
- Don't put photos, addresses or anything identifying into the repo.
- Finish with a short report: what's in the model, what to check on the phone, how to change it later.
