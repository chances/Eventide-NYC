"""
export_dragonff.py

Headless Blender + DragonFF exporter for Eventide III.
Exports each target `<name>.dff` collection's OBJ meshes to `<out_dir>/<name>.dff`
and its COL meshes to the sibling `<out_dir>/<name>.col` (GTA III RW 3.1 / COLL v1).

Usage:
  blender --background "<file.blend>" --python tools/blender/export_dragonff.py -- "<out_dir>" [collection_name ...]
"""

import os
import sys
import bpy


def parse_args():
    if "--" not in sys.argv:
        raise SystemExit("Usage: blender --background <file.blend> --python export_dragonff.py -- <out_dir> [collection ...]")
    argv = sys.argv[sys.argv.index("--") + 1 :]
    if not argv:
        raise SystemExit("Missing <out_dir> argument")
    return os.path.abspath(argv[0]), argv[1:]


def ensure_dragonff():
    if not hasattr(bpy.ops, "export_dff") or not hasattr(bpy.ops, "export_col"):
        import addon_utils
        addon_utils.enable("bl_ext.blender_org.dragonff", default_set=False, persistent=False)
    if not hasattr(bpy.ops, "export_dff") or not hasattr(bpy.ops, "export_col"):
        raise RuntimeError("DragonFF addon (bl_ext.blender_org.dragonff) is not installed/enabled in Blender")


def find_layer_collection(layer, name):
    if layer.collection.name == name:
        return layer
    for child in layer.children:
        found = find_layer_collection(child, name)
        if found:
            return found
    return None


def select_only(objs):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    for obj in objs:
        obj.hide_set(False)
        obj.select_set(True)
    if objs:
        bpy.context.view_layer.objects.active = objs[0]


def join_objects(objs, stem):
    # GTA III draws one atomic per detail level for a map object, so a second mesh would be dropped.
    # Object > Join keeps the active object's name and modifiers; never save the .blend afterwards.
    target = next((o for o in objs if o.name == stem), objs[0])
    select_only([target] + [o for o in objs if o != target])
    if len(objs) > 1:
        bpy.ops.object.join()
    return target


def require_nonempty(path):
    # DragonFF writes a 0-byte file when nothing is selected; fail the build instead of shipping it.
    if os.path.getsize(path) == 0:
        raise RuntimeError(f"DragonFF exported an empty file: {path}")


def export_collection(col, out_dir):
    stem = col.name[:-4] if col.name.lower().endswith(".dff") else col.name
    dff_objs = [o for o in col.objects if o.type == "MESH" and getattr(o.dff, "type", "OBJ") != "COL"]
    col_objs = [o for o in col.objects if o.type == "MESH" and getattr(o.dff, "type", "OBJ") == "COL"]

    # Objects in a viewport-hidden collection cannot be selected, so the export would
    # silently select nothing. Make the collection visible for this (unsaved) session.
    layer_col = find_layer_collection(bpy.context.view_layer.layer_collection, col.name)
    if layer_col is not None:
        layer_col.hide_viewport = False
        layer_col.exclude = False

    if dff_objs:
        dff_path = os.path.join(out_dir, f"{stem}.dff")
        mesh_count = len(dff_objs)
        select_only([join_objects(dff_objs, stem)])
        bpy.ops.export_dff.scene(
            filepath=dff_path,
            only_selected=True,
            export_coll=False,
            export_frame_names=True,
            export_version="0x33002",
            check_existing=False,
        )
        require_nonempty(dff_path)
        print(f"[dragonff] Exported {dff_path} ({mesh_count} mesh(es) joined)")

    if col_objs:
        col_path = os.path.join(out_dir, f"{stem}.col")
        select_only(col_objs)
        bpy.ops.export_col.scene(
            filepath=col_path,
            only_selected=True,
            export_version="1",
            check_existing=False,
        )
        require_nonempty(col_path)
        # DragonFF names the COLL entry after the collection ("foo.dff"); normalize to model stem ("foo")
        with open(col_path, "r+b") as cf:
            data = bytearray(cf.read())
            if len(data) >= 32 and data[:4] == b"COLL":
                clean_name = stem.encode("ascii", errors="ignore")[:21]
                data[8:30] = clean_name + b"\x00" * (22 - len(clean_name))
                cf.seek(0)
                cf.write(data)
                cf.truncate()
        print(f"[dragonff] Exported {col_path} ({len(col_objs)} mesh(es))")


def main():
    out_dir, targets = parse_args()
    os.makedirs(out_dir, exist_ok=True)
    ensure_dragonff()

    if targets:
        collections = [bpy.data.collections[t] for t in targets if t in bpy.data.collections]
    else:
        collections = [c for c in bpy.data.collections if c.name.lower().endswith(".dff")]

    if not collections:
        raise RuntimeError(f"No matching .dff collections found (targets={targets})")

    for col in collections:
        export_collection(col, out_dir)


if __name__ == "__main__":
    main()
