"""Export your home model (a .blend in this folder, e.g. blender/home.blend) to ui/assets/apartment.glb for the app.

    blender -b blender/home.blend -P blender/export_glb.py
    (Mac: /Applications/Blender.app/Contents/MacOS/Blender -b blender/home.blend -P blender/export_glb.py)

Or inside Blender: Scripting tab -> open this file -> Run Script (save the .blend first).
Keep the custom "role"/"bulb" properties on objects; the UI uses them to find lamps, the TV, glass etc.
"""
from pathlib import Path

import bpy

OUT = Path(bpy.data.filepath).resolve().parent.parent / "ui" / "assets" / "apartment.glb"
OUT.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(OUT), export_format="GLB", export_extras=True,
                          export_apply=True, export_yup=True)
print("wrote", OUT, OUT.stat().st_size, "bytes")
