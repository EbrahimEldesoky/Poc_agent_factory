"""Dev tool: downloads the CC0 Poly Haven models and textures used by the 3D office (1K versions).

    python3 tools/env/fetch_polyhaven.py web/public/assets/env

Models land in <out>/<id>/ as glTF (+ .bin + textures), textures in <out>/textures/.
Poly Haven assets are CC0 (public domain): https://polyhaven.com/license
"""
import json
import os
import sys
import urllib.request

MODELS = [
    # first office
    "potted_plant_02", "modern_ceiling_lamp_01", "sofa_02", "hanging_picture_frame_01",
    "steel_frame_shelves_02", "drawer_cabinet", "wall_clock", "modern_coffee_table_01",
    # American coworking: lounge, coffee bar, industrial lights, whiteboard, planters, TV
    "Sofa_01", "ArmChair_01", "bar_chair_round_01", "hanging_industrial_lamp", "CoffeeCart_01",
    "standing_chalkboard_01", "planter_box_01", "television_02", "round_wooden_table_01",
]
TEXTURES = {
    "painted_plaster_wall": ["Diffuse", "nor_gl", "Rough"], "wood_table_001": ["Diffuse", "nor_gl", "Rough"],
    "brick_wall_02": ["Diffuse", "nor_gl", "Rough"], "herringbone_parquet": ["Diffuse", "nor_gl", "Rough"],
}
UA = {"User-Agent": "agent-factory-asset-fetch"}


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return r.read()


def save(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(data)


def main(out):
    credits = []
    for mid in MODELS:
        credits.append(mid)
        if os.path.exists(os.path.join(out, mid, mid + ".gltf")):
            continue
        files = json.loads(get(f"https://api.polyhaven.com/files/{mid}"))["gltf"]["1k"]["gltf"]
        save(os.path.join(out, mid, mid + ".gltf"), get(files["url"]))
        for rel, meta in files.get("include", {}).items():
            if ".." in rel or rel.startswith("/"):
                raise SystemExit(f"unexpected path {rel}")
            save(os.path.join(out, mid, rel), get(meta["url"]))
        print("model", mid)
    for tid, maps in TEXTURES.items():
        credits.append(tid)
        if all(os.path.exists(os.path.join(out, "textures", f"{tid}_{m.lower()}.jpg")) for m in maps):
            continue
        files = json.loads(get(f"https://api.polyhaven.com/files/{tid}"))
        for m in maps:
            entry = files[m]["1k"]["jpg"]
            save(os.path.join(out, "textures", f"{tid}_{m.lower()}.jpg"), get(entry["url"]))
        print("texture", tid)
    with open(os.path.join(out, "CREDITS.md"), "w") as f:
        f.write("# Environment assets\n\nFrom Poly Haven (https://polyhaven.com), licensed CC0 (public domain).\n\n")
        f.writelines(f"- {c}: https://polyhaven.com/a/{c}\n" for c in credits)


if __name__ == "__main__":
    main(sys.argv[1])
